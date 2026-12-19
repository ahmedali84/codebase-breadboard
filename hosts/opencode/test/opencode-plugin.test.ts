import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { App } from '@modelcontextprotocol/ext-apps';
import {
  BREADBOARD_BRIDGE_METHODS,
  isBreadboardChunkEnvelope,
  OpencodeEmbedTransport,
  type BreadboardChunkEnvelope,
  type OpencodeEmbedWindowLike,
} from '@breadboard/mcp-app';
import { BREADBOARD_OPENCODE_PLUGIN_ID, BreadboardOpenCodeRpc } from '../src/rpc.js';
import {
  createBreadboardOpenCodePlugin,
  OPENCODE_CHUNK_SIZE_BYTES,
  OPENCODE_MAX_INLINE_PAYLOAD_BYTES,
} from '../src/server.js';
import { resolveOpencodeDataRoot } from '../src/storage-root.js';

const require = createRequire(import.meta.url);
const runeBridge = require('../gui/bridge.js') as {
  readonly OPENCODE_BRIDGE_HOST_INFO: { readonly name: string; readonly version: string };
  readonly DEFAULT_RPC_TIMEOUT_SECONDS: number;
  readonly BREADBOARD_EMBED_HOST_READY_KEY: string;
  readonly extractMessageText: (content: unknown) => string;
  readonly collectAvailableWorkspaces: (
    session: { readonly id: string; readonly serverId?: string; readonly directory?: string } | null,
    sessionsList: ReadonlyArray<{ readonly id: string; readonly serverId?: string; readonly directory?: string }>,
    explicitWorkspacePath?: string,
  ) => { readonly workspacePath: string | null; readonly availableWorkspaces: string[] };
  readonly buildRuneHostContext: (input: {
    readonly theme: {
      IsDark: () => boolean;
      Resolve: (token: string) => string;
      Font: (family: 'sans' | 'mono') => string;
    };
    readonly visible: boolean;
  }) => Record<string, any>;
  readonly unwrapRpcOutput: (res: {
    readonly ok: boolean;
    readonly status: number;
    readonly json?: any;
    readonly text?: string;
    readonly error?: string;
  }) => any;
  readonly createEmbedBridgeController: (deps: Record<string, any>) => {
    handleMessage: (payload: unknown) => Promise<void>;
    isInitialized: () => boolean;
    reset: () => void;
    sendHostReady: () => boolean;
    pushHostContext: () => boolean;
    pushWorkspaceUpdate: (explicitWorkspacePath?: string) => boolean;
  };
};

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

interface RegisteredTool {
  readonly name: string;
  readonly description: string;
  readonly input: unknown;
  readonly execute: (input: unknown, ctx: unknown) => Promise<{
    readonly content?: string;
    readonly metadata?: Record<string, unknown>;
  }>;
}

