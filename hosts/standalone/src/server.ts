import { randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BreadboardService,
  BreadboardServiceError,
  canonicalWorkspacePath,
  type BreadboardEngineOptions,
  type BreadboardRpcPayload,
} from '@breadboard/core';
import {
  createBreadboardMcpServer,
  type BreadboardMcpActivityEvent,
  type BreadboardMcpServerHandle,
} from '@breadboard/mcp-app';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { readWorkspaceFileDiffForPreview, readWorkspaceFileForPreview } from './file-preview.js';
import type {
  FsCompletionEntry,
  FsCompletionResponse,
  McpActivityRecord,
  StandaloneServerInfo,
  StandaloneSettings,
  StandaloneSseEvent,
} from './shared-types.js';
import {
  buildWorkspaceSummaries,
  DEFAULT_STANDALONE_HOST,
  DEFAULT_STANDALONE_PORT,
  readStandaloneSettings,
  recordOpenedWorkspace,
  removeRecentWorkspace,
  resolveStandaloneDataRoot,
  setWorkspacePinned,
  writeStandaloneSettings,
  type McpWorkspacePresence,
} from './storage-root.js';
import { WorkspaceFileWatcher } from './watcher.js';

function readStandalonePackageVersion(): string {
  try {
    const pkgPath = resolve(dirname(fileURLToPath(import.meta.url)), '../package.json');
    const parsed = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fallback if package.json cannot be resolved in a synthetic test harness
  }
  return '0.1.1';
}

export const STANDALONE_VERSION = readStandalonePackageVersion();
const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;
const MAX_RECENT_MCP_ACTIVITY = 25;

export interface StandaloneServerOptions {
  readonly host?: string;
  readonly port?: number;
  readonly dataRoot?: string;
  readonly initialWorkspace?: string | null;
  readonly staticDir?: string;
  readonly cliPath?: string;
  readonly internalToken?: string;
  /**
   * Optional shared `BreadboardService` owned by the caller (for example, an
   * embedded UI server hosted inside `cli.js mcp`). When supplied, `close()`
   * does NOT dispose this service.
   */
  readonly service?: BreadboardService;
  readonly detectEnvironment?: BreadboardEngineOptions['detectEnvironment'];
  readonly watcherDebounceMs?: number;
  readonly loadAppHtml?: () => string;
}

export interface StandaloneServerHandle {
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly mcpHttpUrl: string;
  readonly dataRoot: string;
  readonly internalToken: string;
  readonly server: Server;
  readonly service: BreadboardService;
  /** Deliver an in-process MCP activity event directly (used by embedded stdio bridge). */
  recordExternalMcpActivity(
    transport: 'http' | 'stdio',
    event: BreadboardMcpActivityEvent,
  ): McpActivityRecord;
  close(): Promise<void>;
}

interface HttpMcpSession {
  readonly transport: StreamableHTTPServerTransport;
  readonly handle: BreadboardMcpServerHandle;
}

function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return lower === '127.0.0.1' || lower === 'localhost' || lower === '::1';
}

function isWildcardBindHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return lower === '0.0.0.0' || lower === '::';
}

function extractHostnameFromHostHeader(hostHeader: string | undefined): string | null {
  if (!hostHeader) return null;
  const trimmed = hostHeader.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']');
    return end > 0 ? trimmed.slice(1, end).toLowerCase() : null;
  }
  const colon = trimmed.lastIndexOf(':');
  return (colon >= 0 ? trimmed.slice(0, colon) : trimmed).toLowerCase();
}

