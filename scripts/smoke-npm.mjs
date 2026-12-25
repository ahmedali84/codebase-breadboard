#!/usr/bin/env bun
// Automated headless smoke test for the published npm packages
// (`dsh-breadboard-graph` and `opencode-breadboard`) in a clean temporary
// sandbox — leaves your local symlinked DSH and OpenCode setups untouched.
//
// Usage:
//   bun run smoke:npm
//   bun run smoke:npm -- --version 0.1.1 --wait
//   bun run smoke:npm -- --skip-cli

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, openSync, closeSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
let requestedVersion = 'latest';
let waitForRegistry = false;
let skipCli = false;
let maxAttempts = 18;
let retryDelayMs = 5000;

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--version' && args[i + 1]) {
    requestedVersion = args[++i].replace(/^v/, '');
  } else if (arg === '--wait') {
    waitForRegistry = true;
  } else if (arg === '--skip-cli') {
    skipCli = true;
  } else if (arg === '--retries' && args[i + 1]) {
    maxAttempts = Math.max(1, Number.parseInt(args[++i], 10) || 1);
  } else if (arg === '--help' || arg === '-h') {
    console.log(
      'Usage: bun scripts/smoke-npm.mjs [--version <semver|latest>] [--wait] [--skip-cli] [--retries <n>]',
    );
    process.exit(0);
  } else {
    console.error(`Unknown argument: ${arg}`);
    process.exit(1);
  }
}

const enrichedPath = [
  join(homedir(), '.bun/bin'),
  join(homedir(), '.local/bin'),
  join(homedir(), '.opencode/bin'),
  process.env.PATH ?? '',
]
  .filter(Boolean)
  .join(':');

const baseEnv = { ...process.env, PATH: enrichedPath };

function findBin(name) {
  const res = spawnSync('which', [name], { env: baseEnv, encoding: 'utf8' });
  return res.status === 0 ? res.stdout.trim() : null;
}

function run(cmd, cmdArgs, opts = {}) {
  const res = spawnSync(cmd, cmdArgs, {
    env: opts.env ?? baseEnv,
    cwd: opts.cwd,
    encoding: 'utf8',
    timeout: opts.timeoutMs ?? 120_000,
  });
  if (res.status !== 0) {
    const details = [res.stdout, res.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`${cmd} ${cmdArgs.join(' ')} exited with ${res.status ?? res.signal}\n${details}`);
  }
  return res.stdout;
}

async function fetchNpmMeta(pkgName, versionSpec) {
  const attempts = waitForRegistry ? maxAttempts : 1;
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const raw = run('npm', ['view', `${pkgName}@${versionSpec}`, '--json'], { timeoutMs: 30_000 });
      const parsed = JSON.parse(raw);
      const meta = Array.isArray(parsed) ? parsed[parsed.length - 1] : parsed;
      if (meta && meta.name === pkgName && typeof meta.version === 'string') {
        if (versionSpec === 'latest' || meta.version === versionSpec) {
          return meta;
        }
      }
      lastError = new Error(`Unexpected npm view payload for ${pkgName}@${versionSpec}`);
    } catch (err) {
      lastError = err;
    }
    if (attempt < attempts) {
      console.log(
        `wait ${pkgName}@${versionSpec} not visible on npm yet (attempt ${attempt}/${attempts}); retrying in ${retryDelayMs / 1000}s...`,
      );
      await Bun.sleep(retryDelayMs);
    }
  }
  throw lastError;
}

function assertFileExists(baseDir, relPath) {
  const full = resolve(baseDir, relPath);
  if (!existsSync(full)) {
    throw new Error(`Missing expected packaged file: ${relPath} (in ${baseDir})`);
  }
}

function assertFileAbsent(baseDir, relPath) {
  const full = resolve(baseDir, relPath);
  if (existsSync(full)) {
    throw new Error(`Unexpected source/test file shipped in npm package: ${relPath}`);
  }
}

function getFreePort() {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', rejectPort);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? rejectPort(err) : resolvePort(port)));
    });
  });
}

const sandboxRoot = mkdtempSync(join(tmpdir(), 'breadboard-npm-smoke-'));
let passed = 0;

function pass(label) {
  passed += 1;
  console.log(`ok   ${label}`);
}

