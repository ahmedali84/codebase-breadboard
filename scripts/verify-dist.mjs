#!/usr/bin/env bun
// Post-build assertions for dist/.
//
// A bundler can "succeed" while emitting an empty or unwrapped artifact, and
// dist/ is not committed, so nothing else would catch it. Run by `bun run
// verify` (also used by the pre-commit hook and CI).

import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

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

const clientSource = () => readFileSync(resolve(rootDir, 'dist/client.js'), 'utf8');

check('dist/index.js is a non-empty host bundle', () => assertNonEmpty('dist/index.js', 1024));
check('dist/client.js is a non-empty client bundle', () => assertNonEmpty('dist/client.js', 1024));
check('client bundle is wrapped for the DSH module loader', () => {
  if (!clientSource().includes('__ModuleLoader__')) {
    throw new Error('missing __ModuleLoader__ wrapper');
  }
});
check('package exports point at dist artifacts', () => {
  const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8'));
  for (const entry of ['.', './client']) {
    if (!pkg.exports?.[entry]?.startsWith('./dist/')) {
      throw new Error(`exports["${entry}"] does not resolve into dist/`);
    }
  }
});

if (failures.length > 0) {
  console.error(`\n${failures.length} artifact check(s) failed.`);
  process.exit(1);
}

console.log('\nAll artifact checks passed.');
