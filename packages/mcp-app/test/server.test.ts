import { afterEach, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ListRootsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import {
  BreadboardService,
  listCachedWorkspaces,
  resolveWorkspaceStorage,
  writeWorkspaceMeta,
} from '@breadboard/core';
import {
  BREADBOARD_APP_RESOURCE_URI,
  BREADBOARD_APP_TOOLS,
  BREADBOARD_EMBED_HOST_READY_KEY,
  ChunkTransferStore,
  createBreadboardMcpServer,
  isBreadboardChunkEnvelope,
  isDirectCliExecution,
  OpencodeEmbedTransport,
  sliceUtf8SafeChunks,
  utf8ByteLength,
  wrapMcpAppHtml,
  type BreadboardChunkEnvelope,
  type OpencodeEmbedWindowLike,
} from '@breadboard/mcp-app';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(dir);
  return dir;
}

function makeWorkspace(): string {
  const root = makeTempDir('breadboard-mcp-ws-');
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'index.ts'), 'export const answer = 42;\n');
  return root;
}

describe('BreadboardService isolated per-harness storage', () => {
  test('keeps UI state and custom community schemes isolated across distinct harness dataRoots', async () => {
    const workspace = makeWorkspace();
    const dshDataRoot = makeTempDir('breadboard-dsh-data-');
    const otherDataRoot = makeTempDir('breadboard-other-data-');

    const dshService = new BreadboardService({
      dataRoot: dshDataRoot,
      detectEnvironment: async () => ({
        cbmPath: null,
        cbmAvailable: false,
        cbmVersion: null,
        gitAvailable: true,
        error: 'missing',
      }),
    });
    const otherService = new BreadboardService({
      dataRoot: otherDataRoot,
      detectEnvironment: async () => ({
        cbmPath: null,
        cbmAvailable: false,
        cbmVersion: null,
        gitAvailable: true,
        error: 'missing',
      }),
    });

    try {
      dshService.saveUiState({
        workspacePath: workspace,
        graphId: 'standard',
        state: {
          railOrder: ['src'],
          pinOrder: {},
          nodeStates: { 'src/index.ts': 'expanded' },
          symbolStates: {},
          railColumns: {},
          hiddenRails: [],
          foldedSections: {},
        },
      });

      await otherService.toolSaveCommunityScheme({
        workspacePath: workspace,
        name: 'Other Harness Only',
        prompt: 'Group files for another harness.',
        communities: [{ key: 'core', label: 'Core', color: '#4E79A7' }],
        assignments: { 'src/index.ts': 'core' },
      });

      // Each harness storage directory stays strictly isolated from the other.
      const otherUi = otherService.getUiState({ workspacePath: workspace, graphId: 'standard' });
      expect(otherUi.state.railOrder).toEqual([]);
      expect(otherUi.state.nodeStates).toEqual({});

      const dshSchemes = dshService.getCommunitySchemes({ workspacePath: workspace });
      expect(dshSchemes.schemes).toEqual([]);

      const otherSchemes = otherService.getCommunitySchemes({ workspacePath: workspace });
      expect(otherSchemes.schemes).toHaveLength(1);
      expect(otherSchemes.schemes?.[0]?.name).toBe('Other Harness Only');

      const dshPaths = resolveWorkspaceStorage(workspace, dshDataRoot);
      const otherPaths = resolveWorkspaceStorage(workspace, otherDataRoot);
      expect(dshPaths.rootDir).not.toBe(otherPaths.rootDir);
      expect(existsSync(dshPaths.uiStateJsonPath)).toBe(true);
      expect(existsSync(otherPaths.communitiesJsonPath)).toBe(true);
      expect(existsSync(dshPaths.communitiesJsonPath)).toBe(false);
    } finally {
      dshService.dispose();
      otherService.dispose();
    }
  });
});

