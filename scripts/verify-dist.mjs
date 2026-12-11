#!/usr/bin/env bun
// Post-build assertions for all host distributions in this monorepo.
//
// A bundler can "succeed" while emitting an empty or unwrapped artifact, and
// dist/ directories are not committed, so nothing else would catch it. Run by
// `bun run verify` (also used by the pre-commit hook and CI).

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rawTargets = process.argv.slice(2);
const targets = rawTargets.length > 0 ? new Set(rawTargets) : new Set(['dsh', 'antigravity']);
const failures = [];

function readProjectFile(relativePath) {
  return readFileSync(resolve(rootDir, relativePath), 'utf8');
}

function check(name, assertion) {
  try {
    assertion();
    console.log(`ok   ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}: ${error.message}`);
    failures.push(name);
  }
}

async function checkAsync(name, assertion) {
  try {
    await assertion();
    console.log(`ok   ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}: ${error.message}`);
    failures.push(name);
  }
}

async function smokeTestAntigravityNodeServer(useSymlinkPluginDir = false) {
  const tempRoot = mkdtempSync(join(tmpdir(), 'breadboard-verify-agy-'));
  const tempDataDir = join(tempRoot, 'data');
  let serverPath = resolve(rootDir, 'hosts/antigravity/dist/server.mjs');
  if (useSymlinkPluginDir) {
    const linkedPluginDir = join(tempRoot, 'breadboard-plugin');
    symlinkSync(resolve(rootDir, 'hosts/antigravity'), linkedPluginDir, 'dir');
    serverPath = join(linkedPluginDir, 'dist', 'server.mjs');
  }
  const child = spawn('node', [serverPath, `--data-dir=${tempDataDir}`], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  try {
    const responses = new Map();
    const waiters = new Map();
    let stdoutBuf = '';
    let stderrBuf = '';

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk;
    });
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk;
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const msg = JSON.parse(trimmed);
        if (msg.id !== undefined) {
          responses.set(msg.id, msg);
          const waiter = waiters.get(msg.id);
          if (waiter) {
            waiters.delete(msg.id);
            waiter(msg);
          }
        }
      }
    });

    const request = (id, method, params = {}) =>
      new Promise((resolveReq, rejectReq) => {
        const timer = setTimeout(() => {
          rejectReq(new Error(`Timeout waiting for ${method} (stderr: ${stderrBuf.trim()})`));
        }, 5000);
        waiters.set(id, (msg) => {
          clearTimeout(timer);
          resolveReq(msg);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });

    const init = await request(1, 'initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'verify-dist', version: '1.0.0' },
    });
    if (init.error || !init.result?.capabilities?.resources || !init.result?.capabilities?.tools) {
      throw new Error(`unexpected initialize response: ${JSON.stringify(init)}`);
    }
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`,
    );

    const toolsRes = await request(2, 'tools/list');
    const openTool = toolsRes.result?.tools?.find((t) => t.name === 'open_breadboard');
    if (!openTool?._meta?.['com.google.antigravity/ui']?.entrypoints?.[0]?.type) {
      throw new Error('open_breadboard missing aux_pane entrypoint over live Node stdio');
    }

    const readRes = await request(3, 'resources/read', { uri: 'ui://breadboard/app.html' });
    const content = readRes.result?.contents?.[0];
    if (content?.mimeType !== 'text/html;profile=mcp-app' || !content?.text?.includes('<div id="root"></div>')) {
      throw new Error('ui://breadboard/app.html did not return valid MCP App HTML over live Node stdio');
    }
  } finally {
    child.kill('SIGTERM');
    rmSync(tempRoot, { recursive: true, force: true });
  }
}
function assertNonEmpty(relativePath, minBytes, maxBytes = Infinity) {
  const path = resolve(rootDir, relativePath);
  const { size } = statSync(path); // throws if missing
  if (size < minBytes) {
    throw new Error(`expected at least ${minBytes} bytes, got ${size}`);
  }
  if (size > maxBytes) {
    throw new Error(`expected at most ${maxBytes} bytes, got ${size}`);
  }
}

function verifyDsh() {
  const pkg = JSON.parse(readProjectFile('hosts/dsh/package.json'));
  const clientSource = () => readProjectFile('hosts/dsh/dist/client.js');

  check('hosts/dsh/dist/index.js is a non-empty host bundle', () =>
    assertNonEmpty('hosts/dsh/dist/index.js', 1024),
  );
  check('hosts/dsh/dist/client.js is a non-empty client bundle', () =>
    assertNonEmpty('hosts/dsh/dist/client.js', 1024),
  );
  check('DSH client bundle is wrapped for the DSH module loader', () => {
    if (!clientSource().includes('__ModuleLoader__')) {
      throw new Error('missing __ModuleLoader__ wrapper');
    }
  });
  check('DSH package exports point at dist artifacts', () => {
    for (const entry of ['.', './client']) {
      if (!pkg.exports?.[entry]?.startsWith('./dist/')) {
        throw new Error(`exports["${entry}"] does not resolve into dist/`);
      }
    }
  });
  check('DSH package declares zero runtime dependencies', () => {
    if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
      throw new Error(`expected zero runtime dependencies, got ${Object.keys(pkg.dependencies).join(', ')}`);
    }
  });
  check('DSH package name follows the dsh- convention', () => {
    if (!/^(?:@[^/]+\/)?dsh-[a-z0-9][a-z0-9-]*$/.test(pkg.name ?? '')) {
      throw new Error(`expected a dsh-* package name, got ${JSON.stringify(pkg.name)}`);
    }
  });
  check('DSH shared identity constant matches the package name', () => {
    const constants = readProjectFile('hosts/dsh/src/constants.ts');
    const match = constants.match(/BREADBOARD_PACKAGE_NAME\s*=\s*'([^']+)'/);
    if (!match) throw new Error('BREADBOARD_PACKAGE_NAME is not declared');
    if (match[1] !== pkg.name) {
      throw new Error(`constant is ${JSON.stringify(match[1])}, package is ${JSON.stringify(pkg.name)}`);
    }
    const host = readProjectFile('hosts/dsh/src/host.ts');
    if (!/export const name = BREADBOARD_PACKAGE_NAME\b/.test(host)) {
      throw new Error('host plugin name is not derived from BREADBOARD_PACKAGE_NAME');
    }
  });
  check('DSH bundle patch uses the package name as row id and row name', () => {
    const patch = readProjectFile('hosts/dsh/cordis.patch.yml');
    if (!patch.includes(`id: ${pkg.name}`)) {
      throw new Error(`patch has no row with id: ${pkg.name}`);
    }
    if (!patch.includes(`name: '${pkg.name}'`)) {
      throw new Error(`patch has no row with name: '${pkg.name}'`);
    }
  });
  check('DSH client module-loader id matches the package name', () => {
    const wrapperId = `id: ${JSON.stringify(pkg.name)}`;
    if (!clientSource().includes(wrapperId)) {
      throw new Error(`client wrapper does not register ${wrapperId}`);
    }
  });
  check('DSH built artifacts carry no scratch scope', () => {
    for (const relativePath of ['hosts/dsh/dist/index.js', 'hosts/dsh/dist/client.js']) {
      if (readProjectFile(relativePath).includes('@local/')) {
        throw new Error(`${relativePath} still references @local/`);
      }
    }
  });
  check('DSH locale metadata is present', () => {
    const locale = JSON.parse(readProjectFile('hosts/dsh/locale/en.json'));
    if (!locale?.meta?.title || !locale?.meta?.description) {
      throw new Error('hosts/dsh/locale/en.json is missing meta.title or meta.description');
    }
  });
}

async function verifyAntigravity() {
  const MAX_MCP_APP_HTML_BYTES = 10 * 1024 * 1024; // Antigravity 10 MiB resource cap

  check('hosts/antigravity/dist/server.mjs is a non-empty MCP server bundle', () =>
    assertNonEmpty('hosts/antigravity/dist/server.mjs', 1024),
  );
  check('hosts/antigravity/dist/app.html is a self-contained MCP App HTML under 10 MiB', () => {
    assertNonEmpty('hosts/antigravity/dist/app.html', 4096, MAX_MCP_APP_HTML_BYTES);
    const html = readProjectFile('hosts/antigravity/dist/app.html');
    if (!html.startsWith('<!DOCTYPE html>')) {
      throw new Error('app.html must start with <!DOCTYPE html>');
    }
    if (!html.includes('<div id="root"></div>')) {
      throw new Error('app.html is missing #root mount element');
    }
    if (!html.includes('<script>')) {
      throw new Error('app.html must inline its JS bundle for strict default-src CSP');
    }
  });
  check('hosts/antigravity/dist/app.html inline script executes cleanly in a strict browser VM', () => {
    const html = readProjectFile('hosts/antigravity/dist/app.html');
    const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
    if (!scriptMatch) {
      throw new Error('app.html is missing an inline <script> block');
    }
    const scriptBody = scriptMatch[1];
    const hasRequireRef = /\b__require\b/.test(scriptBody);
    const hasRequireDecl = /(?:var|let|const|function)\s+__require\b/.test(scriptBody);
    if (hasRequireRef && !hasRequireDecl) {
      throw new Error('app.html references undeclared __require helper');
    }

    let queriedRootId = null;
    const noop = () => {};
    const sandbox = {
      console,
      setTimeout,
      clearTimeout,
      queueMicrotask,
      performance: { now: () => 0 },
      navigator: { userAgent: 'verify-dist' },
      location: { href: 'https://sandbox.invalid/' },
      parent: { postMessage: noop },
      addEventListener: noop,
      removeEventListener: noop,
      document: {
        documentElement: {
          setAttribute: noop,
          style: { setProperty: noop },
          classList: { contains: () => false },
          getBoundingClientRect: () => ({ height: 600, width: 400 }),
        },
        body: {},
        head: { appendChild: noop },
        createElement: () => ({ style: {}, setAttribute: noop, appendChild: noop }),
        getElementById: (id) => {
          queriedRootId = id;
          return null;
        },
      },
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;

    const context = vm.createContext(sandbox, {
      codeGeneration: { strings: false, wasm: false },
    });
    vm.runInContext(scriptBody, context, { filename: 'hosts/antigravity/dist/app.html' });
    if (queriedRootId !== 'root') {
      throw new Error(`expected inline script to mount on #root, saw ${JSON.stringify(queriedRootId)}`);
    }
  });
  check('hosts/antigravity/plugin.json is valid with only supported top-level fields', () => {
    const allowed = new Set([
      'name',
      'displayName',
      'description',
      'logo',
      'suggestedPrompts',
      'version',
      'author',
      'homepage',
      'repository',
      'disabled',
    ]);
    const manifest = JSON.parse(readProjectFile('hosts/antigravity/plugin.json'));
    if (!manifest.name || !manifest.description) {
      throw new Error('plugin.json requires name and description');
    }
    for (const key of Object.keys(manifest)) {
      if (!allowed.has(key)) {
        throw new Error(`unexpected top-level field in plugin.json: ${key}`);
      }
    }
    if (manifest.logo && !existsSync(resolve(rootDir, 'hosts/antigravity', manifest.logo))) {
      throw new Error(`plugin.json logo does not exist: ${manifest.logo}`);
    }
  });
  check('hosts/antigravity/mcp_config.json configures portable PLUGIN_ROOT and PLUGIN_DATA', () => {
    const config = JSON.parse(readProjectFile('hosts/antigravity/mcp_config.json'));
    const server = config?.mcpServers?.breadboard;
    if (!server) {
      throw new Error('mcp_config.json must declare mcpServers.breadboard');
    }
    const argsJoined = Array.isArray(server.args) ? server.args.join(' ') : '';
    if (!argsJoined.includes('${PLUGIN_ROOT}/dist/server.mjs')) {
      throw new Error('mcp_config.json must launch ${PLUGIN_ROOT}/dist/server.mjs');
    }
    if (!argsJoined.includes('${PLUGIN_DATA}')) {
      throw new Error('mcp_config.json must pass isolated ${PLUGIN_DATA} directory');
    }
  });
  check('hosts/antigravity/dist/server.mjs declares aux_pane entrypoint and ui:// resource', () => {
    const serverSrc = readProjectFile('hosts/antigravity/dist/server.mjs');
    if (!serverSrc.includes('ui://breadboard/app.html')) {
      throw new Error('server.mjs missing ui://breadboard/app.html');
    }
    if (!serverSrc.includes('com.google.antigravity/ui')) {
      throw new Error('server.mjs missing com.google.antigravity/ui aux_pane metadata');
    }
    if (!serverSrc.includes('aux_pane')) {
      throw new Error('server.mjs missing aux_pane entrypoint');
    }
  });
  await checkAsync(
    'hosts/antigravity/dist/server.mjs completes live Node.js MCP stdio handshake',
    () => smokeTestAntigravityNodeServer(false),
  );
  await checkAsync(
    'hosts/antigravity/dist/server.mjs completes live Node.js MCP stdio handshake via symlinked plugin dir',
    () => smokeTestAntigravityNodeServer(true),
  );
}

for (const target of targets) {
  if (target === 'dsh') verifyDsh();
  else if (target === 'antigravity') await verifyAntigravity();
  else {
    console.error(`Unknown verify target: ${target}`);
    process.exit(1);
  }
}

if (failures.length > 0) {
  console.error(`\n${failures.length} artifact check(s) failed.`);
  process.exit(1);
}

console.log('\nAll artifact checks passed.');
