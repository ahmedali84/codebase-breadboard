#!/usr/bin/env bun
// Post-build assertions for all host distributions in this monorepo.
//
// A bundler can "succeed" while emitting an empty or unwrapped artifact, and
// dist/ directories are not committed, so nothing else would catch it. Run by
// `bun run verify` (also used by the pre-commit hook and CI).

import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rawTargets = process.argv.slice(2);
const targets =
  rawTargets.length > 0 ? new Set(rawTargets) : new Set(['dsh', 'opencode']);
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

function verifyMcpAppHtmlArtifact(relativePath, maxBytes) {
  assertNonEmpty(relativePath, 4096, maxBytes);
  const html = readProjectFile(relativePath);
  if (!html.startsWith('<!DOCTYPE html>')) {
    throw new Error(`${relativePath} must start with <!DOCTYPE html>`);
  }
  if (!html.includes('<div id="root"></div>')) {
    throw new Error(`${relativePath} is missing #root mount element`);
  }
  if (!html.includes('<script>')) {
    throw new Error(`${relativePath} must inline its JS bundle for strict default-src CSP`);
  }
}

function verifyMcpAppHtmlExecutesInStrictVm(relativePath) {
  const html = readProjectFile(relativePath);
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  if (!scriptMatch) {
    throw new Error(`${relativePath} is missing an inline <script> block`);
  }
  const scriptBody = scriptMatch[1];
  const hasRequireRef = /\b__require\b/.test(scriptBody);
  const hasRequireDecl = /(?:var|let|const|function)\s+__require\b/.test(scriptBody);
  if (hasRequireRef && !hasRequireDecl) {
    throw new Error(`${relativePath} references undeclared __require helper`);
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
  vm.runInContext(scriptBody, context, { filename: relativePath });
  if (queriedRootId !== 'root') {
    throw new Error(`expected inline script to mount on #root, saw ${JSON.stringify(queriedRootId)}`);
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

async function verifyOpencode() {
  const MAX_MCP_APP_HTML_BYTES = 10 * 1024 * 1024;
  const ocDir = resolve(rootDir, 'hosts/opencode');
  const pkg = JSON.parse(readProjectFile('hosts/opencode/package.json'));

  const { pluginSharedModules, pluginWindowModules } = await import(
    resolve(ocDir, 'node_modules/@opencode/plugin/dist/gui/modules.js')
  );
  const allowedGuiExternals = new Set([...pluginSharedModules, ...pluginWindowModules, 'electron']);

  check('hosts/opencode/dist/server.js is a non-empty server bundle', () =>
    assertNonEmpty('hosts/opencode/dist/server.js', 1024),
  );
  check('hosts/opencode/dist/rpc.js is a non-empty RPC contract bundle', () =>
    assertNonEmpty('hosts/opencode/dist/rpc.js', 128),
  );
  check('hosts/opencode/dist/gui-experimental.cjs is a non-empty CommonJS GUI bundle', () =>
    assertNonEmpty('hosts/opencode/dist/gui-experimental.cjs', 1024),
  );
  check('hosts/opencode/dist/app.html is a self-contained MCP App HTML under 10 MiB', () =>
    verifyMcpAppHtmlArtifact('hosts/opencode/dist/app.html', MAX_MCP_APP_HTML_BYTES),
  );
  check('hosts/opencode/dist/app.html inline script executes cleanly in a strict browser VM', () =>
    verifyMcpAppHtmlExecutesInStrictVm('hosts/opencode/dist/app.html'),
  );
  check('OpenCode package exports point at dist artifacts', () => {
    for (const entry of ['.', './server', './rpc', './gui-experimental']) {
      if (!pkg.exports?.[entry]?.startsWith('./dist/')) {
        throw new Error(`exports["${entry}"] does not resolve into dist/`);
      }
    }
    if (!/\.c?js$/.test(pkg.exports['./gui-experimental'])) {
      throw new Error('exports["./gui-experimental"] must end in .cjs or .js');
    }
  });
  check(
    'OpenCode official Host.resolve (Node/Electron) resolves server, rpc, and gui entrypoints',
    () => {
      const hostModuleUrl = pathToFileURL(
        resolve(ocDir, 'node_modules/@opencode/plugin/dist/host.js'),
      ).href;
      const raw = execFileSync(
        'node',
        [
          '-e',
          `import(${JSON.stringify(hostModuleUrl)}).then(({ Host }) => { console.log(JSON.stringify(Host.resolve({ directory: ${JSON.stringify(ocDir)} }))); })`,
        ],
        { encoding: 'utf8' },
      );
      const resolved = JSON.parse(raw.trim());
      if (!resolved.server || !resolved.server.endsWith('/dist/server.js')) {
        throw new Error(`expected server entrypoint, got ${JSON.stringify(resolved.server)}`);
      }
      if (!resolved.rpc || !resolved.rpc.endsWith('/dist/rpc.js')) {
        throw new Error(`expected rpc entrypoint, got ${JSON.stringify(resolved.rpc)}`);
      }
      if (!resolved.gui || !resolved.gui.endsWith('/dist/gui-experimental.cjs')) {
        throw new Error(`expected gui entrypoint, got ${JSON.stringify(resolved.gui)}`);
      }
    },
  );
  check('hosts/opencode/dist/server.js keeps @opencode/plugin host modules external', () => {
    const serverSrc = readProjectFile('hosts/opencode/dist/server.js');
    if (!serverSrc.includes('@opencode/plugin')) {
      throw new Error('server.js should import host-provided @opencode/plugin externally');
    }
    if (!serverSrc.includes('@opencode/plugin/rpc')) {
      throw new Error('server.js should import host-provided @opencode/plugin/rpc externally');
    }
  });
  check(
    'hosts/opencode/dist/gui-experimental.cjs only requires host-provided OpenCode GUI modules',
    () => {
      const guiSrc = readProjectFile('hosts/opencode/dist/gui-experimental.cjs');
      const found = new Set();
      const requireRegex = /\brequire\(\s*["']([^"']+)["']\s*\)/g;
      for (const match of guiSrc.matchAll(requireRegex)) {
        const spec = match[1];
        found.add(spec);
        if (!allowedGuiExternals.has(spec) && !isBuiltin(spec)) {
          throw new Error(
            `disallowed external require("${spec}") in gui-experimental.cjs (allowed: ${[...allowedGuiExternals].join(', ')})`,
          );
        }
      }
      for (const expected of ['@opencode/plugin/gui', '@opencode/plugin/rpc', 'solid-js']) {
        if (!found.has(expected)) {
          throw new Error(`expected gui-experimental.cjs to require("${expected}") externally`);
        }
      }
    },
  );
  check(
    'hosts/opencode/dist/gui-experimental.cjs evaluates cleanly in main-process and window CJS sandboxes',
    () => {
      const guiSrc = readProjectFile('hosts/opencode/dist/gui-experimental.cjs');

      const evalGui = (mode) => {
        const registries = {
          Panel: Symbol('Panel'),
          MenuItem: Symbol('MenuItem'),
          Command: Symbol('Command'),
        };
        const moduleObj = { exports: {} };
        const fakeRequire = (spec) => {
          if (spec === '@opencode/plugin/gui') {
            return {
              ...registries,
              Plugin: { define: (def) => def },
              usePanel: () => ({ visible: () => true }),
            };
          }
          if (spec === '@opencode/plugin/rpc') {
            return { Rpc: { define: (def) => def } };
          }
          if (spec === 'solid-js') {
            // In main process OpenCode injects inert placeholders for window modules
            return mode === 'main'
              ? {}
              : { createEffect: () => {}, onCleanup: () => {}, onMount: () => {} };
          }
          if (allowedGuiExternals.has(spec)) return {};
          throw new Error(`Unexpected require("${spec}") during ${mode} sandbox eval`);
        };
        const sandbox = {
          module: moduleObj,
          exports: moduleObj.exports,
          require: fakeRequire,
          console,
          setTimeout,
          clearTimeout,
          AbortController,
          URL,
          TextEncoder,
          TextDecoder,
        };
        const ctx = vm.createContext(sandbox);
        vm.runInContext(guiSrc, ctx, { filename: 'hosts/opencode/dist/gui-experimental.cjs' });
        return { exports: moduleObj.exports, registries };
      };

      // 1. Electron main-process evaluation (no window/document, inert solid-js)
      const mainResult = evalGui('main');
      const mainDef = mainResult.exports.default;
      if (!mainDef || typeof mainDef.setup !== 'function') {
        throw new Error('gui-experimental.cjs default export missing setup() in main sandbox');
      }

      // 2. Renderer window evaluation + setup(ctx) registration check
      const winResult = evalGui('window');
      const winDef = winResult.exports.default;
      const svg = winDef.icons?.breadboard;
      if (typeof svg !== 'string' || !svg.includes('<svg') || !svg.includes('currentColor')) {
        throw new Error('gui-experimental.cjs icons.breadboard must be a currentColor SVG document');
      }
      if (/\bid\s*=/.test(svg)) {
        throw new Error('gui-experimental.cjs icons.breadboard SVG must not contain conflicting id attributes');
      }

      const added = [];
      winDef.setup({
        id: 'breadboard',
        icons: { breadboard: 'breadboard:breadboard' },
        add: (registry, entry) => added.push({ registry, entry }),
        sessions: { current: () => undefined },
        layout: { open: () => {}, toggle: () => {}, state: () => 'closed' },
        appearance: { mode: () => 'dark', font: () => 'monospace' },
        links: { open: () => true },
        system: { copy: async () => {} },
      });

      const panelEntry = added.find((item) => item.registry === winResult.registries.Panel)?.entry;
      const menuEntry = added.find((item) => item.registry === winResult.registries.MenuItem)?.entry;
      const cmdEntry = added.find((item) => item.registry === winResult.registries.Command)?.entry;

      if (!panelEntry || panelEntry.region !== 'side' || panelEntry.id !== 'main') {
        throw new Error('GUI setup did not register a side Panel with id "main"');
      }
      const resolvedMenu = typeof menuEntry === 'function' ? menuEntry() : menuEntry;
      if (!resolvedMenu || resolvedMenu.menu !== 'session.panel') {
        throw new Error('GUI setup did not register a session.panel MenuItem');
      }
      const resolvedCmd = typeof cmdEntry === 'function' ? cmdEntry() : cmdEntry;
      if (!resolvedCmd || resolvedCmd.slash?.name !== 'breadboard') {
        throw new Error('GUI setup did not register /breadboard Command');
      }
    },
  );
  await checkAsync(
    'hosts/opencode/dist/server.js imports cleanly and exports Plugin.define({ id: "breadboard" })',
    async () => {
      const mod = await import(pathToFileURL(resolve(ocDir, 'dist/server.js')).href);
      const plugin = mod.default;
      if (!plugin || plugin.id !== 'breadboard' || typeof plugin.setup !== 'function') {
        throw new Error(`unexpected server plugin export: ${JSON.stringify(plugin)}`);
      }
    },
  );
}

for (const target of targets) {
  if (target === 'dsh') verifyDsh();
  else if (target === 'opencode') await verifyOpencode();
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
