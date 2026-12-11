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
import { BreadboardService, resolveWorkspaceStorage } from '@breadboard/core';
import {
  BREADBOARD_APP_RESOURCE_URI,
  BREADBOARD_APP_TOOLS,
  createBreadboardMcpServer,
  isDirectCliExecution,
  wrapMcpAppHtml,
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
    const agyDataRoot = makeTempDir('breadboard-agy-data-');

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
    const agyService = new BreadboardService({
      dataRoot: agyDataRoot,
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

      await agyService.toolSaveCommunityScheme({
        workspacePath: workspace,
        name: 'Antigravity Only',
        prompt: 'Group files for Antigravity.',
        communities: [{ key: 'core', label: 'Core', color: '#4E79A7' }],
        assignments: { 'src/index.ts': 'core' },
      });

      // DSH storage must not see Antigravity's scheme, and Antigravity must not see DSH's UI state.
      const agyUi = agyService.getUiState({ workspacePath: workspace, graphId: 'standard' });
      expect(agyUi.state.railOrder).toEqual([]);
      expect(agyUi.state.nodeStates).toEqual({});

      const dshSchemes = dshService.getCommunitySchemes({ workspacePath: workspace });
      expect(dshSchemes.schemes).toEqual([]);

      const agySchemes = agyService.getCommunitySchemes({ workspacePath: workspace });
      expect(agySchemes.schemes).toHaveLength(1);
      expect(agySchemes.schemes?.[0]?.name).toBe('Antigravity Only');

      const dshPaths = resolveWorkspaceStorage(workspace, dshDataRoot);
      const agyPaths = resolveWorkspaceStorage(workspace, agyDataRoot);
      expect(dshPaths.rootDir).not.toBe(agyPaths.rootDir);
      expect(existsSync(dshPaths.uiStateJsonPath)).toBe(true);
      expect(existsSync(agyPaths.communitiesJsonPath)).toBe(true);
      expect(existsSync(dshPaths.communitiesJsonPath)).toBe(false);
    } finally {
      dshService.dispose();
      agyService.dispose();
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
    const pluginDir = join(tempRoot, 'hosts', 'antigravity');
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

  test('exposes aux_pane entrypoint, ui:// resource, model tools, and app-only RPC tools', async () => {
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
      expect((openTool?._meta as any)?.['com.google.antigravity/ui']?.entrypoints).toEqual([
        { type: 'aux_pane', title: 'Breadboard' },
      ]);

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
      //    and keeps the CallToolResult payload tiny (far below Antigravity's 1 MiB cap).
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
});
