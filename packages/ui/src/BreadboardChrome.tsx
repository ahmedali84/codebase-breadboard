import React from 'react';
import {
  symbolDisplayName,
  type BreadboardNodeState,
  type BreadboardPin,
  type BreadboardSymbol,
  type GitCommitSummary,
  type GraphKind,
  type WorkspaceGraphResponse,
  type WorkspaceIndexStatus,
} from '@breadboard/core/shared';
import { BreadboardGlyph } from './BreadboardGlyph.js';
import { diffStatusLabel, pinTone, symbolTone } from './canvas/diff.js';
import { nodeActionAvailability } from './canvas/node-actions.js';
import type { ConnectedToggleAction } from './canvas/symbol-wires.js';
import { copyToClipboard } from './clipboard.js';
import { commitDisplayTitle, findCommitBySha } from './diff-range.js';

export interface TopBarProps {
  readonly graphName: string;
  readonly view: GraphKind;
  readonly status: WorkspaceIndexStatus;
  readonly isIndexing: boolean;
  readonly refreshDisabled: boolean;
  readonly diffDisabled: boolean;
  readonly diffDisabledReason: string;
  readonly expandedCount: number;
  readonly focusMode: boolean;
  readonly searchOpen: boolean;
  readonly searchDisabled: boolean;
  readonly onToggleSearch: () => void;
  readonly onSelectView: (view: GraphKind) => void;
  readonly onRefresh: () => void;
  readonly onCollapseAll: () => void;
  readonly onExitFocus: () => void;
}

function TopBarSearchIcon() {
  return (
    <svg viewBox="0 0 16 16" width={14} height={14} fill="none" aria-hidden="true" focusable="false">
      <circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth={1.35} />
      <path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth={1.35} strokeLinecap="round" />
    </svg>
  );
}

