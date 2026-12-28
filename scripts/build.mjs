import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rawTargets = process.argv.slice(2);
const targets =
  rawTargets.length > 0 ? new Set(rawTargets) : new Set(['dsh', 'opencode', 'demo', 'standalone']);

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

const DEMO_FAVICON_SVG = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">` +
    `<rect width="24" height="24" rx="5" fill="#0f141c"/>` +
    `<line x1="6" y1="4" x2="6" y2="20" stroke="#94a3b8" stroke-opacity="0.45" stroke-width="1.5" stroke-linecap="round"/>` +
    `<line x1="12" y1="4" x2="12" y2="20" stroke="#94a3b8" stroke-opacity="0.45" stroke-width="1.5" stroke-linecap="round"/>` +
    `<line x1="18" y1="4" x2="18" y2="20" stroke="#94a3b8" stroke-opacity="0.45" stroke-width="1.5" stroke-linecap="round"/>` +
    `<path d="M 7.5 7 C 9.5 7, 9.5 12, 10.5 12" stroke="#38bdf8" stroke-width="1.7" stroke-linecap="round"/>` +
    `<path d="M 13.5 12 C 15.5 12, 15.5 17, 16.5 17" stroke="#f59e0b" stroke-width="1.7" stroke-linecap="round"/>` +
    `<rect x="4.5" y="5.5" width="3" height="3" rx="0.8" fill="#e2e8f0"/>` +
    `<rect x="4.5" y="15.5" width="3" height="3" rx="0.8" fill="#e2e8f0" fill-opacity="0.5"/>` +
    `<rect x="10.5" y="10.5" width="3" height="3" rx="0.8" fill="#e2e8f0"/>` +
    `<rect x="16.5" y="5.5" width="3" height="3" rx="0.8" fill="#e2e8f0" fill-opacity="0.5"/>` +
    `<rect x="16.5" y="15.5" width="3" height="3" rx="0.8" fill="#e2e8f0"/>` +
    `</svg>`,
);

function buildDemoIndexHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Codebase Breadboard — Interactive Live Demo</title>
  <meta name="description" content="Explore Codebase Breadboard right in your browser: deterministic vertical rails, on-demand jumper wires, symbol-level links, Focus mode, Communities, Git Diff overlay, and fuzzy graph search." />
  <meta property="og:title" content="Codebase Breadboard — Interactive Live Demo" />
  <meta property="og:description" content="Deterministic vertical codebase map with on-demand jumper wires, symbol links, Leiden/custom communities, and Git diff overlay." />
  <meta property="og:type" content="website" />
  <meta property="og:image" content="https://github.com/ahmedali84/codebase-breadboard/blob/media/hero-map.webp?raw=true" />
  <meta name="twitter:card" content="summary_large_image" />
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${DEMO_FAVICON_SVG}" />
  <link rel="preload" href="./snapshot.json" as="fetch" crossorigin />
  <script>
    (function () {
      try {
        var saved = localStorage.getItem('bb-demo-theme:v1');
        var theme = saved === 'light' || saved === 'dark'
          ? saved
          : (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
        document.documentElement.setAttribute('data-theme', theme);
      } catch (e) {
        document.documentElement.setAttribute('data-theme', 'dark');
      }
    })();
  </script>
</head>
<body>
  <div id="root"></div>
  <script type="module" src="./demo.js"></script>
</body>
</html>
`;
}

async function buildDemo() {
  const demoDir = resolve(rootDir, 'hosts/demo');
  const distDir = resolve(demoDir, 'dist');
  const snapshotSrc = resolve(demoDir, 'data/snapshot.json');
  const previewSrc = resolve(demoDir, 'data/preview-data.json');
  if (!existsSync(snapshotSrc) || !existsSync(previewSrc)) {
    console.error(
      `Missing ${!existsSync(snapshotSrc) ? snapshotSrc : previewSrc}. Run \`bun run demo:snapshot\` to generate the demo snapshot and preview data.`,
    );
    process.exit(1);
  }
  mkdirSync(distDir, { recursive: true });

  const demoBuild = await Bun.build({
    entrypoints: [resolve(demoDir, 'src/main.tsx')],
    outdir: distDir,
    naming: 'demo.js',
    target: 'browser',
    format: 'esm',
    minify: true,
    sourcemap: 'none',
    define: {
      'process.env.NODE_ENV': '"production"',
    },
  });

  if (!demoBuild.success) {
    for (const log of demoBuild.logs) console.error(log);
    process.exit(1);
  }

  copyFileSync(snapshotSrc, resolve(distDir, 'snapshot.json'));
  copyFileSync(previewSrc, resolve(distDir, 'preview-data.json'));
  writeFileSync(resolve(distDir, 'index.html'), buildDemoIndexHtml(), 'utf-8');
  writeFileSync(resolve(distDir, '.nojekyll'), '', 'utf-8');

  console.log('Built hosts/demo/dist/index.html, demo.js, snapshot.json, and preview-data.json');
}

function buildStandaloneIndexHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Codebase Breadboard</title>
  <meta name="description" content="Standalone Codebase Breadboard codebase visualizer and MCP server powered by codebase-memory-mcp (CBM)." />
  <meta name="theme-color" content="#0f172a" />
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${DEMO_FAVICON_SVG}" />
  <link rel="manifest" href="./manifest.json" />
  <script>
    (function () {
      try {
        var saved = localStorage.getItem('bb-standalone-theme:v1');
        var theme = saved === 'light' || saved === 'dark'
          ? saved
          : (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
        document.documentElement.setAttribute('data-theme', theme);
      } catch (e) {
        document.documentElement.setAttribute('data-theme', 'dark');
      }
    })();
  </script>
</head>
<body>
  <div id="root"></div>
  <script type="module" src="./app.js"></script>
</body>
</html>
`;
}

function buildStandaloneManifestJson() {
  return `${JSON.stringify(
    {
      name: 'Codebase Breadboard',
      short_name: 'Breadboard',
      description: 'Interactive vertical breadboard codebase visualizer powered by codebase-memory-mcp (CBM).',
      start_url: '/',
      display: 'standalone',
      background_color: '#0f141c',
      theme_color: '#0f172a',
      icons: [
        {
          src: `data:image/svg+xml,${DEMO_FAVICON_SVG}`,
          sizes: 'any',
          type: 'image/svg+xml',
          purpose: 'any maskable',
        },
      ],
    },
    null,
    2,
  )}\n`;
}

async function buildStandalone() {
  const saDir = resolve(rootDir, 'hosts/standalone');
  const distDir = resolve(saDir, 'dist');
  mkdirSync(distDir, { recursive: true });

  // 1. Standalone CLI + HTTP/SSE + Streamable HTTP & Stdio MCP server (Node >= 22.5 & Bun)
  const cliBuild = await Bun.build({
    entrypoints: [resolve(saDir, 'src/cli.ts')],
    outdir: distDir,
    naming: 'cli.js',
    target: 'node',
    format: 'esm',
    sourcemap: 'none',
    define: {
      'globalThis.__BREADBOARD_EMBEDDED_MCP_SERVER__': 'true',
    },
  });

  if (!cliBuild.success) {
    for (const log of cliBuild.logs) console.error(log);
    process.exit(1);
  }

  const cliOutPath = resolve(distDir, 'cli.js');
  const cliRaw = readFileSync(cliOutPath, 'utf-8');
  if (!cliRaw.startsWith('#!')) {
    writeFileSync(cliOutPath, `#!/usr/bin/env node\n${cliRaw}`, 'utf-8');
  }
  try {
    chmodSync(cliOutPath, 0o755);
  } catch {
    // ignore on platforms without POSIX chmod
  }

  // 2. Standalone Web / PWA browser bundle
  const webBuild = await Bun.build({
    entrypoints: [resolve(saDir, 'src/web/main.tsx')],
    outdir: distDir,
    naming: 'app.js',
    target: 'browser',
    format: 'esm',
    minify: true,
    sourcemap: 'none',
    define: {
      'process.env.NODE_ENV': '"production"',
    },
  });

  if (!webBuild.success) {
    for (const log of webBuild.logs) console.error(log);
    process.exit(1);
  }

  // 3. Shared MCP App HTML (served via `ui://breadboard/app.html` for MCP Apps-capable hosts)
  const appHtml = await buildMcpAppHtml();
  writeFileSync(resolve(distDir, 'app.html'), appHtml, 'utf-8');

  // 4. Standalone HTML & PWA manifest
  writeFileSync(resolve(distDir, 'index.html'), buildStandaloneIndexHtml(), 'utf-8');
  writeFileSync(resolve(distDir, 'manifest.json'), buildStandaloneManifestJson(), 'utf-8');

  console.log('Built hosts/standalone/dist/cli.js, app.js, app.html, index.html, and manifest.json');
}

for (const target of targets) {
  if (target === 'dsh') {
    await buildDsh();
  } else if (target === 'opencode') {
    await buildOpencode();
  } else if (target === 'demo') {
    await buildDemo();
  } else if (target === 'standalone') {
    await buildStandalone();
  } else {
    console.error(`Unknown build target: ${target}`);
    process.exit(1);
  }
}
