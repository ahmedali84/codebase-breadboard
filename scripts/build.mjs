import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = resolve(rootDir, 'dist');
mkdirSync(distDir, { recursive: true });

// The package name is the single source of truth for the plugin identity:
// it is also the Cordis row name (cordis.patch.yml), the host plugin name,
// and the client module-loader id. Reading it here keeps the wrapper from
// drifting when the package is renamed.
const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf-8'));
if (typeof pkg.name !== 'string' || pkg.name.length === 0) {
  console.error('package.json must declare a non-empty "name"');
  process.exit(1);
}
const pluginId = pkg.name;

// 1. Host bundle (Node ESM, zero runtime external dependencies)
const hostBuild = await Bun.build({
  entrypoints: [resolve(rootDir, 'src/host/index.ts')],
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

// 2. Client bundle (DSH __ModuleLoader__ format, using host-injected React)
const clientBuild = await Bun.build({
  entrypoints: [resolve(rootDir, 'src/client/index.tsx')],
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
const { unlinkSync } = await import('node:fs');
unlinkSync(rawClientPath);

console.log('Built dist/index.js and dist/client.js');
