import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BreadboardService, type BreadboardEngineOptions } from '@breadboard/core';
import {
  createBreadboardMcpServer,
  type BreadboardMcpActivityEvent,
  type BreadboardMcpServerHandle,
} from '@breadboard/mcp-app';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { startStandaloneServer, type StandaloneServerHandle } from './server.js';
import {
  clearDaemonLock,
  DEFAULT_STANDALONE_HOST,
  DEFAULT_STANDALONE_PORT,
  readDaemonLock,
  resolveStandaloneDataRoot,
  writeDaemonLock,
  type DaemonLockInfo,
} from './storage-root.js';

export interface StdioMcpOptions {
  readonly dataRoot?: string;
  readonly defaultWorkspacePath?: string;
  readonly staticDir?: string;
  readonly cliPath?: string;
  readonly host?: string;
  readonly port?: number;
  /**
   * When true (or `BREADBOARD_NO_UI=1`), run MCP stdio only without silently
   * starting a local Web UI HTTP server. Notifications are still forwarded if
   * a standalone UI server is already running.
   */
  readonly headless?: boolean;
  /**
   * Periodic check interval (ms) for an attached stdio bridge to take over the
   * Web UI port if the previous owner exits. Set to `0` to disable polling.
   */
  readonly failoverIntervalMs?: number;
  readonly detectEnvironment?: BreadboardEngineOptions['detectEnvironment'];
  readonly loadAppHtml?: () => string;
  readonly watcherDebounceMs?: number;
}

export type StdioUiMode = 'embedded' | 'attached' | 'headless' | 'mcp-only';

export interface StdioUiStatus {
  readonly mode: StdioUiMode;
  readonly url: string | null;
}

export interface RunningDaemonCheck {
  readonly lock: DaemonLockInfo;
  readonly url: string;
  readonly pid: number;
}

export interface StandaloneStdioBridgeHandle {
  readonly mcpHandle: BreadboardMcpServerHandle;
  readonly service: BreadboardService;
  ensureUiServer(): Promise<StdioUiStatus>;
  getUiStatus(): StdioUiStatus;
  close(): Promise<void>;
}

const DEFAULT_FAILOVER_INTERVAL_MS = 5000;

function isTruthyEnv(value: string | undefined): boolean {
  if (!value) return false;
  const lower = value.trim().toLowerCase();
  return lower === '1' || lower === 'true' || lower === 'yes';
}

function isWildcardBindHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return lower === '0.0.0.0' || lower === '::';
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolveTimer) => {
    const timer = setTimeout(resolveTimer, ms);
    timer.unref?.();
  });
}

/**
 * Probe `daemon.json` and `/api/health` to verify whether a healthy standalone
 * Breadboard UI daemon is currently running for `dataRoot`.
 */
export async function checkRunningDaemon(
  dataRoot: string,
  timeoutMs = 1000,
): Promise<RunningDaemonCheck | null> {
  const lock = readDaemonLock(dataRoot);
  if (!lock) return null;

  const expectedDataRoot = resolve(dataRoot);
  const url = `http://${lock.host}:${lock.port}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    const res = await fetch(`${url}/api/health`, { signal: controller.signal });
    if (!res.ok) return null;
    const body = (await res.json()) as { ok?: boolean; dataRoot?: string; pid?: number };
    if (!body?.ok || body.dataRoot !== expectedDataRoot) return null;
    return {
      lock,
      url,
      pid: typeof body.pid === 'number' ? body.pid : lock.pid,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Notify a running standalone Breadboard UI daemon (if one exists in `daemon.json`)
 * so Follow MCP and custom community scheme live-sync work seamlessly over stdio too.
 */
export async function notifyRunningDaemon(
  dataRoot: string,
  event: BreadboardMcpActivityEvent,
  timeoutMs = 1500,
): Promise<boolean> {
  const lock = readDaemonLock(dataRoot);
  if (!lock) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    const res = await fetch(`http://${lock.host}:${lock.port}/api/internal/mcp-notify`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${lock.token}`,
      },
      body: JSON.stringify(event),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Create the standalone stdio MCP server paired with silent Web UI lifecycle
 * management:
 * - Attaches to an already-running Breadboard UI server if one is healthy.
 * - Otherwise silently starts the local Web UI HTTP server on the configured
 *   host/port (unless `headless` / `BREADBOARD_NO_UI=1`) without ever popping
 *   open a browser window.
 * - Seamlessly promotes itself to host the UI port if a previous owner exits,
 *   and shuts down cleanly when the MCP session ends (zero zombie daemons).
 */