export function TopBar({
  graphName,
  view,
  status,
  isIndexing,
  refreshDisabled,
  diffDisabled,
  diffDisabledReason,
  expandedCount,
  focusMode,
  searchOpen,
  searchDisabled,
  onToggleSearch,
  onSelectView,
  onRefresh,
  onCollapseAll,
  onExitFocus,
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
  } else if (status === 'error' || status === 'missing_cbm') {
    syncBadge = <span className="bb-badge bb-badge-err">Attention</span>;
  } else if (status === 'empty') {
    syncBadge = <span className="bb-badge">Empty</span>;
  }

  return (
    <div className={`bb-topbar${focusMode ? ' bb-topbar-focus' : ''}`}>
      <div className="bb-topbar-left">
        <BreadboardGlyph size={16} />
        <span className="bb-title" title={`${graphName} ${view === 'diff' ? 'Diff' : 'Map'} graph`}>
          {graphName}
        </span>
        <div className="bb-viewswitch" role="group" aria-label="Graph view">
          <button
            type="button"
            className={`bb-viewswitch-btn${view === 'map' ? ' bb-viewswitch-active' : ''}`}
            aria-pressed={view === 'map'}
            onClick={() => onSelectView('map')}
          >
            Map
          </button>
          <button
            type="button"
            className={`bb-viewswitch-btn${view === 'diff' ? ' bb-viewswitch-active' : ''}`}
            aria-pressed={view === 'diff'}
            disabled={diffDisabled}
            title={diffDisabled ? diffDisabledReason : 'Overlay Git statuses on the graph'}
            onClick={() => onSelectView('diff')}
          >
            Diff
          </button>
        </div>
        {syncBadge}
      </div>
      <div className="bb-topbar-actions">
        <button
          type="button"
          className={`bb-iconbtn bb-search-trigger${searchOpen ? ' bb-search-trigger-active' : ''}`}
          disabled={searchDisabled}
          aria-pressed={searchOpen}
          onClick={onToggleSearch}
          title={searchOpen ? 'Close graph search (Esc)' : 'Search graph (/ or Ctrl+F)'}
          aria-label={searchOpen ? 'Close graph search' : 'Search graph'}
        >
          <TopBarSearchIcon />
        </button>
        {focusMode ? (
          <button
            type="button"
            className="bb-btn bb-btn-focus-exit"
            onClick={onExitFocus}
            title="Exit Focus mode and restore all pins (Esc)"
          >
            <span className="bb-focus-dot" aria-hidden="true" />
            Exit Focus
          </button>
        ) : (
          <>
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
              title="Re-run CBM code graph indexing"
            >
              Refresh
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export interface FocusBarProps {
  readonly targetLabel: string;
  readonly visibleFileCount: number;
  readonly totalFileCount: number;
  readonly hiddenAnchorCount: number;
  readonly backLabel: string | null;
  readonly onBack: () => void;
  readonly onCenterTarget: () => void;
}

export function FocusBar({
  targetLabel,
  visibleFileCount,
  totalFileCount,
  hiddenAnchorCount,
  backLabel,
  onBack,
  onCenterTarget,
}: FocusBarProps) {
  const countText = `showing ${visibleFileCount} of ${totalFileCount} ${
    totalFileCount === 1 ? 'file' : 'files'
  }`;
  const countTitle =
    hiddenAnchorCount > 0
      ? `${countText} · ${hiddenAnchorCount} collapsed rail or section ${
          hiddenAnchorCount === 1 ? 'anchor' : 'anchors'
        } also kept for active wires`
      : countText;

  return (
    <div className="bb-focusbar" role="status" aria-label="Focus mode active">
      <span className="bb-focusbar-left">
        {backLabel !== null ? (
          <button
            type="button"
            className="bb-focusbar-back"
            onClick={onBack}
            title={`Back to ${backLabel}`}
            aria-label={`Back to ${backLabel}`}
          >
            ← Back
          </button>
        ) : null}
        <span className="bb-focusbar-dot" aria-hidden="true" />
        <span className="bb-focusbar-label">Focus</span>
        <button
          type="button"
          className="bb-focusbar-target"
          onClick={onCenterTarget}
          title={`Center ${targetLabel} on canvas`}
          aria-label={`Center ${targetLabel} on canvas`}
        >
          {targetLabel}
        </button>
      </span>
      <span className="bb-focusbar-count" title={countTitle}>
        {countText}
      </span>
    </div>
  );
}

export interface ActiveNodeBarProps {
  readonly pin: BreadboardPin;
  readonly symbol: BreadboardSymbol | null;
  readonly communityLabel: string;
  readonly showCommunity?: boolean;
  readonly communityIsolated?: boolean;
  readonly onToggleCommunityIsolate?: () => void;
  readonly nodeState: BreadboardNodeState;
  readonly symbolState: BreadboardNodeState;
  readonly selectionCount: number;
  readonly wireCount: number;
  readonly hiddenWireCount: number;
  readonly canPreview: boolean;
  readonly connectedAction: ConnectedToggleAction | null;
  readonly focusMode: boolean;
  readonly isFocusSeedNode: boolean;
  readonly canRefocus: boolean;
  readonly expandProtectedReason: string | null;
  readonly connectedDisabledReason: string | null;
  readonly onClear: () => void;
  readonly onCenter: () => void;
  readonly onToggleExpand: () => void;
  readonly onToggleConnected: () => void;
  readonly onEnterFocus: () => void;
  readonly onRefocus: () => void;
  readonly onOpenPreview: () => void;
  readonly onCopyText?: (text: string) => Promise<boolean>;
}

type CopyState = 'idle' | 'copied' | 'error';

function CenterIcon() {
  return (
    <svg viewBox="0 0 16 16" width={14} height={14} fill="none" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="4.25" stroke="currentColor" strokeWidth={1.25} />
      <circle cx="8" cy="8" r="1.25" fill="currentColor" />
      <path
        d="M8 1.5V3.75M8 12.25V14.5M1.5 8H3.75M12.25 8H14.5"
        stroke="currentColor"
        strokeWidth={1.25}
        strokeLinecap="round"
      />
    </svg>
  );
}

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

export function ActiveNodeBar({
  pin,
  symbol,
  communityLabel,
  showCommunity = true,
  communityIsolated = false,
  onToggleCommunityIsolate,
  nodeState,
  symbolState,
  selectionCount,
  wireCount,
  hiddenWireCount,
  canPreview,
  connectedAction,
  focusMode,
  isFocusSeedNode,
  canRefocus,
  expandProtectedReason,
  connectedDisabledReason,
  onClear,
  onCenter,
  onToggleExpand,
  onToggleConnected,
  onEnterFocus,
  onRefocus,
  onOpenPreview,
  onCopyText,
}: ActiveNodeBarProps) {
  const [copyState, setCopyState] = React.useState<CopyState>('idle');
  const memberCount = symbol?.memberCount ?? 0;
  const isOwnerSymbol = symbol !== null && memberCount > 0;
  const isMemberSymbol = symbol !== null && Boolean(symbol.parentId);
  const expandTargetState: BreadboardNodeState = isOwnerSymbol
    ? symbolState
    : isMemberSymbol
      ? 'expanded'
      : nodeState;
  const availability = isOwnerSymbol
    ? nodeActionAvailability(memberCount, symbolState)
    : isMemberSymbol
      ? nodeActionAvailability(1, 'expanded')
      : nodeActionAvailability(pin.symbols.length, nodeState);
  const expandTitle = isOwnerSymbol
    ? symbolState === 'expanded'
      ? 'Collapse members inline'
      : 'Expand members inline'
    : isMemberSymbol
      ? 'Collapse parent symbol'
      : nodeState === 'expanded'
        ? 'Collapse symbols inline'
        : 'Expand symbols inline';

  React.useEffect(() => {
    if (copyState === 'idle') return;
    const timer = window.setTimeout(() => setCopyState('idle'), 1400);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  const copyTitle = copyState === 'copied' ? 'Copied' : copyState === 'error' ? 'Copy failed' : 'Copy path';
  const degreeSource = symbol ?? pin;
  const tone = symbol ? symbolTone(pin, symbol) : pinTone(pin);
  const activeDiffStatus = symbol
    ? (symbol.diffStatus ?? (pin.diffStatus !== undefined ? 'unchanged' : undefined))
    : pin.diffStatus;

  const activeLabel = symbol ? symbolDisplayName(symbol) : pin.fileName;
  const activeTitle = symbol
    ? `${activeLabel} in ${pin.filePath}\nClick to center on canvas (C)`
    : `${pin.filePath}\nClick to center on canvas (C)`;

  return (
    <div
      className="bb-activebar"
      role="region"
      aria-label={symbol ? 'Active breadboard symbol' : 'Active breadboard pin'}
    >
      <div className="bb-active-row">
        <button
          type="button"
          className="bb-active-title"
          onClick={onCenter}
          title={activeTitle}
          aria-label={`Center ${activeLabel} on canvas`}
        >
          <span
            className="bb-active-marker"
            style={{
              borderColor: tone.color,
              borderStyle: tone.dashed ? 'dashed' : 'solid',
              backgroundColor: tone.filled ? `${tone.color}33` : 'transparent',
              opacity: tone.dimmed ? 0.55 : undefined,
            }}
            aria-hidden="true"
          />
          <span className="bb-active-name">{activeLabel}</span>
        </button>
        {symbol ? <span className="bb-badge">{symbol.kind}</span> : null}
        {focusMode ? (
          <span className={`bb-badge${isFocusSeedNode ? ' bb-badge-focus' : ''}`}>
            {isFocusSeedNode ? 'Focused' : 'Inspecting'}
          </span>
        ) : null}
        {!focusMode && selectionCount > 1 ? (
          <span className="bb-badge">{selectionCount} selected</span>
        ) : null}
        {focusMode && isFocusSeedNode && selectionCount > 1 ? (
          <span className="bb-badge bb-badge-focus">{selectionCount} focused</span>
        ) : null}
        {activeDiffStatus !== undefined ? (
          <span className={`bb-badge bb-diff-badge bb-diff-badge-${activeDiffStatus}`}>
            {diffStatusLabel(activeDiffStatus)}
          </span>
        ) : pin.isOrphan ? (
          <span className="bb-badge">orphan</span>
        ) : null}
        <span className="bb-active-actions">
          <button
            type="button"
            className="bb-iconbtn bb-centerbtn"
            title="Center on canvas (C)"
            aria-label="Center on canvas"
            onClick={onCenter}
          >
            <CenterIcon />
          </button>
          <button
            type="button"
            className="bb-iconbtn bb-copybtn"
            data-copy-state={copyState}
            title={copyTitle}
            aria-label={copyTitle}
            onClick={() => {
              const copy = onCopyText ?? copyToClipboard;
              void copy(pin.filePath).then((copied) => {
                setCopyState(copied ? 'copied' : 'error');
              });
            }}
          >
            {copyState === 'copied' ? <CheckIcon /> : <CopyIcon />}
          </button>
          {!focusMode ? (
            <button
              type="button"
              className="bb-btn bb-btn-small bb-btn-quiet"
              onClick={onClear}
              title="Clear selection"
              aria-label="Clear selection"
            >
              ×
            </button>
          ) : null}
        </span>
      </div>
      <div className="bb-active-meta">
        {symbol ? (
          <span className="bb-active-file" title={pin.filePath}>
            {pin.fileName}
          </span>
        ) : null}
        {pin.diffStatus === undefined && showCommunity ? (
          onToggleCommunityIsolate ? (
            <button
              type="button"
              className={`bb-community bb-community-btn${
                communityIsolated ? ' bb-community-isolated' : ''
              }`}
              aria-pressed={communityIsolated}
              onClick={onToggleCommunityIsolate}
              title={
                communityIsolated
                  ? `Isolating "${communityLabel}" — click to stop isolating`
                  : `Click to isolate "${communityLabel}" (others turn grey)`
              }
            >
              <span className="bb-dot" style={{ background: pin.communityColor }} />
              {communityLabel}
            </button>
          ) : (
            <span className="bb-community">
              <span className="bb-dot" style={{ background: pin.communityColor }} />
              {communityLabel}
            </span>
          )
        ) : null}
        {isOwnerSymbol ? (
          <span>
            {memberCount} {memberCount === 1 ? 'member' : 'members'}
          </span>
        ) : !symbol ? (
          <span>{pin.symbolCount} symbols</span>
        ) : null}
        {(!symbol && nodeState === 'expanded') || (isOwnerSymbol && symbolState === 'expanded') ? (
          <span className="bb-badge">Expanded</span>
        ) : null}
        <span className="bb-degree bb-degree-out" title="Outgoing wires are cyan">
          {degreeSource.outDegree} out
        </span>
        <span className="bb-degree bb-degree-in" title="Incoming wires are amber">
          {degreeSource.inDegree} in
        </span>
        {pin.diffStatus === undefined && pin.isOrphan ? <span>no wires</span> : null}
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
          disabled={
            expandProtectedReason !== null || (!availability.expand && !availability.collapse)
          }
          onClick={onToggleExpand}
          title={expandProtectedReason ?? expandTitle}
        >
          {expandTargetState === 'expanded' ? 'Collapse' : 'Expand'}
        </button>
        <button
          type="button"
          className="bb-btn bb-btn-small"
          disabled={connectedDisabledReason !== null || connectedAction === null}
          onClick={onToggleConnected}
          title={
            connectedDisabledReason ??
            (symbol
              ? connectedAction === 'collapse'
                ? 'Collapse connected files and classes'
                : connectedAction === 'expand'
                  ? 'Reveal and expand all connected files and classes to the lowest level'
                  : 'No connected files or classes to expand'
              : connectedAction === 'collapse'
                ? 'Collapse connected files'
                : connectedAction === 'expand'
                  ? 'Reveal and expand all connected files one level'
                  : 'No connected files to expand')
          }
        >
          {connectedAction === 'collapse' ? 'Collapse connected' : 'Expand connected'}
        </button>
        {!focusMode ? (
          <button
            type="button"
            className="bb-btn bb-btn-small"
            onClick={onEnterFocus}
            title="Hide dimmed nodes and show only the current focused slice"
          >
            Focus
          </button>
        ) : canRefocus ? (
          <button
            type="button"
            className="bb-btn bb-btn-small bb-btn-focus-subtle"
            onClick={onRefocus}
            title="Shift Focus mode to this node"
          >
            Refocus here
          </button>
        ) : null}
        <span className="bb-actionrow-gap" />
        <button
          type="button"
          className="bb-btn bb-btn-small bb-btn-quiet"
          disabled={!canPreview}
          onClick={onOpenPreview}
          title={
            !canPreview && pin.diffStatus === 'deleted'
              ? 'Deleted files cannot be previewed'
              : symbol?.sourceLocation
                ? `Open this file in a preview tab at ${symbol.sourceLocation}`
                : 'Open this file in a preview tab'
          }
        >
          Preview
        </button>
      </div>
    </div>
  );
}

export interface StatusBarProps {
  readonly state: WorkspaceGraphResponse | null;
  readonly commits?: readonly GitCommitSummary[];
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
  if (status === 'error' || status === 'missing_cbm') return 'err';
  return 'idle';
}

function syncLabel(status: WorkspaceIndexStatus | undefined): string {
  if (status === 'ready') return 'Synced';
  if (status === 'indexing') return 'Indexing';
  if (status === 'error' || status === 'missing_cbm') return 'Attention';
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
    case 'missing_cbm':
      return 'CBM unavailable';
    case 'error':
      return 'Index failed';
    default:
      return 'Ready';
  }
}

function describeCommitForTooltip(
  commits: readonly GitCommitSummary[] | undefined,
  sha: string,
): string {
  const match = findCommitBySha(commits, sha);
  return match ? `${match.shortSha} · ${commitDisplayTitle(match.subject)}` : sha;
}

function statsTitle(
  state: WorkspaceGraphResponse | null,
  commits?: readonly GitCommitSummary[],
): string {
  if (!state) return 'No workspace graph yet';
  const lines = [`Workspace: ${state.workspacePath}`];
  if (state.graph) {
    const stats = state.graph.stats;
    lines.push(
      `${stats.totalNodes} nodes · ${stats.fileCount} files · ${stats.symbolCount} symbols`,
      `${stats.edgeCount} directed wires · ${stats.orphanCount} orphans · ${stats.railCount} rails · ${stats.communityCount} communities`,
    );
  }
  if (state.diff) {
    lines.push(`Diff: ${state.diff.rangeLabel}`);
    if (state.diff.status === 'ready') {
      lines.push(
        `+${state.diff.counts.added} ~${state.diff.counts.modified} -${state.diff.counts.deleted} · ${state.diff.counts.unchanged} unchanged`,
      );
      if (state.diff.truncated) lines.push(`Truncated to the first changed files (large diff).`);
      if (state.diff.baseCommit) {
        lines.push(`Base commit: ${describeCommitForTooltip(commits, state.diff.baseCommit)}`);
      }
      if (state.diff.targetCommit) {
        lines.push(`Target commit: ${describeCommitForTooltip(commits, state.diff.targetCommit)}`);
      }
    } else if (state.diff.status === 'error') {
      lines.push(`Diff error: ${state.diff.error ?? 'unknown error'}`);
    } else {
      lines.push(`Diff unavailable: ${state.diff.error ?? 'not a Git repository'}`);
    }
  }
  if (state.lastIndexedAt) lines.push(`Last indexed: ${state.lastIndexedAt}`);
  if (state.durationMs !== null) lines.push(`Index duration: ${state.durationMs}ms`);
  if (state.environment.cbmVersion) lines.push(`CBM: ${state.environment.cbmVersion}`);
  if (state.error) lines.push(`Error: ${state.error}`);
  return lines.join('\n');
}

export function StatusBar({
  state,
  commits,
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
  const diff = state?.graphKind === 'diff' ? state.diff : null;
  const diffReady = diff?.status === 'ready';
  const baseCommitSummary = findCommitBySha(commits, diff?.baseCommit);
  const targetCommitSummary = findCommitBySha(commits, diff?.targetCommit);
  const rangeTitle =
    diff && (baseCommitSummary || targetCommitSummary)
      ? `${
          baseCommitSummary
            ? `${baseCommitSummary.shortSha} · ${commitDisplayTitle(baseCommitSummary.subject)}`
            : diff.base
        } → ${
          diff.target === null
            ? 'working tree'
            : targetCommitSummary
              ? `${targetCommitSummary.shortSha} · ${commitDisplayTitle(targetCommitSummary.subject)}`
              : diff.target
        }`
      : diff?.rangeLabel;

  return (
    <div className="bb-statusbar">
      <div className="bb-status-group" title={statsTitle(state, commits)}>
        <span className={`bb-sync bb-sync-${tone}`}>
          <span className="bb-sync-dot" />
          {syncLabel(status)}
        </span>
        {diffReady && diff ? (
          <>
            <span
              className="bb-diffstats"
              aria-label={`${diff.counts.added} added, ${diff.counts.modified} modified, ${diff.counts.deleted} deleted`}
            >
              <span className="bb-diffstat bb-diffstat-added">+{diff.counts.added}</span>
              <span className="bb-diffstat bb-diffstat-modified">~{diff.counts.modified}</span>
              <span className="bb-diffstat bb-diffstat-deleted">-{diff.counts.deleted}</span>
            </span>
            <span className="bb-diffrange" title={rangeTitle}>
              {diff.rangeLabel}
            </span>
          </>
        ) : diff ? (
          <span>{diff.status === 'error' ? 'Diff failed' : 'Diff unavailable'}</span>
        ) : stats ? (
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
