import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createBreadboardMcpServer,
  type BreadboardMcpActivityEvent,
} from '@breadboard/mcp-app';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readDaemonLock, resolveStandaloneDataRoot } from './storage-root.js';

export interface StdioMcpOptions {
  readonly dataRoot?: string;
  readonly defaultWorkspacePath?: string;
  readonly staticDir?: string;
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

export async function runStandaloneStdioMcp(options: StdioMcpOptions = {}): Promise<void> {
  const dataRoot = resolveStandaloneDataRoot(options.dataRoot);
  const staticDir = options.staticDir ?? dirname(fileURLToPath(import.meta.url));
  const defaultWorkspacePath =
    options.defaultWorkspacePath?.trim() || process.env.BREADBOARD_WORKSPACE?.trim() || undefined;

  const handle = createBreadboardMcpServer({
    dataRoot,
    defaultWorkspacePath,
    loadAppHtml: () => {
      const candidate = join(staticDir, 'app.html');
      if (existsSync(candidate)) return readFileSync(candidate, 'utf8');
      return '<!DOCTYPE html><html><body><p>Breadboard MCP App HTML unavailable.</p></body></html>';
    },
    onToolActivity: async (event) => {
      await notifyRunningDaemon(dataRoot, event);
    },
  });

  const transport = new StdioServerTransport();
  await handle.server.connect(transport);

  const shutdown = () => {
    void handle.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
