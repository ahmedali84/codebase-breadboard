import React from 'react';
import {
  BreadboardApp,
  copyToClipboard,
  type BreadboardHost,
  type BreadboardOpenFileDiffContext,
} from '@breadboard/ui';
import {
  CODE_PREVIEW_STYLES,
  CodePreviewPane,
  useSplitPreview,
  type CodePreviewMode,
} from '@breadboard/ui/preview';
import type {
  FileDiffPreviewResponse,
  FilePreviewResponse,
  FsCompletionEntry,
  McpActivityRecord,
  StandaloneServerInfo,
  StandaloneSettings,
  StandaloneSseEvent,
  WorkspaceSummary,
} from '../shared-types.js';
import { createStandaloneClient } from './standalone-rpc.js';
import { STANDALONE_SHELL_STYLES } from './styles.js';

type ThemeMode = 'light' | 'dark';
type OpenPopover = 'workspaces' | 'mcp' | 'settings' | null;
type McpConfigTab = 'antigravity-http' | 'antigravity-stdio' | 'generic';

const THEME_STORAGE_KEY = 'bb-standalone-theme:v1';
const PREVIEW_WIDTH_STORAGE_KEY = 'bb-standalone-preview-width:v1';

interface PendingWorkspacePrompt {
  readonly workspacePath: string;
  readonly clientName: string | null;
}

interface ActivePreviewTarget {
  readonly workspacePath: string;
  readonly filePath: string;
  readonly line?: number;
  readonly diff?: BreadboardOpenFileDiffContext;
  readonly mode: CodePreviewMode;
  readonly jumpNonce: number;
}

function resolveInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

function folderBasename(dirPath: string): string {
  const trimmed = dirPath.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || dirPath;
}

function formatShortTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function isUserBusyInspecting(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('.bb-focusbar, .bb-search-overlay, .bb-menu'));
}

export interface StandaloneAppProps {
  readonly initialInfo?: StandaloneServerInfo | null;
}

