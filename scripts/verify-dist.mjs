#!/usr/bin/env bun
// Post-build assertions for all host distributions in this monorepo.
//
// A bundler can "succeed" while emitting an empty or unwrapped artifact, and
// dist/ directories are not committed, so nothing else would catch it. Run by
// `bun run verify` (also used by the pre-commit hook and CI).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rawTargets = process.argv.slice(2);
const targets =
  rawTargets.length > 0 ? new Set(rawTargets) : new Set(['dsh', 'opencode', 'demo', 'standalone']);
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

function assertPackageFilesExist(pkgDirRelative, pkg) {
  if (!Array.isArray(pkg.files) || pkg.files.length === 0) {
    throw new Error(`${pkgDirRelative}/package.json must declare a non-empty "files" whitelist`);
  }
  const pkgDir = resolve(rootDir, pkgDirRelative);
  for (const pattern of pkg.files) {
    if (typeof pattern !== 'string' || pattern.length === 0) {
      throw new Error(
        `${pkgDirRelative}/package.json has an invalid "files" entry: ${JSON.stringify(pattern)}`,
      );
    }
    const matches = Array.from(new Bun.Glob(pattern).scanSync({ cwd: pkgDir, onlyFiles: false }));
    if (matches.length === 0) {
      throw new Error(`${pkgDirRelative}/package.json "files" entry matched nothing: ${pattern}`);
    }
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

function verifyMcpAppHtmlExecutesInStrictVm(relativePath, mode = 'iframe') {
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
    setInterval,
    clearInterval,
    queueMicrotask,
    performance: { now: () => 0 },
    navigator: { userAgent: 'verify-dist' },
    location: { href: mode === 'embed' ? 'about:blank' : 'https://sandbox.invalid/' },
    parent: { postMessage: noop },
    addEventListener: noop,
    removeEventListener: noop,
    dispatchEvent: () => true,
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
  if (mode === 'embed') {
    sandbox.parent = sandbox;
  }

  const context = vm.createContext(sandbox, {
    codeGeneration: { strings: false, wasm: false },
  });
  vm.runInContext(scriptBody, context, { filename: `${relativePath} (${mode})` });
  if (queriedRootId !== 'root') {
    throw new Error(`expected inline script to mount on #root in ${mode} mode, saw ${JSON.stringify(queriedRootId)}`);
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
    for (const localeFile of ['hosts/dsh/locale/en.json', 'hosts/dsh/locale/zh-CN.json']) {
      const locale = JSON.parse(readProjectFile(localeFile));
      if (!locale?.meta?.title || !locale?.meta?.description) {
        throw new Error(`${localeFile} is missing meta.title or meta.description`);
      }
    }
  });
  check('DSH screenshots.json declares valid GitHub-hosted storefront screenshots', () => {
    const allowedHosts = new Set([
      'raw.githubusercontent.com',
      'user-images.githubusercontent.com',
      'camo.githubusercontent.com',
      'github.com',
    ]);
    const shots = JSON.parse(readProjectFile('hosts/dsh/screenshots.json'));
    if (!Array.isArray(shots) || shots.length < 1 || shots.length > 8) {
      throw new Error('hosts/dsh/screenshots.json must be an array of 1 to 8 image URLs');
    }
    for (const entry of shots) {
      if (typeof entry !== 'string' || !entry.trim()) {
        throw new Error(`invalid screenshots.json entry: ${JSON.stringify(entry)}`);
      }
      const parsed = new URL(entry);
      if (parsed.protocol !== 'https:' || !allowedHosts.has(parsed.hostname)) {
        throw new Error(`screenshot URL must be https on GitHub hosting: ${entry}`);
      }
    }
  });
  check('DSH package "files" whitelist resolves all declared entries on disk', () => {
    assertPackageFilesExist('hosts/dsh', pkg);
  });
  check('DSH package is publishable (private is not true)', () => {
    if (pkg.private === true) {
      throw new Error('hosts/dsh/package.json must not set "private": true');
    }
  });
}

async function verifyOpencode() {
  // Matches Rune's `MAX_INLINE_HTML_BYTES = 4 * 1024 * 1024` in `embeds/machine.rs`.
  const MAX_RUNE_INLINE_HTML_BYTES = 4 * 1024 * 1024;
  const ocDir = resolve(rootDir, 'hosts/opencode');
  const guiDir = resolve(ocDir, 'gui');
  const pkg = JSON.parse(readProjectFile('hosts/opencode/package.json'));

  check('hosts/opencode/dist/server.js is a non-empty server bundle', () =>
    assertNonEmpty('hosts/opencode/dist/server.js', 1024),
  );
  check('hosts/opencode/dist/rpc.js is a non-empty RPC contract bundle', () =>
    assertNonEmpty('hosts/opencode/dist/rpc.js', 128),
  );
  check('hosts/opencode/dist/app.html is a self-contained MCP App HTML under Rune 4 MiB cap', () =>
    verifyMcpAppHtmlArtifact('hosts/opencode/dist/app.html', MAX_RUNE_INLINE_HTML_BYTES),
  );
  check('hosts/opencode/dist/app.html inline script executes cleanly in iframe and Rune embed VMs', () => {
    verifyMcpAppHtmlExecutesInStrictVm('hosts/opencode/dist/app.html', 'iframe');
    verifyMcpAppHtmlExecutesInStrictVm('hosts/opencode/dist/app.html', 'embed');
  });
  check('OpenCode package exports target dist server/rpc and Rune Psychoscript gui/plugin.toml', () => {
    for (const entry of ['.', './server', './rpc']) {
      if (!pkg.exports?.[entry]?.startsWith('./dist/')) {
        throw new Error(`exports["${entry}"] does not resolve into dist/`);
      }
    }
    if (pkg.exports?.['./gui-experimental'] !== './gui/plugin.toml') {
      throw new Error(
        `exports["./gui-experimental"] must be "./gui/plugin.toml", got ${JSON.stringify(pkg.exports?.['./gui-experimental'])}`,
      );
    }
    if (!pkg.peerDependencies?.effect) {
      throw new Error('hosts/opencode/package.json should declare peerDependencies.effect');
    }
    if (pkg.dependencies?.['solid-js'] || pkg.devDependencies?.['solid-js']) {
      throw new Error('legacy solid-js dependency should be removed for Rune');
    }
  });
  check(
    'OpenCode official Host.resolve (@opencode/plugin >= 2.6.4) resolves server, rpc, and psychoscript GUI manifest',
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
      if (resolved.guiError) {
        throw new Error(`Host.resolve reported guiError: ${resolved.guiError}`);
      }
      if (!resolved.server || !resolved.server.endsWith('/dist/server.js')) {
        throw new Error(`expected server entrypoint, got ${JSON.stringify(resolved.server)}`);
      }
      if (!resolved.rpc || !resolved.rpc.endsWith('/dist/rpc.js')) {
        throw new Error(`expected rpc entrypoint, got ${JSON.stringify(resolved.rpc)}`);
      }
      if (
        !resolved.gui ||
        resolved.gui.format !== 'psychoscript' ||
        typeof resolved.gui.manifest !== 'string' ||
        !resolved.gui.manifest.endsWith('/gui/plugin.toml')
      ) {
        throw new Error(`expected psychoscript GUI manifest, got ${JSON.stringify(resolved.gui)}`);
      }
    },
  );
  check('hosts/opencode/gui/plugin.toml conforms to @opencode/plugin plugin.schema.json', () => {
    const schema = JSON.parse(
      readFileSync(
        resolve(ocDir, 'node_modules/@opencode/plugin/gui-experimental/plugin.schema.json'),
        'utf8',
      ),
    );
    const manifest = Bun.TOML.parse(readProjectFile('hosts/opencode/gui/plugin.toml'));
    const allowedProps = new Set(Object.keys(schema.properties ?? {}));
    for (const key of Object.keys(manifest)) {
      if (!allowedProps.has(key)) {
        throw new Error(`unexpected plugin.toml property: ${key}`);
      }
    }
    for (const req of schema.required ?? []) {
      if (typeof manifest[req] !== 'string' || manifest[req].length === 0) {
        throw new Error(`missing required plugin.toml property: ${req}`);
      }
    }
    for (const field of ['id', 'version', 'contract', 'entry']) {
      if (manifest[field] === undefined) continue;
      const pattern = schema.properties?.[field]?.pattern;
      if (pattern && !new RegExp(pattern).test(String(manifest[field]))) {
        throw new Error(`plugin.toml "${field}"=${JSON.stringify(manifest[field])} fails pattern ${pattern}`);
      }
    }
    const allowedCaps = new Set(schema.properties?.capabilities?.items?.enum ?? []);
    if (!Array.isArray(manifest.capabilities)) {
      throw new Error('plugin.toml must declare capabilities array');
    }
    for (const cap of manifest.capabilities) {
      if (!allowedCaps.has(cap)) {
        throw new Error(`unknown plugin.toml capability: ${JSON.stringify(cap)}`);
      }
    }
    for (const requiredCap of ['embeds', 'server-write']) {
      if (!manifest.capabilities.includes(requiredCap)) {
        throw new Error(`plugin.toml missing required capability: ${requiredCap}`);
      }
    }
    const entryFile = resolve(guiDir, manifest.entry ?? 'init.js');
    if (!existsSync(entryFile)) {
      throw new Error(`plugin.toml entry file not found: ${entryFile}`);
    }
  });
  check('hosts/opencode/gui/icons/breadboard.svg satisfies Rune icon contract', () => {
    const svg = readProjectFile('hosts/opencode/gui/icons/breadboard.svg');
    if (!svg.includes('<svg') || !svg.includes('viewBox="0 0 16 16"') || !svg.includes('currentColor')) {
      throw new Error('icons/breadboard.svg must be a 16x16 currentColor SVG document');
    }
    if (/\bid\s*=/.test(svg)) {
      throw new Error('icons/breadboard.svg must not contain id attributes');
    }
    if (/<(script|style|foreignObject)\b|\bon[a-z]+\s*=/i.test(svg)) {
      throw new Error('icons/breadboard.svg contains disallowed active SVG elements or handlers');
    }
  });
  check('hosts/opencode/dist/server.js keeps @opencode/plugin host modules external', () => {
    const serverSrc = readProjectFile('hosts/opencode/dist/server.js');
    if (!serverSrc.includes('@opencode/plugin')) {
      throw new Error('server.js should import host-provided @opencode/plugin externally');
    }
    if (!serverSrc.includes('@opencode/plugin/rpc')) {
      throw new Error('server.js should import host-provided @opencode/plugin/rpc externally');
    }
  });
  check('hosts/opencode/gui/*.js use CommonJS only and initialize cleanly in a Rune Psychoscript sandbox', () => {
    const initSrc = readProjectFile('hosts/opencode/gui/init.js');
    const bridgeSrc = readProjectFile('hosts/opencode/gui/bridge.js');

    for (const [name, src] of [
      ['hosts/opencode/gui/init.js', initSrc],
      ['hosts/opencode/gui/bridge.js', bridgeSrc],
    ]) {
      if (/^\s*(?:import\s+[\s\S]*?\s+from\s+|export\s+(?:default|const|function|class|\{))/m.test(src)) {
        throw new Error(`${name} must use CommonJS (require/module.exports), not ESM import/export`);
      }
    }

    const runCjs = (filename, source, customRequire, globals = {}) => {
      const moduleObj = { exports: {} };
      const sandbox = {
        module: moduleObj,
        exports: moduleObj.exports,
        require: customRequire,
        console,
        Map,
        Set,
        Promise,
        Object,
        Array,
        Error,
        Number,
        String,
        Boolean,
        RegExp,
        JSON,
        ...globals,
      };
      const ctx = vm.createContext(sandbox);
      vm.runInContext(source, ctx, { filename });
      return moduleObj.exports;
    };

    const bridgeExports = runCjs('hosts/opencode/gui/bridge.js', bridgeSrc, (spec) => {
      throw new Error(`Unexpected require("${spec}") inside bridge.js`);
    });

    const noopSignal = () => ({
      Connect: () => ({ Disconnect: () => {} }),
      Once: () => ({ Disconnect: () => {} }),
    });

    const uiProxy = {
      col: (props, children) => ({ kind: 'col', props, children }),
      row: (props, children) => ({ kind: 'row', props, children }),
      text: (content, props) => ({ kind: 'text', content, props }),
      icon: (name, props) => ({ kind: 'icon', name, props }),
      button: (props) => ({ kind: 'button', props }),
      loader: (props) => ({ kind: 'loader', props }),
      embed: (props) => ({ kind: 'embed', props }),
    };

    const initDef = runCjs(
      'hosts/opencode/gui/init.js',
      initSrc,
      (spec) => {
        if (spec === '@opencode/plugin') return { defineWindow: (setup) => ({ half: 'window', setup }) };
        if (spec === '@opencode/ui') return uiProxy;
        if (spec === './bridge.js') return bridgeExports;
        throw new Error(`Unexpected require("${spec}") inside init.js`);
      },
      {
        task: {
          spawn: () => ({}),
          defer: () => ({}),
          delay: () => ({}),
          wait: async () => 0,
          cancel: () => {},
        },
      },
    );

    if (!initDef || initDef.half !== 'window' || typeof initDef.setup !== 'function') {
      throw new Error('gui/init.js must export plugin.defineWindow(setup)');
    }

    const panels = [];
    const menus = [];
    const commands = [];
    const disposeListeners = [];
    const services = {
      Layout: {
        OpenPanel: () => {},
        TogglePanel: () => {},
        PanelState: () => 'closed',
      },
      Sessions: {
        Get: () => null,
        List: () => [],
        Routed: () => null,
        RoutedChanged: noopSignal(),
      },
      Server: {
        RpcAsync: async () => ({ ok: true, status: 200, json: { output: { html: '<!DOCTYPE html><div id="root"></div>' } }, text: '' }),
        RequestAsync: async () => ({ ok: true, status: 200, json: {}, text: '' }),
        EncodeUri: (s) => encodeURIComponent(s),
        Connected: noopSignal(),
      },
      Servers: { Current: () => 'local' },
      Theme: {
        IsDark: () => true,
        Resolve: () => '#112233ff',
        Font: () => 'monospace',
        Changed: noopSignal(),
      },
      System: { CopyText: () => {} },
      Workspace: { Relative: (p) => p, OpenFile: () => {} },
      Links: { Open: () => true },
      Embeds: {
        Available: () => true,
        CreateAsync: async () => 'embed-1',
        Close: () => {},
        State: () => ({ status: 'ready', url: 'about:srcdoc', title: 'Breadboard', loading: false, canGoBack: false, canGoForward: false }),
        PostMessage: () => true,
        Changed: noopSignal(),
        Message: noopSignal(),
      },
      Browser: {
        Available: () => true,
        Engine: () => ({ state: 'ready', downloads: true, policy: true }),
        Prepare: () => {},
        OpenAsync: async () => null,
        Changed: noopSignal(),
      },
    };

    initDef.setup({
      id: 'breadboard',
      GetService: (name) => {
        if (!services[name]) throw new Error(`Unknown service requested: ${name}`);
        return services[name];
      },
      CreateSignal: () => {
        let ver = 0;
        return {
          Fire: () => {
            ver += 1;
          },
          Version: () => ver,
        };
      },
      Disposing: {
        Connect: (fn) => {
          disposeListeners.push(fn);
          return { Disconnect: () => {} };
        },
      },
      AddPanel: (spec) => {
        panels.push(spec);
        return { Withdraw: () => {} };
      },
      AddMenuItem: (spec) => {
        menus.push(spec);
        return { Withdraw: () => {} };
      },
      AddCommand: (spec) => {
        commands.push(spec);
        return { Withdraw: () => {} };
      },
    });

    const panel = panels.find((p) => p.id === 'main');
    if (!panel || panel.pane !== 'side' || panel.icon !== 'breadboard' || panel.launcher !== false) {
      throw new Error('gui/init.js did not register side Panel("main") with icon "breadboard" and launcher: false');
    }
    const menu = menus.find((m) => m.menu === 'session.panel');
    if (!menu || menu.icon !== 'breadboard') {
      throw new Error('gui/init.js did not register session.panel MenuItem with icon "breadboard"');
    }
    const cmd = commands.find((c) => c.id === 'toggle');
    if (!cmd || cmd.slash?.name !== 'breadboard') {
      throw new Error('gui/init.js did not register /breadboard Command');
    }

    let memoUsed = false;
    const rendered = panel.render(
      {
        Memo: (_key, _ver, fn) => {
          memoUsed = true;
          return fn();
        },
        Handler: (fn) => fn,
      },
      { sessionId: 's1', directory: '/tmp/ws', active: true, placement: 'side', width: 480, height: 640 },
    );
    if (!rendered || typeof rendered !== 'object') {
      throw new Error('gui/init.js panel.render did not return a UI node');
    }
    if (memoUsed) {
      throw new Error(
        'gui/init.js must not wrap ui.embed inside view.Memo (causes Rune EmbedSurfaceGuard to evict active embeds on memo hits)',
      );
    }

    for (const fn of disposeListeners) fn();
  });
  check('OpenCode package "files" whitelist resolves all declared entries on disk', () => {
    assertPackageFilesExist('hosts/opencode', pkg);
  });
  check('OpenCode package is publishable (private is not true)', () => {
    if (pkg.private === true) {
      throw new Error('hosts/opencode/package.json must not set "private": true');
    }
  });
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

function verifyDemo() {
  const pkg = JSON.parse(readProjectFile('hosts/demo/package.json'));

  check('hosts/demo/package.json stays private (never published to npm)', () => {
    if (pkg.private !== true) {
      throw new Error('hosts/demo/package.json must set "private": true');
    }
  });
  check('hosts/demo/dist/index.html exists and references demo.js and snapshot.json', () => {
    assertNonEmpty('hosts/demo/dist/index.html', 256, 32 * 1024);
    const html = readProjectFile('hosts/demo/dist/index.html');
    if (!html.startsWith('<!DOCTYPE html>')) {
      throw new Error('hosts/demo/dist/index.html must start with <!DOCTYPE html>');
    }
    if (!html.includes('<div id="root"></div>')) {
      throw new Error('hosts/demo/dist/index.html is missing #root mount element');
    }
    if (!html.includes('src="./demo.js"') || !html.includes('href="./snapshot.json"')) {
      throw new Error('hosts/demo/dist/index.html must reference ./demo.js and ./snapshot.json');
    }
  });
  check('hosts/demo/dist/demo.js is a browser-clean non-empty bundle', () => {
    assertNonEmpty('hosts/demo/dist/demo.js', 16 * 1024, 4 * 1024 * 1024);
    const js = readProjectFile('hosts/demo/dist/demo.js');
    if (/\bfrom\s*["']node:/.test(js) || /\bimport\(["']node:/.test(js)) {
      throw new Error('hosts/demo/dist/demo.js must not contain node: imports');
    }
  });
  check('hosts/demo/dist/snapshot.json is a valid v1 demo snapshot', () => {
    assertNonEmpty('hosts/demo/dist/snapshot.json', 4096, 5 * 1024 * 1024);
    const snap = JSON.parse(readProjectFile('hosts/demo/dist/snapshot.json'));
    if (snap.version !== 1) throw new Error(`expected snapshot version 1, got ${snap.version}`);
    if (!snap.headCommit || typeof snap.headCommit !== 'string') {
      throw new Error('snapshot is missing headCommit');
    }
    if (!snap.graph || !Array.isArray(snap.graph.rails) || snap.graph.rails.length === 0) {
      throw new Error('snapshot graph has no rails');
    }
    if (!Array.isArray(snap.commits) || snap.commits.length < 2) {
      throw new Error('snapshot must include at least 2 commits for Diff range selection');
    }
    if (!snap.workingTreeDiff || !Array.isArray(snap.workingTreeDiff.entries) || snap.workingTreeDiff.entries.length === 0) {
      throw new Error('snapshot workingTreeDiff must include non-empty entries');
    }
    if (!snap.diffPairs || Object.keys(snap.diffPairs).length === 0) {
      throw new Error('snapshot diffPairs must not be empty');
    }
    if (!Array.isArray(snap.customSchemes) || snap.customSchemes.length === 0) {
      throw new Error('snapshot customSchemes must not be empty');
    }
  });
  check('hosts/demo/dist/preview-data.json is a valid v1 demo preview payload matching snapshot HEAD', () => {
    assertNonEmpty('hosts/demo/dist/preview-data.json', 4096, 8 * 1024 * 1024);
    const snap = JSON.parse(readProjectFile('hosts/demo/dist/snapshot.json'));
    const preview = JSON.parse(readProjectFile('hosts/demo/dist/preview-data.json'));
    if (preview.version !== 1) throw new Error(`expected preview-data version 1, got ${preview.version}`);
    if (preview.headCommit !== snap.headCommit) {
      throw new Error(`preview-data headCommit (${preview.headCommit}) does not match snapshot (${snap.headCommit})`);
    }
    if (!preview.blobs || Object.keys(preview.blobs).length === 0) {
      throw new Error('preview-data blobs must not be empty');
    }
    if (!preview.headFiles || Object.keys(preview.headFiles).length === 0) {
      throw new Error('preview-data headFiles must not be empty');
    }
    if (!preview.workingTree || typeof preview.workingTree.files !== 'object') {
      throw new Error('preview-data workingTree is missing');
    }
  });
  check('hosts/demo/dist/.nojekyll marker exists for GitHub Pages', () => {
    if (!existsSync(resolve(rootDir, 'hosts/demo/dist/.nojekyll'))) {
      throw new Error('missing hosts/demo/dist/.nojekyll');
    }
  });
}

async function verifyStandalone() {
  const pkg = JSON.parse(readProjectFile('hosts/standalone/package.json'));

  check('Standalone package is publishable (private is not true, access public)', () => {
    if (pkg.private === true) {
      throw new Error('hosts/standalone/package.json must not set "private": true');
    }
    if (pkg.publishConfig?.access !== 'public') {
      throw new Error('hosts/standalone/package.json must set publishConfig.access to "public"');
    }
    if (pkg.bin?.['codebase-breadboard'] !== './dist/cli.js') {
      throw new Error('hosts/standalone/package.json bin["codebase-breadboard"] must point to ./dist/cli.js');
    }
  });
  check('Standalone package declares zero runtime dependencies', () => {
    if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
      throw new Error(
        `expected zero runtime dependencies, got ${Object.keys(pkg.dependencies).join(', ')}`,
      );
    }
  });
  check('hosts/standalone/dist/cli.js exists with node shebang and runs --version without hanging on open stdin', () => {
    assertNonEmpty('hosts/standalone/dist/cli.js', 16 * 1024);
    const cliSrc = readProjectFile('hosts/standalone/dist/cli.js');
    if (!cliSrc.startsWith('#!/usr/bin/env node')) {
      throw new Error('hosts/standalone/dist/cli.js must start with #!/usr/bin/env node');
    }
    const res = Bun.spawnSync(
      [process.execPath, resolve(rootDir, 'hosts/standalone/dist/cli.js'), '--version'],
      { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', timeout: 5000 },
    );
    const out = res.stdout.toString().trim();
    if (res.exitCode !== 0 || out !== pkg.version) {
      throw new Error(
        `expected --version to exit 0 and print ${pkg.version}, got exit=${res.exitCode} out=${JSON.stringify(out)}`,
      );
    }
  });
  check('hosts/standalone/dist/app.js is a browser-clean non-empty bundle', () => {
    assertNonEmpty('hosts/standalone/dist/app.js', 16 * 1024, 4 * 1024 * 1024);
    const js = readProjectFile('hosts/standalone/dist/app.js');
    if (/\bfrom\s*["']node:/.test(js) || /\bimport\(["']node:/.test(js)) {
      throw new Error('hosts/standalone/dist/app.js must not contain node: imports');
    }
  });
  check('hosts/standalone/dist/app.html is a valid self-contained MCP App HTML bundle', () => {
    verifyMcpAppHtmlArtifact('hosts/standalone/dist/app.html', 4 * 1024 * 1024);
  });
  check('hosts/standalone/dist/index.html and manifest.json are valid standalone PWA artifacts', () => {
    assertNonEmpty('hosts/standalone/dist/index.html', 256, 32 * 1024);
    const html = readProjectFile('hosts/standalone/dist/index.html');
    if (!html.startsWith('<!DOCTYPE html>') || !html.includes('<div id="root"></div>') || !html.includes('src="./app.js"')) {
      throw new Error('hosts/standalone/dist/index.html is missing required standalone mount markup');
    }
    const manifest = JSON.parse(readProjectFile('hosts/standalone/dist/manifest.json'));
    if (manifest.display !== 'standalone' || !manifest.name) {
      throw new Error('hosts/standalone/dist/manifest.json must declare display: "standalone"');
    }
  });
  await checkAsync(
    'hosts/standalone/dist/cli.js mcp silently starts UI server, emits zero stdout noise, and exits cleanly on stdin EOF',
    async () => {
      const tmpDataDir = mkdtempSync(join(tmpdir(), 'bb-verify-mcp-'));
      try {
        const proc = Bun.spawn(
          [
            process.execPath,
            resolve(rootDir, 'hosts/standalone/dist/cli.js'),
            'mcp',
            '--port',
            '0',
            '--data-dir',
            tmpDataDir,
          ],
          { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
        );

        const lockFile = join(tmpDataDir, 'daemon.json');
        const deadline = Date.now() + 5000;
        while (!existsSync(lockFile) && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        if (!existsSync(lockFile)) {
          proc.kill();
          throw new Error('cli.js mcp did not write daemon.json within 5s');
        }
        const lock = JSON.parse(readFileSync(lockFile, 'utf8'));
        const health = await fetch(`http://${lock.host}:${lock.port}/api/health`);
        if (!health.ok) {
          proc.kill();
          throw new Error(`embedded UI health check returned HTTP ${health.status}`);
        }

        // Closing stdin must shut down the embedded HTTP server cleanly with zero zombie process
        proc.stdin.end();
        const exitCode = await Promise.race([
          proc.exited,
          new Promise((_, reject) =>
            setTimeout(() => {
              proc.kill();
              reject(new Error('cli.js mcp did not exit within 4s after stdin EOF'));
            }, 4000),
          ),
        ]);
        const stdoutText = await new Response(proc.stdout).text();
        if (exitCode !== 0) {
          const stderrText = await new Response(proc.stderr).text();
          throw new Error(`cli.js mcp exited with code ${exitCode}: ${stderrText}`);
        }
        if (stdoutText.length > 0) {
          throw new Error(`cli.js mcp polluted stdout before JSON-RPC: ${JSON.stringify(stdoutText)}`);
        }
        if (existsSync(lockFile)) {
          throw new Error('cli.js mcp left stale daemon.json after clean shutdown');
        }
      } finally {
        rmSync(tmpDataDir, { recursive: true, force: true });
      }
    },
  );
  check('Standalone package "files" whitelist resolves all declared entries on disk', () => {
    assertPackageFilesExist('hosts/standalone', pkg);
  });
}

for (const target of targets) {
  if (target === 'dsh') verifyDsh();
  else if (target === 'opencode') await verifyOpencode();
  else if (target === 'demo') verifyDemo();
  else if (target === 'standalone') await verifyStandalone();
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