export function isRequestAllowed(
  req: IncomingMessage,
  boundHost: string,
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const boundIsLoopback = isLoopbackHostname(boundHost);
  const boundIsWildcard = isWildcardBindHost(boundHost);
  const reqHost = extractHostnameFromHostHeader(req.headers.host);
  if (boundIsLoopback && reqHost && !isLoopbackHostname(reqHost)) {
    return { ok: false, reason: `Rejected non-loopback Host header "${reqHost}".` };
  }

  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.trim()) {
    try {
      const originHost = new URL(origin).hostname.toLowerCase().replace(/^\[|\]$/g, '');
      let allowedOrigin = isLoopbackHostname(originHost);
      if (!allowedOrigin && !boundIsLoopback) {
        if (boundIsWildcard) {
          // When listening on 0.0.0.0 / :: (e.g. LAN/VPN mesh), allow genuine
          // same-origin browser requests while still blocking cross-site origins.
          allowedOrigin = reqHost !== null && originHost === reqHost;
        } else {
          allowedOrigin = originHost === boundHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
        }
      }
      if (!allowedOrigin) {
        return { ok: false, reason: `Rejected cross-origin request from "${origin}".` };
      }
    } catch {
      return { ok: false, reason: 'Rejected malformed Origin header.' };
    }
  }

  return { ok: true };
}

function tokensEqual(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(json);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > MAX_JSON_BODY_BYTES) {
      throw new BreadboardServiceError('payload_too_large', 'Request body exceeds 2 MiB limit.', 413);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new BreadboardServiceError('invalid_json', 'Request body is not valid JSON.', 400);
  }
}

