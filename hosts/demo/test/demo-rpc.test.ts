import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildRefreshSchemePrompt,
  computeCustomSchemeStaleness,
  customLensId,
  emptyGraphUiState,
} from '@breadboard/core/shared';
import { DemoApp } from '../src/DemoApp.js';
import { resolveDemoDiffPreview, resolveDemoFilePreview } from '../src/demo-preview.js';
import {
  composeDiffPayloads,
  createDemoController,
  formatDemoRangeLabel,
} from '../src/demo-rpc.js';
import type { DemoDiffPayload, DemoPreviewData, DemoSnapshot } from '../src/snapshot-types.js';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function loadCommittedSnapshot(): DemoSnapshot {
  const path = resolve(import.meta.dir, '../data/snapshot.json');
  return JSON.parse(readFileSync(path, 'utf8')) as DemoSnapshot;
}

function loadCommittedPreviewData(): DemoPreviewData {
  const path = resolve(import.meta.dir, '../data/preview-data.json');
  return JSON.parse(readFileSync(path, 'utf8')) as DemoPreviewData;
}

describe('composeDiffPayloads', () => {
  test('combines base..HEAD and HEAD..WORKTREE accurately', () => {
    const baseToHead: DemoDiffPayload = {
      entries: [
        { path: 'src/a.ts', status: 'added' },
        { path: 'src/b.ts', status: 'added' },
        { path: 'src/c.ts', status: 'modified' },
        { path: 'src/d.ts', status: 'deleted' },
      ],
      hunks: {
        'src/c.ts': [{ oldStart: 10, oldCount: 1, newStart: 10, newCount: 2 }],
      },
    };
    const headToWorktree: DemoDiffPayload = {
      entries: [
        { path: 'src/a.ts', status: 'deleted' }, // added + deleted -> disappears
        { path: 'src/b.ts', status: 'modified' }, // added + modified -> stays added
        { path: 'src/c.ts', status: 'modified' }, // modified + modified -> merges hunks
        { path: 'src/d.ts', status: 'added' }, // deleted + added -> modified
        { path: 'src/e.ts', status: 'added' }, // brand new file -> added
      ],
      hunks: {
        'src/b.ts': [{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1 }],
        'src/c.ts': [{ oldStart: 30, oldCount: 2, newStart: 31, newCount: 3 }],
      },
    };

    const composed = composeDiffPayloads(baseToHead, headToWorktree);
    expect(composed.entries).toEqual([
      { path: 'src/b.ts', status: 'added' },
      { path: 'src/c.ts', status: 'modified' },
      { path: 'src/d.ts', status: 'modified' },
      { path: 'src/e.ts', status: 'added' },
    ]);
    expect(composed.hunks['src/b.ts']).toBeUndefined();
    expect(composed.hunks['src/c.ts']).toHaveLength(2);
  });
});

describe('formatDemoRangeLabel', () => {
  test('shortens full SHAs and formats working-tree vs commit ranges', () => {
    const shaA = '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const shaB = '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    expect(formatDemoRangeLabel('HEAD', null)).toBe('HEAD → working tree');
    expect(formatDemoRangeLabel('HEAD~1', 'HEAD')).toBe('HEAD~1..HEAD');
    expect(formatDemoRangeLabel(shaA, shaB)).toBe('1111111..2222222');
    expect(formatDemoRangeLabel(shaA, null)).toBe('1111111 → working tree');
  });
});

