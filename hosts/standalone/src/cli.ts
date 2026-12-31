#!/usr/bin/env node
import { existsSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalWorkspacePath } from '@breadboard/core';
import { openUrlInBrowser } from './file-preview.js';
import { STANDALONE_VERSION, startStandaloneServer } from './server.js';
import { runStandaloneStdioMcp } from './stdio-mcp.js';
import {
  clearDaemonLock,
  DEFAULT_STANDALONE_HOST,
  DEFAULT_STANDALONE_PORT,
  readDaemonLock,
  resolveStandaloneDataRoot,
  writeDaemonLock,
} from './storage-root.js';

interface ParsedArgs {
  readonly mode: 'ui' | 'mcp' | 'help' | 'version';
  readonly workspaceArg: string | null;
  readonly host: string;
  readonly port: number;
  readonly dataDir: string | null;
  readonly noOpen: boolean;
  readonly headless: boolean;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  let mode: ParsedArgs['mode'] = 'ui';
  let workspaceArg: string | null = null;
  let host = process.env.BREADBOARD_HOST?.trim() || DEFAULT_STANDALONE_HOST;
  const envPort = Number(process.env.BREADBOARD_PORT);
  let port = Number.isInteger(envPort) && envPort >= 0 ? envPort : DEFAULT_STANDALONE_PORT;
  let dataDir: string | null = null;
  let noOpen = false;
  let headless = false;

  const args = [...argv];
  if (args[0] === 'mcp') {
    mode = 'mcp';
    args.shift();
  }

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === '-h' || arg === '--help') {
      mode = 'help';
      break;
    }
    if (arg === '-v' || arg === '--version') {
      mode = 'version';
      break;
    }
    if (arg === '--no-open') {
      noOpen = true;
      continue;
    }
    if (arg === '--headless') {
      headless = true;
      continue;
    }
    if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isInteger(parsed) && parsed >= 0) port = parsed;
      continue;
    }
    if (arg === '--port' && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isInteger(parsed) && parsed >= 0) port = parsed;
      i += 1;
      continue;
    }
    if (arg.startsWith('--host=')) {
      const val = arg.slice('--host='.length).trim();
      if (val) host = val;
      continue;
    }
    if (arg === '--host' && args[i + 1]) {
      const val = args[i + 1]!.trim();
      if (val) host = val;
      i += 1;
      continue;
    }
    if (arg.startsWith('--data-dir=')) {
      const val = arg.slice('--data-dir='.length).trim();
      if (val) dataDir = val;
      continue;
    }
    if (arg === '--data-dir' && args[i + 1]) {
      const val = args[i + 1]!.trim();
      if (val) dataDir = val;
      i += 1;
      continue;
    }
    if (arg.startsWith('--workspace=')) {
      const val = arg.slice('--workspace='.length).trim();
      if (val) workspaceArg = val;
      continue;
    }
    if (arg === '--workspace' && args[i + 1]) {
      const val = args[i + 1]!.trim();
      if (val) workspaceArg = val;
      i += 1;
      continue;
    }
    if (!arg.startsWith('-') && workspaceArg === null) {
      workspaceArg = arg;
    }
  }

  return { mode, workspaceArg, host, port, dataDir, noOpen, headless };
}

function printHelp(): void {
  console.log(`Codebase Breadboard v${STANDALONE_VERSION} — Standalone App & MCP Server

Usage:
  codebase-breadboard [workspace-dir] [options]   Start standalone web app + Streamable HTTP MCP server
  codebase-breadboard mcp [options]               Run stdio MCP server (silently starts/attaches UI server)

Options:
  --port <port>          HTTP/MCP port (default: ${DEFAULT_STANDALONE_PORT}, env: BREADBOARD_PORT)
  --host <host>          Bind address (default: ${DEFAULT_STANDALONE_HOST}, env: BREADBOARD_HOST)
  --data-dir <dir>       Isolated Breadboard data directory (env: BREADBOARD_DATA_DIR)
  --workspace <dir>      Initial/default workspace directory
  --no-open              Do not automatically open the browser (UI mode)
  --headless             MCP stdio only — do not auto-start the local Web UI server (env: BREADBOARD_NO_UI=1)
  -v, --version          Print version
  -h, --help             Show this help
`);
}

