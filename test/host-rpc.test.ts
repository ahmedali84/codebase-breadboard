import { afterEach, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseGitRecencyLogZ } from '@breadboard/core';
import { BREADBOARD_API_PATH } from '../hosts/dsh/src/constants.js';
import { apply } from '../hosts/dsh/src/host.js';

interface RegisteredRoute {
  readonly path: string;
  readonly fetch: (request: Request) => Promise<Response>;
}

interface RegisteredTool {
  readonly name: string;
  readonly execute: (args: any, exec: any) => Promise<any>;
}

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function makeWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'breadboard-rpc-'));
  temporaryDirectories.push(root);
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
  return root;
}

function registerHost(): {
  readonly route: RegisteredRoute;
  readonly tools: ReadonlyMap<string, RegisteredTool>;
} {
  const routes: RegisteredRoute[] = [];
  const tools = new Map<string, RegisteredTool>();
  const ctx: any = {
    effect: (fn: () => unknown) => fn(),
    connection: {
      fetch: {
        register: (route: RegisteredRoute) => {
          routes.push(route);
        },
      },
    },
    inject: (services: readonly string[], callback: (subCtx: any) => void) => {
      if (services.includes('tools')) {
        callback({
          effect: (fn: () => unknown) => fn(),
          get: () => undefined,
          tools: {
            register: (tool: RegisteredTool) => {
              tools.set(tool.name, tool);
              return () => tools.delete(tool.name);
            },
          },
        });
      }
    },
  };
  apply(ctx);
  const route = routes.find((entry) => entry.path === BREADBOARD_API_PATH);
  if (!route) throw new Error('breadboard route was not registered');
  return { route, tools };
}

function registerRoute(): RegisteredRoute {
  return registerHost().route;
}