async function setupTestOpenCodeServer(options?: {
  workspaceDir?: string;
  dataRoot?: string;
  pluginOptions?: Record<string, unknown>;
  loadAppHtml?: () => string;
  maxInlinePayloadBytes?: number;
  chunkSizeBytes?: number;
}) {
  const workspaceDir = options?.workspaceDir ?? makeTempDir('bb-oc-ws-');
  const dataRoot = options?.dataRoot ?? makeTempDir('bb-oc-data-');
  let rpcHandlers: Record<string, (input: unknown, ctx: any) => Promise<any>> | null = null;
  let rpcDisposed = false;
  let toolsDisposed = false;
  const tools = new Map<string, RegisteredTool>();

  const plugin = createBreadboardOpenCodePlugin({
    dataRoot: options?.pluginOptions ? undefined : dataRoot,
    loadAppHtml: options?.loadAppHtml ?? (() => '<!DOCTYPE html><div id="root"></div>'),
    maxInlinePayloadBytes: options?.maxInlinePayloadBytes,
    chunkSizeBytes: options?.chunkSizeBytes,
    detectEnvironment: async () => ({
      cbmPath: '/mock/bin/codebase-memory-mcp',
      cbmAvailable: true,
      cbmVersion: '0.1.0-test',
      gitAvailable: true,
    }),
  });

  const mockCtx = {
    location: { directory: workspaceDir },
    options: options?.pluginOptions ?? {},
    rpc: {
      async register(_def: unknown, handlers: any) {
        rpcHandlers = handlers;
        return {
          events: { emit: async () => {} },
          async dispose() {
            rpcDisposed = true;
          },
        };
      },
    },
    tool: {
      async transform(cb: (editor: any) => void) {
        cb({
          add(tool: RegisteredTool) {
            tools.set(tool.name, tool);
          },
        });
        return {
          async dispose() {
            toolsDisposed = true;
          },
        };
      },
    },
  };

  const cleanup = await plugin.setup(mockCtx as any);

  const callRpc = async (method: 'appHtml' | 'dispatch', input: unknown) => {
    if (!rpcHandlers?.[method]) throw new Error(`RPC method not registered: ${method}`);
    const result = await rpcHandlers[method](input, {
      signal: new AbortController().signal,
      error: (type: string, message: string, data?: unknown) => ({
        __rpcError: true,
        type,
        message,
        data,
      }),
    });
    if (result && typeof result === 'object' && '__rpcError' in result) {
      throw { type: result.type, message: result.message, data: result.data };
    }
    return result;
  };

  /** Simulate Rune's `Server.RpcAsync("breadboard", method, input)` HTTP wrapper. */
  const callServerRpcAsync = async (_rpcId: string, method: 'appHtml' | 'dispatch', input: unknown) => {
    try {
      const output = await callRpc(method, input);
      return { ok: true, status: 200, json: { output }, text: '' };
    } catch (err: any) {
      return {
        ok: false,
        status: err?.data?.status ?? 500,
        json: { type: err?.type ?? 'service_error', message: err?.message ?? String(err), data: err?.data },
        text: err?.message ?? String(err),
      };
    }
  };

  return {
    plugin,
    workspaceDir,
    dataRoot,
    tools,
    callRpc,
    callServerRpcAsync,
    cleanup,
    isDisposed: () => ({ rpcDisposed, toolsDisposed }),
  };
}

describe('resolveOpencodeDataRoot', () => {
  test('uses XDG_DATA_HOME/opencode/breadboard by default, keeping storage isolated', () => {
    const dir = resolveOpencodeDataRoot({}, { XDG_DATA_HOME: '/tmp/custom-xdg' });
    expect(dir).toBe('/tmp/custom-xdg/opencode/breadboard');
  });

  test('respects options.dataDir and gives BREADBOARD_OPENCODE_DATA_DIR highest priority', () => {
    const fromOption = resolveOpencodeDataRoot(
      { dataDir: '/tmp/oc-opt-data' },
      { XDG_DATA_HOME: '/tmp/custom-xdg' },
    );
    expect(fromOption).toBe('/tmp/oc-opt-data');

    const fromEnv = resolveOpencodeDataRoot(
      { dataDir: '/tmp/oc-opt-data' },
      {
        XDG_DATA_HOME: '/tmp/custom-xdg',
        BREADBOARD_OPENCODE_DATA_DIR: '/tmp/oc-env-data',
      },
    );
    expect(fromEnv).toBe('/tmp/oc-env-data');
  });
});

