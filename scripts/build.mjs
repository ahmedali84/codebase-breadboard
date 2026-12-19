import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rawTargets = process.argv.slice(2);
const targets =
  rawTargets.length > 0 ? new Set(rawTargets) : new Set(['dsh', 'opencode']);

let cachedMcpAppHtml = null;

async function buildMcpAppHtml() {
  if (cachedMcpAppHtml !== null) return cachedMcpAppHtml;

  const mcpAppDir = resolve(rootDir, 'packages/mcp-app');
  const tmpDistDir = resolve(mcpAppDir, 'dist');
  mkdirSync(tmpDistDir, { recursive: true });

  // Single-file browser UI bundle (bundles React + Breadboard UI + @modelcontextprotocol/ext-apps).
  // Build as minified ESM and wrap in an IIFE rather than `format: 'iife'`: Bun 1.3.x
  // omits the `__require` helper declaration in `target: 'browser', format: 'iife'` when
  // bundling pre-bundled dependencies (such as `@modelcontextprotocol/ext-apps`) that carry
  // a `typeof require` shim, causing `ReferenceError: __require is not defined` at startup.
  const uiBuild = await Bun.build({
    entrypoints: [resolve(mcpAppDir, 'src/app-entry.tsx')],
    outdir: tmpDistDir,
    naming: 'app.bundle.js',
    target: 'browser',
    format: 'esm',
    minify: true,
    sourcemap: 'none',
    define: {
      'process.env.NODE_ENV': '"production"',
    },
  });

  if (!uiBuild.success) {
    for (const log of uiBuild.logs) console.error(log);
    process.exit(1);
  }

  const bundleJsPath = resolve(tmpDistDir, 'app.bundle.js');
  const rawBundleJs = readFileSync(bundleJsPath, 'utf-8');
  unlinkSync(bundleJsPath);
  const bundleJs = `(() => {\n${rawBundleJs}\n})();`;

  const { wrapMcpAppHtml } = await import(resolve(mcpAppDir, 'src/html-shell.ts'));
  cachedMcpAppHtml = wrapMcpAppHtml(bundleJs);
  return cachedMcpAppHtml;
}

async function buildDsh() {
  const dshDir = resolve(rootDir, 'hosts/dsh');
  const distDir = resolve(dshDir, 'dist');
  mkdirSync(distDir, { recursive: true });

  // The package name is the single source of truth for the DSH plugin identity:
  // it is also the Cordis row name (cordis.patch.yml), the host plugin name,
  // and the client module-loader id.
  const pkg = JSON.parse(readFileSync(resolve(dshDir, 'package.json'), 'utf-8'));
  if (typeof pkg.name !== 'string' || pkg.name.length === 0) {
    console.error('hosts/dsh/package.json must declare a non-empty "name"');
    process.exit(1);
  }
  const pluginId = pkg.name;

  // 1. DSH Host bundle (Node ESM, zero runtime external dependencies)
  const hostBuild = await Bun.build({
    entrypoints: [resolve(dshDir, 'src/host.ts')],
    outdir: distDir,
    naming: 'index.js',
    target: 'node',
    format: 'esm',
    sourcemap: 'none',
  });

  if (!hostBuild.success) {
    for (const log of hostBuild.logs) console.error(log);
    process.exit(1);
  }

  // 2. DSH Client bundle (DSH __ModuleLoader__ format, using host-injected React)
  const clientBuild = await Bun.build({
    entrypoints: [resolve(dshDir, 'src/client.tsx')],
    outdir: distDir,
    naming: 'client.raw.js',
    target: 'browser',
    format: 'cjs',
    external: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
    sourcemap: 'none',
  });

  if (!clientBuild.success) {
    for (const log of clientBuild.logs) console.error(log);
    process.exit(1);
  }

  const rawClientPath = resolve(distDir, 'client.raw.js');
  const rawClient = readFileSync(rawClientPath, 'utf-8');
  const wrappedClient = `window.__ModuleLoader__.load({
  id: ${JSON.stringify(pluginId)},
  factory(require) {
    var module = { exports: {} };
    var exports = module.exports;
${rawClient}
    return module.exports;
  },
});
`;

  writeFileSync(resolve(distDir, 'client.js'), wrappedClient, 'utf-8');
  unlinkSync(rawClientPath);
  console.log('Built hosts/dsh/dist/index.js and hosts/dsh/dist/client.js');
}

async function buildOpencode() {
  const ocDir = resolve(rootDir, 'hosts/opencode');
  const distDir = resolve(ocDir, 'dist');
  mkdirSync(distDir, { recursive: true });

  // 1. Shared single-file MCP App HTML served by the OpenCode server plugin via RPC
  //    and rendered inside Rune's isolated `ui.embed` surface.
  const html = await buildMcpAppHtml();
  writeFileSync(resolve(distDir, 'app.html'), html, 'utf-8');

  // 2. OpenCode RPC contract (keeps host-provided @opencode/plugin/rpc & effect external)
  const serverExternals = [
    '@opencode/plugin',
    '@opencode/plugin/*',
    '@opencode/schema/*',
    'effect',
    'effect/*',
  ];

  const rpcBuild = await Bun.build({
    entrypoints: [resolve(ocDir, 'src/rpc.ts')],
    outdir: distDir,
    naming: 'rpc.js',
    target: 'node',
    format: 'esm',
    external: serverExternals,
    sourcemap: 'none',
  });

  if (!rpcBuild.success) {
    for (const log of rpcBuild.logs) console.error(log);
    process.exit(1);
  }

  // 3. OpenCode server plugin (bundles @breadboard/core + @breadboard/mcp-app/chunking;
  //    keeps host-provided @opencode/plugin & effect external)
  const serverBuild = await Bun.build({
    entrypoints: [resolve(ocDir, 'src/server.ts')],
    outdir: distDir,
    naming: 'server.js',
    target: 'node',
    format: 'esm',
    external: serverExternals,
    sourcemap: 'none',
  });

  if (!serverBuild.success) {
    for (const log of serverBuild.logs) console.error(log);
    process.exit(1);
  }

  console.log(
    'Built hosts/opencode/dist/app.html, rpc.js, and server.js (Rune Psychoscript GUI lives in hosts/opencode/gui/)',
  );
}

for (const target of targets) {
  if (target === 'dsh') {
    await buildDsh();
  } else if (target === 'opencode') {
    await buildOpencode();
  } else {
    console.error(`Unknown build target: ${target}`);
    process.exit(1);
  }
}