export function createStandaloneStdioBridge(
  options: StdioMcpOptions = {},
): StandaloneStdioBridgeHandle {
  const dataRoot = resolveStandaloneDataRoot(options.dataRoot);
  const staticDir = options.staticDir ?? dirname(fileURLToPath(import.meta.url));
  const cliPath = options.cliPath ?? fileURLToPath(import.meta.url);
  const defaultWorkspacePath =
    options.defaultWorkspacePath?.trim() || process.env.BREADBOARD_WORKSPACE?.trim() || undefined;
  const host =
    options.host?.trim() || process.env.BREADBOARD_HOST?.trim() || DEFAULT_STANDALONE_HOST;
  const envPort = Number(process.env.BREADBOARD_PORT);
  const port =
    typeof options.port === 'number' && Number.isInteger(options.port) && options.port >= 0
      ? options.port
      : Number.isInteger(envPort) && envPort >= 0
        ? envPort
        : DEFAULT_STANDALONE_PORT;
  const headless = Boolean(options.headless) || isTruthyEnv(process.env.BREADBOARD_NO_UI);
  const failoverIntervalMs =
    typeof options.failoverIntervalMs === 'number'
      ? Math.max(0, Math.trunc(options.failoverIntervalMs))
      : DEFAULT_FAILOVER_INTERVAL_MS;

  const service = new BreadboardService({
    dataRoot,
    detectEnvironment: options.detectEnvironment,
  });

  const loadAppHtml =
    options.loadAppHtml ??
    (() => {
      const candidate = join(staticDir, 'app.html');
      if (existsSync(candidate)) return readFileSync(candidate, 'utf8');
      return '<!DOCTYPE html><html><body><p>Breadboard MCP App HTML unavailable.</p></body></html>';
    });

  let uiHandle: StandaloneServerHandle | null = null;
  let attachedUrl: string | null = null;
  let lastStatus: StdioUiStatus = {
    mode: headless ? 'headless' : 'mcp-only',
    url: null,
  };
  let portConflictWarned = false;
  let disposed = false;
  let ensureInFlight: Promise<StdioUiStatus> | null = null;

  const setStatus = (next: StdioUiStatus): StdioUiStatus => {
    lastStatus = next;
    return next;
  };

  const ensureUiServerInner = async (): Promise<StdioUiStatus> => {
    if (disposed) {
      return setStatus({ mode: headless ? 'headless' : 'mcp-only', url: null });
    }
    if (uiHandle) {
      return setStatus({ mode: 'embedded', url: uiHandle.url });
    }

    const existing = await checkRunningDaemon(dataRoot);
    if (existing) {
      attachedUrl = existing.url;
      portConflictWarned = false;
      return setStatus({ mode: 'attached', url: existing.url });
    }
    attachedUrl = null;

    if (headless) {
      return setStatus({ mode: 'headless', url: null });
    }

    try {
      const started = await startStandaloneServer({
        host,
        port,
        dataRoot,
        initialWorkspace: defaultWorkspacePath ?? null,
        staticDir,
        cliPath,
        service,
        detectEnvironment: options.detectEnvironment,
        loadAppHtml,
        watcherDebounceMs: options.watcherDebounceMs,
      });

      if (disposed) {
        await started.close().catch(() => {});
        return setStatus({ mode: 'mcp-only', url: null });
      }

      const localHost = isWildcardBindHost(started.host) ? '127.0.0.1' : started.host;
      writeDaemonLock(dataRoot, {
        port: started.port,
        host: localHost,
        pid: process.pid,
        token: started.internalToken,
        dataRoot: started.dataRoot,
        startedAt: new Date().toISOString(),
      });

      uiHandle = started;
      portConflictWarned = false;
      return setStatus({ mode: 'embedded', url: started.url });
    } catch (err) {
      const code = (err as { code?: unknown })?.code;
      if (code === 'EADDRINUSE') {
        // Another MCP session may have won a simultaneous bind race; re-probe briefly.
        await delayMs(150);
        const raced = await checkRunningDaemon(dataRoot);
        if (raced) {
          attachedUrl = raced.url;
          portConflictWarned = false;
          return setStatus({ mode: 'attached', url: raced.url });
        }
        if (!portConflictWarned) {
          portConflictWarned = true;
          process.stderr.write(
            `Breadboard UI port ${port} is already in use by another process; running MCP stdio only (set BREADBOARD_PORT or --port to choose another port).\n`,
          );
        }
        return setStatus({ mode: 'mcp-only', url: null });
      }

      if (!portConflictWarned) {
        portConflictWarned = true;
        const detail = err instanceof Error ? err.message : String(err);
        process.stderr.write(
          `Breadboard UI failed to start (${detail}); continuing in MCP stdio-only mode.\n`,
        );
      }
      return setStatus({ mode: 'mcp-only', url: null });
    }
  };

  const ensureUiServer = (): Promise<StdioUiStatus> => {
    if (ensureInFlight) return ensureInFlight;
    ensureInFlight = ensureUiServerInner().finally(() => {
      ensureInFlight = null;
    });
    return ensureInFlight;
  };

  const mcpHandle = createBreadboardMcpServer({
    dataRoot,
    service,
    defaultWorkspacePath,
    loadAppHtml,
    getUiUrl: () => uiHandle?.url ?? attachedUrl,
    onToolActivity: async (event) => {
      if (uiHandle) {
        uiHandle.recordExternalMcpActivity('stdio', event);
        return;
      }

      const delivered = await notifyRunningDaemon(dataRoot, event);
      if (delivered) return;

      // Previous UI owner may have exited — attempt silent takeover or re-attach
      const status = await ensureUiServer();
      if (uiHandle) {
        uiHandle.recordExternalMcpActivity('stdio', event);
      } else if (status.mode === 'attached') {
        await notifyRunningDaemon(dataRoot, event);
      }
    },
  });

  const failoverTimer =
    !headless && failoverIntervalMs > 0
      ? setInterval(() => {
          if (!disposed && !uiHandle) {
            void ensureUiServer();
          }
        }, failoverIntervalMs)
      : null;
  failoverTimer?.unref?.();

  let closePromise: Promise<void> | null = null;
  const close = (): Promise<void> => {
    if (closePromise) return closePromise;
    closePromise = (async () => {
      disposed = true;
      if (failoverTimer) clearInterval(failoverTimer);
      if (ensureInFlight) {
        await ensureInFlight.catch(() => {});
      }
      if (uiHandle) {
        const closingHandle = uiHandle;
        uiHandle = null;
        clearDaemonLock(dataRoot, closingHandle.internalToken);
        await closingHandle.close().catch(() => {});
      }
      await mcpHandle.close().catch(() => {});
      service.dispose();
    })();
    return closePromise;
  };

  return {
    mcpHandle,
    service,
    ensureUiServer,
    getUiStatus: () => lastStatus,
    close,
  };
}

export async function runStandaloneStdioMcp(options: StdioMcpOptions = {}): Promise<void> {
  const bridge = createStandaloneStdioBridge(options);

  // Silently attach to or start the local UI server (never opens a browser window)
  await bridge.ensureUiServer();

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    void bridge.close().finally(() => process.exit(0));
  };

  const transport = new StdioServerTransport();
  await bridge.mcpHandle.server.connect(transport);
  bridge.mcpHandle.server.server.onclose = shutdown;

  process.stdin.once('end', shutdown);
  process.stdin.once('close', shutdown);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGHUP', shutdown);
}
