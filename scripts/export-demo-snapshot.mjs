#!/usr/bin/env bun
// Export a self-contained static snapshot (`hosts/demo/data/snapshot.json`)
// from the current repository's committed `HEAD` using BreadboardService (CBM)
// and Git history.
//
// Uses a temporary detached git worktree so uncommitted local changes never
// leak into the published demo and every GitHub Preview permalink (`blob/<sha>#L<n>`)
// points at exact committed lines.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  BreadboardService,
  computeGitDiff,
  computeGitDiffHunks,
  computeGitRecency,
  listGitCommits,
} from '@breadboard/core';
import { buildUnifiedDiffFromTexts } from '@breadboard/ui/preview';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputPath = resolve(rootDir, 'hosts/demo/data/snapshot.json');
const previewOutputPath = resolve(rootDir, 'hosts/demo/data/preview-data.json');

const REPO_NAME = 'codebase-breadboard';
const REPO_URL = 'https://github.com/ahmedali84/codebase-breadboard';
const WORKSPACE_LABEL = 'ahmedali84/codebase-breadboard';
const COMMIT_WINDOW = 16;
const MAX_PREVIEW_BLOB_BYTES = 256 * 1024;
const SKIP_PREVIEW_PATHS = new Set(['bun.lock', 'package-lock.json', 'yarn.lock']);

const DELETED_LEGACY_BRIDGE_STUB = `// Legacy pre-Rune OpenCode bridge (removed during migration to Rune ui.embed)
export interface LegacyBridgeMessage {
  readonly kind: 'rpc' | 'open-file' | 'theme';
  readonly requestId: string;
  readonly payload?: unknown;
}

/**
 * Older inline iframe bridge superseded by hosts/opencode/gui/bridge.js.
 */
export function createLegacyBridge(postMessage: (msg: LegacyBridgeMessage) => void) {
  let seq = 0;
  return {
    send(kind: LegacyBridgeMessage['kind'], payload?: unknown) {
      seq += 1;
      postMessage({ kind, requestId: \`legacy-\${seq}\`, payload });
    },
  };
}
`;

function collectPins(graph) {
  const pins = [];
  for (const rail of graph.rails) {
    for (const section of rail.sections) {
      for (const pin of section.pins) pins.push(pin);
    }
  }
  return pins;
}

function shouldIncludePreviewPath(filePath) {
  if (!filePath || SKIP_PREVIEW_PATHS.has(filePath)) return false;
  if (filePath.startsWith('hosts/demo/data/')) return false;
  return true;
}

function readGitBlobText(repoDir, blobSha) {
  const buf = execFileSync('git', ['cat-file', 'blob', blobSha], {
    cwd: repoDir,
    maxBuffer: MAX_PREVIEW_BLOB_BYTES + 1024,
  });
  if (buf.byteLength > MAX_PREVIEW_BLOB_BYTES) return null;
  const sniffLen = Math.min(buf.byteLength, 8192);
  for (let i = 0; i < sniffLen; i += 1) {
    if (buf[i] === 0) return null;
  }
  return buf.toString('utf8');
}