describe('OpenCode server plugin', () => {
  test('registers breadboard id, RPC handlers, chunked transfer, and all 4 LLM tools, then cleans up', async () => {
    let htmlLoads = 0;
    const harness = await setupTestOpenCodeServer({
      loadAppHtml: () => {
        htmlLoads += 1;
        return '<!DOCTYPE html><html><body><div id="root"></div></body></html>';
      },
      maxInlinePayloadBytes: 120,
      chunkSizeBytes: 64,
    });

    expect(harness.plugin.id).toBe(BREADBOARD_OPENCODE_PLUGIN_ID);
    expect(BreadboardOpenCodeRpc.id).toBe(BREADBOARD_OPENCODE_PLUGIN_ID);
    expect([...harness.tools.keys()].sort()).toEqual([
      'breadboard_graph_summary',
      'breadboard_index',
      'breadboard_manage_community_schemes',
      'breadboard_save_community_scheme',
    ]);

    // appHtml caches the HTML string across repeated calls
    const first = await harness.callRpc('appHtml', {});
    const second = await harness.callRpc('appHtml', {});
    expect(first.html).toContain('<div id="root"></div>');
    expect(second.html).toBe(first.html);
    expect(htmlLoads).toBe(1);

    // dispatch chunks oversized payloads and serves subsequent slices via readChunk
    const savedRes = await harness.callRpc('dispatch', {
      endpoint: 'saveUiState',
      payload: {
        workspacePath: harness.workspaceDir,
        graphId: 'map',
        state: {
          version: 3,
          railOrder: ['packages', 'hosts', 'scripts', 'docs'],
          pinOrder: { packages: ['packages/core/src/index.ts'] },
          nodeStates: { 'packages/core/src/index.ts': 'expanded' },
          symbolStates: {},
          railColumns: { packages: 2 },
          hiddenRails: [],
          foldedSections: {},
          lens: { lensId: 'role' },
        },
      },
    });
    expect(isBreadboardChunkEnvelope(savedRes.data)).toBe(true);
    const firstChunk = savedRes.data as BreadboardChunkEnvelope;
    expect(firstChunk.chunkIndex).toBe(0);
    expect(firstChunk.totalChunks).toBeGreaterThan(1);

    const parts: string[] = [firstChunk.data];
    for (let i = 1; i < firstChunk.totalChunks; i += 1) {
      const nextChunk = await harness.callRpc('dispatch', {
        endpoint: 'readChunk',
        payload: { transferId: firstChunk.transferId, chunkIndex: i },
      });
      expect(isBreadboardChunkEnvelope(nextChunk.data)).toBe(true);
      parts.push((nextChunk.data as BreadboardChunkEnvelope).data);
    }
    const reassembled = JSON.parse(parts.join('')) as { state: { railOrder: string[]; lens: { lensId: string } } };
    expect(reassembled.state.railOrder).toEqual(['packages', 'hosts', 'scripts', 'docs']);
    expect(reassembled.state.lens.lensId).toBe('role');

    // Consumed transfer returns 410 chunk_not_found
    await expect(
      harness.callRpc('dispatch', {
        endpoint: 'readChunk',
        payload: { transferId: firstChunk.transferId, chunkIndex: 1 },
      }),
    ).rejects.toMatchObject({
      type: 'service_error',
      data: { code: 'chunk_not_found', status: 410 },
    });

    // Structured error mapping on invalid RPC endpoint
    await expect(
      harness.callRpc('dispatch', { endpoint: 'nonexistentEndpoint', payload: {} }),
    ).rejects.toMatchObject({
      type: 'service_error',
      data: { status: 404 },
    });

    // Manage community schemes tool defaults workspacePath to ctx.location.directory
    const manageTool = harness.tools.get('breadboard_manage_community_schemes')!;
    const listRes = await manageTool.execute({ action: 'list' }, {});
    expect(listRes.content).toContain('Saved custom schemes: none');
    expect(listRes.metadata?.workspacePath).toBe(harness.workspaceDir);

    const activateRes = await manageTool.execute({ action: 'activate', id: 'role' }, {});
    expect(activateRes.metadata?.activeLensId).toBe('role');

    // Cleanup disposes registrations cleanly
    expect(typeof harness.cleanup).toBe('function');
    await harness.cleanup!();
    expect(harness.isDisposed()).toEqual({ rpcDisposed: true, toolsDisposed: true });
  });
});