async function tryHandoffToRunningDaemon(
  dataRoot: string,
  targetWorkspace: string | null,
): Promise<{ readonly url: string; readonly pid: number; readonly switched: boolean } | null> {
  const lock = readDaemonLock(dataRoot);
  if (!lock) return null;

  const baseUrl = `http://${lock.host}:${lock.port}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);
  try {
    const health = await fetch(`${baseUrl}/api/health`, { signal: controller.signal });
    if (!health.ok) return null;
    const body = (await health.json()) as { ok?: boolean; dataRoot?: string; pid?: number };
    if (!body?.ok || body.dataRoot !== dataRoot) return null;

    let switched = false;
    if (targetWorkspace) {
      const openRes = await fetch(`${baseUrl}/api/internal/open-workspace`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${lock.token}`,
        },
        body: JSON.stringify({ workspacePath: targetWorkspace }),
        signal: controller.signal,
      });
      switched = openRes.ok;
    }
    return { url: baseUrl, pid: typeof body.pid === 'number' ? body.pid : lock.pid, switched };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));

  if (parsed.mode === 'help') {
    printHelp();
    return;
  }
  if (parsed.mode === 'version') {
    console.log(STANDALONE_VERSION);
    return;
  }

  const resolvedWorkspace = parsed.workspaceArg ? resolve(parsed.workspaceArg) : null;
  if (resolvedWorkspace) {
    if (!existsSync(resolvedWorkspace) || !statSync(resolvedWorkspace).isDirectory()) {
      console.error(`Workspace directory does not exist: ${resolvedWorkspace}`);
      process.exit(1);
    }
  }
  const canonicalWorkspace = resolvedWorkspace ? canonicalWorkspacePath(resolvedWorkspace) : null;
  const dataRoot = resolveStandaloneDataRoot(parsed.dataDir);
  const entryPath = fileURLToPath(import.meta.url);
  const staticDir = dirname(entryPath);

  if (parsed.mode === 'mcp') {
    await runStandaloneStdioMcp({
      dataRoot,
      defaultWorkspacePath: canonicalWorkspace ?? undefined,
      staticDir,
      cliPath: entryPath,
      host: parsed.host,
      port: parsed.port,
      headless: parsed.headless,
    });
    return;
  }

  // Single-instance handoff: if Breadboard is already running for this dataRoot,
  // switch its active workspace and open the browser instead of failing with EADDRINUSE.
  const handoff = await tryHandoffToRunningDaemon(dataRoot, canonicalWorkspace);
  if (handoff) {
    console.log(
      handoff.switched && canonicalWorkspace
        ? `Breadboard is already running at ${handoff.url} (pid ${handoff.pid}) — switched to ${canonicalWorkspace}`
        : `Breadboard is already running at ${handoff.url} (pid ${handoff.pid})`,
    );
    if (!parsed.noOpen) openUrlInBrowser(handoff.url);
    return;
  }

  const handle = await startStandaloneServer({
    host: parsed.host,
    port: parsed.port,
    dataRoot,
    initialWorkspace: canonicalWorkspace,
    staticDir,
    cliPath: entryPath,
  });

  const isWildcard = handle.host === '0.0.0.0' || handle.host === '::';
  const localHost = isWildcard ? '127.0.0.1' : handle.host;

  writeDaemonLock(dataRoot, {
    port: handle.port,
    host: localHost,
    pid: process.pid,
    token: handle.internalToken,
    dataRoot: handle.dataRoot,
    startedAt: new Date().toISOString(),
  });

  console.log(`Codebase Breadboard v${STANDALONE_VERSION}`);
  console.log(`  App UI:          ${handle.url}`);
  if (isWildcard) {
    const nets = networkInterfaces();
    const lanIps: string[] = [];
    for (const addrs of Object.values(nets)) {
      for (const addr of addrs ?? []) {
        if (addr.family === 'IPv4' && !addr.internal && !lanIps.includes(addr.address)) {
          lanIps.push(addr.address);
        }
      }
    }
    for (const ip of lanIps) {
      console.log(`  Network UI:      http://${ip}:${handle.port}`);
    }
  }
  console.log(`  MCP HTTP:        ${handle.mcpHttpUrl}`);
  console.log(`  Data directory:  ${handle.dataRoot}`);
  if (canonicalWorkspace) {
    console.log(`  Workspace:       ${canonicalWorkspace}`);
  }
  console.log(`  Press Ctrl+C to stop.`);

  if (!parsed.noOpen) {
    openUrlInBrowser(handle.url);
  }

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearDaemonLock(dataRoot, handle.internalToken);
    void handle.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
