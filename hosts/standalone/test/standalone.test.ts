import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  parseCustomEditorCommand,
  resolveEditorLaunch,
  resolveSafeWorkspaceFile,
} from '../src/editor.js';
import {
  completeDirectoryPrefix,
  startStandaloneServer,
  type StandaloneServerHandle,
} from '../src/server.js';
import { notifyRunningDaemon } from '../src/stdio-mcp.js';
import { defaultStandaloneSettings, writeDaemonLock } from '../src/storage-root.js';
import { shouldIgnoreWatchedPath } from '../src/watcher.js';
import { StandaloneApp } from '../src/web/StandaloneApp.js';

const tempDirs: string[] = [];
const handles: StandaloneServerHandle[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (handles.length > 0) {
    const handle = handles.pop()!;
    await handle.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('editor safety and command parsing', () => {
  test('resolveSafeWorkspaceFile allows files inside workspace and blocks escapes', () => {
    const ws = makeTempDir('bb-sa-ws-');
    const outside = makeTempDir('bb-sa-out-');
    const insideFile = join(ws, 'src', 'index.ts');
    const outsideFile = join(outside, 'secret.txt');
    mkdirSync(join(ws, 'src'), { recursive: true });
    writeFileSync(insideFile, 'export const x = 1;\n', 'utf8');
    writeFileSync(outsideFile, 'secret\n', 'utf8');
    symlinkSync(outsideFile, join(ws, 'src', 'escape.txt'));

    const ok = resolveSafeWorkspaceFile(ws, 'src/index.ts');
    expect('filePath' in ok).toBe(true);

    const traversal = resolveSafeWorkspaceFile(ws, '../secret.txt');
    expect('error' in traversal).toBe(true);

    const symlinkEscape = resolveSafeWorkspaceFile(ws, 'src/escape.txt');
    expect('error' in symlinkEscape).toBe(true);

    const missing = resolveSafeWorkspaceFile(ws, 'src/does-not-exist.ts');
    expect('error' in missing).toBe(true);
  });

  test('parseCustomEditorCommand expands {file} and {line} safely with quotes', () => {
    const parsed = parseCustomEditorCommand('"/usr/bin/my editor" --goto "{file}:{line}"', '/repo/a.ts', 42);
    expect(parsed).toEqual({
      command: '/usr/bin/my editor',
      args: ['--goto', '/repo/a.ts:42'],
    });

    const appended = parseCustomEditorCommand('nvim -R', '/repo/a.ts', 12);
    expect(appended).toEqual({
      command: 'nvim',
      args: ['-R', '/repo/a.ts'],
    });

    const bad = parseCustomEditorCommand('code "unclosed', '/repo/a.ts');
    expect('error' in bad).toBe(true);
  });

  test('resolveEditorLaunch falls back cleanly to system opener when PATH is empty', () => {
    const launch = resolveEditorLaunch(defaultStandaloneSettings(), '/repo/a.ts', 10, '');
    expect('command' in launch).toBe(true);
    if ('command' in launch) {
      expect(launch.editorId).toBe('system');
    }

    const missing = resolveEditorLaunch(
      { ...defaultStandaloneSettings(), editor: 'cursor' },
      '/repo/a.ts',
      10,
      '',
    );
    expect('error' in missing).toBe(true);
  });
});

describe('watcher path filtering & directory autocomplete', () => {
  test('shouldIgnoreWatchedPath skips noisy build/vcs paths and keeps source files', () => {
    expect(shouldIgnoreWatchedPath('.git/index')).toBe(true);
    expect(shouldIgnoreWatchedPath('node_modules/react/index.js')).toBe(true);
    expect(shouldIgnoreWatchedPath('hosts/demo/dist/demo.js')).toBe(true);
    expect(shouldIgnoreWatchedPath('src/foo.ts.swp')).toBe(true);
    expect(shouldIgnoreWatchedPath('src/index.ts')).toBe(false);
    expect(shouldIgnoreWatchedPath('packages/core/src/lenses.ts')).toBe(false);
  });

  test('completeDirectoryPrefix lists matching folders and marks git repos', () => {
    const base = makeTempDir('bb-sa-fs-');
    mkdirSync(join(base, 'alpha-repo', '.git'), { recursive: true });
    mkdirSync(join(base, 'alpha-plain'), { recursive: true });
    mkdirSync(join(base, 'beta-dir'), { recursive: true });

    const res = completeDirectoryPrefix(join(base, 'alp'));
    expect(res.entries.map((e) => e.name)).toEqual(['alpha-repo', 'alpha-plain']);
    expect(res.entries[0]?.isGitRepo).toBe(true);
    expect(res.entries[1]?.isGitRepo).toBe(false);
  });
});

describe('StandaloneServer HTTP API, Security, Streamable HTTP MCP, and Stdio Bridge', () => {
  test('enforces loopback Origin/Host security and serves health, info, workspaces, settings, and RPC', async () => {
    const dataRoot = makeTempDir('bb-sa-data-');
    const ws1 = makeTempDir('bb-sa-repo1-');
    const ws2 = makeTempDir('bb-sa-repo2-');

    const handle = await startStandaloneServer({
      host: '127.0.0.1',
      port: 0,
      dataRoot,
      initialWorkspace: ws1,
      detectEnvironment: async () => ({
        cbmPath: null,
        cbmAvailable: false,
        cbmVersion: null,
        gitAvailable: true,
      }),
    });
    handles.push(handle);

    // Cross-origin request is rejected
    const crossOrigin = await fetch(`${handle.url}/api/info`, {
      headers: { origin: 'https://evil.example' },
    });
    expect(crossOrigin.status).toBe(403);

    // Loopback request succeeds
    const infoRes = await fetch(`${handle.url}/api/info`, {
      headers: { origin: handle.url },
    });
    expect(infoRes.status).toBe(200);
    const info = (await infoRes.json()) as {
      activeWorkspace: string;
      mcpHttpUrl: string;
      workspaces: Array<{ path: string; pinned: boolean }>;
    };
    expect(info.activeWorkspace).toBe(ws1);
    expect(info.mcpHttpUrl).toBe(`${handle.url}/mcp`);
    expect(info.workspaces.some((w) => w.path === ws1)).toBe(true);

    // Open second workspace, pin it, remove it
    const openRes = await fetch(`${handle.url}/api/workspaces/open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspacePath: ws2 }),
    });
    expect(openRes.status).toBe(200);
    const openData = (await openRes.json()) as { activeWorkspace: string };
    expect(openData.activeWorkspace).toBe(ws2);

    const pinRes = await fetch(`${handle.url}/api/workspaces/pin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspacePath: ws2, pinned: true }),
    });
    const pinData = (await pinRes.json()) as { workspaces: Array<{ path: string; pinned: boolean }> };
    expect(pinData.workspaces.find((w) => w.path === ws2)?.pinned).toBe(true);

    // Settings persistence
    const patchRes = await fetch(`${handle.url}/api/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ followMcp: false, editor: 'zed' }),
    });
    expect(patchRes.status).toBe(200);
    const patchData = (await patchRes.json()) as { settings: { followMcp: boolean; editor: string } };
    expect(patchData.settings.followMcp).toBe(false);
    expect(patchData.settings.editor).toBe('zed');

    // UI RPC round-trip (saveUiState -> getUiState)
    const saveRpc = await fetch(`${handle.url}/api/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        endpoint: 'saveUiState',
        payload: {
          workspacePath: ws1,
          graphId: 'standard',
          state: { hiddenRails: ['docs'], railColumns: { src: 2 } },
        },
      }),
    });
    expect(saveRpc.status).toBe(200);

    const getRpc = await fetch(`${handle.url}/api/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        endpoint: 'getUiState',
        payload: { workspacePath: ws1, graphId: 'standard' },
      }),
    });
    const getRpcData = (await getRpc.json()) as {
      state: { hiddenRails: string[]; railColumns: Record<string, number> };
    };
    expect(getRpcData.state.hiddenRails).toEqual(['docs']);
    expect(getRpcData.state.railColumns).toEqual({ src: 2 });
  });

  test('serves real Streamable HTTP MCP clients and records live MCP activity', async () => {
    const dataRoot = makeTempDir('bb-sa-mcp-data-');
    const ws = makeTempDir('bb-sa-mcp-ws-');

    const handle = await startStandaloneServer({
      host: '127.0.0.1',
      port: 0,
      dataRoot,
      loadAppHtml: () => '<!DOCTYPE html><html><body><div id="root"></div></body></html>',
      detectEnvironment: async () => ({
        cbmPath: null,
        cbmAvailable: false,
        cbmVersion: null,
        gitAvailable: true,
      }),
    });
    handles.push(handle);

    const client = new Client({ name: 'antigravity-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(handle.mcpHttpUrl));
    await client.connect(transport);

    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name);
    expect(names).toContain('open_breadboard');
    expect(names).toContain('breadboard_index');
    expect(names).toContain('breadboard_graph_summary');
    expect(names).toContain('breadboard_save_community_scheme');
    expect(names).toContain('breadboard_manage_community_schemes');

    const openResult = await client.callTool({
      name: 'open_breadboard',
      arguments: { workspacePath: ws, view: 'diff' },
    });
    expect(openResult.isError).toBeFalsy();

    // Verify the standalone server recorded the client name, workspace, and active MCP state
    const info = (await (await fetch(`${handle.url}/api/info`)).json()) as {
      activeWorkspace: string;
      activeHttpSessions: number;
      recentMcpActivity: Array<{
        tool: string;
        clientName: string | null;
        workspacePath: string | null;
        requestedView?: string;
      }>;
      workspaces: Array<{ path: string; mcpActive: boolean; mcpClientName: string | null }>;
    };
    expect(info.activeWorkspace).toBe(ws);
    expect(info.activeHttpSessions).toBe(1);
    expect(info.recentMcpActivity[0]?.tool).toBe('open_breadboard');
    expect(info.recentMcpActivity[0]?.clientName).toBe('antigravity-test');
    expect(info.recentMcpActivity[0]?.requestedView).toBe('diff');
    expect(info.workspaces.find((w) => w.path === ws)?.mcpActive).toBe(true);

    await transport.close();
    await client.close();
  });

  test('authenticates stdio daemon notifications and bumps live scheme revision across processes', async () => {
    const dataRoot = makeTempDir('bb-sa-stdio-data-');
    const ws = makeTempDir('bb-sa-stdio-ws-');

    const handle = await startStandaloneServer({
      host: '127.0.0.1',
      port: 0,
      dataRoot,
      initialWorkspace: ws,
    });
    handles.push(handle);

    // Unauthenticated call is rejected
    const unauth = await fetch(`${handle.url}/api/internal/mcp-notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tool: 'breadboard_save_community_scheme', workspacePath: ws }),
    });
    expect(unauth.status).toBe(401);

    // Write daemon.json and notify via `notifyRunningDaemon` (exact stdio bridge path)
    writeDaemonLock(dataRoot, {
      port: handle.port,
      host: handle.host,
      pid: process.pid,
      token: handle.internalToken,
      dataRoot,
      startedAt: new Date().toISOString(),
    });

    const before = handle.service.getCommunitySchemes({ workspacePath: ws });
    const notified = await notifyRunningDaemon(dataRoot, {
      tool: 'breadboard_save_community_scheme',
      workspacePath: ws,
      clientName: 'antigravity-cli',
      schemesChanged: true,
      activatedLensId: 'custom:layers',
    });
    expect(notified).toBe(true);

    const after = handle.service.getCommunitySchemes({
      workspacePath: ws,
      sinceRevision: before.revision,
    });
    expect(after.changed).toBe(true);
    expect(after.activatedLensId).toBe('custom:layers');
    expect(after.activationRevision).toBeGreaterThan(before.activationRevision);
  });

  test('allows same-origin LAN/VPN browser requests when bound to 0.0.0.0 while blocking cross-origin', async () => {
    const dataRoot = makeTempDir('bb-sa-lan-data-');
    const ws = makeTempDir('bb-sa-lan-ws-');

    const handle = await startStandaloneServer({
      host: '0.0.0.0',
      port: 0,
      dataRoot,
      initialWorkspace: ws,
    });
    handles.push(handle);

    // Same-origin ES module / fetch from LAN/VPN IP succeeds and reflects request host in mcpHttpUrl
    const sameOriginRes = await fetch(`http://127.0.0.1:${handle.port}/api/info`, {
      headers: {
        host: `192.0.2.10:${handle.port}`,
        origin: `http://192.0.2.10:${handle.port}`,
      },
    });
    expect(sameOriginRes.status).toBe(200);
    const info = (await sameOriginRes.json()) as { url: string; mcpHttpUrl: string };
    expect(info.url).toBe(`http://192.0.2.10:${handle.port}`);
    expect(info.mcpHttpUrl).toBe(`http://192.0.2.10:${handle.port}/mcp`);

    // Cross-origin request from a different site is still rejected with 403
    const evilOriginRes = await fetch(`http://127.0.0.1:${handle.port}/api/info`, {
      headers: {
        host: `192.0.2.10:${handle.port}`,
        origin: 'https://evil.example',
      },
    });
    expect(evilOriginRes.status).toBe(403);
  });

  test('renders <StandaloneApp /> cleanly via SSR', () => {
    const html = renderToStaticMarkup(
      React.createElement(StandaloneApp, {
        initialInfo: {
          version: '0.1.1',
          url: 'http://127.0.0.1:4317',
          mcpHttpUrl: 'http://127.0.0.1:4317/mcp',
          cliPath: '/tmp/cli.js',
          dataRoot: '/tmp/breadboard',
          activeHttpSessions: 1,
          recentMcpActivity: [],
          detectedEditors: [],
          settings: defaultStandaloneSettings(),
          workspaces: [],
          activeWorkspace: '/tmp/my-repo',
        },
      }),
    );
    expect(html).toContain('Breadboard');
    expect(html).toContain('my-repo');
    expect(html).toContain('Follow MCP');
    expect(html).toContain('MCP');
    expect(html).toContain('Settings');
    expect(html).toContain('bbs-stage');
    expect(html).toContain('bbs-frame');
    expect(html).toContain('bb-root');
  });
});
