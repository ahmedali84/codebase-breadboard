import React from 'react';
import type { WorkspaceGraphResponse } from '../shared/types.js';
import type { BreadboardRpcClient } from './rpc.js';
import { BREADBOARD_STYLES } from './styles.js';

export interface BreadboardTabProps {
  readonly rpc: BreadboardRpcClient;
  readonly sessionId: string;
  readonly useSessions: <T>(selector: (state: any) => T) => T;
  readonly useTabInfo: () => {
    readonly tab: {
      readonly visible: boolean;
      readonly actions: {
        readonly bindCommands: (commands: { readonly refresh?: () => void }) => () => void;
      };
    };
  };
}

export function BreadboardGlyph({ size = 16 }: { readonly size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      style={{ display: 'block', flexShrink: 0 }}
    >
      <line x1="6" y1="4" x2="6" y2="20" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.5" strokeLinecap="round" />
      <line x1="12" y1="4" x2="12" y2="20" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.5" strokeLinecap="round" />
      <line x1="18" y1="4" x2="18" y2="20" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M 7.5 7 C 9.5 7, 9.5 12, 10.5 12" stroke="#38bdf8" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M 13.5 12 C 15.5 12, 15.5 17, 16.5 17" stroke="#f59e0b" strokeWidth="1.7" strokeLinecap="round" />
      <rect x="4.5" y="5.5" width="3" height="3" rx="0.8" fill="currentColor" />
      <rect x="4.5" y="15.5" width="3" height="3" rx="0.8" fill="currentColor" fillOpacity="0.5" />
      <rect x="10.5" y="10.5" width="3" height="3" rx="0.8" fill="currentColor" />
      <rect x="16.5" y="5.5" width="3" height="3" rx="0.8" fill="currentColor" fillOpacity="0.5" />
      <rect x="16.5" y="15.5" width="3" height="3" rx="0.8" fill="currentColor" />
    </svg>
  );
}

