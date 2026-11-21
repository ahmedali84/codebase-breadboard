#!/usr/bin/env bun
// Post-build assertions for dist/.
//
// A bundler can "succeed" while emitting an empty or unwrapped artifact, and
// dist/ is not committed, so nothing else would catch it. Run by `bun run
// verify` (also used by the pre-commit hook and CI).
//
// The plugin identity must also agree everywhere it is declared: the package
// name, the shared constant, the bundle-patch row, and the client module-loader
// id. DSH resolves the browser half through the row name, so a silent drift here
// makes the plugin load without its UI.

import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

function readProjectFile(relativePath) {
  return readFileSync(resolve(rootDir, relativePath), 'utf8');
}

const pkg = JSON.parse(readProjectFile('package.json'));
const clientSource = () => readProjectFile('dist/client.js');

function check(name, assertion) {
  try {
    assertion();
    console.log(`ok   ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}: ${error.message}`);
    failures.push(name);
  }
}

function assertNonEmpty(relativePath, minBytes) {
  const path = resolve(rootDir, relativePath);
  const { size } = statSync(path); // throws if missing
  if (size < minBytes) {
    throw new Error(`expected at least ${minBytes} bytes, got ${size}`);
  }
}

check('dist/index.js is a non-empty host bundle', () => assertNonEmpty('dist/index.js', 1024));
check('dist/client.js is a non-empty client bundle', () => assertNonEmpty('dist/client.js', 1024));
check('client bundle is wrapped for the DSH module loader', () => {
  if (!clientSource().includes('__ModuleLoader__')) {
    throw new Error('missing __ModuleLoader__ wrapper');
  }
});
check('package exports point at dist artifacts', () => {
  for (const entry of ['.', './client']) {
    if (!pkg.exports?.[entry]?.startsWith('./dist/')) {
      throw new Error(`exports["${entry}"] does not resolve into dist/`);
    }
  }
});

check('package name follows the dsh- convention', () => {
  if (!/^(?:@[^/]+\/)?dsh-[a-z0-9][a-z0-9-]*$/.test(pkg.name ?? '')) {
    throw new Error(`expected a dsh-* package name, got ${JSON.stringify(pkg.name)}`);
  }
});

check('shared identity constant matches the package name', () => {
  const types = readProjectFile('src/shared/types.ts');
  const match = types.match(/BREADBOARD_PACKAGE_NAME\s*=\s*'([^']+)'/);
  if (!match) throw new Error('BREADBOARD_PACKAGE_NAME is not declared');
  if (match[1] !== pkg.name) {
    throw new Error(`constant is ${JSON.stringify(match[1])}, package is ${JSON.stringify(pkg.name)}`);
  }
  const host = readProjectFile('src/host/index.ts');
  if (!/export const name = BREADBOARD_PACKAGE_NAME\b/.test(host)) {
    throw new Error('host plugin name is not derived from BREADBOARD_PACKAGE_NAME');
  }
});

check('bundle patch uses the package name as row id and row name', () => {
  const patch = readProjectFile('cordis.patch.yml');
  if (!patch.includes(`id: ${pkg.name}`)) {
    throw new Error(`patch has no row with id: ${pkg.name}`);
  }
  if (!patch.includes(`name: '${pkg.name}'`)) {
    throw new Error(`patch has no row with name: '${pkg.name}'`);
  }
});

check('client module-loader id matches the package name', () => {
  const wrapperId = `id: ${JSON.stringify(pkg.name)}`;
  if (!clientSource().includes(wrapperId)) {
    throw new Error(`client wrapper does not register ${wrapperId}`);
  }
});

check('built artifacts carry no scratch scope', () => {
  for (const relativePath of ['dist/index.js', 'dist/client.js']) {
    if (readProjectFile(relativePath).includes('@local/')) {
      throw new Error(`${relativePath} still references @local/`);
    }
  }
});

check('locale metadata is present', () => {
  const locale = JSON.parse(readProjectFile('locale/en.json'));
  if (!locale?.meta?.title || !locale?.meta?.description) {
    throw new Error('locale/en.json is missing meta.title or meta.description');
  }
});

if (failures.length > 0) {
  console.error(`\n${failures.length} artifact check(s) failed.`);
  process.exit(1);
}

console.log('\nAll artifact checks passed.');