try {
  console.log(`Sandbox: ${sandboxRoot}`);
  console.log(`Target:  @${requestedVersion}\n`);

  // 1. Live registry metadata checks
  const dshMeta = await fetchNpmMeta('dsh-breadboard-graph', requestedVersion);
  const ocMeta = await fetchNpmMeta('opencode-breadboard', requestedVersion);

  if (dshMeta.main !== './dist/index.js') {
    throw new Error(`dsh-breadboard-graph main expected "./dist/index.js", got ${JSON.stringify(dshMeta.main)}`);
  }
  if (dshMeta.dependencies && Object.keys(dshMeta.dependencies).length > 0) {
    throw new Error(`dsh-breadboard-graph should have zero runtime dependencies, got ${Object.keys(dshMeta.dependencies).join(', ')}`);
  }
  if (!dshMeta.dsh?.bundle?.patch) {
    throw new Error('dsh-breadboard-graph metadata missing dsh.bundle.patch');
  }
  pass(`npm registry metadata for dsh-breadboard-graph@${dshMeta.version}`);

  if (ocMeta.exports?.['./gui-experimental'] !== './gui/plugin.toml') {
    throw new Error(`opencode-breadboard missing ./gui-experimental export`);
  }
  if (!ocMeta.dependencies?.['@opencode/plugin'] || !ocMeta.peerDependencies?.effect) {
    throw new Error('opencode-breadboard missing @opencode/plugin dependency or effect peerDependency');
  }
  pass(`npm registry metadata for opencode-breadboard@${ocMeta.version}`);

  // 2. Clean isolated install from live npm registry
  const installDir = join(sandboxRoot, 'install-check');
  Bun.spawnSync(['mkdir', '-p', installDir]);
  writeFileSync(join(installDir, 'package.json'), JSON.stringify({ name: 'breadboard-smoke', private: true }, null, 2));

  run('bun', ['add', `dsh-breadboard-graph@${dshMeta.version}`, `opencode-breadboard@${ocMeta.version}`], {
    cwd: installDir,
  });
  pass(`isolated bun add from npm (dsh@${dshMeta.version}, opencode@${ocMeta.version})`);

  // 3. Verify packaged files + runtime exports for DSH
  const dshInstalledDir = join(installDir, 'node_modules/dsh-breadboard-graph');
  for (const rel of [
    'package.json',
    'README.md',
    'cordis.patch.yml',
    'dist/index.js',
    'dist/client.js',
    'icon.svg',
    'locale/en.json',
  ]) {
    assertFileExists(dshInstalledDir, rel);
  }
  assertFileAbsent(dshInstalledDir, 'src');

  const dshMod = await import(pathToFileURL(join(dshInstalledDir, 'dist/index.js')).href);
  if (dshMod.name !== 'dsh-breadboard-graph' || typeof dshMod.apply !== 'function') {
    throw new Error(`Unexpected DSH host module exports: name=${dshMod.name}, apply=${typeof dshMod.apply}`);
  }
  const dshClientSrc = readFileSync(join(dshInstalledDir, 'dist/client.js'), 'utf8');
  if (!dshClientSrc.includes('__ModuleLoader__') || !dshClientSrc.includes('"dsh-breadboard-graph"')) {
    throw new Error('DSH dist/client.js missing __ModuleLoader__ wrapper or plugin id');
  }
  pass('npm-installed dsh-breadboard-graph files, host module, and client loader');

  // 4. Verify packaged files + official @opencode/plugin Host.resolve + server export
  const ocInstalledDir = join(installDir, 'node_modules/opencode-breadboard');
  for (const rel of [
    'package.json',
    'README.md',
    'dist/server.js',
    'dist/rpc.js',
    'dist/app.html',
    'gui/plugin.toml',
    'gui/init.js',
    'gui/bridge.js',
    'gui/icons/breadboard.svg',
  ]) {
    assertFileExists(ocInstalledDir, rel);
  }
  assertFileAbsent(ocInstalledDir, 'src');
  assertFileAbsent(ocInstalledDir, 'test');

  const hostModulePath = join(installDir, 'node_modules/@opencode/plugin/dist/host.js');
  const resolvedRaw = execFileSync(
    'node',
    [
      '-e',
      `import(${JSON.stringify(pathToFileURL(hostModulePath).href)}).then(({ Host }) => console.log(JSON.stringify(Host.resolve({ directory: ${JSON.stringify(ocInstalledDir)} }))))`,
    ],
    { encoding: 'utf8', env: baseEnv },
  );
  const resolved = JSON.parse(resolvedRaw.trim());
  if (resolved.guiError) {
    throw new Error(`Host.resolve reported guiError: ${resolved.guiError}`);
  }
  if (!resolved.server?.endsWith('/dist/server.js') || !resolved.rpc?.endsWith('/dist/rpc.js')) {
    throw new Error(`Unexpected Host.resolve server/rpc: ${JSON.stringify(resolved)}`);
  }
  if (resolved.gui?.format !== 'psychoscript' || !resolved.gui?.manifest?.endsWith('/gui/plugin.toml')) {
    throw new Error(`Unexpected Host.resolve gui: ${JSON.stringify(resolved.gui)}`);
  }
  const ocMod = await import(pathToFileURL(join(ocInstalledDir, 'dist/server.js')).href);
  if (ocMod.default?.id !== 'breadboard' || typeof ocMod.default?.setup !== 'function') {
    throw new Error(`Unexpected OpenCode server export: ${JSON.stringify(ocMod.default)}`);
  }
  pass('npm-installed opencode-breadboard files, Host.resolve, and server module');

  // 5. Optional live harness CLI checks when dsh / opencode are installed locally
  if (!skipCli) {
    const dshBin = findBin('dsh');
    if (dshBin) {
      const dshHome = join(sandboxRoot, 'dsh-home');
      const dshEnv = { ...baseEnv, DSH_HOME: dshHome };
      run(dshBin, ['plugin', '--profile', 'web', 'add', `dsh-breadboard-graph@${dshMeta.version}`], {
        env: dshEnv,
      });
      const dumped = run(dshBin, ['--profile', 'web', '--dump-config'], { env: dshEnv });
      if (!dumped.includes('name: dsh-breadboard-graph')) {
        throw new Error('dsh --profile web --dump-config did not include dsh-breadboard-graph');
      }
      pass(`live DSH CLI install & Cordis composition in isolated DSH_HOME (${dshBin})`);
    } else {
      console.log('skip live DSH CLI check (dsh not installed in this environment)');
    }

    const opencodeBin = findBin('opencode');
    if (opencodeBin) {
      const ocHome = join(sandboxRoot, 'opencode-home');
      const ocEnv = {
        ...baseEnv,
        HOME: ocHome,
        XDG_CONFIG_HOME: join(ocHome, '.config'),
        XDG_DATA_HOME: join(ocHome, '.local/share'),
        XDG_CACHE_HOME: join(ocHome, '.cache'),
        XDG_STATE_HOME: join(ocHome, '.local/state'),
      };
      Bun.spawnSync(['mkdir', '-p', join(ocHome, '.config/opencode')]);
      run(opencodeBin, ['plugin', 'add', `opencode-breadboard@${ocMeta.version}`], { env: ocEnv });

      const configPath = join(ocHome, '.config/opencode/opencode.json');
      const config = JSON.parse(readFileSync(configPath, 'utf8'));
      const expectedSpec = `opencode-breadboard@${ocMeta.version}`;
      if (!Array.isArray(config.plugins) || !config.plugins.includes(expectedSpec)) {
        throw new Error(`Expected ${expectedSpec} in ${configPath}, got ${JSON.stringify(config)}`);
      }
      const cachedSpecDir = join(ocHome, '.cache/opencode/npm', expectedSpec);
      const cachedServerMatches = Array.from(
        new Bun.Glob('**/dist/server.js').scanSync({ cwd: cachedSpecDir }),
      );
      if (cachedServerMatches.length === 0) {
        throw new Error(`No cached dist/server.js found under ${cachedSpecDir}`);
      }
      const cachedPkgDir = resolve(cachedSpecDir, cachedServerMatches[0], '../..');
      assertFileExists(cachedPkgDir, 'dist/server.js');
      assertFileExists(cachedPkgDir, 'dist/app.html');
      assertFileExists(cachedPkgDir, 'gui/plugin.toml');
      pass(`live OpenCode CLI plugin add in isolated HOME (${opencodeBin})`);

      // Boot an isolated `opencode serve` and verify `/api/plugin` + `/api/plugin/gui`
      const port = await getFreePort();
      const serverLogPath = join(sandboxRoot, 'opencode-serve.log');
      const logFd = openSync(serverLogPath, 'w');
      const srv = spawn(
        opencodeBin,
        ['serve', '--hostname', '127.0.0.1', '--port', String(port), '--print-logs', '--log-level', 'info'],
        {
          cwd: ocHome,
          env: ocEnv,
          stdio: ['ignore', logFd, logFd],
        },
      );
      closeSync(logFd);

      try {
        let serverPassword = '';
        for (let attempt = 0; attempt < 40; attempt += 1) {
          if (srv.exitCode !== null) {
            throw new Error(
              `opencode serve exited early (${srv.exitCode}):\n${readFileSync(serverLogPath, 'utf8')}`,
            );
          }
          const logText = readFileSync(serverLogPath, 'utf8');
          const match = logText.match(/server password (\S+)/);
          if (match) {
            serverPassword = match[1];
            break;
          }
          await Bun.sleep(250);
        }
        if (!serverPassword) {
          throw new Error(
            `Timed out waiting for isolated opencode serve password:\n${readFileSync(serverLogPath, 'utf8')}`,
          );
        }

        const authHeader = `Basic ${Buffer.from(`opencode:${serverPassword}`).toString('base64')}`;
        const headers = {
          Authorization: authHeader,
          'x-opencode-directory': ocHome,
        };

        let breadboardPlugin = null;
        for (let attempt = 0; attempt < 30; attempt += 1) {
          const res = await fetch(`http://127.0.0.1:${port}/api/plugin`, { headers });
          if (res.ok) {
            const body = await res.json();
            const plugins = Array.isArray(body?.data) ? body.data : [];
            if (plugins.length > 0) {
              breadboardPlugin = plugins.find((p) => p?.id === 'breadboard') ?? null;
              break;
            }
          }
          await Bun.sleep(500);
        }

        if (!breadboardPlugin) {
          throw new Error(
            `Isolated opencode serve did not activate breadboard plugin:\n${readFileSync(serverLogPath, 'utf8')}`,
          );
        }
        if (
          breadboardPlugin.source?.type !== 'package' ||
          breadboardPlugin.source?.version !== ocMeta.version ||
          breadboardPlugin.state?.status !== 'active' ||
          !breadboardPlugin.features?.server ||
          !breadboardPlugin.features?.rpc ||
          !breadboardPlugin.features?.gui
        ) {
          throw new Error(`Unexpected breadboard plugin state: ${JSON.stringify(breadboardPlugin)}`);
        }

        const guiRes = await fetch(`http://127.0.0.1:${port}/api/plugin/gui?id=breadboard`, {
          headers,
        });
        if (!guiRes.ok) {
          throw new Error(`GET /api/plugin/gui?id=breadboard failed (${guiRes.status}): ${await guiRes.text()}`);
        }
        const guiBody = await guiRes.json();
        const manifestPath = guiBody?.data?.manifest;
        if (
          typeof manifestPath !== 'string' ||
          !manifestPath.endsWith('/node_modules/opencode-breadboard/gui/plugin.toml') ||
          !existsSync(manifestPath)
        ) {
          throw new Error(`Unexpected /api/plugin/gui manifest payload: ${JSON.stringify(guiBody)}`);
        }
        pass(
          `live OpenCode serve boots npm opencode-breadboard@${ocMeta.version} (server+rpc+gui active, /api/plugin/gui 200)`,
        );
      } finally {
        if (srv.exitCode === null) {
          srv.kill('SIGTERM');
          for (let i = 0; i < 20 && srv.exitCode === null; i += 1) {
            await Bun.sleep(100);
          }
          if (srv.exitCode === null) srv.kill('SIGKILL');
        }
      }
    } else {
      console.log('skip live OpenCode CLI check (opencode not installed in this environment)');
    }
  }

  console.log(`\nAll ${passed} npm smoke check(s) passed.`);
} finally {
  rmSync(sandboxRoot, { recursive: true, force: true });
}
