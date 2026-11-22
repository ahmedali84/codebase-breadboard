import React from 'react';
import type {
  BreadboardNodeState,
  BreadboardPin,
  BreadboardSymbol,
  GraphKind,
  WorkspaceGraphResponse,
  WorkspaceIndexStatus,
} from '../shared/types.js';
import { BreadboardGlyph } from './BreadboardGlyph.js';
import { nodeActionAvailability } from './canvas/node-actions.js';
import type { BreadboardConnection } from './canvas/symbol-wires.js';
import { copyToClipboard } from './clipboard.js';

export interface TopBarProps {
  readonly graphName: string;
  readonly graphKind: GraphKind;
  readonly status: WorkspaceIndexStatus;
  readonly isIndexing: boolean;
  readonly refreshDisabled: boolean;
  readonly expandedCount: number;
  readonly onRefresh: () => void;
  readonly onCollapseAll: () => void;
}

export function TopBar({
  graphName,
  graphKind,
  status,
  isIndexing,
  refreshDisabled,
  expandedCount,
  onRefresh,
  onCollapseAll,
}: TopBarProps) {
  let syncBadge: React.ReactNode = null;
  if (isIndexing) {
    syncBadge = (
      <span className="bb-badge bb-badge-warn">
        <span className="bb-spinner" />
        Indexing
      </span>
    );
  } else if (status === 'ready') {
    syncBadge = <span className="bb-badge bb-badge-ok">Synced</span>;
  } else if (status === 'error' || status === 'missing_graphify') {
    syncBadge = <span className="bb-badge bb-badge-err">Attention</span>;
  } else if (status === 'empty') {
    syncBadge = <span className="bb-badge">Empty</span>;
  }

  return (
    <div className="bb-topbar">
      <div className="bb-topbar-left">
        <BreadboardGlyph size={16} />
        <span className="bb-title" title={`${graphName} ${graphKind === 'diff' ? 'Diff' : 'Map'} graph`}>
          {graphName}
        </span>
        <span className="bb-badge">{graphKind === 'diff' ? 'Diff' : 'Map'}</span>
        {syncBadge}
      </div>
      <div className="bb-topbar-actions">
        <button
          type="button"
          className="bb-btn bb-btn-small"
          disabled={expandedCount === 0}
          onClick={onCollapseAll}
          title="Collapse all expanded pins"
        >
          Collapse All
        </button>
        <button
          type="button"
          className="bb-btn"
          disabled={refreshDisabled}
          onClick={onRefresh}
          title="Re-run directed Graphify AST extraction"
        >
          Refresh
        </button>
      </div>
    </div>
  );
}

export interface ActiveNodeBarProps {
  readonly pin: BreadboardPin;
  readonly symbol: BreadboardSymbol | null;
  readonly communityLabel: string;
  readonly nodeState: BreadboardNodeState;
  readonly selectionCount: number;
  readonly wireCount: number;
  readonly hiddenWireCount: number;
  readonly connections: readonly BreadboardConnection[];
  readonly canPreview: boolean;
  readonly canEdit: boolean;
  readonly onClear: () => void;
  readonly onExpand: () => void;
  readonly onCollapse: () => void;
  readonly onOpenPreview: () => void;
  readonly onOpenEditor: () => void;
  readonly onConnectionPress: (fileId: string) => void;
}

type CopyState = 'idle' | 'copied' | 'error';