function listTreeBlobs(repoDir, commitSha) {
  const out = execFileSync('git', ['ls-tree', '-r', commitSha], {
    cwd: repoDir,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  const map = new Map();
  for (const line of out.split('\n')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const meta = line.slice(0, tab).split(/\s+/);
    const filePath = line.slice(tab + 1);
    const blobSha = meta[2];
    if (blobSha && filePath) map.set(filePath, blobSha);
  }
  return map;
}

function synthesizeModifiedWorkingTreeText(headText, symbols) {
  const trailingNewline = headText.endsWith('\n');
  const lines = headText.replace(/\r\n/g, '\n').split('\n');
  if (trailingNewline && lines[lines.length - 1] === '') lines.pop();

  const spanned = symbols
    .filter(
      (sym) =>
        typeof sym.startLine === 'number' &&
        typeof sym.endLine === 'number' &&
        sym.startLine >= 1 &&
        sym.endLine >= sym.startLine &&
        sym.endLine <= lines.length,
    )
    .sort((a, b) => a.startLine - b.startLine);

  const chosen = spanned.slice(0, 2);
  const edited = [...lines];

  // Edit bottom-to-top so earlier symbol line numbers stay exact
  for (let idx = chosen.length - 1; idx >= 0; idx -= 1) {
    const sym = chosen[idx];
    const mid = Math.floor((sym.startLine + sym.endLine) / 2);
    let targetIdx = Math.max(sym.startLine - 1, Math.min(sym.endLine - 1, mid - 1));
    // Prefer a non-empty line inside the symbol span
    while (targetIdx < sym.endLine - 1 && !edited[targetIdx]?.trim()) {
      targetIdx += 1;
    }
    const original = edited[targetIdx] ?? '';
    const indent = /^\s*/.exec(original)?.[0] ?? '';
    const symLabel = sym.label || sym.name || 'symbol';
    const note = `${indent}// Demo working-tree edit inside ${symLabel}`;
    if (idx === chosen.length - 1) {
      // Bottom symbol: add a realistic 2-line refinement so both - and + show cleanly
      edited.splice(targetIdx, 1, note, original.replace(/\s+$/, '') + ' /* refined */');
    } else {
      // Earlier symbol: in-place single-line refinement so subsequent line numbers never drift
      edited[targetIdx] = `${original.replace(/\s+$/, '')} // updated in demo working tree`;
    }
  }

  return edited.join('\n') + (trailingNewline ? '\n' : '');
}

function buildSimulatedWorkingTreeDiff(graph, worktreeDir) {
  const pins = collectPins(graph);
  const byPath = new Map(pins.map((pin) => [pin.filePath, pin]));

  const pickFirstExisting = (candidates, exclude = new Set()) => {
    for (const candidate of candidates) {
      const pin = byPath.get(candidate);
      if (pin && !exclude.has(pin.filePath)) return pin;
    }
    return null;
  };

  const used = new Set();
  const entries = [];
  const hunks = {};
  const workingTreeFiles = {};
  const addedPaths = [];
  const deletedBaseFiles = {};

  // 1. One added code file (renders green with all symbols added)
  const addedPin =
    pickFirstExisting(
      [
        'packages/ui/src/BreadboardGlyph.tsx',
        'packages/ui/src/clipboard.ts',
        'packages/ui/src/menu.ts',
      ],
      used,
    ) ?? pins.find((p) => p.symbolCount > 0 && p.symbolCount <= 5);
  if (addedPin) {
    used.add(addedPin.filePath);
    entries.push({ path: addedPin.filePath, status: 'added' });
    addedPaths.push(addedPin.filePath);
  }

  // 2. Four modified code files across core, ui, and hosts with real text edits & aligned hunks
  const preferredModified = [
    ['packages/ui/src/BreadboardApp.tsx', 'packages/ui/src/canvas/RailCanvas.tsx'],
    ['packages/ui/src/canvas/WireLayer.tsx', 'packages/ui/src/canvas/PinRow.tsx'],
    ['packages/core/src/lenses.ts', 'packages/core/src/leiden.ts'],
    ['hosts/opencode/src/server.ts', 'hosts/dsh/src/host.ts'],
  ];

  const modifiedPins = [];
  for (const group of preferredModified) {
    const found = pickFirstExisting(group, used);
    if (found) {
      used.add(found.filePath);
      modifiedPins.push(found);
    }
  }
  if (modifiedPins.length < 3) {
    const fallback = [...pins]
      .filter((p) => !used.has(p.filePath) && p.symbols.length >= 3)
      .sort((a, b) => b.totalDegree - a.totalDegree);
    for (const pin of fallback) {
      if (modifiedPins.length >= 4) break;
      used.add(pin.filePath);
      modifiedPins.push(pin);
    }
  }

  for (const pin of modifiedPins) {
    entries.push({ path: pin.filePath, status: 'modified' });

    const headText = readFileSync(resolve(worktreeDir, pin.filePath), 'utf8');
    const modifiedText = synthesizeModifiedWorkingTreeText(headText, pin.symbols);
    workingTreeFiles[pin.filePath] = modifiedText;

    const computed = buildUnifiedDiffFromTexts(headText, modifiedText, { contextLines: 0 });
    const fileHunks = computed.hunks.map((hunk) => ({
      oldStart: hunk.oldStart,
      oldCount: hunk.oldCount,
      newStart: hunk.newStart,
      newCount: hunk.newCount,
    }));
    if (fileHunks.length > 0) {
      hunks[pin.filePath] = fileHunks;
    }
  }

  // 3. One deleted file path so visitors see the hollow dashed-red deleted pin and can Diff-Preview it
  const deletedPath = 'hosts/opencode/src/legacy-bridge.ts';
  if (!byPath.has(deletedPath)) {
    entries.push({ path: deletedPath, status: 'deleted' });
    workingTreeFiles[deletedPath] = null;
    deletedBaseFiles[deletedPath] = DELETED_LEGACY_BRIDGE_STUB;
  }

  entries.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }));

  return {
    diff: { entries, hunks },
    workingTree: {
      files: workingTreeFiles,
      addedPaths,
      deletedBaseFiles,
    },
  };
}