describe('createDemoController (committed snapshot)', () => {
  const snapshot = loadCommittedSnapshot();

  test('serves Map view, Git log, and Git recency cleanly', async () => {
    const ctrl = createDemoController(snapshot, { storage: createMemoryStorage(), refreshDelayMs: 0 });
    const mapRes = await ctrl.rpc.getWorkspaceState(snapshot.workspacePath, { graphKind: 'map' });

    expect(mapRes.status).toBe('ready');
    expect(mapRes.graphKind).toBe('map');
    expect(mapRes.isGitRepo).toBe(true);
    expect(mapRes.graph?.stats.fileCount).toBeGreaterThan(20);
    expect(mapRes.diff).toBeNull();

    const logRes = await ctrl.rpc.getGitLog(snapshot.workspacePath);
    expect(logRes.isGitRepo).toBe(true);
    expect(logRes.commits.length).toBeGreaterThanOrEqual(8);
    expect(logRes.commits[0]?.isHead).toBe(true);

    const recency = await ctrl.rpc.getGitRecency(snapshot.workspacePath);
    expect(recency.isGitRepo).toBe(true);
    expect(Object.keys(recency.lastModifiedByPath).length).toBeGreaterThan(10);
    expect(recency.dirtyPaths.length).toBeGreaterThan(0);

    ctrl.dispose();
  });

  test('serves Diff view for Working tree, Last commit, and Custom ranges (commit..commit and commit..worktree)', async () => {
    const ctrl = createDemoController(snapshot, { storage: createMemoryStorage(), refreshDelayMs: 0 });

    // 1. Working tree
    const wtRes = await ctrl.rpc.getWorkspaceState(snapshot.workspacePath, {
      graphKind: 'diff',
      diffBase: 'HEAD',
      diffTarget: null,
    });
    expect(wtRes.diff?.status).toBe('ready');
    expect(wtRes.diff?.mode).toBe('worktree');
    expect(wtRes.diff?.counts.added).toBeGreaterThan(0);
    expect(wtRes.diff?.counts.modified).toBeGreaterThan(0);
    expect(wtRes.diff?.counts.deleted).toBeGreaterThan(0);

    // 2. Last commit
    const lastRes = await ctrl.rpc.getWorkspaceState(snapshot.workspacePath, {
      graphKind: 'diff',
      diffBase: 'HEAD~1',
      diffTarget: 'HEAD',
    });
    expect(lastRes.diff?.status).toBe('ready');
    expect(lastRes.diff?.mode).toBe('range');
    expect(lastRes.diff?.baseCommit).toBe(snapshot.commits[1]!.sha);
    expect(lastRes.diff?.targetCommit).toBe(snapshot.commits[0]!.sha);

    // 3. Older commit -> newer commit (Custom range)
    const oldest = snapshot.commits[snapshot.commits.length - 1]!;
    const mid = snapshot.commits[Math.floor(snapshot.commits.length / 2)]!;
    const rangeRes = await ctrl.rpc.getWorkspaceState(snapshot.workspacePath, {
      graphKind: 'diff',
      diffBase: oldest.sha,
      diffTarget: mid.sha,
    });
    expect(rangeRes.diff?.status).toBe('ready');
    expect(rangeRes.diff?.baseCommit).toBe(oldest.sha);
    expect(rangeRes.diff?.targetCommit).toBe(mid.sha);
    expect(
      (rangeRes.diff?.counts.added ?? 0) +
        (rangeRes.diff?.counts.modified ?? 0) +
        (rangeRes.diff?.counts.deleted ?? 0),
    ).toBeGreaterThan(0);

    // 4. Older commit -> Working tree (Custom range composed)
    const toWtRes = await ctrl.rpc.getWorkspaceState(snapshot.workspacePath, {
      graphKind: 'diff',
      diffBase: oldest.sha,
      diffTarget: null,
    });
    expect(toWtRes.diff?.status).toBe('ready');
    expect(toWtRes.diff?.mode).toBe('worktree');
    expect(toWtRes.diff?.baseCommit).toBe(oldest.sha);
    expect(toWtRes.diff?.targetCommit).toBeNull();

    // 5. Unknown revision degrades cleanly
    const badRes = await ctrl.rpc.getWorkspaceState(snapshot.workspacePath, {
      graphKind: 'diff',
      diffBase: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
      diffTarget: 'HEAD',
    });
    expect(badRes.diff?.status).toBe('error');

    ctrl.dispose();
  });

  test('persists UI state to storage and resets cleanly', async () => {
    const storage = createMemoryStorage();
    const ctrl = createDemoController(snapshot, { storage, refreshDelayMs: 0 });

    const initial = await ctrl.rpc.getUiState(snapshot.workspacePath, 'standard');
    expect(initial.state).toEqual(emptyGraphUiState());

    await ctrl.rpc.saveUiState(snapshot.workspacePath, 'standard', {
      ...emptyGraphUiState(),
      hiddenRails: ['test'],
      railColumns: { packages: 2 },
    });

    // A second controller backed by the same storage restores persisted state
    const ctrl2 = createDemoController(snapshot, { storage, refreshDelayMs: 0 });
    const restored = await ctrl2.rpc.getUiState(snapshot.workspacePath, 'standard');
    expect(restored.state.hiddenRails).toEqual(['test']);
    expect(restored.state.railColumns).toEqual({ packages: 2 });

    ctrl2.resetAll();
    const afterReset = await ctrl2.rpc.getUiState(snapshot.workspacePath, 'standard');
    expect(afterReset.state).toEqual(emptyGraphUiState());

    ctrl.dispose();
    ctrl2.dispose();
  });

  test('supports custom scheme sync, deletion, and 1-click Refresh via sendPrompt', async () => {
    const ctrl = createDemoController(snapshot, { storage: createMemoryStorage(), refreshDelayMs: 0 });

    const initial = await ctrl.rpc.getCommunitySchemes(snapshot.workspacePath);
    expect(initial.changed).toBe(true);
    expect(initial.schemes?.length).toBeGreaterThanOrEqual(2);

    // Fast-path unchanged poll
    const same = await ctrl.rpc.getCommunitySchemes(snapshot.workspacePath, {
      sinceRevision: initial.revision,
    });
    expect(same.changed).toBe(false);

    // Find the stale scheme and trigger Refresh prompt
    const staleScheme = initial.schemes!.find(
      (scheme) => computeCustomSchemeStaleness(scheme, snapshot.graph, snapshot.headCommit).isStale,
    );
    expect(staleScheme).toBeDefined();

    const staleness = computeCustomSchemeStaleness(staleScheme!, snapshot.graph, snapshot.headCommit);
    const prompt = buildRefreshSchemePrompt(staleScheme!, staleness);
    const sent = await ctrl.sendPrompt(prompt);
    expect(sent.sent).toBe(true);

    const updated = await ctrl.rpc.getCommunitySchemes(snapshot.workspacePath, {
      sinceRevision: initial.revision,
    });
    expect(updated.changed).toBe(true);
    expect(updated.activatedLensId).toBe(customLensId(staleScheme!.id));
    expect(updated.activationRevision).toBeGreaterThan(initial.activationRevision);

    const refreshed = updated.schemes!.find((s) => s.id === staleScheme!.id)!;
    expect(computeCustomSchemeStaleness(refreshed, snapshot.graph, snapshot.headCommit).isStale).toBe(
      false,
    );

    // Delete & reset restores initial schemes
    const del = await ctrl.rpc.deleteCommunityScheme(snapshot.workspacePath, staleScheme!.id);
    expect(del.deleted).toBe(true);
    expect(del.schemes.some((s) => s.id === staleScheme!.id)).toBe(false);

    ctrl.resetAll();
    const restored = await ctrl.rpc.getCommunitySchemes(snapshot.workspacePath);
    expect(restored.schemes?.some((s) => s.id === staleScheme!.id)).toBe(true);

    ctrl.dispose();
  });

  test('builds pinned GitHub permalink URLs for Preview', () => {
    const ctrl = createDemoController(snapshot, { storage: null });
    expect(ctrl.openFileUrl('packages/ui/src/BreadboardApp.tsx')).toBe(
      `${snapshot.repoUrl}/blob/${snapshot.headCommit}/packages/ui/src/BreadboardApp.tsx`,
    );
    expect(ctrl.openFileUrl('packages/ui/src/BreadboardApp.tsx', 164)).toBe(
      `${snapshot.repoUrl}/blob/${snapshot.headCommit}/packages/ui/src/BreadboardApp.tsx#L164`,
    );
    ctrl.dispose();
  });

  test('resolves in-UI File and Diff previews from committed preview-data.json', () => {
    const previewData = loadCommittedPreviewData();
    expect(previewData.headCommit).toBe(snapshot.headCommit);

    // 1. Standard file preview at HEAD
    const filePrev = resolveDemoFilePreview(previewData, 'packages/ui/src/BreadboardApp.tsx');
    expect(filePrev).not.toBeNull();
    expect(filePrev?.language).toBe('typescript');
    expect(filePrev?.lineCount).toBeGreaterThan(50);

    // 2. Working tree: added, modified, deleted, unchanged
    const addedEntry = snapshot.workingTreeDiff.entries.find((e) => e.status === 'added')!;
    const addedDiff = resolveDemoDiffPreview(previewData, snapshot, addedEntry.path, 'HEAD', null);
    expect('diff' in addedDiff).toBe(true);
    if ('diff' in addedDiff) {
      expect(addedDiff.diff.status).toBe('added');
      expect(addedDiff.diff.additions).toBeGreaterThan(0);
      expect(addedDiff.diff.deletions).toBe(0);
    }

    const modEntry = snapshot.workingTreeDiff.entries.find((e) => e.status === 'modified')!;
    const modDiff = resolveDemoDiffPreview(previewData, snapshot, modEntry.path, 'HEAD', null);
    expect('diff' in modDiff).toBe(true);
    if ('diff' in modDiff) {
      expect(modDiff.diff.status).toBe('modified');
      expect(modDiff.diff.additions).toBeGreaterThan(0);
      expect(modDiff.diff.deletions).toBeGreaterThan(0);
      expect(modDiff.diff.hunks.length).toBeGreaterThan(0);
    }

    const delEntry = snapshot.workingTreeDiff.entries.find((e) => e.status === 'deleted')!;
    const delDiff = resolveDemoDiffPreview(previewData, snapshot, delEntry.path, 'HEAD', null);
    expect('diff' in delDiff).toBe(true);
    if ('diff' in delDiff) {
      expect(delDiff.diff.status).toBe('deleted');
      expect(delDiff.diff.deletions).toBeGreaterThan(0);
      expect(delDiff.diff.additions).toBe(0);
    }
    expect(
      resolveDemoFilePreview(previewData, delEntry.path, { preferWorkingTree: true }),
    ).toBeNull();

    // 3. Real commit-to-commit diff (`HEAD~1..HEAD`)
    const lastKey = `${snapshot.commits[1]!.sha}..${snapshot.commits[0]!.sha}`;
    const lastEntry = snapshot.diffPairs[lastKey]?.entries.find(
      (e) => e.status === 'modified' && Boolean(previewData.headFiles[e.path]),
    );
    expect(lastEntry).toBeDefined();
    if (lastEntry) {
      const realDiff = resolveDemoDiffPreview(previewData, snapshot, lastEntry.path, 'HEAD~1', 'HEAD');
      expect('diff' in realDiff).toBe(true);
      if ('diff' in realDiff) {
        expect(realDiff.diff.status).toBe('modified');
        expect(realDiff.diff.hunks.length).toBeGreaterThan(0);
        expect(realDiff.diff.rangeLabel).toBe('HEAD~1..HEAD');
      }
    }

    // 4. Unknown revision returns a clean error
    const bad = resolveDemoDiffPreview(
      previewData,
      snapshot,
      'packages/ui/src/BreadboardApp.tsx',
      'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
      'HEAD',
    );
    expect('error' in bad).toBe(true);
  });

  test('renders <DemoApp /> cleanly with the committed snapshot', () => {
    const html = renderToStaticMarkup(
      React.createElement(DemoApp, {
        initialSnapshot: snapshot,
        initialPreviewData: loadCommittedPreviewData(),
      }),
    );
    expect(html).toContain('Codebase Breadboard');
    expect(html).toContain('Live Demo');
    expect(html).not.toContain('bbd-logo-badge');
    expect(html).not.toContain('bbd-repo-link');
    expect(html).toContain('bbd-stage');
    expect(html).toContain('bbd-frame');
    expect(html).toContain('bbp-board-slot');
    expect(html).toContain('bb-root');
  });
});