export function StandaloneApp({ initialInfo = null }: StandaloneAppProps) {
  const client = React.useMemo(() => createStandaloneClient(), []);
  const [info, setInfo] = React.useState<StandaloneServerInfo | null>(initialInfo);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [activeWorkspace, setActiveWorkspace] = React.useState<string | null>(
    initialInfo?.activeWorkspace ?? null,
  );
  const [workspaces, setWorkspaces] = React.useState<readonly WorkspaceSummary[]>(
    initialInfo?.workspaces ?? [],
  );
  const [settings, setSettings] = React.useState<StandaloneSettings>(
    initialInfo?.settings ?? {
      followMcp: true,
      liveDiffWatcher: true,
    },
  );
  const [recentActivity, setRecentActivity] = React.useState<readonly McpActivityRecord[]>(
    initialInfo?.recentMcpActivity ?? [],
  );
  const [activeHttpSessions, setActiveHttpSessions] = React.useState<number>(
    initialInfo?.activeHttpSessions ?? 0,
  );
  const [sseConnected, setSseConnected] = React.useState<boolean>(false);
  const [hasConnectedOnce, setHasConnectedOnce] = React.useState<boolean>(false);
  const [theme, setTheme] = React.useState<ThemeMode>(resolveInitialTheme);
  const [popover, setPopover] = React.useState<OpenPopover>(null);
  const [mcpTab, setMcpTab] = React.useState<McpConfigTab>('antigravity-stdio');
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);

  const [pathInput, setPathInput] = React.useState<string>('');
  const [pathError, setPathError] = React.useState<string | null>(null);
  const [completions, setCompletions] = React.useState<readonly FsCompletionEntry[]>([]);
  const [openingPath, setOpeningPath] = React.useState<boolean>(false);
  const [pendingSwitch, setPendingSwitch] = React.useState<PendingWorkspacePrompt | null>(null);

  // In-UI read-only Code & Diff Preview side panel state
  const [previewTarget, setPreviewTarget] = React.useState<ActivePreviewTarget | null>(null);
  const [previewFileData, setPreviewFileData] = React.useState<FilePreviewResponse | null>(null);
  const [previewDiffData, setPreviewDiffData] = React.useState<FileDiffPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState<boolean>(false);
  const [previewError, setPreviewError] = React.useState<string | null>(null);
  const [previewReloadNonce, setPreviewReloadNonce] = React.useState<number>(0);
  const split = useSplitPreview(PREVIEW_WIDTH_STORAGE_KEY);

  const boundRefreshRef = React.useRef<(() => void) | null>(null);
  const activeWorkspaceRef = React.useRef<string | null>(activeWorkspace);
  activeWorkspaceRef.current = activeWorkspace;
  const settingsRef = React.useRef<StandaloneSettings>(settings);
  settingsRef.current = settings;
  const previewTargetRef = React.useRef<ActivePreviewTarget | null>(previewTarget);
  previewTargetRef.current = previewTarget;

  const headerRef = React.useRef<HTMLElement | null>(null);
  const popoverRef = React.useRef<HTMLDivElement | null>(null);
  const pathInputRef = React.useRef<HTMLInputElement | null>(null);
  const wasSseDisconnectedRef = React.useRef<boolean>(false);

  React.useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const hydrateServerInfo = React.useCallback(async () => {
    const data = await client.getInfo();
    setInfo(data);
    setLoadError(null);
    setHasConnectedOnce(true);
    setActiveWorkspace((current) => current ?? data.activeWorkspace);
    setWorkspaces(data.workspaces);
    setSettings(data.settings);
    setRecentActivity(data.recentMcpActivity);
    setActiveHttpSessions(data.activeHttpSessions);
  }, [client]);

  // Initial server info hydration
  React.useEffect(() => {
    if (initialInfo) return;
    let cancelled = false;
    void hydrateServerInfo().catch((err) => {
      if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
    });
    return () => {
      cancelled = true;
    };
  }, [hydrateServerInfo, initialInfo]);

  // Auto-reconnect polling when initial load fails (e.g., bookmark opened while harness is starting)
  React.useEffect(() => {
    if (initialInfo || !loadError) return;
    const timer = window.setInterval(() => {
      void hydrateServerInfo().catch(() => {
        // Keep retrying quietly until the server responds
      });
    }, 2500);
    return () => window.clearInterval(timer);
  }, [hydrateServerInfo, initialInfo, loadError]);

  // Close preview when active workspace changes so we never display files from a previous repo
  React.useEffect(() => {
    setPreviewTarget((current) =>
      current && current.workspacePath !== activeWorkspace ? null : current,
    );
  }, [activeWorkspace]);

  // Fetch file or diff contents whenever preview target, mode, or reload nonce changes
  const previewWorkspace = previewTarget?.workspacePath ?? null;
  const previewFilePath = previewTarget?.filePath ?? null;
  const previewMode = previewTarget?.mode ?? 'file';
  const previewDiffBase = previewTarget?.diff?.base ?? null;
  const previewDiffTarget = previewTarget?.diff?.target ?? null;
  React.useEffect(() => {
    if (!previewWorkspace || !previewFilePath) {
      setPreviewFileData(null);
      setPreviewDiffData(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }

    const controller = new AbortController();
    setPreviewLoading(true);
    setPreviewError(null);

    if (previewMode === 'diff' && previewDiffBase) {
      setPreviewDiffData((prev) =>
        prev &&
        prev.workspacePath === previewWorkspace &&
        prev.filePath === previewFilePath &&
        prev.base === previewDiffBase &&
        prev.target === previewDiffTarget
          ? prev
          : null,
      );

      void client
        .getFileDiffPreview(
          previewWorkspace,
          previewFilePath,
          previewDiffBase,
          previewDiffTarget,
          controller.signal,
        )
        .then((res) => {
          if (!controller.signal.aborted) {
            setPreviewDiffData(res);
            setPreviewError(null);
          }
        })
        .catch((err) => {
          if (!controller.signal.aborted) {
            setPreviewError(err instanceof Error ? err.message : String(err));
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setPreviewLoading(false);
        });
    } else {
      setPreviewFileData((prev) =>
        prev && prev.workspacePath === previewWorkspace && prev.filePath === previewFilePath
          ? prev
          : null,
      );

      void client
        .getFilePreview(previewWorkspace, previewFilePath, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            setPreviewFileData(res);
            setPreviewError(null);
          }
        })
        .catch((err) => {
          if (!controller.signal.aborted) {
            setPreviewError(err instanceof Error ? err.message : String(err));
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setPreviewLoading(false);
        });
    }

    return () => controller.abort();
  }, [
    client,
    previewWorkspace,
    previewFilePath,
    previewMode,
    previewDiffBase,
    previewDiffTarget,
    previewReloadNonce,
  ]);

  const selectWorkspace = React.useCallback(
    async (workspacePath: string) => {
      setOpeningPath(true);
      setPathError(null);
      try {
        const res = await client.openWorkspace(workspacePath);
        setActiveWorkspace(res.activeWorkspace);
        setWorkspaces(res.workspaces);
        setPendingSwitch(null);
        setPopover(null);
        setPathInput('');
      } catch (err) {
        setPathError(err instanceof Error ? err.message : String(err));
      } finally {
        setOpeningPath(false);
      }
    },
    [client],
  );

  // Live Server-Sent Events stream (MCP activity, custom schemes, file watcher, CLI handoff)
  React.useEffect(() => {
    if (initialInfo || typeof EventSource === 'undefined') return;
    const source = new EventSource('/api/events');

    source.onopen = () => {
      setSseConnected(true);
      setHasConnectedOnce(true);
      if (wasSseDisconnectedRef.current) {
        wasSseDisconnectedRef.current = false;
        void hydrateServerInfo()
          .then(() => {
            if (boundRefreshRef.current) {
              client.markNextRefreshSoft();
              boundRefreshRef.current();
            }
          })
          .catch(() => {
            // ignore transient reconnect hiccup
          });
      }
    };
    source.onerror = () => {
      setSseConnected(false);
      wasSseDisconnectedRef.current = true;
    };
    source.onmessage = (msg) => {
      try {
        const event = JSON.parse(msg.data) as StandaloneSseEvent;
        switch (event.type) {
          case 'connected':
            setSseConnected(true);
            break;
          case 'workspaces-updated':
            setWorkspaces(event.workspaces);
            break;
          case 'settings-updated':
            setSettings(event.settings);
            break;
          case 'schemes-updated':
            if (event.workspacePath === activeWorkspaceRef.current) {
              window.dispatchEvent(new Event('focus'));
            }
            break;
          case 'open-workspace':
            setActiveWorkspace(event.workspacePath);
            setPendingSwitch(null);
            break;
          case 'mcp-activity':
            setActiveHttpSessions(event.activeHttpSessions);
            setRecentActivity((prev) => [event.activity, ...prev].slice(0, 25));
            if (
              settingsRef.current.followMcp &&
              event.activity.workspacePath &&
              event.activity.workspacePath !== activeWorkspaceRef.current &&
              !event.activity.focusRequested
            ) {
              if (isUserBusyInspecting()) {
                setPendingSwitch({
                  workspacePath: event.activity.workspacePath,
                  clientName: event.activity.clientName,
                });
              } else {
                void selectWorkspace(event.activity.workspacePath);
              }
            }
            break;
          case 'workspace-changed':
            if (
              settingsRef.current.liveDiffWatcher &&
              event.workspacePath === activeWorkspaceRef.current &&
              boundRefreshRef.current
            ) {
              client.markNextRefreshSoft();
              boundRefreshRef.current();
            }
            // Reload the preview pane silently if the currently previewed file (or working-tree diff) changed on disk
            const activePreview = previewTargetRef.current;
            if (
              activePreview &&
              activePreview.workspacePath === event.workspacePath &&
              (activePreview.mode === 'file' || activePreview.diff?.target === null) &&
              (event.changedPaths.includes('.') ||
                event.changedPaths.includes(activePreview.filePath))
            ) {
              setPreviewReloadNonce((n) => n + 1);
            }
            break;
        }
      } catch {
        // ignore malformed SSE frames
      }
    };

    return () => {
      source.close();
      setSseConnected(false);
    };
  }, [client, hydrateServerInfo, initialInfo, selectWorkspace]);

  // Global Cmd/Ctrl+K shortcut for Workspace Switcher
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPopover((prev) => (prev === 'workspaces' ? null : 'workspaces'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Dismiss popovers on outside click / Escape
  React.useEffect(() => {
    if (!popover) return;
    if (popover === 'workspaces') {
      requestAnimationFrame(() => pathInputRef.current?.focus());
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target) || headerRef.current?.contains(target)) return;
      setPopover(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setPopover(null);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [popover]);

  // Directory autocomplete when Workspace Switcher is open
  React.useEffect(() => {
    if (popover !== 'workspaces') return;
    const trimmed = pathInput.trim();
    if (!trimmed) {
      setCompletions([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void client
        .completeDirectories(trimmed, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) setCompletions(res.entries);
        })
        .catch(() => {
          if (!controller.signal.aborted) setCompletions([]);
        });
    }, 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [client, popover, pathInput]);

  React.useEffect(() => {
    if (!copiedKey) return;
    const timer = window.setTimeout(() => setCopiedKey(null), 1600);
    return () => window.clearTimeout(timer);
  }, [copiedKey]);

  const handlePatchSettings = React.useCallback(
    async (patch: Partial<StandaloneSettings>) => {
      try {
        const res = await client.updateSettings(patch);
        setSettings(res.settings);
      } catch {
        // ignore transient save failures
      }
    },
    [client],
  );

  const handlePinWorkspace = React.useCallback(
    async (event: React.MouseEvent, ws: WorkspaceSummary) => {
      event.stopPropagation();
      try {
        const res = await client.pinWorkspace(ws.path, !ws.pinned);
        setWorkspaces(res.workspaces);
      } catch {
        // ignore
      }
    },
    [client],
  );

  const handleRemoveWorkspace = React.useCallback(
    async (event: React.MouseEvent, ws: WorkspaceSummary) => {
      event.stopPropagation();
      try {
        const res = await client.removeWorkspace(ws.path);
        setActiveWorkspace(res.activeWorkspace);
        setWorkspaces(res.workspaces);
      } catch {
        // ignore
      }
    },
    [client],
  );

  const handleCopy = React.useCallback(async (key: string, text: string) => {
    const ok = await copyToClipboard(text);
    if (ok) setCopiedKey(key);
  }, []);

  const availableWorkspacePaths = React.useMemo(
    () => workspaces.map((entry) => entry.path),
    [workspaces],
  );

  const host = React.useMemo<BreadboardHost>(
    () => ({
      rpc: client.rpc,
      workspacePath: activeWorkspace ?? undefined,
      visible: true,
      supportsDiffPreview: true,
      availableWorkspaces: availableWorkspacePaths,
      onSelectWorkspace: (nextPath) => {
        void selectWorkspace(nextPath);
      },
      openFile: (filePath, options) => {
        if (!activeWorkspace) return { opened: false, error: 'No active workspace.' };
        const diff = options?.diff;
        const initialMode: CodePreviewMode =
          diff && diff.status !== 'unchanged' ? 'diff' : 'file';
        setPreviewTarget((prev) => ({
          workspacePath: activeWorkspace,
          filePath,
          line: options?.line,
          diff,
          mode: initialMode,
          jumpNonce: (prev?.jumpNonce ?? 0) + 1,
        }));
        return { opened: true };
      },
      copyText: copyToClipboard,
      bindCommands: (commands) => {
        boundRefreshRef.current = commands.refresh ?? null;
        return () => {
          boundRefreshRef.current = null;
        };
      },
    }),
    [client, activeWorkspace, availableWorkspacePaths, selectWorkspace],
  );

  const activeSummary = workspaces.find((entry) => entry.path === activeWorkspace) ?? null;
  const mcpHttpUrl = info?.mcpHttpUrl ?? 'http://127.0.0.1:4317/mcp';
  const cliPath = info?.cliPath ?? 'codebase-breadboard';
  const hasLiveMcp = activeHttpSessions > 0 || workspaces.some((w) => w.mcpActive);

  const mcpConfigs: Record<McpConfigTab, { readonly pathHint: string; readonly json: string }> = {
    'antigravity-http': {
      pathHint: 'Add to ~/.gemini/config/mcp_config.json (Antigravity Desktop & CLI — connects directly to this running app):',
      json: JSON.stringify(
        {
          mcpServers: {
            breadboard: {
              url: mcpHttpUrl,
            },
          },
        },
        null,
        2,
      ),
    },
    'antigravity-stdio': {
      pathHint:
        'Add once to ~/.gemini/config/mcp_config.json (recommended: silently starts or attaches to this local UI server whenever your harness runs — never auto-opens browser tabs; pass --headless to disable UI):',
      json: JSON.stringify(
        {
          mcpServers: {
            breadboard: {
              command: 'node',
              args: [cliPath, 'mcp'],
            },
          },
        },
        null,
        2,
      ),
    },
    generic: {
      pathHint: 'Streamable HTTP endpoint for Claude Code, Cursor, OpenCode, or any MCP client:',
      json: JSON.stringify(
        {
          mcpServers: {
            breadboard: {
              url: mcpHttpUrl,
            },
          },
        },
        null,
        2,
      ),
    },
  };

  return (
    <div className="bbs-shell" data-theme={theme}>
      <style>{`${STANDALONE_SHELL_STYLES}\n${CODE_PREVIEW_STYLES}`}</style>

      <header className="bbs-header" ref={headerRef}>
        <div className="bbs-left">
          <span className="bbs-brand">Breadboard</span>
          <span className="bbs-sep" aria-hidden="true" />
          <button
            type="button"
            className="bbs-btn bbs-ws-trigger"
            aria-expanded={popover === 'workspaces'}
            aria-haspopup="dialog"
            title={activeWorkspace ?? 'Open a workspace directory (Ctrl+K)'}
            onClick={() => setPopover((prev) => (prev === 'workspaces' ? null : 'workspaces'))}
          >
            <span
              className={`bbs-dot${activeSummary?.mcpActive ? ' bbs-dot-live' : ''}`}
              title={activeSummary?.mcpActive ? 'Active MCP workspace' : 'Local workspace'}
            />
            <span className="bbs-ws-name">
              {activeWorkspace ? folderBasename(activeWorkspace) : 'Open Workspace…'}
            </span>
            <span aria-hidden="true">▾</span>
            <span className="bbs-kbd-hint">⌘K</span>
          </button>

          <button
            type="button"
            className={`bbs-btn${settings.followMcp ? ' bbs-follow-on' : ''}`}
            title={
              settings.followMcp
                ? 'Follow MCP is ON: auto-switch when an AI agent touches another workspace'
                : 'Follow MCP is OFF: stay locked on the current workspace'
            }
            onClick={() => void handlePatchSettings({ followMcp: !settings.followMcp })}
          >
            <span className={`bbs-dot${settings.followMcp ? ' bbs-dot-live' : ''}`} />
            <span className="bbs-btn-label">Follow MCP</span>
          </button>
        </div>

        <div className="bbs-right">
          {hasConnectedOnce && !sseConnected ? (
            <span
              className="bbs-reconnecting-pill"
              role="status"
              title="Server stopped or switching sessions — reconnecting automatically"
            >
              Reconnecting…
            </span>
          ) : null}

          <button
            type="button"
            className="bbs-btn"
            aria-expanded={popover === 'mcp'}
            aria-haspopup="dialog"
            title="MCP Server status & setup for Antigravity / other harnesses"
            onClick={() => setPopover((prev) => (prev === 'mcp' ? null : 'mcp'))}
          >
            <span
              className={`bbs-dot${hasLiveMcp ? ' bbs-dot-live' : sseConnected ? ' bbs-dot-warn' : ''}`}
            />
            <span>MCP</span>
          </button>

          <button
            type="button"
            className="bbs-btn"
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
          >
            <span>{theme === 'dark' ? '☀' : '☾'}</span>
            <span className="bbs-btn-label">{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>

          <button
            type="button"
            className="bbs-btn"
            aria-expanded={popover === 'settings'}
            aria-haspopup="dialog"
            title="Standalone settings"
            onClick={() => setPopover((prev) => (prev === 'settings' ? null : 'settings'))}
          >
            <span aria-hidden="true">⚙</span>
            <span className="bbs-btn-label">Settings</span>
          </button>
        </div>
      </header>

      {popover === 'workspaces' ? (
        <div
          className="bbs-popover bbs-popover-left"
          role="dialog"
          aria-label="Workspace switcher"
          ref={popoverRef}
        >
          <div className="bbs-pop-head">
            <span className="bbs-pop-title">Workspaces</span>
            <button
              type="button"
              className="bbs-pop-close"
              aria-label="Close workspace switcher"
              onClick={() => setPopover(null)}
            >
              ×
            </button>
          </div>

          <form
            className="bbs-input-row"
            onSubmit={(event) => {
              event.preventDefault();
              const next = pathInput.trim();
              if (next) void selectWorkspace(next);
            }}
          >
            <input
              ref={pathInputRef}
              type="text"
              className="bbs-input"
              placeholder="/path/to/repo or ~/projects/..."
              value={pathInput}
              onChange={(event) => {
                setPathInput(event.target.value);
                setPathError(null);
              }}
            />
            <button
              type="submit"
              className="bbs-action-btn"
              disabled={!pathInput.trim() || openingPath}
            >
              Open
            </button>
          </form>

          {pathError ? <div className="bbs-error-line">{pathError}</div> : null}

          {completions.length > 0 ? (
            <>
              <div className="bbs-section-label">Matching directories</div>
              <div className="bbs-list">
                {completions.slice(0, 8).map((entry) => (
                  <button
                    key={entry.path}
                    type="button"
                    className="bbs-ws-item"
                    onClick={() => void selectWorkspace(entry.path)}
                  >
                    <div className="bbs-ws-main">
                      <div className="bbs-ws-row-top">
                        <span>{entry.name}</span>
                        {entry.isGitRepo ? <span className="bbs-tag">git</span> : null}
                      </div>
                      <span className="bbs-ws-path">{entry.path}</span>
                    </div>
                  </button>
                ))}
              </div>
            </>
          ) : null}

          {workspaces.length > 0 ? (
            <>
              <div className="bbs-section-label">Recent &amp; MCP workspaces</div>
              <div className="bbs-list">
                {workspaces.map((ws) => (
                  <div
                    key={ws.path}
                    role="button"
                    tabIndex={0}
                    className={`bbs-ws-item${ws.path === activeWorkspace ? ' bbs-ws-item-active' : ''}`}
                    onClick={() => void selectWorkspace(ws.path)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        void selectWorkspace(ws.path);
                      }
                    }}
                  >
                    <div className="bbs-ws-main">
                      <div className="bbs-ws-row-top">
                        <span>{ws.name}</span>
                        {ws.mcpActive ? (
                          <span className="bbs-tag bbs-tag-green">
                            MCP{ws.mcpClientName ? ` · ${ws.mcpClientName}` : ''}
                          </span>
                        ) : null}
                        {ws.detectedCodeFiles !== null ? (
                          <span className="bbs-tag">{ws.detectedCodeFiles} files</span>
                        ) : null}
                      </div>
                      <span className="bbs-ws-path">{ws.path}</span>
                    </div>
                    <button
                      type="button"
                      className={`bbs-icon-mini${ws.pinned ? ' bbs-icon-mini-pinned' : ''}`}
                      title={ws.pinned ? 'Unpin workspace' : 'Pin workspace'}
                      onClick={(event) => void handlePinWorkspace(event, ws)}
                    >
                      {ws.pinned ? '★' : '☆'}
                    </button>
                    <button
                      type="button"
                      className="bbs-icon-mini"
                      title="Remove from recent list"
                      onClick={(event) => void handleRemoveWorkspace(event, ws)}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="bbs-help-note" style={{ marginTop: 10 }}>
              Enter any local folder path above (supports <code>~/</code> autocomplete) or launch
              from a terminal via <code>breadboard .</code>
            </p>
          )}
        </div>
      ) : null}

      {popover === 'mcp' ? (
        <div
          className="bbs-popover bbs-popover-right"
          role="dialog"
          aria-label="MCP Connection"
          ref={popoverRef}
        >
          <div className="bbs-pop-head">
            <span className="bbs-pop-title">Connect Harness via MCP</span>
            <button
              type="button"
              className="bbs-pop-close"
              aria-label="Close MCP panel"
              onClick={() => setPopover(null)}
            >
              ×
            </button>
          </div>

          <p className="bbs-help-note">
            Streamable HTTP listening at <code>{mcpHttpUrl}</code> ·{' '}
            <strong>
              {activeHttpSessions} active HTTP {activeHttpSessions === 1 ? 'session' : 'sessions'}
            </strong>
          </p>

          <div className="bbs-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mcpTab === 'antigravity-http'}
              className={`bbs-tab${mcpTab === 'antigravity-http' ? ' bbs-tab-active' : ''}`}
              onClick={() => setMcpTab('antigravity-http')}
            >
              Antigravity (HTTP)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mcpTab === 'antigravity-stdio'}
              className={`bbs-tab${mcpTab === 'antigravity-stdio' ? ' bbs-tab-active' : ''}`}
              onClick={() => setMcpTab('antigravity-stdio')}
            >
              Antigravity (Stdio)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mcpTab === 'generic'}
              className={`bbs-tab${mcpTab === 'generic' ? ' bbs-tab-active' : ''}`}
              onClick={() => setMcpTab('generic')}
            >
              Other Harnesses
            </button>
          </div>

          <p className="bbs-help-note">{mcpConfigs[mcpTab].pathHint}</p>
          <div className="bbs-code-box">
            <pre>{mcpConfigs[mcpTab].json}</pre>
            <button
              type="button"
              className="bbs-copy-float"
              onClick={() => void handleCopy(mcpTab, mcpConfigs[mcpTab].json)}
            >
              {copiedKey === mcpTab ? 'Copied' : 'Copy'}
            </button>
          </div>

          <div className="bbs-section-label">Recent MCP activity</div>
          {recentActivity.length === 0 ? (
            <p className="bbs-help-note">
              No MCP tool calls yet. Once Antigravity connects, calls to{' '}
              <code>breadboard_graph_summary</code>, <code>breadboard_save_community_scheme</code>,
              or <code>open_breadboard</code> appear here live.
            </p>
          ) : (
            <div className="bbs-activity-list">
              {recentActivity.slice(0, 8).map((item) => (
                <div key={item.id} className="bbs-activity-row">
                  <span>
                    <strong>{item.tool}</strong>
                    {item.workspacePath ? ` · ${folderBasename(item.workspacePath)}` : ''}
                  </span>
                  <span className="bbs-tag">
                    {item.clientName ?? item.transport} · {formatShortTime(item.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {popover === 'settings' ? (
        <div
          className="bbs-popover bbs-popover-right"
          role="dialog"
          aria-label="Standalone settings"
          ref={popoverRef}
        >
          <div className="bbs-pop-head">
            <span className="bbs-pop-title">Standalone Settings</span>
            <button
              type="button"
              className="bbs-pop-close"
              aria-label="Close settings"
              onClick={() => setPopover(null)}
            >
              ×
            </button>
          </div>

          <div className="bbs-setting-group">
            <label className="bbs-toggle-row">
              <div>
                <div className="bbs-toggle-title">Follow active MCP workspace</div>
                <div className="bbs-toggle-desc">
                  Automatically switch when Antigravity or another harness calls Breadboard on a
                  different repo (shows a toast if you are in Focus or Search).
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.followMcp}
                onChange={(event) => void handlePatchSettings({ followMcp: event.target.checked })}
              />
            </label>

            <label className="bbs-toggle-row">
              <div>
                <div className="bbs-toggle-title">Live working-tree file watcher</div>
                <div className="bbs-toggle-desc">
                  Debounced watcher that refreshes Diff &amp; workspace state automatically as your
                  agent edits files.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.liveDiffWatcher}
                onChange={(event) =>
                  void handlePatchSettings({ liveDiffWatcher: event.target.checked })
                }
              />
            </label>

            {info?.dataRoot ? (
              <p className="bbs-help-note" style={{ margin: 0 }}>
                Isolated data dir: <code>{info.dataRoot}</code>
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      <main className="bbs-stage">
        <div className="bbs-frame" ref={split.frameRef}>
          <div className="bbp-board-slot">
            {loadError ? (
              <div className="bbs-status-screen" role="alert">
                <div>Waiting for Breadboard server ({loadError})…</div>
                <div className="bbs-status-sub">
                  Reconnecting automatically once your harness or standalone server is running.
                </div>
                <button
                  type="button"
                  className="bbs-action-btn"
                  onClick={() => void hydrateServerInfo().catch(() => {})}
                >
                  Retry now
                </button>
              </div>
            ) : (
              <BreadboardApp host={host} />
            )}
          </div>

          {previewTarget ? (
            <>
              <div
                className={`bbp-splitter${split.dragging ? ' bbp-splitter-dragging' : ''}`}
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize code preview panel"
                onPointerDown={split.onSplitterPointerDown}
              />
              <div className="bbp-preview-slot" style={{ width: `${split.widthPct}%` }}>
                <CodePreviewPane
                  filePath={previewTarget.filePath}
                  line={previewTarget.line}
                  jumpNonce={previewTarget.jumpNonce}
                  mode={previewTarget.mode}
                  diffEnabled={Boolean(previewTarget.diff)}
                  fileViewDisabledReason={
                    previewTarget.diff?.status === 'deleted' ||
                    previewDiffData?.status === 'deleted'
                      ? 'Deleted files are not available on disk.'
                      : null
                  }
                  loading={previewLoading}
                  error={previewError}
                  data={previewFileData}
                  diffData={previewDiffData}
                  onChangeMode={(nextMode) =>
                    setPreviewTarget((prev) => (prev ? { ...prev, mode: nextMode } : prev))
                  }
                  onSelectLine={(nextLine) =>
                    setPreviewTarget((prev) => (prev ? { ...prev, line: nextLine } : prev))
                  }
                  onRetry={() => setPreviewReloadNonce((n) => n + 1)}
                  onClose={() => setPreviewTarget(null)}
                />
              </div>
            </>
          ) : null}
        </div>
      </main>

      {pendingSwitch ? (
        <div className="bbs-toast" role="status">
          <span>
            {pendingSwitch.clientName ?? 'MCP'} active in{' '}
            <strong>{folderBasename(pendingSwitch.workspacePath)}</strong>
          </span>
          <button
            type="button"
            className="bbs-toast-btn"
            onClick={() => void selectWorkspace(pendingSwitch.workspacePath)}
          >
            Switch
          </button>
          <button
            type="button"
            className="bbs-toast-dismiss"
            aria-label="Dismiss"
            onClick={() => setPendingSwitch(null)}
          >
            ×
          </button>
        </div>
      ) : null}
    </div>
  );
}