export function BreadboardTab({ rpc, sessionId, useSessions, useTabInfo }: BreadboardTabProps) {
  const { tab } = useTabInfo();
  const cwd = useSessions((sessions: any) => sessions?.byId?.[sessionId]?.cwd as string | undefined);

  const [state, setState] = React.useState<WorkspaceGraphResponse | null>(null);
  const [rpcError, setRpcError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState<boolean>(false);

  const fetchState = React.useCallback(
    async (autoIndex: boolean, signal?: AbortSignal) => {
      if (!cwd) return;
      try {
        setRpcError(null);
        const next = await rpc.getWorkspaceState(cwd, { autoIndex, wait: false }, signal);
        if (!signal?.aborted) {
          setState(next);
        }
      } catch (err) {
        if (!signal?.aborted) {
          setRpcError(err instanceof Error ? err.message : String(err));
        }
      }
    },
    [cwd, rpc],
  );

  const handleRefresh = React.useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    setRpcError(null);
    try {
      const next = await rpc.refreshWorkspace(cwd, { wait: false });
      setState(next);
    } catch (err) {
      setRpcError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [cwd, rpc]);

  // Bind DSH right-sidebar refresh shortcut to our refresh action
  React.useEffect(() => {
    return tab.actions.bindCommands({ refresh: () => void handleRefresh() });
  }, [tab.actions, handleRefresh]);

  // Initial load & reload when workspace changes or tab becomes visible
  React.useEffect(() => {
    if (!cwd || !tab.visible) return;
    const ac = new AbortController();
    void fetchState(true, ac.signal);
    return () => ac.abort();
  }, [cwd, tab.visible, fetchState]);

  // Poll while indexing is in progress
  React.useEffect(() => {
    if (!cwd || !tab.visible || state?.status !== 'indexing') return;
    const ac = new AbortController();
    const timer = window.setInterval(() => {
      void fetchState(false, ac.signal);
    }, 900);
    return () => {
      window.clearInterval(timer);
      ac.abort();
    };
  }, [cwd, tab.visible, state?.status, fetchState]);

  const isIndexing = state?.status === 'indexing' || loading;
  const stats = state?.graph?.stats ?? null;

  return (
    <div className="bb-root">
      <style>{BREADBOARD_STYLES}</style>

      {/* Top Bar */}
      <div className="bb-topbar">
        <div className="bb-topbar-left">
          <BreadboardGlyph size={16} />
          <span className="bb-title">{state?.graphName ?? 'Standard'}</span>
          <span className="bb-badge">{state?.graphKind === 'diff' ? 'Diff' : 'Map'}</span>
          {isIndexing ? (
            <span className="bb-badge bb-badge-warn">
              <span className="bb-spinner" />
              Indexing
            </span>
          ) : state?.status === 'ready' ? (
            <span className="bb-badge bb-badge-ok">Synced</span>
          ) : state?.status === 'error' || state?.status === 'missing_graphify' ? (
            <span className="bb-badge bb-badge-err">Attention</span>
          ) : null}
        </div>
        <div className="bb-topbar-actions">
          <button
            type="button"
            className="bb-btn"
            disabled={!cwd || isIndexing}
            onClick={() => void handleRefresh()}
            title="Re-run directed Graphify AST extraction"
          >
            Refresh
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="bb-body">
        {!cwd ? (
          <div className="bb-center-card">
            <div className="bb-card-title">No workspace directory</div>
            <div className="bb-card-desc">
              Open a session backed by a workspace folder to build its Breadboard graph.
            </div>
          </div>
        ) : rpcError ? (
          <div className="bb-center-card">
            <div className="bb-card-title">Connection error</div>
            <div className="bb-card-desc">{rpcError}</div>
            <div>
              <button type="button" className="bb-btn" onClick={() => void fetchState(true)}>
                Retry
              </button>
            </div>
          </div>
        ) : state?.status === 'missing_graphify' ? (
          <div className="bb-center-card">
            <div className="bb-card-title">Graphify is not installed</div>
            <div className="bb-card-desc">
              Breadboard automatically manages Graphify under the hood, but requires the{' '}
              <code>graphifyy</code> Python package on your machine.
            </div>
            <div className="bb-code">uv tool install graphifyy</div>
            {state.error ? <div className="bb-card-desc">{state.error}</div> : null}
            <div>
              <button type="button" className="bb-btn" onClick={() => void handleRefresh()}>
                Re-check environment
              </button>
            </div>
          </div>
        ) : state?.status === 'error' && !state.graph ? (
          <div className="bb-center-card">
            <div className="bb-card-title">Graphify indexing failed</div>
            <div className="bb-card-desc">{state.error ?? 'Unknown error while running AST extraction.'}</div>
            <div>
              <button type="button" className="bb-btn" onClick={() => void handleRefresh()}>
                Retry
              </button>
            </div>
          </div>
        ) : (!state || (state.status === 'indexing' && !state.graph)) ? (
          <div className="bb-center-card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="bb-spinner" />
              <span className="bb-card-title">Indexing codebase…</span>
            </div>
            <div className="bb-card-desc">
              {state?.progress ?? 'Running deterministic directed Graphify AST extraction…'}
            </div>
            <div className="bb-workspace-line">{cwd}</div>
          </div>
        ) : state.status === 'empty' ? (
          <div className="bb-center-card">
            <div className="bb-card-title">No code files indexed yet</div>
            <div className="bb-card-desc">
              Graphify scanned this workspace and found no supported code symbols yet. Add source files and click Refresh.
            </div>
            <div className="bb-workspace-line">{state.workspacePath}</div>
          </div>
        ) : state.graph ? (
          <>
            {isIndexing ? (
              <div className="bb-banner">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <span className="bb-spinner" />
                  <span>{state.progress ?? 'Refreshing directed AST index in background…'}</span>
                </span>
              </div>
            ) : null}

            <div className="bb-workspace-line" title={state.workspacePath}>
              {state.workspacePath}
            </div>

            {state.graph.communities.length > 0 ? (
              <div>
                <div className="bb-section-heading">
                  Communities ({state.graph.communities.length})
                </div>
                <div className="bb-chips">
                  {state.graph.communities.slice(0, 14).map((c) => (
                    <span key={c.id} className="bb-chip">
                      <span className="bb-dot" style={{ background: c.color }} />
                      <span>{c.label}</span>
                      <span style={{ opacity: 0.65 }}>{c.fileCount}</span>
                    </span>
                  ))}
                  {state.graph.communities.length > 14 ? (
                    <span className="bb-chip">+{state.graph.communities.length - 14} more</span>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div>
              <div className="bb-section-heading">
                Folder rails ({state.graph.rails.length}) · Phase 1 index preview
              </div>
              <div className="bb-rails-preview">
                {state.graph.rails.map((rail) => (
                  <div key={rail.id} className="bb-rail-card">
                    <div className="bb-rail-head">
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {rail.label}
                      </span>
                      <span className="bb-rail-count">{rail.fileCount}f</span>
                    </div>
                    <div className="bb-rail-body">
                      {rail.sections.map((sec) => (
                        <div key={sec.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          {sec.label ? (
                            <div className="bb-subdir-label" title={sec.label}>
                              /{sec.label}
                            </div>
                          ) : null}
                          {sec.pins.map((pin) => (
                            <div
                              key={pin.id}
                              className={`bb-pin-row${pin.isOrphan ? ' bb-pin-orphan' : ''}`}
                              title={`${pin.filePath} · ${pin.symbolCount} symbols · ${pin.outDegree} out / ${pin.inDegree} in`}
                            >
                              <div className="bb-pin-left">
                                <span
                                  className="bb-pin-box"
                                  style={
                                    pin.isOrphan
                                      ? {
                                          border: `1.5px dashed ${pin.communityColor}`,
                                          background: 'transparent',
                                          opacity: 0.75,
                                        }
                                      : {
                                          background: pin.communityColor,
                                          border: `1px solid ${pin.communityColor}`,
                                        }
                                  }
                                />
                                <span className="bb-pin-name">{pin.fileName}</span>
                              </div>
                              <span className="bb-pin-meta">
                                {pin.isOrphan ? 'orphan' : `${pin.outDegree}→ ${pin.inDegree}←`}
                              </span>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : null}
      </div>

      {/* Status Bar */}
      <div className="bb-statusbar">
        <div className="bb-status-group">
          {stats ? (
            <>
              <span>{stats.fileCount} files</span>
              <span>{stats.symbolCount} symbols</span>
              <span>{stats.edgeCount} wires</span>
              <span>{stats.orphanCount} orphans</span>
            </>
          ) : (
            <span>{state?.progress ?? 'Ready'}</span>
          )}
        </div>
        <div className="bb-status-group">
          {state?.isGitRepo ? (
            <span>
              git {state.headCommit ? state.headCommit.slice(0, 7) : 'unborn'}
            </span>
          ) : state ? (
            <span>no git</span>
          ) : null}
          {state?.environment.graphifyVersion ? (
            <span>graphify {state.environment.graphifyVersion}</span>
          ) : null}
          {state?.durationMs !== null && state?.durationMs !== undefined ? (
            <span>{state.durationMs}ms</span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