function CopyIcon() {
  return (
    <svg viewBox="0 0 16 16" width={15} height={15} fill="none" aria-hidden="true" focusable="false">
      <rect
        x="1.52075"
        y="4.07373"
        width="10.3932"
        height="10.3932"
        rx="2"
        stroke="currentColor"
        strokeWidth={1}
      />
      <path
        d="M11.9792 1.53296C13.36 1.53296 14.4792 2.65225 14.4792 4.03296V9.42847C14.4792 10.3756 13.9521 11.1987 13.1755 11.6228V10.3298C13.3652 10.0787 13.4792 9.7674 13.4792 9.42847V4.03296C13.4792 3.20453 12.8077 2.53296 11.9792 2.53296H6.58374C6.27966 2.53301 5.99684 2.6235 5.7605 2.77905H4.42358C4.85652 2.03463 5.66056 1.53304 6.58374 1.53296H11.9792Z"
        fill="currentColor"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" width={15} height={15} fill="none" aria-hidden="true" focusable="false">
      <path
        d="M2.25 8.5L5.49732 11.7473C5.90519 12.1552 6.57263 12.1344 6.95426 11.7018L13.75 4"
        stroke="currentColor"
        strokeWidth={1}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function connectionRelationsTitle(connection: BreadboardConnection): string {
  const relations = Object.entries(connection.relations)
    .sort(([, a], [, b]) => b - a)
    .map(([relation, count]) => `${relation} ×${count}`)
    .join(', ');
  return `${connection.filePath}\n${connection.outCount} out · ${connection.inCount} in${relations ? `\n${relations}` : ''}`;
}

export function ActiveNodeBar({
  pin,
  symbol,
  communityLabel,
  nodeState,
  selectionCount,
  wireCount,
  hiddenWireCount,
  connections,
  canPreview,
  canEdit,
  onClear,
  onExpand,
  onCollapse,
  onOpenPreview,
  onOpenEditor,
  onConnectionPress,
}: ActiveNodeBarProps) {
  const [copyState, setCopyState] = React.useState<CopyState>('idle');
  const availability = nodeActionAvailability(pin.symbols.length, nodeState);

  React.useEffect(() => {
    if (copyState === 'idle') return;
    const timer = window.setTimeout(() => setCopyState('idle'), 1400);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  const copyTitle = copyState === 'copied' ? 'Copied' : copyState === 'error' ? 'Copy failed' : 'Copy path';
  const degreeSource = symbol ?? pin;

  return (
    <div
      className="bb-activebar"
      role="region"
      aria-label={symbol ? 'Active breadboard symbol' : 'Active breadboard pin'}
    >
      <div className="bb-active-row">
        <span
          className="bb-active-marker"
          style={{
            borderColor: pin.communityColor,
            borderStyle: pin.isOrphan ? 'dashed' : 'solid',
            backgroundColor: pin.isOrphan ? 'transparent' : `${pin.communityColor}33`,
          }}
          aria-hidden="true"
        />
        <span
          className="bb-active-name"
          title={symbol ? `${symbol.label} in ${pin.filePath}` : pin.filePath}
        >
          {symbol ? symbol.label : pin.fileName}
        </span>
        {symbol ? <span className="bb-badge">{symbol.kind}</span> : null}
        {selectionCount > 1 ? <span className="bb-badge">{selectionCount} selected</span> : null}
        {pin.isOrphan ? <span className="bb-badge">orphan</span> : null}
        <span className="bb-active-actions">
          <button
            type="button"
            className="bb-iconbtn bb-copybtn"
            data-copy-state={copyState}
            title={copyTitle}
            aria-label={copyTitle}
            onClick={() => {
              void copyToClipboard(pin.filePath).then((copied) => {
                setCopyState(copied ? 'copied' : 'error');
              });
            }}
          >
            {copyState === 'copied' ? <CheckIcon /> : <CopyIcon />}
          </button>
          <button
            type="button"
            className="bb-btn bb-btn-small bb-btn-quiet"
            onClick={onClear}
            title="Clear selection"
            aria-label="Clear selection"
          >
            ×
          </button>
        </span>
      </div>
      <div className="bb-active-meta">
        {symbol ? (
          <span className="bb-active-file" title={pin.filePath}>
            {pin.fileName}
          </span>
        ) : null}
        <span className="bb-community">
          <span className="bb-dot" style={{ background: pin.communityColor }} />
          {communityLabel}
        </span>
        <span>{pin.symbolCount} symbols</span>
        {nodeState === 'expanded' ? <span className="bb-badge">Expanded</span> : null}
        <span className="bb-degree bb-degree-out" title="Outgoing wires are cyan">
          {degreeSource.outDegree} out
        </span>
        <span className="bb-degree bb-degree-in" title="Incoming wires are amber">
          {degreeSource.inDegree} in
        </span>
        {pin.isOrphan ? <span>no wires</span> : null}
        {wireCount > 0 ? (
          <span className="bb-wire-count">
            {wireCount} wires
            {hiddenWireCount > 0 ? ` · +${hiddenWireCount} hidden` : ''}
          </span>
        ) : null}
      </div>
      <div className="bb-actionrow">
        <button
          type="button"
          className="bb-btn bb-btn-small"
          disabled={!availability.expand}
          onClick={onExpand}
          title="Expand symbols inline on this rail"
        >
          Expand
        </button>
        <button
          type="button"
          className="bb-btn bb-btn-small"
          disabled={!availability.collapse}
          onClick={onCollapse}
          title="Collapse this pin"
        >
          Collapse
        </button>
        <span className="bb-actionrow-gap" />
        <button
          type="button"
          className="bb-btn bb-btn-small bb-btn-quiet"
          disabled={!canPreview}
          onClick={onOpenPreview}
          title="Open this file in a DSH preview tab"
        >
          Preview
        </button>
        <button
          type="button"
          className="bb-btn bb-btn-small bb-btn-quiet"
          disabled={!canEdit}
          onClick={onOpenEditor}
          title="Open this file in the host's default editor"
        >
          Editor
        </button>
      </div>
      {connections.length > 0 ? (
        <div className="bb-connections">
          <div className="bb-connections-head">
            <span>Connections</span>
            <span className="bb-connections-total">{connections.length}</span>
          </div>
          <div className="bb-connections-list">
            {connections.map((connection) => (
              <button
                type="button"
                className="bb-connection"
                key={connection.fileId}
                title={connectionRelationsTitle(connection)}
                onClick={() => onConnectionPress(connection.fileId)}
              >
                <span className="bb-connection-name">{connection.fileName}</span>
                {connection.outCount > 0 ? (
                  <span className="bb-connection-dir bb-connection-out">→{connection.outCount}</span>
                ) : null}
                {connection.inCount > 0 ? (
                  <span className="bb-connection-dir bb-connection-in">←{connection.inCount}</span>
                ) : null}
                <span className="bb-connection-count">{connection.count}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export interface StatusBarProps {
  readonly state: WorkspaceGraphResponse | null;
  readonly zoom: number;
  readonly canZoomIn: boolean;
  readonly canZoomOut: boolean;
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onResetZoom: () => void;
  readonly onFit: () => void;
}

function syncTone(status: WorkspaceIndexStatus | undefined): 'ok' | 'warn' | 'err' | 'idle' {
  if (status === 'ready') return 'ok';
  if (status === 'indexing') return 'warn';
  if (status === 'error' || status === 'missing_graphify') return 'err';
  return 'idle';
}

function syncLabel(status: WorkspaceIndexStatus | undefined): string {
  if (status === 'ready') return 'Synced';
  if (status === 'indexing') return 'Indexing';
  if (status === 'error' || status === 'missing_graphify') return 'Attention';
  if (status === 'empty') return 'Empty';
  return 'Waiting';
}

function fallbackStatus(state: WorkspaceGraphResponse | null): string {
  if (!state) return 'Waiting for workspace';
  if (state.progress) return state.progress;
  switch (state.status) {
    case 'ready':
      return 'Ready';
    case 'indexing':
      return 'Indexing…';
    case 'empty':
      return 'No code files indexed';
    case 'missing_graphify':
      return 'Graphify unavailable';
    case 'error':
      return 'Index failed';
    default:
      return 'Ready';
  }
}

function statsTitle(state: WorkspaceGraphResponse | null): string {
  if (!state) return 'No workspace graph yet';
  const lines = [`Workspace: ${state.workspacePath}`];
  if (state.graph) {
    const stats = state.graph.stats;
    lines.push(
      `${stats.totalNodes} nodes · ${stats.fileCount} files · ${stats.symbolCount} symbols`,
      `${stats.edgeCount} directed wires · ${stats.orphanCount} orphans · ${stats.railCount} rails · ${stats.communityCount} communities`,
    );
  }
  if (state.lastIndexedAt) lines.push(`Last indexed: ${state.lastIndexedAt}`);
  if (state.durationMs !== null) lines.push(`Index duration: ${state.durationMs}ms`);
  if (state.environment.graphifyVersion) lines.push(`Graphify: ${state.environment.graphifyVersion}`);
  if (state.error) lines.push(`Error: ${state.error}`);
  return lines.join('\n');
}

export function StatusBar({
  state,
  zoom,
  canZoomIn,
  canZoomOut,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onFit,
}: StatusBarProps) {
  const stats = state?.graph?.stats ?? null;
  const hasGraph = stats !== null;
  const status = state?.status;
  const tone = syncTone(status);

  return (
    <div className="bb-statusbar">
      <div className="bb-status-group" title={statsTitle(state)}>
        <span className={`bb-sync bb-sync-${tone}`}>
          <span className="bb-sync-dot" />
          {syncLabel(status)}
        </span>
        {stats ? (
          <>
            <span>
              {stats.fileCount} files · {stats.symbolCount} symbols
            </span>
            <span>
              {stats.edgeCount} wires · {stats.orphanCount} orphans
            </span>
          </>
        ) : (
          <span>{fallbackStatus(state)}</span>
        )}
      </div>
      <div className="bb-zoom" role="group" aria-label="Canvas zoom">
        <button
          type="button"
          className="bb-iconbtn"
          onClick={onZoomOut}
          disabled={!hasGraph || !canZoomOut}
          title="Zoom out"
          aria-label="Zoom out"
        >
          −
        </button>
        <button
          type="button"
          className="bb-zoom-value"
          onClick={onResetZoom}
          disabled={!hasGraph}
          title="Reset zoom to 100%"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          className="bb-iconbtn"
          onClick={onZoomIn}
          disabled={!hasGraph || !canZoomIn}
          title="Zoom in"
          aria-label="Zoom in"
        >
          +
        </button>
        <button
          type="button"
          className="bb-btn bb-btn-small bb-zoom-fit"
          onClick={onFit}
          disabled={!hasGraph}
          title="Fit the graph to the panel"
        >
          Fit
        </button>
      </div>
    </div>
  );
}
