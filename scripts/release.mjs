#!/usr/bin/env bun
// Bump all synchronized Breadboard package & Rune manifest versions and run
// `bun run verify`, then print the exact git commit/tag/push commands that
// trigger automated GitHub Release + npm OIDC publishing.
//
// Usage:
//   bun run release 0.1.1
//   bun run release 0.1.1 --dry-run

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const positional = args.filter((a) => !a.startsWith('--'));

if (args.includes('--help') || args.includes('-h') || positional.length !== 1) {
  console.log('Usage: bun run release <semver> [--dry-run]');
  console.log('Example: bun run release 0.1.1');
  process.exit(positional.length === 1 ? 0 : 1);
}

const nextVersion = positional[0].replace(/^v/, '');
const semverRe = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
if (!semverRe.test(nextVersion)) {
  console.error(`Invalid semver version: ${JSON.stringify(positional[0])}`);
  process.exit(1);
}

const tag = `v${nextVersion}`;
const existingTag = spawnSync('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], {
  cwd: rootDir,
  encoding: 'utf8',
});
if (existingTag.status === 0) {
  console.error(`Git tag ${tag} already exists locally.`);
  process.exit(1);
}

const jsonFiles = [
  'package.json',
  'hosts/dsh/package.json',
  'hosts/opencode/package.json',
  'hosts/standalone/package.json',
];
const tomlFile = 'hosts/opencode/gui/plugin.toml';

const planned = [];

for (const rel of jsonFiles) {
  const full = resolve(rootDir, rel);
  const raw = readFileSync(full, 'utf8');
  const parsed = JSON.parse(raw);
  const updated = raw.replace(/"version"\s*:\s*"[^"]+"/, `"version": "${nextVersion}"`);
  if (JSON.parse(updated).version !== nextVersion) {
    throw new Error(`Failed to update version in ${rel}`);
  }
  planned.push({ rel, full, prev: parsed.version, content: updated });
}

{
  const full = resolve(rootDir, tomlFile);
  const raw = readFileSync(full, 'utf8');
  const prev = Bun.TOML.parse(raw).version;
  const updated = raw.replace(/^version\s*=\s*"[^"]+"/m, `version = "${nextVersion}"`);
  if (Bun.TOML.parse(updated).version !== nextVersion) {
    throw new Error(`Failed to update version in ${tomlFile}`);
  }
  planned.push({ rel: tomlFile, full, prev, content: updated });
}

for (const item of planned) {
  console.log(`${dryRun ? '[dry-run] ' : ''}${item.rel}: ${item.prev} -> ${nextVersion}`);
  if (!dryRun) {
    writeFileSync(item.full, item.content, 'utf8');
  }
}

if (dryRun) {
  console.log('\nDry run complete — no files were modified.');
  process.exit(0);
}

console.log('\nRunning `bun run verify`...');
const verify = spawnSync('bun', ['run', 'verify'], { cwd: rootDir, stdio: 'inherit' });
if (verify.status !== 0) {
  console.error('\n`bun run verify` failed. Fix errors before committing/tagging.');
  process.exit(verify.status ?? 1);
}

console.log(`
Version bumped to ${nextVersion} and verified! Next steps to publish (GitHub Release + npm OIDC):

  git diff
  git add package.json hosts/dsh/package.json hosts/opencode/package.json hosts/standalone/package.json hosts/opencode/gui/plugin.toml
  git commit -m "Release ${tag}"
  git tag -a ${tag} -m "${tag}"
  git push origin main ${tag}
`);
