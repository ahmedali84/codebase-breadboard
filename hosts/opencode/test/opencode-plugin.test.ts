import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from '@modelcontextprotocol/ext-apps';
import { AppBridge } from '@modelcontextprotocol/ext-apps/app-bridge';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { BREADBOARD_BRIDGE_METHODS } from '@breadboard/mcp-app/bridge';
import {
  attachOpenCodeBridgeHandlers,
  buildOpenCodeHostContext,
  collectAvailableWorkspaces,
  extractMessageText,
  OPENCODE_BRIDGE_HOST_INFO,
  type OpenCodeBridgeSession,
} from '../src/bridge.js';
import { BREADBOARD_ICON_SVG } from '../src/gui.js';
import { BREADBOARD_OPENCODE_PLUGIN_ID, BreadboardOpenCodeRpc } from '../src/rpc.js';
import { createBreadboardOpenCodePlugin } from '../src/server.js';
import { resolveOpencodeDataRoot } from '../src/storage-root.js';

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

/** Create a connected pair of in-memory MCP JSON-RPC transports for App <-> AppBridge tests. */
function createLinkedTransports(): { clientTransport: Transport; serverTransport: Transport } {
  const clientTransport: Transport = {
    async start() {},
    async send(message: JSONRPCMessage) {
      queueMicrotask(() => {
        serverTransport.onmessage?.(message);
      });
    },
    async close() {
      clientTransport.onclose?.();
    },
  };
  const serverTransport: Transport = {
    async start() {},
    async send(message: JSONRPCMessage) {
      queueMicrotask(() => {
        clientTransport.onmessage?.(message);
      });
    },
    async close() {
      serverTransport.onclose?.();
    },
  };
  return { clientTransport, serverTransport };
}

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
    detectEnvironment: async () => ({
      cbmInstalled: true,
      cbmPath: '/mock/bin/codebase-memory-mcp',
      cbmVersion: '0.1.0-test',
      gitInstalled: true,
      gitPath: '/usr/bin/git',
      checkedAt: new Date().toISOString(),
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

  return {
    plugin,
    workspaceDir,
    dataRoot,
    tools,
    callRpc,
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
  test('registers breadboard id, RPC handlers, and all 4 LLM tools, then cleans up', async () => {
    let htmlLoads = 0;
    const harness = await setupTestOpenCodeServer({
      loadAppHtml: () => {
        htmlLoads += 1;
        return '<!DOCTYPE html><html><body><div id="root"></div></body></html>';
      },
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

    // dispatch handles checkEnvironment + UI state round-trip in isolated dataRoot
    const envRes = await harness.callRpc('dispatch', {
      endpoint: 'checkEnvironment',
      payload: { force: true },
    });
    expect(envRes.data.cbmInstalled).toBe(true);
    expect(envRes.data.cbmPath).toBe('/mock/bin/codebase-memory-mcp');

    await harness.callRpc('dispatch', {
      endpoint: 'saveUiState',
      payload: {
        workspacePath: harness.workspaceDir,
        graphId: 'map',
        state: {
          version: 3,
          railOrder: ['src'],
          pinOrderBySection: {},
          expandedNodes: ['src/index.ts'],
          railColumns: {},
          foldedSections: [],
          hiddenRails: [],
          symbolStates: {},
          lens: { lensId: 'role' },
        },
      },
    });
    const loadedState = await harness.callRpc('dispatch', {
      endpoint: 'getUiState',
      payload: { workspacePath: harness.workspaceDir, graphId: 'map' },
    });
    expect(loadedState.data.state.railOrder).toEqual(['src']);
    expect(loadedState.data.state.lens.lensId).toBe('role');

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

describe('OpenCode AppBridge end-to-end integration', () => {
  test('bridges MCP App tools, prompts, open-file with line selection, copy-text, and workspace switches', async () => {
    const wsA = makeTempDir('bb-oc-bridge-a-');
    const wsB = makeTempDir('bb-oc-bridge-b-');
    mkdirSync(join(wsA, 'src'), { recursive: true });
    writeFileSync(join(wsA, 'src/index.ts'), 'export const answer = 42;\n', 'utf-8');

    const server = await setupTestOpenCodeServer({ workspaceDir: wsA });
    const prompted: Array<{ sessionID: string; text: string }> = [];
    const openedLinks: Array<{ href: string; exact: boolean }> = [];
    const openedLayoutTabs: string[] = [];
    const selections: Array<{ path: string; start: number; end: number }> = [];
    const copiedTexts: string[] = [];
    let linkHandlerAccepts = true;

    let currentSession: OpenCodeBridgeSession = {
      id: 'sess-1',
      key: 'sidecar\nsess-1',
      directory: wsA,
      location: { directory: wsA as any },
      project: { worktree: wsA, worktrees: [{ directory: wsB } as any] } as any,
      server: {
        id: 'sidecar',
        client: {
          rpc: () => ({
            appHtml: (input: unknown) => server.callRpc('appHtml', input),
            dispatch: (input: unknown) => server.callRpc('dispatch', input),
          }),
          session: {
            prompt: async (input: { sessionID: string; text: string }) => {
              prompted.push(input);
              return {} as any;
            },
          },
        } as any,
      },
    };

    const mockScreen = {
      file: {
        resolve: (p: string) => p.replace(/^\.\//, ''),
        selection: {
          set: (path: string, range: { start: number; end: number } | null) => {
            if (range) selections.push({ path, start: range.start, end: range.end });
          },
        },
      },
    } as any;

    const initialHostContext = buildOpenCodeHostContext({
      mode: 'dark',
      monoFont: 'JetBrains Mono',
      visible: true,
      documentRef: null,
    });

    const bridge = new AppBridge(
      null,
      OPENCODE_BRIDGE_HOST_INFO,
      { serverTools: {}, message: {} },
      { hostContext: initialHostContext },
    );

    const { pushWorkspaceUpdate } = attachOpenCodeBridgeHandlers(bridge, {
      getSession: () => currentSession,
      getScreen: () => mockScreen,
      openLink: (link) => {
        openedLinks.push({ href: link.href, exact: link.exact });
        return linkHandlerAccepts;
      },
      openLayoutTab: (key) => {
        openedLayoutTabs.push(key);
      },
      copyText: async (text) => {
        copiedTexts.push(text);
      },
    });

    const { clientTransport, serverTransport } = createLinkedTransports();
    const app = new App({ name: 'Breadboard', version: '0.1.0' }, {}, { autoResize: false });

    const receivedToolResults: Array<Record<string, unknown>> = [];
    app.addEventListener('toolresult', (res) => {
      if (res.structuredContent) receivedToolResults.push(res.structuredContent);
    });

    bridge.addEventListener('initialized', () => {
      void pushWorkspaceUpdate();
    });

    await bridge.connect(serverTransport);
    await app.connect(clientTransport);

    // Verify initial hostContext & custom capability flags
    const hostCtx = app.getHostContext() as any;
    expect(hostCtx?.theme).toBe('dark');
    expect(hostCtx?.breadboardVisible).toBe(true);
    expect(hostCtx?.breadboardHost).toEqual({ openFile: true, copyText: true });
    expect(hostCtx?.styles?.variables?.['--font-mono']).toBe('JetBrains Mono');

    // 1. Resolve workspaces tool
    const resolvedRes = await app.callServerTool({
      name: 'breadboard_app_resolve_workspaces',
      arguments: {},
    });
    expect(resolvedRes.isError).toBeUndefined();
    expect(resolvedRes.structuredContent).toEqual({
      workspacePath: wsA,
      availableWorkspaces: [wsA, wsB],
    });

    // 2. Real RPC tool forwarding through BreadboardOpenCodeRpc -> BreadboardService
    const envRes = await app.callServerTool({
      name: 'breadboard_app_check_environment',
      arguments: { force: false },
    });
    expect(envRes.isError).toBeUndefined();
    expect((envRes.structuredContent as any).cbmInstalled).toBe(true);

    // 3. Unknown app tool returns isError instead of crashing bridge
    const badRes = await app.callServerTool({
      name: 'breadboard_app_unknown_tool',
      arguments: {},
    });
    expect(badRes.isError).toBe(true);

    // 4. Send chat prompt via ui/message -> OpenCode session.prompt
    const msgRes = await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: 'Create an architecture lens for this workspace.' }],
    });
    expect(msgRes.isError).toBeUndefined();
    expect(prompted).toEqual([
      { sessionID: 'sess-1', text: 'Create an architecture lens for this workspace.' },
    ]);

    // 5. Open file with 1-based line number sets selection + routes through ctx.links.open
    const passthroughSchema = {
      safeParse: (data: unknown) => ({ success: true as const, data }),
      parse: (data: unknown) => data,
    } as any;
    const openRes = await app.request(
      {
        method: BREADBOARD_BRIDGE_METHODS.openFile,
        params: { workspacePath: wsA, filePath: './src/index.ts', line: 17 },
      } as any,
      passthroughSchema,
    );
    expect((openRes as any).opened).toBe(true);
    expect(selections).toEqual([{ path: 'src/index.ts', start: 17, end: 17 }]);
    expect(openedLinks).toEqual([{ href: 'src/index.ts', exact: true }]);
    expect(openedLayoutTabs).toEqual([]);

    // 5b. When links.open returns false, falls back to ctx.layout.open('file:<path>')
    linkHandlerAccepts = false;
    await app.request(
      {
        method: BREADBOARD_BRIDGE_METHODS.openFile,
        params: { workspacePath: wsA, filePath: 'src/index.ts' },
      } as any,
      passthroughSchema,
    );
    expect(openedLayoutTabs).toEqual(['file:src/index.ts']);

    // 6. Clipboard delegation via breadboard/copy-text -> ctx.system.copy
    const copyRes = await app.request(
      {
        method: BREADBOARD_BRIDGE_METHODS.copyText,
        params: { text: 'src/index.ts' },
      } as any,
      passthroughSchema,
    );
    expect((copyRes as any).copied).toBe(true);
    expect(copiedTexts).toEqual(['src/index.ts']);

    // 7. Unknown custom method returns JSON-RPC -32601
    await expect(
      app.request({ method: 'breadboard/does-not-exist', params: {} } as any, passthroughSchema),
    ).rejects.toMatchObject({ code: -32601 });

    // 8. Session directory switch pushes updated workspace notification
    currentSession = {
      ...currentSession,
      id: 'sess-2',
      key: 'sidecar\nsess-2',
      directory: wsB,
      location: { directory: wsB as any },
    };
    await pushWorkspaceUpdate();
    await new Promise((r) => setTimeout(r, 15));
    expect(receivedToolResults.at(-1)).toMatchObject({ workspacePath: wsB });

    await app.close();
    await bridge.close();
    await server.cleanup?.();
  });

  test('helpers extract text, deduplicate workspaces, and provide valid OpenCode SVG icon', () => {
    expect(
      extractMessageText([
        { type: 'text', text: '  hello  ' },
        { type: 'text', text: 'world' },
      ]),
    ).toBe('hello\n\nworld');

    const workspaces = collectAvailableWorkspaces(
      {
        id: 's1',
        key: 'k1',
        directory: '/repo/a',
        location: undefined,
        listedProject: { worktree: '/repo/root' },
        project: { worktree: '/repo/root', worktrees: [{ directory: '/repo/a' } as any] } as any,
        server: { id: 'sidecar', client: {} as any },
      },
      '/repo/override',
    );
    expect(workspaces).toEqual({
      workspacePath: '/repo/override',
      availableWorkspaces: ['/repo/override', '/repo/a', '/repo/root'],
    });

    // OpenCode icon guidelines: 16px viewBox, currentColor, zero id attributes
    expect(BREADBOARD_ICON_SVG).toContain('viewBox="0 0 16 16"');
    expect(BREADBOARD_ICON_SVG).toContain('currentColor');
    expect(BREADBOARD_ICON_SVG).not.toMatch(/\bid\s*=/);
  });
});