function buildCustomSchemes(graph, headCommit, commits) {
  const pins = collectPins(graph);
  const allFiles = pins.map((pin) => pin.filePath).sort((a, b) => a.localeCompare(b));
  const nowIso = graph.builtAt;
  const olderCommit = commits[1]?.sha ?? commits[0]?.sha ?? headCommit;
  const olderIso = new Date(Math.max(0, Date.parse(nowIso) - 3 * 3600 * 1000)).toISOString();

  // Scheme 1: Architecture Layers (fresh, 100% covered)
  const archAssignments = {};
  for (const filePath of allFiles) {
    if (filePath.startsWith('packages/core/')) archAssignments[filePath] = 'core';
    else if (filePath.startsWith('packages/ui/')) archAssignments[filePath] = 'ui';
    else if (filePath.startsWith('packages/mcp-app/')) archAssignments[filePath] = 'mcp';
    else if (filePath.startsWith('hosts/')) archAssignments[filePath] = 'hosts';
    else archAssignments[filePath] = 'tooling';
  }

  const architectureLayers = {
    id: 'architecture-layers',
    name: 'Architecture Layers',
    prompt:
      'Group this monorepo into five architectural layers: Core Engine (CBM, SQLite, lenses, Git diff), Canvas UI (React rails/pins/wires), MCP App Bridge, Harness Adapters (DSH & OpenCode), and Scripts & Tests.',
    description: 'Layered view separating core graph engine, canvas UI, MCP App bridge, host adapters, and tooling.',
    communities: [
      {
        key: 'core',
        label: 'Core Engine',
        color: '#3b82f6',
        description: 'CBM runner, SQLite projection, Leiden/lenses, Git diff, and BreadboardService',
      },
      {
        key: 'ui',
        label: 'Canvas UI',
        color: '#10b981',
        description: 'Host-agnostic React breadboard canvas, wires, focus mode, search, and legend',
      },
      {
        key: 'mcp',
        label: 'MCP App Bridge',
        color: '#a855f7',
        description: 'SEP-1865 MCP Apps server, chunking transport, and browser entry',
      },
      {
        key: 'hosts',
        label: 'Harness Adapters',
        color: '#f59e0b',
        description: 'DeepSeek Harness (DSH) and OpenCode Desktop (Rune) plugin adapters',
      },
      {
        key: 'tooling',
        label: 'Scripts & Tests',
        color: '#ec4899',
        description: 'Build scripts, bundle verification, release automation, and integration tests',
      },
    ],
    assignments: archAssignments,
    fallbackCommunity: null,
    sourceCommit: headCommit,
    sourceIndexedAt: nowIso,
    sourceFiles: allFiles,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  // Scheme 2: Harness Boundaries (intentionally stale on initial load -> 1-click Refresh updates live)
  const boundaryCommunities = [
    {
      key: 'shared',
      label: 'Shared Core & UI',
      color: '#06b6d4',
      description: 'Harness-agnostic engine, canvas UI, and MCP bridge packages',
    },
    {
      key: 'dsh',
      label: 'DeepSeek Harness',
      color: '#2563eb',
      description: 'Native Cordis/React DSH sidebar plugin',
    },
    {
      key: 'opencode',
      label: 'OpenCode Desktop',
      color: '#8b5cf6',
      description: 'OpenCode Rune Psychoscript GUI and server RPC plugin',
    },
    {
      key: 'ops',
      label: 'Build & Tests',
      color: '#64748b',
      description: 'Monorepo build, verify, release, and test suites',
    },
  ];

  const classifyBoundary = (filePath) => {
    if (filePath.startsWith('packages/')) return 'shared';
    if (filePath.startsWith('hosts/dsh/')) return 'dsh';
    if (filePath.startsWith('hosts/opencode/')) return 'opencode';
    return 'ops';
  };

  const fullBoundaryAssignments = {};
  for (const filePath of allFiles) {
    fullBoundaryAssignments[filePath] = classifyBoundary(filePath);
  }

  // Omit up to 3 recently touched scripts so `computeCustomSchemeStaleness`
  // detects genuine drift ("3 new files · new commits") and visitors can test
  // the 1-click Refresh flow.
  const omittedForStaleDemo = new Set(
    [
      'scripts/smoke-npm.mjs',
      'scripts/release.mjs',
      'scripts/verify-dist.mjs',
    ].filter((p) => allFiles.includes(p)),
  );
  if (omittedForStaleDemo.size === 0 && allFiles.length > 2) {
    omittedForStaleDemo.add(allFiles[allFiles.length - 1]);
    omittedForStaleDemo.add(allFiles[allFiles.length - 2]);
  }

  const staleBoundaryFiles = allFiles.filter((p) => !omittedForStaleDemo.has(p));
  const staleBoundaryAssignments = {};
  for (const filePath of staleBoundaryFiles) {
    staleBoundaryAssignments[filePath] = classifyBoundary(filePath);
  }

  const boundaryPrompt =
    'Classify this workspace by platform boundary: Shared Core & UI, DeepSeek Harness (DSH), OpenCode Desktop (Rune), and Build & Tests.';

  const harnessBoundariesInitial = {
    id: 'harness-boundaries',
    name: 'Harness Boundaries',
    prompt: boundaryPrompt,
    description: 'Platform ownership view separating shared packages from DSH and OpenCode host code.',
    communities: boundaryCommunities,
    assignments: staleBoundaryAssignments,
    fallbackCommunity: null,
    sourceCommit: olderCommit,
    sourceIndexedAt: olderIso,
    sourceFiles: staleBoundaryFiles,
    createdAt: olderIso,
    updatedAt: olderIso,
  };

  const harnessBoundariesRefreshed = {
    ...harnessBoundariesInitial,
    assignments: fullBoundaryAssignments,
    sourceCommit: headCommit,
    sourceIndexedAt: nowIso,
    sourceFiles: allFiles,
    updatedAt: nowIso,
  };

  return [
    { initial: architectureLayers },
    { initial: harnessBoundariesInitial, refreshed: harnessBoundariesRefreshed },
  ];
}

function compactHunk(hunk) {
  const out = {
    oldStart: hunk.oldStart,
    oldCount: hunk.oldCount,
    newStart: hunk.newStart,
    newCount: hunk.newCount,
  };
  if (hunk.removedLines && hunk.removedLines.length > 0 && hunk.oldCount > 0 && hunk.newCount > 0) {
    // Only needed by `classifySymbolDiff` when checking merged-hunk identifier mentions
    out.removedLines = hunk.removedLines.slice(0, 40);
  }
  return out;
}

async function main() {
  const worktreeBase = mkdtempSync(resolve(tmpdir(), 'breadboard-demo-wt-'));
  const worktreeDir = resolve(worktreeBase, 'repo');
  const dataRoot = mkdtempSync(resolve(tmpdir(), 'breadboard-demo-data-'));

  let service = null;
  try {
    console.log(`Checking out clean detached worktree at HEAD into ${worktreeDir}...`);
    execFileSync('git', ['worktree', 'add', '--detach', worktreeDir, 'HEAD'], {
      cwd: rootDir,
      stdio: 'pipe',
    });

    service = new BreadboardService({ dataRoot });
    console.log('Indexing clean HEAD via codebase-memory-mcp (CBM)...');
    const state = await service.getWorkspaceState({
      workspacePath: worktreeDir,
      autoIndex: true,
      wait: true,
      graphKind: 'map',
    });

    if (state.status !== 'ready' || !state.graph) {
      throw new Error(
        `CBM indexing failed (status=${state.status}): ${state.error ?? 'no graph produced'}`,
      );
    }

    const headCommit = state.headCommit;
    if (!headCommit) {
      throw new Error('Expected HEAD commit SHA from git worktree');
    }

    console.log(
      `Indexed ${state.graph.stats.fileCount} files, ${state.graph.stats.symbolCount} symbols, ${state.graph.stats.edgeCount} edges at ${headCommit.slice(0, 7)}.`,
    );

    const [gitLog, rawRecency] = await Promise.all([
      listGitCommits(worktreeDir, { limit: COMMIT_WINDOW }),
      computeGitRecency(worktreeDir),
    ]);

    if (!gitLog.isGitRepo || gitLog.commits.length < 2) {
      throw new Error(`Expected at least 2 commits in git log, found ${gitLog.commits.length}`);
    }

    const commits = gitLog.commits;
    const codeFileSet = new Set(collectPins(state.graph).map((pin) => pin.filePath));

    console.log(`Computing diff pairs across ${commits.length} commits...`);
    const diffPairs = {};
    let pairCount = 0;

    for (let baseIdx = 1; baseIdx < commits.length; baseIdx += 1) {
      const baseSha = commits[baseIdx].sha;
      for (let targetIdx = 0; targetIdx < baseIdx; targetIdx += 1) {
        const targetSha = commits[targetIdx].sha;
        const diff = await computeGitDiff(worktreeDir, { base: baseSha, target: targetSha });
        if (diff.status !== 'ready') continue;

        const modifiedCodePaths = diff.entries
          .filter((entry) => entry.status === 'modified' && codeFileSet.has(entry.path))
          .map((entry) => entry.path);

        const hunksObj = {};
        if (modifiedCodePaths.length > 0) {
          const hunkMap = await computeGitDiffHunks(
            worktreeDir,
            baseSha,
            targetSha,
            modifiedCodePaths,
          );
          for (const [filePath, fileHunks] of hunkMap) {
            if (fileHunks.length > 0) {
              hunksObj[filePath] = fileHunks.map(compactHunk);
            }
          }
        }

        diffPairs[`${baseSha}..${targetSha}`] = {
          entries: diff.entries,
          hunks: hunksObj,
        };
        pairCount += 1;
      }
    }

    const simulated = buildSimulatedWorkingTreeDiff(state.graph, worktreeDir);
    const workingTreeDiff = simulated.diff;
    const simulatedDirtyPaths = workingTreeDiff.entries
      .filter((entry) => (entry.status === 'added' || entry.status === 'modified') && codeFileSet.has(entry.path))
      .map((entry) => entry.path)
      .sort((a, b) => a.localeCompare(b));

    // Build lazy-loaded static preview payload (`preview-data.json`) with deduplicated
    // Git blobs for all graph files plus every text file touched across the commit window.
    const changedHistoryPaths = new Set();
    for (const pair of Object.values(diffPairs)) {
      for (const entry of pair.entries) {
        if (shouldIncludePreviewPath(entry.path)) changedHistoryPaths.add(entry.path);
      }
    }
    const previewTrackedPaths = new Set();
    for (const filePath of codeFileSet) {
      if (shouldIncludePreviewPath(filePath)) previewTrackedPaths.add(filePath);
    }
    for (const filePath of changedHistoryPaths) {
      previewTrackedPaths.add(filePath);
    }

    const blobs = {};
    const skippedBlobs = new Set();
    const ensureBlobLoaded = (blobSha) => {
      if (!blobSha) return false;
      if (Object.prototype.hasOwnProperty.call(blobs, blobSha)) return true;
      if (skippedBlobs.has(blobSha)) return false;
      const text = readGitBlobText(worktreeDir, blobSha);
      if (text === null) {
        skippedBlobs.add(blobSha);
        return false;
      }
      blobs[blobSha] = text;
      return true;
    };

    const headTree = listTreeBlobs(worktreeDir, headCommit);
    const headFiles = {};
    for (const filePath of [...previewTrackedPaths].sort()) {
      const blobSha = headTree.get(filePath);
      if (blobSha && ensureBlobLoaded(blobSha)) {
        headFiles[filePath] = blobSha;
      }
    }

    const commitFiles = {};
    for (const commit of commits) {
      const tree = commit.sha === headCommit ? headTree : listTreeBlobs(worktreeDir, commit.sha);
      const overrides = {};
      for (const filePath of [...changedHistoryPaths].sort()) {
        const blobSha = tree.get(filePath) ?? null;
        const headSha = headFiles[filePath] ?? null;
        if (blobSha === headSha) continue;
        if (blobSha === null) {
          overrides[filePath] = null;
        } else if (ensureBlobLoaded(blobSha)) {
          overrides[filePath] = blobSha;
        }
      }
      if (Object.keys(overrides).length > 0) {
        commitFiles[commit.sha] = overrides;
      }
    }

    const previewData = {
      version: 1,
      headCommit,
      blobs,
      headFiles,
      commitFiles,
      workingTree: simulated.workingTree,
    };

    // Keep gitRecency entries scoped to indexed files for a clean, small snapshot
    const scopedLastModified = {};
    for (const filePath of codeFileSet) {
      const ts = rawRecency.lastModifiedByPath[filePath];
      if (typeof ts === 'number') scopedLastModified[filePath] = ts;
    }

    const gitRecency = {
      workspacePath: WORKSPACE_LABEL,
      isGitRepo: true,
      headCommit,
      fetchedAt: rawRecency.fetchedAt,
      lastModifiedByPath: scopedLastModified,
      dirtyPaths: simulatedDirtyPaths,
      truncated: false,
      error: null,
    };

    const customSchemes = buildCustomSchemes(state.graph, headCommit, commits);

    const snapshot = {
      version: 1,
      repoName: REPO_NAME,
      repoUrl: REPO_URL,
      workspacePath: WORKSPACE_LABEL,
      headCommit,
      generatedAt: new Date().toISOString(),
      graph: state.graph,
      commits,
      gitRecency,
      workingTreeDiff,
      diffPairs,
      customSchemes,
    };

    mkdirSync(dirname(outputPath), { recursive: true });
    const serialized = JSON.stringify(snapshot);
    writeFileSync(outputPath, `${serialized}\n`, 'utf8');

    const rawBytes = Buffer.byteLength(serialized, 'utf8');
    const gzBytes = gzipSync(serialized).byteLength;
    console.log(
      `Wrote ${outputPath} (${pairCount} diff pairs, ${(rawBytes / 1024).toFixed(1)} KiB raw, ${(gzBytes / 1024).toFixed(1)} KiB gzip).`,
    );

    const previewSerialized = JSON.stringify(previewData);
    writeFileSync(previewOutputPath, `${previewSerialized}\n`, 'utf8');
    const previewRawBytes = Buffer.byteLength(previewSerialized, 'utf8');
    const previewGzBytes = gzipSync(previewSerialized).byteLength;
    console.log(
      `Wrote ${previewOutputPath} (${Object.keys(blobs).length} unique blobs, ${Object.keys(headFiles).length} files, ${(previewRawBytes / 1024).toFixed(1)} KiB raw, ${(previewGzBytes / 1024).toFixed(1)} KiB gzip).`,
    );
  } finally {
    service?.dispose();
    try {
      execFileSync('git', ['worktree', 'remove', '--force', worktreeDir], {
        cwd: rootDir,
        stdio: 'pipe',
      });
    } catch {
      // ignore if worktree creation failed
    }
    rmSync(worktreeBase, { recursive: true, force: true });
    rmSync(dataRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
