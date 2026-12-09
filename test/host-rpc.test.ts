import { afterEach, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BREADBOARD_API_PATH } from '../src/shared/types.js';
import { apply } from '../src/host/index.js';

interface RegisteredRoute {
  readonly path: string;
  readonly fetch: (request: Request) => Promise<Response>;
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

function registerRoute(): RegisteredRoute {
  const routes: RegisteredRoute[] = [];
  const ctx = {
    effect: (fn: () => unknown) => fn(),
    connection: {
      fetch: {
        register: (route: RegisteredRoute) => {
          routes.push(route);
        },
      },
    },
    inject: () => undefined,
  };
  apply(ctx);
  const route = routes.find((entry) => entry.path === BREADBOARD_API_PATH);
  if (!route) throw new Error('breadboard route was not registered');
  return route;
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
});