function post(route: RegisteredRoute, body: unknown): Promise<Response> {
  return route.fetch(
    new Request(`http://localhost${BREADBOARD_API_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
}

describe('breadboard RPC route', () => {
  test('rejects invalid JSON with 400', async () => {
    const route = registerRoute();
    const response = await post(route, '{not json');
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ ok: false, error: { code: 'bad_request' } });
  });

  test('rejects an unknown endpoint with 404', async () => {
    const route = registerRoute();
    const response = await post(route, { endpoint: 'nope', payload: {} });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });

  test('validates diff graph options', async () => {
    const route = registerRoute();
    const root = makeWorkspace();

    const badKind = await post(route, {
      endpoint: 'getWorkspaceState',
      payload: { workspacePath: root, graphKind: 'tree', autoIndex: false },
    });
    expect(badKind.status).toBe(400);
    expect(await badKind.json()).toMatchObject({
      ok: false,
      error: { code: 'invalid_graph_kind' },
    });

    const badBase = await post(route, {
      endpoint: 'getWorkspaceState',
      payload: { workspacePath: root, graphKind: 'diff', diffBase: 7, autoIndex: false },
    });
    expect(badBase.status).toBe(400);
    expect(await badBase.json()).toMatchObject({
      ok: false,
      error: { code: 'invalid_diff_range' },
    });

    const badTarget = await post(route, {
      endpoint: 'refresh',
      payload: { workspacePath: root, graphKind: 'diff', diffTarget: {}, wait: false },
    });
    expect(badTarget.status).toBe(400);
    expect(await badTarget.json()).toMatchObject({
      ok: false,
      error: { code: 'invalid_diff_range' },
    });
  });

  test('validates graph UI state requests', async () => {
    const route = registerRoute();
    const root = makeWorkspace();

    const badGraphId = await post(route, {
      endpoint: 'saveUiState',
      payload: { workspacePath: root, graphId: '__proto__', state: {} },
    });
    expect(badGraphId.status).toBe(400);
    expect(await badGraphId.json()).toMatchObject({
      ok: false,
      error: { code: 'invalid_graph_id' },
    });

    const badState = await post(route, {
      endpoint: 'saveUiState',
      payload: { workspacePath: root, graphId: 'standard', state: 'nope' },
    });
    expect(badState.status).toBe(400);
    expect(await badState.json()).toMatchObject({ ok: false, error: { code: 'invalid_state' } });
  });

  test('round-trips graph UI state through the RPC route', async () => {
    const route = registerRoute();
    const root = makeWorkspace();
    const profile = mkdtempSync(join(tmpdir(), 'breadboard-profile-'));
    temporaryDirectories.push(profile);
    const previousProfile = process.env.DSH_PROFILE_DIR;
    process.env.DSH_PROFILE_DIR = profile;
    try {
      const initial = await post(route, {
        endpoint: 'getUiState',
        payload: { workspacePath: root, graphId: 'standard' },
      });
      expect(initial.status).toBe(200);
      expect(await initial.json()).toMatchObject({
        ok: true,
        value: {
          graphId: 'standard',
          state: {
            railOrder: [],
            pinOrder: {},
            nodeStates: {},
            railColumns: {},
            hiddenRails: [],
            foldedSections: {},
          },
        },
      });

      const state = {
        railOrder: ['src', '(root)'],
        pinOrder: { src: ['src/a.ts'] },
        nodeStates: { 'src/a.ts': 'expanded' },
        railColumns: { src: 2 },
        hiddenRails: ['(root)'],
        foldedSections: { src: ['client'] },
      };
      const saved = await post(route, {
        endpoint: 'saveUiState',
        payload: { workspacePath: root, graphId: 'standard', state },
      });
      expect(saved.status).toBe(200);
      expect(await saved.json()).toMatchObject({ ok: true, value: { graphId: 'standard', state } });

      const loaded = await post(route, {
        endpoint: 'getUiState',
        payload: { workspacePath: root, graphId: 'standard' },
      });
      expect(await loaded.json()).toMatchObject({ ok: true, value: { state } });
    } finally {
      if (previousProfile === undefined) delete process.env.DSH_PROFILE_DIR;
      else process.env.DSH_PROFILE_DIR = previousProfile;
    }
  });

  test('validates and serves getGitLog requests', async () => {
    const route = registerRoute();
    const root = makeWorkspace();

    const missing = await post(route, {
      endpoint: 'getGitLog',
      payload: { workspacePath: join(root, 'does-not-exist') },
    });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({
      ok: false,
      error: { code: 'invalid_workspace' },
    });

    const badLimit = await post(route, {
      endpoint: 'getGitLog',
      payload: { workspacePath: root, limit: 0 },
    });
    expect(badLimit.status).toBe(400);
    expect(await badLimit.json()).toMatchObject({
      ok: false,
      error: { code: 'invalid_limit' },
    });

    const nonGit = await post(route, {
      endpoint: 'getGitLog',
      payload: { workspacePath: root },
    });
    expect(nonGit.status).toBe(200);
    expect(await nonGit.json()).toMatchObject({
      ok: true,
      value: { isGitRepo: false, headCommit: null, commits: [], truncated: false, error: null },
    });

    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['config', 'user.email', 'breadboard@example.com'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'Breadboard Test'], { cwd: root });
    execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: root });
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['commit', '-q', '-m', 'First commit'], { cwd: root });
    writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 2;\n');
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['commit', '-q', '-m', 'Second commit'], { cwd: root });

    const gitLog = await post(route, {
      endpoint: 'getGitLog',
      payload: { workspacePath: root, limit: 1 },
    });
    expect(gitLog.status).toBe(200);
    expect(await gitLog.json()).toMatchObject({
      ok: true,
      value: {
        isGitRepo: true,
        truncated: true,
        error: null,
        commits: [{ subject: 'Second commit', isHead: true }],
      },
    });
  });

  test('validates and serves getGitRecency requests', async () => {
    const route = registerRoute();
    const root = makeWorkspace();

    const badLimit = await post(route, {
      endpoint: 'getGitRecency',
      payload: { workspacePath: root, limit: -1 },
    });
    expect(badLimit.status).toBe(400);
    expect(await badLimit.json()).toMatchObject({
      ok: false,
      error: { code: 'invalid_limit' },
    });

    const nonGit = await post(route, {
      endpoint: 'getGitRecency',
      payload: { workspacePath: root },
    });
    expect(nonGit.status).toBe(200);
    expect(await nonGit.json()).toMatchObject({
      ok: true,
      value: {
        isGitRepo: false,
        headCommit: null,
        lastModifiedByPath: {},
        dirtyPaths: [],
        truncated: false,
        error: null,
      },
    });

    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['config', 'user.email', 'breadboard@example.com'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'Breadboard Test'], { cwd: root });
    execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: root });

    writeFileSync(join(root, 'src', 'old.ts'), 'export const old = 1;\n');
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['commit', '-q', '-m', 'Initial commit'], {
      cwd: root,
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: '1700000000 +0000',
        GIT_COMMITTER_DATE: '1700000000 +0000',
      },
    });

    writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 2;\n');
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['commit', '-q', '-m', 'Update a'], {
      cwd: root,
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: '1700500000 +0000',
        GIT_COMMITTER_DATE: '1700500000 +0000',
      },
    });

    // Add one dirty tracked file and one untracked file in the working tree.
    writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 3;\n');
    writeFileSync(join(root, 'src', 'untracked.ts'), 'export const u = 1;\n');

    const res = await post(route, {
      endpoint: 'getGitRecency',
      payload: { workspacePath: root },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      value: {
        isGitRepo: boolean;
        lastModifiedByPath: Record<string, number>;
        dirtyPaths: string[];
        truncated: boolean;
        error: string | null;
      };
    };
    expect(body.ok).toBe(true);
    expect(body.value.isGitRepo).toBe(true);
    expect(body.value.error).toBeNull();
    expect(body.value.truncated).toBe(false);
    expect(body.value.lastModifiedByPath['src/old.ts']).toBe(1700000000);
    expect(body.value.lastModifiedByPath['src/a.ts']).toBe(1700500000);
    expect(body.value.dirtyPaths).toEqual(['src/a.ts', 'src/untracked.ts']);

    // Verify commit scan truncation cap.
    const capped = await post(route, {
      endpoint: 'getGitRecency',
      payload: { workspacePath: root, limit: 1 },
    });
    const cappedBody = (await capped.json()) as { ok: boolean; value: { truncated: boolean } };
    expect(cappedBody.ok).toBe(true);
    expect(cappedBody.value.truncated).toBe(true);
  });

  test('parseGitRecencyLogZ handles leading newlines, empty commits, and newest timestamps', () => {
    const sample = [
      '\x1e1700500000',
      '\nsrc/new file.ts',
      'src/shared.ts',
      '\x1e1700200000', // empty commit with no paths
      '\n\x1e1700000000',
      '\nsrc/shared.ts',
      'src/old.ts',
    ].join('\0');

    const parsed = parseGitRecencyLogZ(sample, 10);
    expect(parsed.truncated).toBe(false);
    expect(parsed.lastModifiedByPath).toEqual({
      'src/new file.ts': 1700500000,
      'src/shared.ts': 1700500000,
      'src/old.ts': 1700000000,
    });
  });

  test('manages custom community schemes via Agent Tools and live-sync RPC', async () => {
    const { route, tools } = registerHost();
    expect(tools.has('breadboard_index')).toBe(true);
    expect(tools.has('breadboard_graph_summary')).toBe(true);
    expect(tools.has('breadboard_save_community_scheme')).toBe(true);
    expect(tools.has('breadboard_manage_community_schemes')).toBe(true);

    const root = makeWorkspace();
    const profile = mkdtempSync(join(tmpdir(), 'breadboard-profile-'));
    temporaryDirectories.push(profile);
    const previousProfile = process.env.DSH_PROFILE_DIR;
    const previousCbmBin = process.env.CBM_BIN;
    process.env.DSH_PROFILE_DIR = profile;
    // Avoid spawning external CBM in this pure host-RPC / tool lifecycle test.
    process.env.CBM_BIN = join(root, 'missing-cbm-binary');

    try {
      // Invalid revision & schemeId validation
      const badRev = await post(route, {
        endpoint: 'getCommunitySchemes',
        payload: { workspacePath: root, sinceRevision: -1 },
      });
      expect(badRev.status).toBe(400);
      expect(await badRev.json()).toMatchObject({
        ok: false,
        error: { code: 'invalid_revision' },
      });

      const badDelete = await post(route, {
        endpoint: 'deleteCommunityScheme',
        payload: { workspacePath: root, schemeId: '__proto__' },
      });
      expect(badDelete.status).toBe(400);
      expect(await badDelete.json()).toMatchObject({
        ok: false,
        error: { code: 'invalid_scheme_id' },
      });

      // Initial poll returns empty schemes at revision 0
      const initialRes = await post(route, {
        endpoint: 'getCommunitySchemes',
        payload: { workspacePath: root },
      });
      expect(initialRes.status).toBe(200);
      expect(await initialRes.json()).toMatchObject({
        ok: true,
        value: {
          changed: true,
          revision: 0,
          activationRevision: 0,
          activatedLensId: null,
          schemes: [],
        },
      });

      // Unchanged sinceRevision fast-path omits schemes
      const unchangedRes = await post(route, {
        endpoint: 'getCommunitySchemes',
        payload: { workspacePath: root, sinceRevision: 0 },
      });
      expect(await unchangedRes.json()).toMatchObject({
        ok: true,
        value: { changed: false, revision: 0 },
      });

      // Agent saves a custom scheme -> auto-activates & bumps revision + activationRevision
      const saveTool = tools.get('breadboard_save_community_scheme')!;
      const saved = await saveTool.execute(
        {
          workspacePath: root,
          name: 'MVC',
          prompt: 'Group files into Model, View, Controller.',
          communities: [
            { key: 'model', label: 'Model', color: '#4E79A7' },
            { key: 'view', label: 'View', color: '#59A14F' },
          ],
          assignments: { 'src/a.ts': 'model' },
        },
        { agent: null },
      );
      expect(saved).toMatchObject({
        id: 'mvc',
        lensId: 'custom:mvc',
        created: true,
        activated: true,
      });

      // Poll with old sinceRevision=0 sees the live update and new active lens
      const syncedRes = await post(route, {
        endpoint: 'getCommunitySchemes',
        payload: { workspacePath: root, sinceRevision: 0 },
      });
      const synced = (await syncedRes.json()) as { ok: boolean; value: any };
      expect(synced.ok).toBe(true);
      expect(synced.value.changed).toBe(true);
      expect(synced.value.revision).toBe(1);
      expect(synced.value.activationRevision).toBe(1);
      expect(synced.value.activatedLensId).toBe('custom:mvc');
      expect(synced.value.schemes).toHaveLength(1);
      expect(synced.value.schemes[0].prompt).toBe('Group files into Model, View, Controller.');

      // Persisted ui-state.json now holds lensId: 'custom:mvc'
      const uiRes = await post(route, {
        endpoint: 'getUiState',
        payload: { workspacePath: root, graphId: 'standard' },
      });
      expect(await uiRes.json()).toMatchObject({
        ok: true,
        value: { state: { lens: { lensId: 'custom:mvc' } } },
      });

      // Graph summary tool lists the saved scheme
      const summaryTool = tools.get('breadboard_graph_summary')!;
      const summary = await summaryTool.execute({ workspacePath: root }, { agent: null });
      expect(summary.activeLensId).toBe('custom:mvc');
      expect(summary.schemes).toHaveLength(1);
      expect(summary.schemes[0].id).toBe('mvc');

      // Manage tool lists & activates built-in lens
      const manageTool = tools.get('breadboard_manage_community_schemes')!;
      const switched = await manageTool.execute(
        { workspacePath: root, action: 'activate', id: 'role' },
        { agent: null },
      );
      expect(switched.activeLensId).toBe('role');

      // Re-activate custom scheme by bare id, then delete via RPC -> resets active lens to coupling
      await manageTool.execute({ workspacePath: root, action: 'activate', id: 'mvc' }, { agent: null });
      const deletedRes = await post(route, {
        endpoint: 'deleteCommunityScheme',
        payload: { workspacePath: root, schemeId: 'mvc' },
      });
      expect(deletedRes.status).toBe(200);
      expect(await deletedRes.json()).toMatchObject({
        ok: true,
        value: {
          deleted: true,
          activatedLensId: 'coupling',
          schemes: [],
        },
      });
    } finally {
      if (previousProfile === undefined) delete process.env.DSH_PROFILE_DIR;
      else process.env.DSH_PROFILE_DIR = previousProfile;
      if (previousCbmBin === undefined) delete process.env.CBM_BIN;
      else process.env.CBM_BIN = previousCbmBin;
    }
  });
});