describe('OpenCode Rune Psychoscript embed bridge end-to-end integration', () => {
  test('connects App + OpencodeEmbedTransport to gui/bridge.js and forwards RPC, chunking, theme, prompts, open-file, and clipboard', async () => {
    const wsA = makeTempDir('bb-oc-rune-a-');
    const wsB = makeTempDir('bb-oc-rune-b-');
    mkdirSync(join(wsA, 'src'), { recursive: true });
    writeFileSync(join(wsA, 'src/index.ts'), 'export const answer = 42;\n', 'utf-8');

    const server = await setupTestOpenCodeServer({
      workspaceDir: wsA,
      maxInlinePayloadBytes: 128,
      chunkSizeBytes: 64,
    });

    let currentSession = { id: 'sess-1', serverId: 'local', directory: wsA };
    let allSessions = [
      { id: 'sess-1', serverId: 'local', directory: wsA },
      { id: 'sess-2', serverId: 'local', directory: wsB },
      { id: 'sess-remote', serverId: 'remote-1', directory: '/remote/repo' },
    ];
    let isDark = true;
    let visible = true;

    const prompted: Array<{ sessionId: string; text: string }> = [];
    const openedFiles: Array<{ sessionId: string; filePath: string; line?: number }> = [];
    const copiedTexts: string[] = [];

    // Simulated Rune `ui.embed` window with deferred `window.opencode.postMessage` install.
    const listeners = new Map<string, Set<(event: Event) => void>>();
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

    const emitToEmbed = (payload: unknown) => {
      queueMicrotask(() => {
        for (const fn of listeners.get('opencode:message') ?? []) {
          fn({ detail: payload } as unknown as Event);
        }
      });
    };

    const controller = runeBridge.createEmbedBridgeController({
      postMessage: (payload: unknown) => {
        emitToEmbed(payload);
        return true;
      },
      getSession: () => currentSession,
      listSessions: () => allSessions,
      getTheme: () => ({
        IsDark: () => isDark,
        Resolve: (token: string) =>
          token === 'bg-base' ? (isDark ? '#0f141cff' : '#ffffffff') : '#334455ff',
        Font: (family: 'sans' | 'mono') => (family === 'mono' ? 'JetBrains Mono' : 'Inter'),
      }),
      isVisible: () => visible,
      callRpc: (rpcId: string, method: 'appHtml' | 'dispatch', input: unknown) =>
        server.callServerRpcAsync(rpcId, method, input),
      sendPrompt: async (session: { id: string }, text: string) => {
        prompted.push({ sessionId: session.id, text });
        return { ok: true, status: 200, json: {}, text: '' };
      },
      openFile: (session: { id: string }, filePath: string, line?: number) => {
        openedFiles.push({ sessionId: session.id, filePath, line });
        return { opened: true };
      },
      copyText: (text: string) => {
        copiedTexts.push(text);
        return true;
      },
    });

    const transport = new OpencodeEmbedTransport(mockWindow);
    const app = new App({ name: 'Breadboard', version: '0.1.0' }, {}, { autoResize: false });

    const receivedToolResults: Array<Record<string, unknown>> = [];
    const receivedHostContexts: Array<Record<string, unknown>> = [];
    app.addEventListener('toolresult', (res) => {
      if (res.structuredContent) receivedToolResults.push(res.structuredContent);
    });
    app.addEventListener('hostcontextchanged', (ctx) => {
      receivedHostContexts.push(ctx as Record<string, unknown>);
    });

    // Start connecting BEFORE Rune installs `window.opencode.postMessage` (proves zero race).
    const connectPromise = app.connect(transport);

    // Now simulate Rune `sync_ready_embed` installing `window.opencode.postMessage` and sending host-ready.
    mockWindow.opencode = {
      postMessage: (payload) => {
        queueMicrotask(() => {
          void controller.handleMessage(payload);
        });
      },
    };
    controller.sendHostReady();

    await connectPromise;
    await new Promise((r) => setTimeout(r, 15));

    // Verify initial hostContext mapped from Rune Theme.Resolve + Theme.Font
    const hostCtx = app.getHostContext() as any;
    expect(controller.isInitialized()).toBe(true);
    expect(hostCtx?.theme).toBe('dark');
    expect(hostCtx?.breadboardVisible).toBe(true);
    expect(hostCtx?.breadboardHost).toEqual({ openFile: true, copyText: true });
    expect(hostCtx?.styles?.variables?.['--color-background-primary']).toBe('#0f141cff');
    expect(hostCtx?.styles?.variables?.['--font-mono']).toBe('JetBrains Mono');
    expect(hostCtx?.styles?.variables?.['--font-sans']).toBe('Inter');

    // Initial workspace push should already have landed from `ui/notifications/initialized`
    expect(receivedToolResults.at(-1)).toEqual({
      workspacePath: wsA,
      availableWorkspaces: [wsA, wsB],
    });

    // 1. Live theme & visibility update
    isDark = false;
    visible = false;
    controller.pushHostContext();
    await new Promise((r) => setTimeout(r, 15));
    expect(receivedHostContexts.at(-1)).toMatchObject({
      theme: 'light',
      breadboardVisible: false,
      styles: { variables: { '--color-background-primary': '#ffffffff' } },
    });

    // 2. Resolve workspaces tool (filters out other server's sessions)
    const resolvedRes = await app.callServerTool({
      name: 'breadboard_app_resolve_workspaces',
      arguments: {},
    });
    expect(resolvedRes.isError).toBeUndefined();
    expect(resolvedRes.structuredContent).toEqual({
      workspacePath: wsA,
      availableWorkspaces: [wsA, wsB],
    });

    // 3. Large RPC response chunked by server.ts + reassembled via breadboard_app_read_chunk
    const saveRes = await app.callServerTool({
      name: 'breadboard_app_save_ui_state',
      arguments: {
        workspacePath: wsA,
        graphId: 'map',
        state: {
          railOrder: ['src', 'packages', 'hosts', 'scripts'],
          pinOrder: { src: ['src/index.ts'] },
          nodeStates: { 'src/index.ts': 'expanded' },
          symbolStates: {},
          railColumns: { src: 2 },
          hiddenRails: [],
          foldedSections: {},
        },
      },
    });
    expect(saveRes.isError).toBeUndefined();
    expect(isBreadboardChunkEnvelope(saveRes.structuredContent)).toBe(true);
    const first = saveRes.structuredContent as unknown as BreadboardChunkEnvelope;
    const chunks = [first.data];
    for (let i = 1; i < first.totalChunks; i += 1) {
      const chunkRes = await app.callServerTool({
        name: 'breadboard_app_read_chunk',
        arguments: { transferId: first.transferId, chunkIndex: i },
      });
      expect(chunkRes.isError).toBeUndefined();
      chunks.push((chunkRes.structuredContent as unknown as BreadboardChunkEnvelope).data);
    }
    expect(JSON.parse(chunks.join('')).state.railOrder).toEqual(['src', 'packages', 'hosts', 'scripts']);

    // 4. Unknown app tool returns isError instead of crashing bridge
    const badRes = await app.callServerTool({
      name: 'breadboard_app_unknown_tool',
      arguments: {},
    });
    expect(badRes.isError).toBe(true);

    // 5. Send chat prompt via ui/message -> OpenCode session prompt endpoint
    const msgRes = await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: 'Create an architecture lens for this workspace.' }],
    });
    expect(msgRes.isError).toBeUndefined();
    expect(prompted).toEqual([
      { sessionId: 'sess-1', text: 'Create an architecture lens for this workspace.' },
    ]);

    // 6. Open file with 1-based line number (and cross-worktree path resolution)
    const passthroughSchema = {
      safeParse: (data: unknown) => ({ success: true as const, data }),
      parse: (data: unknown) => data,
    } as any;
    const openRes = await app.request(
      {
        method: BREADBOARD_BRIDGE_METHODS.openFile,
        params: { workspacePath: wsA, filePath: 'src/index.ts', line: 17 },
      } as any,
      passthroughSchema,
    );
    expect((openRes as any).opened).toBe(true);
    expect(openedFiles[0]).toEqual({ sessionId: 'sess-1', filePath: 'src/index.ts', line: 17 });

    // Cross-worktree relative path expands against workspacePath so it never opens wrong session file
    await app.request(
      {
        method: BREADBOARD_BRIDGE_METHODS.openFile,
        params: { workspacePath: wsB, filePath: 'src/other.ts', line: 9 },
      } as any,
      passthroughSchema,
    );
    expect(openedFiles[1]).toEqual({
      sessionId: 'sess-1',
      filePath: `${wsB}/src/other.ts`,
      line: 9,
    });

    // 7. Clipboard delegation via breadboard/copy-text -> System.CopyText
    const copyRes = await app.request(
      {
        method: BREADBOARD_BRIDGE_METHODS.copyText,
        params: { text: 'src/index.ts' },
      } as any,
      passthroughSchema,
    );
    expect((copyRes as any).copied).toBe(true);
    expect(copiedTexts).toEqual(['src/index.ts']);

    // 8. Unknown custom method returns JSON-RPC -32601
    await expect(
      app.request({ method: 'breadboard/does-not-exist', params: {} } as any, passthroughSchema),
    ).rejects.toMatchObject({ code: -32601 });

    // 9. Session directory switch pushes updated workspace notification
    currentSession = { id: 'sess-2', serverId: 'local', directory: wsB };
    controller.pushWorkspaceUpdate();
    await new Promise((r) => setTimeout(r, 15));
    expect(receivedToolResults.at(-1)).toMatchObject({ workspacePath: wsB });

    await app.close();
    await server.cleanup?.();
  });

  test('helpers extract text, unwrap RPC outputs, deduplicate workspaces, and ship valid Rune SVG icon', () => {
    expect(
      runeBridge.extractMessageText([
        { type: 'text', text: '  hello  ' },
        { type: 'text', text: 'world' },
      ]),
    ).toBe('hello\n\nworld');

    expect(
      runeBridge.unwrapRpcOutput({ ok: true, status: 200, json: { output: { html: '<div/>' } } }),
    ).toEqual({ html: '<div/>' });
    expect(() =>
      runeBridge.unwrapRpcOutput({
        ok: false,
        status: 503,
        json: { type: 'rpc.unavailable', message: 'Plugin booting' },
      }),
    ).toThrow('Plugin booting');

    const workspaces = runeBridge.collectAvailableWorkspaces(
      { id: 's1', serverId: 'local', directory: '/repo/a' },
      [
        { id: 's2', serverId: 'local', directory: '/repo/b' },
        { id: 's3', serverId: 'other', directory: '/repo/other' },
      ],
      '/repo/override',
    );
    expect(workspaces).toEqual({
      workspacePath: '/repo/override',
      availableWorkspaces: ['/repo/override', '/repo/a', '/repo/b'],
    });

    const svgPath = resolve(dirname(fileURLToPath(import.meta.url)), '../gui/icons/breadboard.svg');
    const svg = readFileSync(svgPath, 'utf8');
    expect(svg).toContain('viewBox="0 0 16 16"');
    expect(svg).toContain('currentColor');
    expect(svg).not.toMatch(/\bid\s*=/);
  });

  test('fails fast with JSON-RPC -32603 when Embeds.PostMessage rejects a reply and bounds RPC timeout', async () => {
    expect(OPENCODE_MAX_INLINE_PAYLOAD_BYTES).toBe(96 * 1024);
    expect(OPENCODE_CHUNK_SIZE_BYTES).toBe(96 * 1024);

    const posted: Array<Record<string, any>> = [];
    const errors: string[] = [];
    const rpcOptions: Array<Record<string, any> | undefined> = [];

    const controller = runeBridge.createEmbedBridgeController({
      postMessage: (payload: Record<string, any>) => {
        // Simulate Rune rejecting a large result payload while still delivering a tiny error reply.
        if (payload && payload.result) {
          return false;
        }
        posted.push(payload);
        return true;
      },
      getSession: () => ({ id: 'sess-1', serverId: 'remote-vps', directory: '/repo/ws' }),
      listSessions: () => [],
      getTheme: () => ({
        IsDark: () => true,
        Resolve: () => '#112233ff',
        Font: () => 'Inter',
      }),
      isVisible: () => true,
      callRpc: async (
        _rpcId: string,
        _method: string,
        _input: unknown,
        options?: Record<string, any>,
      ) => {
        rpcOptions.push(options);
        return { ok: true, status: 200, json: { output: { data: { ok: true } } }, text: '' };
      },
      sendPrompt: async () => ({ ok: true, status: 200 }),
      openFile: () => ({ opened: true }),
      copyText: () => true,
      onError: (msg: string) => errors.push(msg),
    });

    await controller.handleMessage({
      jsonrpc: '2.0',
      id: 99,
      method: 'tools/call',
      params: { name: 'breadboard_app_check_environment', arguments: { force: false } },
    });

    expect(rpcOptions).toEqual([
      {
        server: 'remote-vps',
        directory: '/repo/ws',
        timeout: runeBridge.DEFAULT_RPC_TIMEOUT_SECONDS,
      },
    ]);
    expect(posted).toEqual([
      {
        jsonrpc: '2.0',
        id: 99,
        error: {
          code: -32603,
          message:
            'OpenCode Embeds.PostMessage rejected reply payload (payload too large or embed closed).',
        },
      },
    ]);
    expect(errors.length).toBe(1);
    expect(errors[0]).toContain('replyResult(id=99)');
  });
});