function isExistingDir(dirPath: string): boolean {
  try {
    return existsSync(dirPath) && statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

export function completeDirectoryPrefix(rawPrefix: string): FsCompletionResponse {
  const trimmed = rawPrefix.trim();
  const home = homedir();
  let expanded = trimmed;
  if (!expanded) {
    expanded = `${home}/`;
  } else if (expanded === '~') {
    expanded = `${home}/`;
  } else if (expanded.startsWith('~/') || expanded.startsWith('~\\')) {
    expanded = join(home, expanded.slice(2));
    if (trimmed.endsWith('/') || trimmed.endsWith('\\')) {
      expanded = `${expanded}/`;
    }
  }

  const endsWithSep = expanded.endsWith('/') || expanded.endsWith('\\');
  const parentDir = endsWithSep ? resolve(expanded) : dirname(resolve(expanded));
  const needle = endsWithSep ? '' : basename(expanded).toLowerCase();

  if (!isExistingDir(parentDir)) {
    return { prefix: rawPrefix, parentDir: null, entries: [] };
  }

  let dirents;
  try {
    dirents = readdirSync(parentDir, { withFileTypes: true });
  } catch {
    return { prefix: rawPrefix, parentDir, entries: [] };
  }

  const matches: FsCompletionEntry[] = [];
  for (const dirent of dirents) {
    if (!dirent.isDirectory()) continue;
    const name = dirent.name;
    if (!needle && name.startsWith('.')) continue;
    if (needle && !name.toLowerCase().includes(needle)) continue;
    const fullPath = join(parentDir, name);
    matches.push({
      path: fullPath,
      name,
      isGitRepo: existsSync(join(fullPath, '.git')),
    });
  }

  matches.sort((a, b) => {
    const aStarts = needle ? a.name.toLowerCase().startsWith(needle) : false;
    const bStarts = needle ? b.name.toLowerCase().startsWith(needle) : false;
    if (aStarts !== bStarts) return aStarts ? -1 : 1;
    if (a.isGitRepo !== b.isGitRepo) return a.isGitRepo ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });

  return {
    prefix: rawPrefix,
    parentDir,
    entries: matches.slice(0, 30),
  };
}

export async function startStandaloneServer(
  options: StandaloneServerOptions = {},
): Promise<StandaloneServerHandle> {
  const host = options.host?.trim() || DEFAULT_STANDALONE_HOST;
  const requestedPort =
    typeof options.port === 'number' && Number.isInteger(options.port) && options.port >= 0
      ? options.port
      : DEFAULT_STANDALONE_PORT;
  const dataRoot = resolveStandaloneDataRoot(options.dataRoot);
  const internalToken = options.internalToken?.trim() || randomUUID();
  const staticDir = options.staticDir ?? dirname(fileURLToPath(import.meta.url));
  const cliPath = options.cliPath ?? fileURLToPath(import.meta.url);

  if (options.initialWorkspace && isExistingDir(options.initialWorkspace)) {
    recordOpenedWorkspace(dataRoot, options.initialWorkspace, { setActive: true });
  }

  const ownsService = !options.service;
  const service =
    options.service ??
    new BreadboardService({
      dataRoot,
      detectEnvironment: options.detectEnvironment,
    });

  let settings: StandaloneSettings = readStandaloneSettings(dataRoot);
  const mcpPresence = new Map<string, McpWorkspacePresence>();
  const recentMcpActivity: McpActivityRecord[] = [];
  const sseClients = new Set<ServerResponse>();
  const mcpSessions = new Map<string, HttpMcpSession>();

  const broadcast = (event: StandaloneSseEvent): void => {
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  const watcher = new WorkspaceFileWatcher({
    debounceMs: options.watcherDebounceMs ?? 650,
    onChange: (workspacePath, changedPaths) => {
      if (!settings.liveDiffWatcher) return;
      broadcast({ type: 'workspace-changed', workspacePath, changedPaths });
    },
  });

  const syncWatcher = (workspacePath: string | null): void => {
    if (settings.liveDiffWatcher && workspacePath) {
      watcher.watchWorkspace(workspacePath);
    } else {
      watcher.stop();
    }
  };

  const initialSummary = buildWorkspaceSummaries(dataRoot, mcpPresence);
  let activeWorkspace: string | null = initialSummary.activeWorkspace;
  syncWatcher(activeWorkspace);

  const recordMcpActivity = (
    transport: 'http' | 'stdio',
    event: BreadboardMcpActivityEvent,
  ): McpActivityRecord => {
    const nowIso = new Date().toISOString();
    const canonicalWs =
      event.workspacePath && isExistingDir(event.workspacePath)
        ? canonicalWorkspacePath(event.workspacePath)
        : null;

    if (canonicalWs) {
      mcpPresence.set(canonicalWs, {
        clientName: event.clientName ?? null,
        lastSeenAt: nowIso,
      });
    }

    const record: McpActivityRecord = {
      id: randomUUID(),
      timestamp: nowIso,
      tool: event.tool,
      transport,
      clientName: event.clientName ?? null,
      workspacePath: canonicalWs,
      ...(event.schemesChanged ? { schemesChanged: true } : {}),
      ...(event.activatedLensId !== undefined ? { activatedLensId: event.activatedLensId } : {}),
      ...(event.requestedView ? { requestedView: event.requestedView } : {}),
      ...(event.focusRequested ? { focusRequested: true } : {}),
    };

    recentMcpActivity.unshift(record);
    if (recentMcpActivity.length > MAX_RECENT_MCP_ACTIVITY) {
      recentMcpActivity.length = MAX_RECENT_MCP_ACTIVITY;
    }

    broadcast({
      type: 'mcp-activity',
      activity: record,
      activeHttpSessions: mcpSessions.size,
    });

    if (canonicalWs) {
      if (event.schemesChanged) {
        if (transport === 'stdio') {
          try {
            service.notifyExternalSchemeUpdate(canonicalWs, event.activatedLensId ?? null);
          } catch {
            // Ignore invalid workspace edge case
          }
        }
        broadcast({
          type: 'schemes-updated',
          workspacePath: canonicalWs,
          activatedLensId: event.activatedLensId ?? null,
        });
      }

      if (event.focusRequested) {
        recordOpenedWorkspace(dataRoot, canonicalWs, { setActive: true });
        activeWorkspace = canonicalWs;
        syncWatcher(activeWorkspace);
        broadcast({
          type: 'open-workspace',
          workspacePath: canonicalWs,
          view: event.requestedView,
          source: 'mcp',
          clientName: event.clientName ?? null,
        });
      }

      const nextSummary = buildWorkspaceSummaries(dataRoot, mcpPresence);
      broadcast({ type: 'workspaces-updated', workspaces: nextSummary.workspaces });
    }

    return record;
  };

  const defaultLoadAppHtml = (): string => {
    if (options.loadAppHtml) return options.loadAppHtml();
    const candidate = join(staticDir, 'app.html');
    if (existsSync(candidate)) return readFileSync(candidate, 'utf8');
    return '<!DOCTYPE html><html><body><p>Breadboard MCP App HTML unavailable.</p></body></html>';
  };

  const handleMcpHttpRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const rawSessionId = req.headers['mcp-session-id'];
    const sessionId = typeof rawSessionId === 'string' && rawSessionId.trim() ? rawSessionId.trim() : null;

    if (req.method === 'POST') {
      const parsedBody = await readJsonBody(req);

      if (sessionId) {
        const existing = mcpSessions.get(sessionId);
        if (!existing) {
          sendJson(res, 404, {
            jsonrpc: '2.0',
            error: { code: -32001, message: 'Session not found' },
            id: null,
          });
          return;
        }
        await existing.transport.handleRequest(req, res, parsedBody);
        return;
      }

      if (!isInitializeRequest(parsedBody)) {
        sendJson(res, 400, {
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Bad Request: No valid session ID provided' },
          id: null,
        });
        return;
      }

      let transportRef: StreamableHTTPServerTransport;
      const sessionUiUrl = requestBaseUrl(req);
      const mcpHandle = createBreadboardMcpServer({
        dataRoot,
        service,
        defaultWorkspacePath: activeWorkspace ?? undefined,
        loadAppHtml: defaultLoadAppHtml,
        getUiUrl: () => sessionUiUrl,
        onToolActivity: (event) => {
          recordMcpActivity('http', event);
        },
      });

      transportRef = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (sid) => {
          mcpSessions.set(sid, { transport: transportRef, handle: mcpHandle });
        },
      });

      transportRef.onclose = () => {
        const sid = transportRef.sessionId;
        if (sid) mcpSessions.delete(sid);
        void mcpHandle.close();
      };

      await mcpHandle.server.connect(transportRef);
      await transportRef.handleRequest(req, res, parsedBody);
      return;
    }

    if (req.method === 'GET' || req.method === 'DELETE') {
      if (!sessionId) {
        sendJson(res, 400, {
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Missing mcp-session-id header' },
          id: null,
        });
        return;
      }
      const existing = mcpSessions.get(sessionId);
      if (!existing) {
        sendJson(res, 404, {
          jsonrpc: '2.0',
          error: { code: -32001, message: 'Session not found' },
          id: null,
        });
        return;
      }
      await existing.transport.handleRequest(req, res);
      return;
    }

    res.writeHead(405, { allow: 'GET, POST, DELETE' });
    res.end();
  };

  const requireInternalAuth = (req: IncomingMessage): boolean => {
    const auth = req.headers.authorization;
    if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) return false;
    return tokensEqual(internalToken, auth.slice('Bearer '.length).trim());
  };

  let boundPort = requestedPort;
  const serverUrl = () => {
    const displayHost = isWildcardBindHost(host) ? '127.0.0.1' : host;
    return `http://${displayHost}:${boundPort}`;
  };
  const requestBaseUrl = (req: IncomingMessage) => {
    const rawHost = req.headers.host?.trim();
    if (rawHost && !rawHost.includes('/') && !rawHost.includes('@')) {
      return `http://${rawHost}`;
    }
    return serverUrl();
  };

  const server = createServer((req, res) => {
    void (async () => {
      try {
        const allowed = isRequestAllowed(req, host);
        if (!allowed.ok) {
          sendJson(res, 403, { error: allowed.reason });
          return;
        }

        const url = new URL(req.url ?? '/', serverUrl());
        const pathname = url.pathname;

        // 1. Streamable HTTP MCP endpoint
        if (pathname === '/mcp') {
          await handleMcpHttpRequest(req, res);
          return;
        }

        // 2. Health endpoint
        if (pathname === '/api/health' && req.method === 'GET') {
          sendJson(res, 200, {
            ok: true,
            version: STANDALONE_VERSION,
            dataRoot,
            pid: process.pid,
          });
          return;
        }

        // 3. Full standalone info snapshot for web UI bootstrap
        if (pathname === '/api/info' && req.method === 'GET') {
          const summary = buildWorkspaceSummaries(dataRoot, mcpPresence);
          activeWorkspace = activeWorkspace ?? summary.activeWorkspace;
          const reqOrigin = requestBaseUrl(req);
          const info: StandaloneServerInfo = {
            version: STANDALONE_VERSION,
            url: reqOrigin,
            mcpHttpUrl: `${reqOrigin}/mcp`,
            cliPath,
            dataRoot,
            activeHttpSessions: mcpSessions.size,
            recentMcpActivity: [...recentMcpActivity],
            settings,
            workspaces: summary.workspaces,
            activeWorkspace,
          };
          sendJson(res, 200, info);
          return;
        }

        // 4. SSE live events stream
        if (pathname === '/api/events' && req.method === 'GET') {
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache, no-transform',
            connection: 'keep-alive',
          });
          sseClients.add(res);
          const connectedEvent: StandaloneSseEvent = {
            type: 'connected',
            timestamp: new Date().toISOString(),
            activeWorkspace,
          };
          res.write(`data: ${JSON.stringify(connectedEvent)}\n\n`);

          const heartbeat = setInterval(() => {
            try {
              res.write(': keepalive\n\n');
            } catch {
              clearInterval(heartbeat);
              sseClients.delete(res);
            }
          }, 25_000);
          heartbeat.unref?.();

          req.on('close', () => {
            clearInterval(heartbeat);
            sseClients.delete(res);
          });
          return;
        }

        // 5. Core BreadboardService UI RPC bridge
        if (pathname === '/api/rpc' && req.method === 'POST') {
          const body = (await readJsonBody(req)) as {
            readonly endpoint?: unknown;
            readonly payload?: unknown;
          };
          const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : '';
          if (!endpoint) {
            sendJson(res, 400, { error: 'endpoint is required' });
            return;
          }
          const payload =
            body?.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
              ? (body.payload as BreadboardRpcPayload)
              : {};
          const result = await service.dispatchRpc(endpoint, payload);
          sendJson(res, 200, result);
          return;
        }

        // 6. Workspace list / open / pin / remove
        if (pathname === '/api/workspaces' && req.method === 'GET') {
          const summary = buildWorkspaceSummaries(dataRoot, mcpPresence);
          sendJson(res, 200, {
            activeWorkspace: activeWorkspace ?? summary.activeWorkspace,
            workspaces: summary.workspaces,
          });
          return;
        }

        if (pathname === '/api/workspaces/open' && req.method === 'POST') {
          const body = (await readJsonBody(req)) as { readonly workspacePath?: unknown };
          const raw = typeof body?.workspacePath === 'string' ? body.workspacePath.trim() : '';
          const expanded =
            raw === '~'
              ? homedir()
              : raw.startsWith('~/') || raw.startsWith('~\\')
                ? join(homedir(), raw.slice(2))
                : raw;
          if (!expanded || !isExistingDir(expanded)) {
            sendJson(res, 400, {
              error: raw ? `Directory does not exist: ${raw}` : 'workspacePath is required.',
            });
            return;
          }
          const canonical = canonicalWorkspacePath(expanded);
          recordOpenedWorkspace(dataRoot, canonical, { setActive: true });
          activeWorkspace = canonical;
          syncWatcher(activeWorkspace);
          const summary = buildWorkspaceSummaries(dataRoot, mcpPresence);
          broadcast({ type: 'workspaces-updated', workspaces: summary.workspaces });
          sendJson(res, 200, { activeWorkspace, workspaces: summary.workspaces });
          return;
        }

        if (pathname === '/api/workspaces/pin' && req.method === 'POST') {
          const body = (await readJsonBody(req)) as {
            readonly workspacePath?: unknown;
            readonly pinned?: unknown;
          };
          const raw = typeof body?.workspacePath === 'string' ? body.workspacePath.trim() : '';
          if (!raw) {
            sendJson(res, 400, { error: 'workspacePath is required.' });
            return;
          }
          setWorkspacePinned(dataRoot, raw, Boolean(body.pinned));
          const summary = buildWorkspaceSummaries(dataRoot, mcpPresence);
          broadcast({ type: 'workspaces-updated', workspaces: summary.workspaces });
          sendJson(res, 200, { activeWorkspace, workspaces: summary.workspaces });
          return;
        }

        if (pathname === '/api/workspaces/remove' && req.method === 'POST') {
          const body = (await readJsonBody(req)) as { readonly workspacePath?: unknown };
          const raw = typeof body?.workspacePath === 'string' ? body.workspacePath.trim() : '';
          if (!raw) {
            sendJson(res, 400, { error: 'workspacePath is required.' });
            return;
          }
          const canonical = canonicalWorkspacePath(raw);
          mcpPresence.delete(canonical);
          const persisted = removeRecentWorkspace(dataRoot, canonical);
          if (activeWorkspace === canonical) {
            activeWorkspace = persisted.activeWorkspace;
            syncWatcher(activeWorkspace);
          }
          const summary = buildWorkspaceSummaries(dataRoot, mcpPresence);
          broadcast({ type: 'workspaces-updated', workspaces: summary.workspaces });
          sendJson(res, 200, { activeWorkspace, workspaces: summary.workspaces });
          return;
        }

        // 7. Filesystem directory autocomplete for the Workspace Switcher
        if (pathname === '/api/fs/complete' && req.method === 'GET') {
          const prefix = url.searchParams.get('prefix') ?? '';
          sendJson(res, 200, completeDirectoryPrefix(prefix));
          return;
        }

        // 8. Read-only in-UI code & diff preview
        if (pathname === '/api/file' && req.method === 'GET') {
          const ws = url.searchParams.get('workspacePath')?.trim() ?? '';
          const filePath = url.searchParams.get('filePath')?.trim() ?? '';
          if (!ws || !filePath) {
            sendJson(res, 400, { error: 'workspacePath and filePath are required.' });
            return;
          }
          const result = readWorkspaceFileForPreview(ws, filePath);
          if ('error' in result) {
            sendJson(res, result.status, { error: result.error });
            return;
          }
          sendJson(res, 200, result.preview);
          return;
        }

        if (pathname === '/api/diff-file' && req.method === 'GET') {
          const ws = url.searchParams.get('workspacePath')?.trim() ?? '';
          const filePath = url.searchParams.get('filePath')?.trim() ?? '';
          const base = url.searchParams.get('base')?.trim() || undefined;
          const rawTarget = url.searchParams.get('target')?.trim() || '';
          const target = rawTarget ? rawTarget : null;
          if (!ws || !filePath) {
            sendJson(res, 400, { error: 'workspacePath and filePath are required.' });
            return;
          }
          const result = await readWorkspaceFileDiffForPreview(ws, filePath, { base, target });
          if ('error' in result) {
            sendJson(res, result.status, { error: result.error });
            return;
          }
          sendJson(res, 200, result.diff);
          return;
        }

        // 9. Settings read/update
        if (pathname === '/api/settings' && req.method === 'GET') {
          sendJson(res, 200, { settings });
          return;
        }

        if (pathname === '/api/settings' && (req.method === 'PATCH' || req.method === 'POST')) {
          const body = (await readJsonBody(req)) as Partial<StandaloneSettings>;
          settings = writeStandaloneSettings(dataRoot, body);
          syncWatcher(activeWorkspace);
          broadcast({ type: 'settings-updated', settings });
          sendJson(res, 200, { settings });
          return;
        }

        // 10. Internal authenticated endpoints (stdio MCP bridge & CLI single-instance handoff)
        if (pathname === '/api/internal/mcp-notify' && req.method === 'POST') {
          if (!requireInternalAuth(req)) {
            sendJson(res, 401, { error: 'Unauthorized' });
            return;
          }
          const body = (await readJsonBody(req)) as Partial<BreadboardMcpActivityEvent>;
          const record = recordMcpActivity('stdio', {
            tool: typeof body.tool === 'string' ? body.tool : 'mcp_tool',
            workspacePath: typeof body.workspacePath === 'string' ? body.workspacePath : null,
            clientName: typeof body.clientName === 'string' ? body.clientName : null,
            schemesChanged: Boolean(body.schemesChanged),
            activatedLensId:
              typeof body.activatedLensId === 'string' ? body.activatedLensId : null,
            requestedView:
              body.requestedView === 'map' || body.requestedView === 'diff'
                ? body.requestedView
                : undefined,
            focusRequested: Boolean(body.focusRequested),
          });
          sendJson(res, 200, { ok: true, id: record.id });
          return;
        }

        if (pathname === '/api/internal/open-workspace' && req.method === 'POST') {
          if (!requireInternalAuth(req)) {
            sendJson(res, 401, { error: 'Unauthorized' });
            return;
          }
          const body = (await readJsonBody(req)) as { readonly workspacePath?: unknown };
          const raw = typeof body?.workspacePath === 'string' ? body.workspacePath.trim() : '';
          if (!raw || !isExistingDir(raw)) {
            sendJson(res, 400, { error: 'Valid workspacePath directory is required.' });
            return;
          }
          const canonical = canonicalWorkspacePath(raw);
          recordOpenedWorkspace(dataRoot, canonical, { setActive: true });
          activeWorkspace = canonical;
          syncWatcher(activeWorkspace);
          broadcast({ type: 'open-workspace', workspacePath: canonical, source: 'cli' });
          const summary = buildWorkspaceSummaries(dataRoot, mcpPresence);
          broadcast({ type: 'workspaces-updated', workspaces: summary.workspaces });
          sendJson(res, 200, { ok: true, workspacePath: canonical });
          return;
        }

        // 11. Static web UI & PWA manifest
        if (req.method === 'GET') {
          const staticFiles: Readonly<Record<string, { file: string; mime: string }>> = {
            '/': { file: 'index.html', mime: 'text/html; charset=utf-8' },
            '/index.html': { file: 'index.html', mime: 'text/html; charset=utf-8' },
            '/app.js': { file: 'app.js', mime: 'text/javascript; charset=utf-8' },
            '/manifest.json': {
              file: 'manifest.json',
              mime: 'application/manifest+json; charset=utf-8',
            },
          };
          const match = staticFiles[pathname];
          if (match) {
            const fullPath = join(staticDir, match.file);
            if (existsSync(fullPath)) {
              res.writeHead(200, {
                'content-type': match.mime,
                'cache-control': 'no-cache',
              });
              res.end(readFileSync(fullPath));
              return;
            }
          }
        }

        sendJson(res, 404, { error: `Not found: ${pathname}` });
      } catch (err) {
        if (res.headersSent) {
          res.end();
          return;
        }
        if (err instanceof BreadboardServiceError) {
          sendJson(res, err.status, { error: err.message, code: err.code });
          return;
        }
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      }
    })();
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(requestedPort, host, () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  const address = server.address();
  if (address && typeof address === 'object') {
    boundPort = address.port;
  }

  return {
    host,
    port: boundPort,
    url: serverUrl(),
    mcpHttpUrl: `${serverUrl()}/mcp`,
    dataRoot,
    internalToken,
    server,
    service,
    recordExternalMcpActivity(transport, event) {
      return recordMcpActivity(transport, event);
    },
    async close() {
      watcher.dispose();
      for (const client of sseClients) {
        try {
          client.end();
        } catch {
          // ignore
        }
      }
      sseClients.clear();
      const closePromises: Promise<void>[] = [];
      for (const session of mcpSessions.values()) {
        closePromises.push(session.transport.close().catch(() => {}));
        closePromises.push(session.handle.close().catch(() => {}));
      }
      mcpSessions.clear();
      await Promise.all(closePromises);
      if (ownsService) {
        service.dispose();
      }
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections?.();
      });
    },
  };
}