describe('@breadboard/mcp-app server protocol', () => {
  test('wrapMcpAppHtml escapes embedded closing script tags safely', () => {
    const html = wrapMcpAppHtml('console.log("</script><script>alert(1)</script>");');
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html.match(/<\/script>/gi)?.length).toBe(1);
  });

  test('isDirectCliExecution detects direct and symlinked plugin entrypoint paths', () => {
    const tempRoot = makeTempDir('breadboard-mcp-cli-');
    const pluginDir = join(tempRoot, 'hosts', 'mcp');
    const distDir = join(pluginDir, 'dist');
    mkdirSync(distDir, { recursive: true });

    const realServer = join(distDir, 'server.mjs');
    const otherScript = join(distDir, 'other.mjs');
    writeFileSync(realServer, 'export {};\n');
    writeFileSync(otherScript, 'export {};\n');

    const symlinkPluginDir = join(tempRoot, 'linked-plugin');
    symlinkSync(pluginDir, symlinkPluginDir, 'dir');
    const symlinkServerFile = join(tempRoot, 'linked-server.mjs');
    symlinkSync(realServer, symlinkServerFile, 'file');

    const moduleUrl = pathToFileURL(realServer).href;
    expect(isDirectCliExecution(realServer, moduleUrl)).toBe(true);
    expect(isDirectCliExecution(join(symlinkPluginDir, 'dist', 'server.mjs'), moduleUrl)).toBe(
      true,
    );
    expect(isDirectCliExecution(symlinkServerFile, moduleUrl)).toBe(true);
    expect(isDirectCliExecution(otherScript, moduleUrl)).toBe(false);
    expect(isDirectCliExecution(undefined, moduleUrl)).toBe(false);
    expect(isDirectCliExecution('', moduleUrl)).toBe(false);
  });

  test('exposes open_breadboard entrypoint, ui:// resource, model tools, and app-only RPC tools', async () => {
    const workspace = makeWorkspace();
    const dataRoot = makeTempDir('breadboard-mcp-data-');
    const stubHtml = wrapMcpAppHtml('window.__BB_TEST__ = true;');

    const handle = createBreadboardMcpServer({
      dataRoot,
      loadAppHtml: () => stubHtml,
      detectEnvironment: async () => ({
        cbmPath: null,
        cbmAvailable: false,
        cbmVersion: null,
        gitAvailable: true,
        error: 'missing',
      }),
    });

    const client = new Client(
      { name: 'test-host', version: '1.0.0' },
      { capabilities: { roots: {} } },
    );
    client.setRequestHandler(ListRootsRequestSchema, async () => ({
      roots: [{ uri: pathToFileURL(workspace).href, name: 'demo' }],
    }));

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([
      handle.server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      // 1. UI Resource registration & read
      const resources = await client.listResources();
      const appResource = resources.resources.find((r) => r.uri === BREADBOARD_APP_RESOURCE_URI);
      expect(appResource).toBeDefined();
      expect(appResource?.mimeType).toBe(RESOURCE_MIME_TYPE);

      const readRes = await client.readResource({ uri: BREADBOARD_APP_RESOURCE_URI });
      expect(readRes.contents).toHaveLength(1);
      expect(readRes.contents[0]?.mimeType).toBe(RESOURCE_MIME_TYPE);
      expect('text' in readRes.contents[0]! ? readRes.contents[0]!.text : '').toBe(stubHtml);

      // 2. Tools list & metadata assertions
      const listed = await client.listTools();
      const byName = new Map(listed.tools.map((tool) => [tool.name, tool]));

      const openTool = byName.get(BREADBOARD_APP_TOOLS.open);
      expect(openTool).toBeDefined();
      expect((openTool?._meta as any)?.ui?.resourceUri).toBe(BREADBOARD_APP_RESOURCE_URI);
      expect((openTool?._meta as any)?.['ui/resourceUri']).toBe(BREADBOARD_APP_RESOURCE_URI);

      // Model tools are visible to the model (not app-only)
      for (const modelToolName of [
        'breadboard_index',
        'breadboard_graph_summary',
        'breadboard_save_community_scheme',
        'breadboard_manage_community_schemes',
      ]) {
        const tool = byName.get(modelToolName);
        expect(tool).toBeDefined();
        expect((tool?._meta as any)?.ui?.visibility).toBeUndefined();
      }

      // App-only RPC tools declare visibility: ["app"]
      for (const appToolName of [
        BREADBOARD_APP_TOOLS.resolveWorkspaces,
        BREADBOARD_APP_TOOLS.readChunk,
        BREADBOARD_APP_TOOLS.checkEnvironment,
        BREADBOARD_APP_TOOLS.getWorkspaceState,
        BREADBOARD_APP_TOOLS.refreshWorkspace,
        BREADBOARD_APP_TOOLS.getGitLog,
        BREADBOARD_APP_TOOLS.getGitRecency,
        BREADBOARD_APP_TOOLS.getUiState,
        BREADBOARD_APP_TOOLS.saveUiState,
        BREADBOARD_APP_TOOLS.getCommunitySchemes,
        BREADBOARD_APP_TOOLS.deleteCommunityScheme,
      ]) {
        const tool = byName.get(appToolName);
        expect(tool).toBeDefined();
        expect((tool?._meta as any)?.ui?.visibility).toEqual(['app']);
      }

      // 3. Entrypoint launch with `{}` discovers active workspace via MCP roots/list
      //    and keeps the CallToolResult payload compact.
      const opened = await client.callTool({
        name: BREADBOARD_APP_TOOLS.open,
        arguments: {},
      });
      expect(opened.isError).not.toBe(true);
      expect(JSON.stringify(opened).length).toBeLessThan(2048);
      expect((opened.structuredContent as any)?.workspacePath).toBe(
        resolveWorkspaceStorage(workspace, dataRoot).workspacePath,
      );

      // 4. App-only UI state round-trip
      const savedUi = await client.callTool({
        name: BREADBOARD_APP_TOOLS.saveUiState,
        arguments: {
          workspacePath: workspace,
          graphId: 'standard',
          state: {
            railOrder: ['src'],
            pinOrder: { src: ['src/index.ts'] },
            nodeStates: { 'src/index.ts': 'expanded' },
            symbolStates: {},
            railColumns: { src: 2 },
            hiddenRails: [],
            foldedSections: {},
          },
        },
      });
      expect(savedUi.isError).not.toBe(true);

      const loadedUi = await client.callTool({
        name: BREADBOARD_APP_TOOLS.getUiState,
        arguments: { workspacePath: workspace, graphId: 'standard' },
      });
      // App-only responses carry structuredContent without duplicating the payload into content[].text
      expect(loadedUi.content).toEqual([]);
      expect((loadedUi.structuredContent as any)?.state).toMatchObject({
        railOrder: ['src'],
        railColumns: { src: 2 },
        nodeStates: { 'src/index.ts': 'expanded' },
      });

      // 5. Model custom-scheme tool -> live-synced through app-only scheme RPC
      const createdScheme = await client.callTool({
        name: 'breadboard_save_community_scheme',
        arguments: {
          name: 'App Layers',
          prompt: 'Group files by architectural layer.',
          communities: [{ key: 'app', label: 'Application', color: '#4E79A7' }],
          assignments: { 'src/index.ts': 'app' },
        },
      });
      expect(createdScheme.isError).not.toBe(true);
      expect((createdScheme.structuredContent as any)?.lensId).toBe('custom:app-layers');

      const schemesRes = await client.callTool({
        name: BREADBOARD_APP_TOOLS.getCommunitySchemes,
        arguments: { workspacePath: workspace },
      });
      expect((schemesRes.structuredContent as any)?.revision).toBe(1);
      expect((schemesRes.structuredContent as any)?.activatedLensId).toBe('custom:app-layers');
      expect((schemesRes.structuredContent as any)?.schemes).toHaveLength(1);

      const unchangedRes = await client.callTool({
        name: BREADBOARD_APP_TOOLS.getCommunitySchemes,
        arguments: { workspacePath: workspace, sinceRevision: 1 },
      });
      expect((unchangedRes.structuredContent as any)?.changed).toBe(false);

      const deletedRes = await client.callTool({
        name: BREADBOARD_APP_TOOLS.deleteCommunityScheme,
        arguments: { workspacePath: workspace, schemeId: 'app-layers' },
      });
      expect((deletedRes.structuredContent as any)?.deleted).toBe(true);
      expect((deletedRes.structuredContent as any)?.activatedLensId).toBe('coupling');

      // 6. Git log over app-only MCP tool
      execFileSync('git', ['init', '-q'], { cwd: workspace });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: workspace });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: workspace });
      execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: workspace });
      execFileSync('git', ['add', '-A'], { cwd: workspace });
      execFileSync('git', ['commit', '-q', '-m', 'Initial commit'], { cwd: workspace });

      const gitLogRes = await client.callTool({
        name: BREADBOARD_APP_TOOLS.getGitLog,
        arguments: { workspacePath: workspace, limit: 5 },
      });
      expect((gitLogRes.structuredContent as any)?.isGitRepo).toBe(true);
      expect((gitLogRes.structuredContent as any)?.commits?.[0]?.subject).toBe('Initial commit');
    } finally {
      await client.close();
      await handle.close();
    }
  });

  test('chunks large app-only tool payloads into bounded frames and reassembles cleanly', async () => {
    const workspace = makeWorkspace();
    const dataRoot = makeTempDir('breadboard-mcp-chunk-data-');

    // Confirm surrogate-pair and UTF-8 byte boundary safety directly
    const emojiPayload = `${'a'.repeat(15)}🚀🔥${'é'.repeat(20)}`;
    const safeChunks = sliceUtf8SafeChunks(emojiPayload, 16);
    expect(safeChunks.join('')).toBe(emojiPayload);
    for (const chunk of safeChunks) {
      expect(utf8ByteLength(chunk)).toBeLessThanOrEqual(16);
    }

    // Confirm ChunkTransferStore TTL eviction and maxTransfers cap
    let fakeNow = 1000;
    const store = new ChunkTransferStore({
      ttlMs: 5000,
      maxTransfers: 2,
      now: () => fakeNow,
    });
    const t1 = store.create('a'.repeat(100), 32);
    const t2 = store.create('b'.repeat(100), 32);
    const t3 = store.create('c'.repeat(100), 32);
    expect(store.size).toBe(2);
    expect(store.read(t1.transferId, 1)).toBeNull();
    expect(store.read(t2.transferId, 1)).not.toBeNull();
    fakeNow += 6000;
    expect(store.read(t3.transferId, 1)).toBeNull();
    expect(store.size).toBe(0);

    // End-to-end MCP client/server chunked response with a tiny inline budget
    const handle = createBreadboardMcpServer({
      dataRoot,
      loadAppHtml: () => wrapMcpAppHtml('window.__BB_TEST__ = true;'),
      maxInlinePayloadBytes: 128,
      chunkSizeBytes: 64,
      detectEnvironment: async () => ({
        cbmPath: null,
        cbmAvailable: false,
        cbmVersion: null,
        gitAvailable: true,
        error: 'missing',
      }),
    });

    const client = new Client({ name: 'test-chunk-host', version: '1.0.0' }, {});
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([
      handle.server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const savedState = {
        railOrder: ['packages', 'hosts', 'scripts', 'docs', 'tests'],
        pinOrder: {
          packages: ['packages/core/src/projection.ts', 'packages/mcp-app/src/server.ts'],
        },
        nodeStates: { 'packages/core/src/projection.ts': 'expanded' as const },
        symbolStates: {},
        railColumns: { packages: 2 },
        hiddenRails: [],
        foldedSections: {},
      };

      const saveRes = await client.callTool({
        name: BREADBOARD_APP_TOOLS.saveUiState,
        arguments: {
          workspacePath: workspace,
          graphId: 'standard',
          state: savedState,
        },
      });
      expect(saveRes.isError).not.toBe(true);
      expect(saveRes.content).toEqual([]);
      expect(isBreadboardChunkEnvelope(saveRes.structuredContent)).toBe(true);

      const first = saveRes.structuredContent as unknown as BreadboardChunkEnvelope;
      expect(first.chunkIndex).toBe(0);
      expect(first.totalChunks).toBeGreaterThan(2);

      // Fetch remaining chunks out of order to verify parallel-safe reassembly
      const parts: string[] = new Array<string>(first.totalChunks);
      parts[0] = first.data;
      for (let i = first.totalChunks - 1; i >= 1; i -= 1) {
        const chunkRes = await client.callTool({
          name: BREADBOARD_APP_TOOLS.readChunk,
          arguments: { transferId: first.transferId, chunkIndex: i },
        });
        expect(chunkRes.isError).not.toBe(true);
        expect(chunkRes.content).toEqual([]);
        expect(isBreadboardChunkEnvelope(chunkRes.structuredContent)).toBe(true);
        const envelope = chunkRes.structuredContent as unknown as BreadboardChunkEnvelope;
        expect(utf8ByteLength(envelope.data)).toBeLessThanOrEqual(64);
        parts[i] = envelope.data;
      }

      const reassembled = JSON.parse(parts.join('')) as {
        graphId: string;
        state: { railOrder: string[]; railColumns: Record<string, number> };
      };
      expect(reassembled.graphId).toBe('standard');
      expect(reassembled.state.railOrder).toEqual(savedState.railOrder);
      expect(reassembled.state.railColumns).toEqual(savedState.railColumns);

      // Once all chunks have been consumed, the transfer is evicted cleanly
      const expiredRes = await client.callTool({
        name: BREADBOARD_APP_TOOLS.readChunk,
        arguments: { transferId: first.transferId, chunkIndex: 1 },
      });
      expect(expiredRes.isError).toBe(true);
    } finally {
      await client.close();
      await handle.close();
    }
  });

  test('hydrates availableWorkspaces from cached meta.json when host advertises no roots', async () => {
    const wsOlder = makeWorkspace();
    const wsNewer = makeWorkspace();
    const wsDeleted = makeWorkspace();
    const dataRoot = makeTempDir('breadboard-mcp-cached-ws-');

    const olderPaths = resolveWorkspaceStorage(wsOlder, dataRoot);
    const newerPaths = resolveWorkspaceStorage(wsNewer, dataRoot);
    const deletedPaths = resolveWorkspaceStorage(wsDeleted, dataRoot);

    writeWorkspaceMeta(olderPaths, {
      workspacePath: olderPaths.workspacePath,
      lastIndexedAt: '2026-12-11T18:00:00.000Z',
      indexedCommit: null,
      durationMs: 100,
      empty: false,
      detectedCodeFiles: 10,
    });
    writeWorkspaceMeta(newerPaths, {
      workspacePath: newerPaths.workspacePath,
      lastIndexedAt: '2026-12-12T06:00:00.000Z',
      indexedCommit: null,
      durationMs: 200,
      empty: false,
      detectedCodeFiles: 25,
    });
    writeWorkspaceMeta(deletedPaths, {
      workspacePath: deletedPaths.workspacePath,
      lastIndexedAt: '2026-12-12T07:00:00.000Z',
      indexedCommit: null,
      durationMs: 50,
      empty: false,
      detectedCodeFiles: 3,
    });
    rmSync(wsDeleted, { recursive: true, force: true });

    expect(listCachedWorkspaces(dataRoot).map((m) => m.workspacePath)).toEqual([
      newerPaths.workspacePath,
      olderPaths.workspacePath,
    ]);

    const handle = createBreadboardMcpServer({
      dataRoot,
      loadAppHtml: () => wrapMcpAppHtml('window.__BB_TEST__ = true;'),
      detectEnvironment: async () => ({
        cbmPath: null,
        cbmAvailable: false,
        cbmVersion: null,
        gitAvailable: true,
        error: 'missing',
      }),
    });

    const client = new Client({ name: 'test-no-roots-host', version: '1.0.0' }, {});
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([
      handle.server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const opened = await client.callTool({
        name: BREADBOARD_APP_TOOLS.open,
        arguments: {},
      });
      expect(opened.isError).not.toBe(true);
      expect((opened.structuredContent as any)?.workspacePath).toBeNull();
      expect((opened.structuredContent as any)?.availableWorkspaces).toEqual([
        newerPaths.workspacePath,
        olderPaths.workspacePath,
      ]);

      const resolved = await client.callTool({
        name: BREADBOARD_APP_TOOLS.resolveWorkspaces,
        arguments: {},
      });
      expect(resolved.isError).not.toBe(true);
      expect((resolved.structuredContent as any)?.workspacePath).toBeNull();
      expect((resolved.structuredContent as any)?.availableWorkspaces).toEqual([
        newerPaths.workspacePath,
        olderPaths.workspacePath,
      ]);
    } finally {
      await client.close();
      await handle.close();
    }
  });

  test('OpencodeEmbedTransport buffers early messages until Rune bridge installs and forwards JSON-RPC', async () => {
    const listeners = new Map<string, Set<(event: Event) => void>>();
    const postedToHost: unknown[] = [];
    const receivedFromHost: unknown[] = [];

    const mockWindow: OpencodeEmbedWindowLike & {
      opencode?: { postMessage?: (payload: unknown) => void };
    } = {
      addEventListener(type, listener) {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(listener);
      },
      removeEventListener(type, listener) {
        listeners.get(type)?.delete(listener);
      },
    };

    const emitHostEvent = (detail: unknown) => {
      for (const fn of listeners.get('opencode:message') ?? []) {
        fn({ detail } as unknown as Event);
      }
    };

    const transport = new OpencodeEmbedTransport(mockWindow);
    transport.onmessage = (msg) => {
      receivedFromHost.push(msg);
    };

    await transport.start();

    // Outbound message sent before Rune installs `window.opencode.postMessage` stays buffered.
    const initReq = { jsonrpc: '2.0' as const, id: 1, method: 'ui/initialize', params: {} };
    await transport.send(initReq);
    expect(postedToHost).toEqual([]);

    // Rune's `sync_ready_embed` installs `window.opencode.postMessage` then emits host-ready.
    mockWindow.opencode = {
      postMessage: (payload) => {
        postedToHost.push(payload);
      },
    };
    emitHostEvent({ [BREADBOARD_EMBED_HOST_READY_KEY]: true });
    expect(postedToHost).toEqual([initReq]);

    // Non-JSON-RPC control payloads are ignored while valid JSON-RPC frames reach onmessage.
    emitHostEvent({ unrelated: true });
    const initResp = { jsonrpc: '2.0' as const, id: 1, result: { ok: true } };
    emitHostEvent(initResp);
    expect(receivedFromHost).toEqual([initResp]);

    // Subsequent messages post immediately without buffering.
    const nextNote = { jsonrpc: '2.0' as const, method: 'ui/notifications/initialized' };
    await transport.send(nextNote);
    expect(postedToHost).toEqual([initReq, nextNote]);

    let closed = false;
    transport.onclose = () => {
      closed = true;
    };
    await transport.close();
    expect(closed).toBe(true);
    expect(listeners.get('opencode:message')?.size ?? 0).toBe(0);
  });
});
