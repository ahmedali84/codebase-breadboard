import { afterEach, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  buildUnifiedDiffFromTexts,
  CodePreviewPane,
  tokenizeSourceLines,
} from '@breadboard/ui/preview';
import {
  inferPreviewLanguage,
  readWorkspaceFileDiffForPreview,
  readWorkspaceFileForPreview,
  resolveSafeWorkspaceFile,
} from '../src/file-preview.js';
import {
  completeDirectoryPrefix,
  startStandaloneServer,
  type StandaloneServerHandle,
} from '../src/server.js';
import {
  checkRunningDaemon,
  createStandaloneStdioBridge,
  notifyRunningDaemon,
  type StandaloneStdioBridgeHandle,
} from '../src/stdio-mcp.js';
import {
  daemonLockPath,
  defaultStandaloneSettings,
  readDaemonLock,
  writeDaemonLock,
} from '../src/storage-root.js';
import { shouldIgnoreWatchedPath } from '../src/watcher.js';
import { StandaloneApp } from '../src/web/StandaloneApp.js';

const tempDirs: string[] = [];
const handles: StandaloneServerHandle[] = [];
const bridges: StandaloneStdioBridgeHandle[] = [];
const rawServers: Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (bridges.length > 0) {
    const bridge = bridges.pop()!;
    await bridge.close();
  }
  while (handles.length > 0) {
    const handle = handles.pop()!;
    await handle.close();
  }
  while (rawServers.length > 0) {
    const srv = rawServers.pop()!;
    await new Promise<void>((resolveClose) => {
      srv.close(() => resolveClose());
      srv.closeAllConnections?.();
    });
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('safe read-only file preview reader', () => {
  test('resolveSafeWorkspaceFile allows files inside workspace and blocks traversal & symlink escapes', () => {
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
    if ('filePath' in ok) {
      expect(ok.relativePath).toBe('src/index.ts');
    }

    const traversal = resolveSafeWorkspaceFile(ws, '../secret.txt');
    expect('error' in traversal).toBe(true);

    const symlinkEscape = resolveSafeWorkspaceFile(ws, 'src/escape.txt');
    expect('error' in symlinkEscape).toBe(true);

    const missing = resolveSafeWorkspaceFile(ws, 'src/does-not-exist.ts');
    expect('error' in missing).toBe(true);
  });

  test('readWorkspaceFileForPreview handles text, truncation cap, and binary sniffing', () => {
    const ws = makeTempDir('bb-sa-prev-');
    mkdirSync(join(ws, 'src'), { recursive: true });
    writeFileSync(join(ws, 'src', 'app.ts'), 'export function hi() {\n  return 42;\n}\n', 'utf8');
    writeFileSync(join(ws, 'src', 'big.txt'), 'line\n'.repeat(500), 'utf8');
    writeFileSync(join(ws, 'src', 'blob.bin'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));

    const textRes = readWorkspaceFileForPreview(ws, 'src/app.ts');
    expect('preview' in textRes).toBe(true);
    if ('preview' in textRes) {
      expect(textRes.preview.language).toBe('typescript');
      expect(textRes.preview.binary).toBe(false);
      expect(textRes.preview.truncated).toBe(false);
      expect(textRes.preview.lineCount).toBe(4);
    }

    const truncRes = readWorkspaceFileForPreview(ws, 'src/big.txt', { maxBytes: 1024 });
    expect('preview' in truncRes).toBe(true);
    if ('preview' in truncRes) {
      expect(truncRes.preview.truncated).toBe(true);
      expect(truncRes.preview.content.length).toBeLessThanOrEqual(1024);
    }

    const binRes = readWorkspaceFileForPreview(ws, 'src/blob.bin');
    expect('preview' in binRes).toBe(true);
    if ('preview' in binRes) {
      expect(binRes.preview.binary).toBe(true);
      expect(binRes.preview.content).toBe('');
    }

    expect(inferPreviewLanguage('Dockerfile')).toBe('shell');
    expect(inferPreviewLanguage('pkg/main.py')).toBe('python');
  });
});

describe('syntax tokenizer and CodePreviewPane SSR', () => {
  test('tokenizeSourceLines highlights keywords, strings, comments, types, and block comments', () => {
    const sample = [
      '/* multi-line',
      '   comment */',
      'export const name: BreadboardApp = "hello"; // note',
      'const n = 42;',
    ].join('\n');
    const lines = tokenizeSourceLines(sample, 'typescript');
    expect(lines).toHaveLength(4);
    expect(lines[0]!.every((t) => t.kind === 'comment')).toBe(true);
    expect(lines[1]!.every((t) => t.kind === 'comment')).toBe(true);
    expect(lines[2]!.some((t) => t.kind === 'keyword' && t.text === 'export')).toBe(true);
    expect(lines[2]!.some((t) => t.kind === 'type' && t.text === 'BreadboardApp')).toBe(true);
    expect(lines[2]!.some((t) => t.kind === 'string' && t.text === '"hello"')).toBe(true);
    expect(lines[2]!.some((t) => t.kind === 'comment' && t.text === '// note')).toBe(true);
    expect(lines[3]!.some((t) => t.kind === 'number' && t.text === '42')).toBe(true);
  });

  test('CodePreviewPane renders highlighted target line and binary/truncated cues cleanly', () => {
    const html = renderToStaticMarkup(
      React.createElement(CodePreviewPane, {
        filePath: 'src/index.ts',
        line: 2,
        jumpNonce: 1,
        loading: false,
        error: null,
        data: {
          workspacePath: '/tmp/repo',
          filePath: 'src/index.ts',
          language: 'typescript',
          content: 'const a = 1;\nexport const b = 2;\n',
          lineCount: 3,
          totalBytes: 34,
          truncated: false,
          binary: false,
        },
        onSelectLine: () => {},
        onRetry: () => {},
        onClose: () => {},
      }),
    );
    expect(html).toContain('src/');
    expect(html).toContain('index.ts');
    expect(html).toContain('L2');
    expect(html).toContain('bbp-code-line-active');
    expect(html).toContain('bbp-tok-keyword');
  });

  test('CodePreviewPane renders Diff mode with toggle, dual gutters, out-of-hunk hint, and external link', () => {
    const computed = buildUnifiedDiffFromTexts('const a = 1;\n', 'const a = 2;\n');
    const html = renderToStaticMarkup(
      React.createElement(CodePreviewPane, {
        filePath: 'packages/core/src/lenses.ts',
        line: 99,
        jumpNonce: 1,
        mode: 'diff',
        diffEnabled: true,
        loading: false,
        error: null,
        diffData: {
          filePath: 'packages/core/src/lenses.ts',
          language: 'typescript',
          base: 'HEAD',
          target: null,
          rangeLabel: 'HEAD → working tree',
          status: computed.status,
          additions: computed.additions,
          deletions: computed.deletions,
          hunks: computed.hunks,
          binary: false,
          truncated: false,
        },
        externalLink: {
          label: 'GitHub',
          href: 'https://github.com/ahmedali84/codebase-breadboard/blob/abc/packages/core/src/lenses.ts#L99',
        },
        onChangeMode: () => {},
        onSelectLine: () => {},
        onRetry: () => {},
        onClose: () => {},
      }),
    );

    expect(html).toContain('bbp-mode-switch');
    expect(html).toContain('Diff');
    expect(html).toContain('File');
    expect(html).toContain('HEAD → working tree');
    expect(html).toContain('+1');
    expect(html).toContain('−1');
    expect(html).toContain('bbp-diff-line-add');
    expect(html).toContain('bbp-diff-line-delete');
    expect(html).toContain('L99 outside diff · View File →');
    expect(html).toContain('GitHub ↗');
  });

  test('readWorkspaceFileDiffForPreview handles modified, untracked, deleted, unchanged, commit ranges, and security checks', async () => {
    const repo = makeTempDir('bb-sa-git-diff-');
    const git = (args: string[]) =>
      execFileSync('git', args, {
        cwd: repo,
        stdio: 'pipe',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Test',
          GIT_AUTHOR_EMAIL: 'test@example.com',
          GIT_COMMITTER_NAME: 'Test',
          GIT_COMMITTER_EMAIL: 'test@example.com',
        },
      });

    git(['init']);
    mkdirSync(join(repo, 'src'), { recursive: true });
    writeFileSync(join(repo, 'src/a.ts'), 'export const a = 1;\nexport const keep = true;\n', 'utf8');
    writeFileSync(join(repo, 'src/gone.ts'), 'export const legacy = 1;\n', 'utf8');
    writeFileSync(join(repo, 'src/same.ts'), 'export const same = 1;\n', 'utf8');
    git(['add', '.']);
    git(['commit', '-m', 'initial']);

    // Second commit modifies src/a.ts
    writeFileSync(join(repo, 'src/a.ts'), 'export const a = 2;\nexport const keep = true;\n', 'utf8');
    git(['add', 'src/a.ts']);
    git(['commit', '-m', 'bump a']);

    // Working-tree edits: modify a.ts, delete gone.ts, add untracked new.ts
    writeFileSync(join(repo, 'src/a.ts'), 'export const a = 3;\nexport const keep = true;\n', 'utf8');
    unlinkSync(join(repo, 'src/gone.ts'));
    writeFileSync(join(repo, 'src/new.ts'), 'export const fresh = 99;\n', 'utf8');

    // 1. Modified working-tree file
    const modRes = await readWorkspaceFileDiffForPreview(repo, 'src/a.ts', { base: 'HEAD', target: null });
    expect('diff' in modRes).toBe(true);
    if ('diff' in modRes) {
      expect(modRes.diff.status).toBe('modified');
      expect(modRes.diff.additions).toBe(1);
      expect(modRes.diff.deletions).toBe(1);
      expect(modRes.diff.hunks).toHaveLength(1);
      expect(modRes.diff.rangeLabel).toBe('HEAD → working tree');
    }

    // 2. Untracked added file
    const addRes = await readWorkspaceFileDiffForPreview(repo, 'src/new.ts', { base: 'HEAD', target: null });
    expect('diff' in addRes).toBe(true);
    if ('diff' in addRes) {
      expect(addRes.diff.status).toBe('added');
      expect(addRes.diff.additions).toBe(1);
      expect(addRes.diff.deletions).toBe(0);
      expect(addRes.diff.hunks[0]?.lines[0]?.text).toBe('export const fresh = 99;');
    }

    // 3. Deleted working-tree file
    const delRes = await readWorkspaceFileDiffForPreview(repo, 'src/gone.ts', { base: 'HEAD', target: null });
    expect('diff' in delRes).toBe(true);
    if ('diff' in delRes) {
      expect(delRes.diff.status).toBe('deleted');
      expect(delRes.diff.additions).toBe(0);
      expect(delRes.diff.deletions).toBe(1);
      expect(delRes.diff.hunks[0]?.lines[0]?.oldLine).toBe(1);
    }

    // 4. Unchanged file
    const sameRes = await readWorkspaceFileDiffForPreview(repo, 'src/same.ts', { base: 'HEAD', target: null });
    expect('diff' in sameRes).toBe(true);
    if ('diff' in sameRes) {
      expect(sameRes.diff.status).toBe('unchanged');
      expect(sameRes.diff.hunks).toHaveLength(0);
    }

    // 5. Commit range HEAD~1..HEAD
    const rangeRes = await readWorkspaceFileDiffForPreview(repo, 'src/a.ts', {
      base: 'HEAD~1',
      target: 'HEAD',
    });
    expect('diff' in rangeRes).toBe(true);
    if ('diff' in rangeRes) {
      expect(rangeRes.diff.status).toBe('modified');
      expect(rangeRes.diff.rangeLabel).toBe('HEAD~1..HEAD');
      expect(rangeRes.diff.hunks[0]?.lines.some((l) => l.kind === 'add' && l.text.includes('a = 2'))).toBe(true);
    }

    // 6. Traversal & invalid revision blocked
    const escapeRes = await readWorkspaceFileDiffForPreview(repo, '../etc/passwd', { base: 'HEAD' });
    expect('error' in escapeRes).toBe(true);

    const badRevRes = await readWorkspaceFileDiffForPreview(repo, 'src/a.ts', { base: '--evil' });
    expect('error' in badRevRes).toBe(true);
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

describe('StandaloneServer HTTP API, Security, File Preview, Streamable HTTP MCP, and Stdio Bridge', () => {
  test('enforces loopback Origin/Host security and serves info, workspaces, settings, /api/file, and RPC', async () => {
    const dataRoot = makeTempDir('bb-sa-data-');
    const ws1 = makeTempDir('bb-sa-repo1-');
    const ws2 = makeTempDir('bb-sa-repo2-');
    mkdirSync(join(ws1, 'src'), { recursive: true });
    writeFileSync(join(ws1, 'src', 'hello.ts'), 'export const hello = "world";\n', 'utf8');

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

    // Read-only /api/file preview works inside workspace and rejects escapes
    const fileQs = new URLSearchParams({ workspacePath: ws1, filePath: 'src/hello.ts' });
    const fileRes = await fetch(`${handle.url}/api/file?${fileQs.toString()}`);
    expect(fileRes.status).toBe(200);
    const fileData = (await fileRes.json()) as {
      filePath: string;
      language: string;
      content: string;
      binary: boolean;
    };
    expect(fileData.filePath).toBe('src/hello.ts');
    expect(fileData.language).toBe('typescript');
    expect(fileData.content).toContain('export const hello');
    expect(fileData.binary).toBe(false);

    const escapeQs = new URLSearchParams({ workspacePath: ws1, filePath: '../outside.txt' });
    const escapeRes = await fetch(`${handle.url}/api/file?${escapeQs.toString()}`);
    expect(escapeRes.status).toBe(400);

    // Open second workspace and pin it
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
      body: JSON.stringify({ followMcp: false, liveDiffWatcher: false }),
    });
    expect(patchRes.status).toBe(200);
    const patchData = (await patchRes.json()) as {
      settings: { followMcp: boolean; liveDiffWatcher: boolean };
    };
    expect(patchData.settings.followMcp).toBe(false);
    expect(patchData.settings.liveDiffWatcher).toBe(false);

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

    const unauth = await fetch(`${handle.url}/api/internal/mcp-notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tool: 'breadboard_save_community_scheme', workspacePath: ws }),
    });
    expect(unauth.status).toBe(401);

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

    const evilOriginRes = await fetch(`http://127.0.0.1:${handle.port}/api/info`, {
      headers: {
        host: `192.0.2.10:${handle.port}`,
        origin: 'https://evil.example',
      },
    });
    expect(evilOriginRes.status).toBe(403);
  });

  test('serves GET /api/diff-file over HTTP for live Git diffs', async () => {
    const dataRoot = makeTempDir('bb-sa-diff-http-data-');
    const repo = makeTempDir('bb-sa-diff-http-repo-');
    const git = (args: string[]) =>
      execFileSync('git', args, {
        cwd: repo,
        stdio: 'pipe',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Test',
          GIT_AUTHOR_EMAIL: 'test@example.com',
          GIT_COMMITTER_NAME: 'Test',
          GIT_COMMITTER_EMAIL: 'test@example.com',
        },
      });
    git(['init']);
    writeFileSync(join(repo, 'hello.ts'), 'export const x = 1;\n', 'utf8');
    git(['add', 'hello.ts']);
    git(['commit', '-m', 'init']);
    writeFileSync(join(repo, 'hello.ts'), 'export const x = 2;\n', 'utf8');

    const handle = await startStandaloneServer({
      host: '127.0.0.1',
      port: 0,
      dataRoot,
      initialWorkspace: repo,
      watchWorkspace: false,
      writeLock: false,
    });
    handles.push(handle);

    const qs = new URLSearchParams({
      workspacePath: repo,
      filePath: 'hello.ts',
      base: 'HEAD',
    });
    const res = await fetch(`${handle.url}/api/diff-file?${qs.toString()}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      additions: number;
      deletions: number;
      hunks: unknown[];
    };
    expect(body.status).toBe('modified');
    expect(body.additions).toBe(1);
    expect(body.deletions).toBe(1);
    expect(body.hunks).toHaveLength(1);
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
    expect(html).not.toContain('Reconnecting…');
  });
});

describe('Stdio MCP silent UI auto-start, attach, failover, and headless mode', () => {
  test('silently starts the local Web UI server, returns uiUrl in open_breadboard, and cleans up on close', async () => {
    const dataRoot = makeTempDir('bb-sa-stdio-embed-data-');
    const ws = makeTempDir('bb-sa-stdio-embed-ws-');

    const bridge = createStandaloneStdioBridge({
      dataRoot,
      host: '127.0.0.1',
      port: 0,
      defaultWorkspacePath: ws,
      failoverIntervalMs: 0,
    });
    bridges.push(bridge);

    const status = await bridge.ensureUiServer();
    expect(status.mode).toBe('embedded');
    expect(status.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const lock = readDaemonLock(dataRoot);
    expect(lock).not.toBeNull();
    expect(`http://${lock!.host}:${lock!.port}`).toBe(status.url!);

    const healthRes = await fetch(`${status.url}/api/health`);
    expect(healthRes.status).toBe(200);

    // Connect an MCP client in-memory and invoke open_breadboard -> should return uiUrl
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await bridge.mcpHandle.server.connect(serverTransport);
    const client = new Client({ name: 'antigravity-test', version: '1.0.0' });
    await client.connect(clientTransport);

    const openRes = await client.callTool({
      name: 'open_breadboard',
      arguments: { workspacePath: ws },
    });
    const text = (openRes.content as Array<{ type: string; text?: string }>)
      .map((c) => c.text ?? '')
      .join('\n');
    expect(text).toContain(`UI: ${status.url}`);
    expect((openRes.structuredContent as { uiUrl?: string })?.uiUrl).toBe(status.url);

    await client.close();
    await bridge.close();

    // Daemon lock is removed and server stops cleanly on close
    expect(existsSync(daemonLockPath(dataRoot))).toBe(false);
    expect(await checkRunningDaemon(dataRoot)).toBeNull();
  });

  test('attaches to an existing UI server and seamlessly fails over when the primary session exits', async () => {
    const dataRoot = makeTempDir('bb-sa-stdio-failover-data-');

    const bridgeA = createStandaloneStdioBridge({
      dataRoot,
      host: '127.0.0.1',
      port: 0,
      failoverIntervalMs: 0,
    });
    bridges.push(bridgeA);
    const statusA = await bridgeA.ensureUiServer();
    expect(statusA.mode).toBe('embedded');
    const port = readDaemonLock(dataRoot)!.port;

    // Second stdio session configured for the same dataRoot & port attaches instead of spawning a duplicate
    const bridgeB = createStandaloneStdioBridge({
      dataRoot,
      host: '127.0.0.1',
      port,
      failoverIntervalMs: 0,
    });
    bridges.push(bridgeB);
    const statusB = await bridgeB.ensureUiServer();
    expect(statusB.mode).toBe('attached');
    expect(statusB.url).toBe(statusA.url);

    // Primary session closes -> daemon lock cleared -> Bridge B smoothly promotes to host the same port
    await bridgeA.close();
    expect(existsSync(daemonLockPath(dataRoot))).toBe(false);

    const promoted = await bridgeB.ensureUiServer();
    expect(promoted.mode).toBe('embedded');
    expect(promoted.url).toBe(`http://127.0.0.1:${port}`);

    const health = await fetch(`${promoted.url}/api/health`);
    expect(health.status).toBe(200);

    await bridgeB.close();
    expect(existsSync(daemonLockPath(dataRoot))).toBe(false);
  });

  test('respects headless mode while still attaching when a UI daemon is already running', async () => {
    const dataRoot = makeTempDir('bb-sa-stdio-headless-data-');

    const headlessBridge = createStandaloneStdioBridge({
      dataRoot,
      host: '127.0.0.1',
      port: 0,
      headless: true,
      failoverIntervalMs: 0,
    });
    bridges.push(headlessBridge);

    const idleStatus = await headlessBridge.ensureUiServer();
    expect(idleStatus.mode).toBe('headless');
    expect(idleStatus.url).toBeNull();
    expect(existsSync(daemonLockPath(dataRoot))).toBe(false);

    // If a UI daemon IS running, headless still detects and attaches to it for live sync
    const standalone = await startStandaloneServer({
      host: '127.0.0.1',
      port: 0,
      dataRoot,
    });
    handles.push(standalone);
    writeDaemonLock(dataRoot, {
      port: standalone.port,
      host: '127.0.0.1',
      pid: process.pid,
      token: standalone.internalToken,
      dataRoot: standalone.dataRoot,
      startedAt: new Date().toISOString(),
    });

    const attachedStatus = await headlessBridge.ensureUiServer();
    expect(attachedStatus.mode).toBe('attached');
    expect(attachedStatus.url).toBe(standalone.url);
  });

  test('degrades cleanly to mcp-only mode if another unrelated process holds the UI port', async () => {
    const dataRoot = makeTempDir('bb-sa-stdio-conflict-data-');

    // Occupy an ephemeral port with a non-Breadboard HTTP server
    const blocker = createServer((_req, res) => {
      res.writeHead(200);
      res.end('other app');
    });
    rawServers.push(blocker);
    await new Promise<void>((resolveListen) => blocker.listen(0, '127.0.0.1', resolveListen));
    const addr = blocker.address();
    const occupiedPort = typeof addr === 'object' && addr ? addr.port : 0;
    expect(occupiedPort).toBeGreaterThan(0);

    const bridge = createStandaloneStdioBridge({
      dataRoot,
      host: '127.0.0.1',
      port: occupiedPort,
      failoverIntervalMs: 0,
    });
    bridges.push(bridge);

    const status = await bridge.ensureUiServer();
    expect(status.mode).toBe('mcp-only');
    expect(status.url).toBeNull();
    expect(existsSync(daemonLockPath(dataRoot))).toBe(false);
  });
});
