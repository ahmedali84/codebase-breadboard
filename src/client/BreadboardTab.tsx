import React from 'react';
import type {
  BreadboardPin,
  BreadboardSymbol,
  GitCommitSummary,
  GraphKind,
  WorkspaceGitLogResponse,
  WorkspaceGraphResponse,
} from '../shared/types.js';
import type { BreadboardRpcClient } from './rpc.js';
import { BREADBOARD_STYLES } from './styles.js';
import { ActiveNodeBar, FocusBar, StatusBar, TopBar } from './BreadboardChrome.js';
import { PinContextMenu, SymbolContextMenu } from './BreadboardMenu.js';
import { DiffBar, type DiffPreset } from './DiffBar.js';
import {
  reconcileCustomRange,
  resolveCommitSha,
  selectCustomBase,
  selectCustomTarget,
} from './diff-range.js';
import { RailCanvas } from './canvas/RailCanvas.js';
import {
  buildRailViews,
  collapseAllNodes,
  expandedNodeCount,
  isHiddenAnchorId,
  isPinVisible,
  isRailHidden,
  isSectionFolded,
  nextNodeState,
  nodeStateOf,
  pinAnchorId,
  renderedSymbolIds,
  reorderPins,
  reorderRails,
  setRailColumns,
  setRailHidden,
  setRailSectionsFolded,
  setSectionFolded,
  symbolStateOf,
  withNodeState,
  withSymbolState,
  type DropPosition,
  type NodeAction,
} from './canvas/layout.js';
import {
  createFocusSession,
  defaultFocusInspect,
  filterRailsForFocus,
  focusedVisiblePinIds,
  focusProtectedContainers,
  focusTargetLabel,
  isFocusSeed,
  isSingleFocusSeed,
  popValidFocusHistory,
  pruneFocusSession,
  pushFocusHistory,
  resolveVisibleFocusInspect,
  type FocusInspectTarget,
  type FocusSession,
} from './canvas/focus.js';
import { connectedPinIds, groupCanvasWires, selectWireEdges } from './canvas/model.js';
import {
  applyConnectedSymbolsAction,
  buildSymbolWireSelection,
  connectedPinSummary,
  connectedSymbolsSummary,
  directOwnerChildSymbolIds,
  directPinChildSymbolIds,
  toggleSymbolSelection,
} from './canvas/symbol-wires.js';
import { useCanvasViewport } from './canvas/useCanvasViewport.js';
import { useGraphUiState } from './canvas/useGraphUiState.js';
import { copyToClipboard } from './clipboard.js';
import { previewLine, sessionFileAddress } from './preview.js';

export interface BreadboardTabProps {
  readonly rpc: BreadboardRpcClient;
  readonly sessionId: string;
  readonly useSessions: <T>(selector: (state: any) => T) => T;
  readonly useTabInfo: () => {
    readonly tab: {
      readonly visible: boolean;
      readonly actions: {
        readonly bindCommands: (commands: { readonly refresh?: () => void }) => () => void;
        readonly openResource: (
          address: string,
          options?: { readonly params?: { readonly line?: number } },
        ) => void;
      };
    };
  };
}

interface Notice {
  readonly text: string;
  readonly tone: 'info' | 'error';
}

interface MenuState {
  readonly pinId: string;
  /** Pointer position relative to the Breadboard root. */
  readonly x: number;
  readonly y: number;
}

interface SymbolMenuState {
  readonly symbolId: string;
  /** Pointer position relative to the Breadboard root. */
  readonly x: number;
  readonly y: number;
}

const EMPTY_COMMITS: readonly GitCommitSummary[] = [];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function BreadboardTab({ rpc, sessionId, useSessions, useTabInfo }: BreadboardTabProps) {
  const { tab } = useTabInfo();
  const cwd = useSessions((sessions: any) => sessions?.byId?.[sessionId]?.cwd as string | undefined);

  const [state, setState] = React.useState<WorkspaceGraphResponse | null>(null);
  const [rpcError, setRpcError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState<boolean>(false);
  const [rawSelection, setRawSelection] = React.useState<readonly string[]>([]);
  const [rawSymbolSelection, setRawSymbolSelection] = React.useState<readonly string[]>([]);
  const [focusSession, setFocusSession] = React.useState<FocusSession | null>(null);
  const [focusHistory, setFocusHistory] = React.useState<readonly FocusSession[]>([]);
  const [focusInspect, setFocusInspect] = React.useState<FocusInspectTarget | null>(null);
  const [menu, setMenu] = React.useState<MenuState | null>(null);
  const [symbolMenu, setSymbolMenu] = React.useState<SymbolMenuState | null>(null);
  const [notice, setNotice] = React.useState<Notice | null>(null);
  const [rootSize, setRootSize] = React.useState({ width: 0, height: 0 });
  const [view, setView] = React.useState<GraphKind>('map');
  const [diffPreset, setDiffPreset] = React.useState<DiffPreset>('worktree');
  const [diffBase, setDiffBase] = React.useState('HEAD');
  const [diffTarget, setDiffTarget] = React.useState<string | null>(null);
  const [gitLog, setGitLog] = React.useState<WorkspaceGitLogResponse | null>(null);
  const [gitLogLoading, setGitLogLoading] = React.useState<boolean>(false);
  const [gitLogError, setGitLogError] = React.useState<string | null>(null);
  const [gitLogNonce, setGitLogNonce] = React.useState<number>(0);

  // A response that belongs to the previous view stays out of the canvas while
  // the new request is in flight; it still supplies workspace/Git facts for the
  // chrome so the Map/Diff switch does not flicker.
  const viewState = state && state.graphKind === view ? state : null;
  const diffInfo = viewState?.diff ?? null;
  const graph = viewState?.graph ?? null;
  const viewport = useCanvasViewport(Boolean(graph));
  const resetViewport = viewport.reset;
  const cwdRef = React.useRef<string | undefined>(cwd);
  cwdRef.current = cwd;
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const openResource = tab.actions.openResource;

  React.useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => setRootSize({ width: root.clientWidth, height: root.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [tab.visible]);

  const showNotice = React.useCallback((text: string, tone: Notice['tone'] = 'info') => {
    setNotice({ text, tone });
  }, []);

  const graphId = viewState?.graphId ?? null;
  const { state: uiState, update: updateUiState } = useGraphUiState({
    rpc,
    workspacePath: cwd,
    graphId,
    onError: (message) => showNotice(message, 'error'),
  });

  React.useEffect(() => {
    if (!notice || notice.tone !== 'info') return;
    const timer = window.setTimeout(() => setNotice(null), 1800);
    return () => window.clearTimeout(timer);
  }, [notice]);

  React.useEffect(() => {
    if (!tab.visible) setMenu(null);
  }, [tab.visible]);

  const fetchState = React.useCallback(
    async (autoIndex: boolean, signal?: AbortSignal) => {
      if (!cwd) return;
      try {
        setRpcError(null);
        const next = await rpc.getWorkspaceState(
          cwd,
          { autoIndex, wait: false, graphKind: view, diffBase, diffTarget },
          signal,
        );
        if (!signal?.aborted && cwdRef.current === cwd) setState(next);
      } catch (err) {
        if (!signal?.aborted && cwdRef.current === cwd) {
          setRpcError(err instanceof Error ? err.message : String(err));
        }
      }
    },
    [cwd, rpc, view, diffBase, diffTarget],
  );

  const handleRefresh = React.useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    setRpcError(null);
    if (view === 'diff') setGitLogNonce((value) => value + 1);
    try {
      const next = await rpc.refreshWorkspace(cwd, {
        wait: false,
        graphKind: view,
        diffBase,
        diffTarget,
      });
      if (cwdRef.current === cwd) setState(next);
    } catch (err) {
      if (cwdRef.current === cwd) setRpcError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [cwd, rpc, view, diffBase, diffTarget]);

  // DSH right-sidebar refresh shortcut
  React.useEffect(() => {
    return tab.actions.bindCommands({ refresh: () => void handleRefresh() });
  }, [tab.actions, handleRefresh]);

  // A different session workspace invalidates the graph, selection, viewport,
  // node expansion state and any open menu.
  React.useEffect(() => {
    setState(null);
    setRpcError(null);
    setLoading(false);
    setRawSelection([]);
    setRawSymbolSelection([]);
    setFocusSession(null);
    setFocusHistory([]);
    setFocusInspect(null);
    setMenu(null);
    setSymbolMenu(null);
    setNotice(null);
    setView('map');
    setDiffPreset('worktree');
    setDiffBase('HEAD');
    setDiffTarget(null);
    setGitLog(null);
    setGitLogLoading(false);
    setGitLogError(null);
    setGitLogNonce(0);
    resetViewport();
  }, [cwd, resetViewport]);

  // Initial load, plus a reload whenever the workspace, view or comparison range
  // changes or the tab becomes visible.
  React.useEffect(() => {
    if (!cwd || !tab.visible) return;
    const controller = new AbortController();
    void fetchState(true, controller.signal);
    return () => controller.abort();
  }, [cwd, tab.visible, fetchState]);

  // Load first-parent commit history whenever Diff view is active, refreshing
  // automatically if HEAD advances or the user triggers a manual refresh.
  const headCommit = state?.headCommit ?? null;
  const isNonGitRepo = state?.isGitRepo === false;
  React.useEffect(() => {
    if (!cwd || !tab.visible || view !== 'diff' || isNonGitRepo) return;
    const controller = new AbortController();
    setGitLogLoading(true);
    setGitLogError(null);
    void rpc
      .getGitLog(cwd, {}, controller.signal)
      .then((response) => {
        if (controller.signal.aborted || cwdRef.current !== cwd) return;
        setGitLog(response);
        setGitLogError(response.error);
      })
      .catch((err) => {
        if (controller.signal.aborted || cwdRef.current !== cwd) return;
        setGitLogError(errorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted && cwdRef.current === cwd) {
          setGitLogLoading(false);
        }
      });
    return () => controller.abort();
  }, [cwd, tab.visible, view, isNonGitRepo, headCommit, gitLogNonce, rpc]);

  const commits = gitLog?.commits ?? EMPTY_COMMITS;
  const matchingBaseCommit = diffInfo?.base === diffBase ? diffInfo.baseCommit : null;
  const matchingTargetCommit = diffInfo?.target === diffTarget ? diffInfo.targetCommit : null;

  // Keep custom-range selections pinned to valid commits in `older → newer`
  // order once commit history loads or after a branch switch / rebase.
  React.useEffect(() => {
    if (diffPreset !== 'custom' || commits.length === 0) return;
    const reconciled = reconcileCustomRange(
      commits,
      diffBase,
      diffTarget,
      matchingBaseCommit,
      matchingTargetCommit,
    );
    if (
      reconciled.base &&
      (reconciled.base !== diffBase || reconciled.target !== diffTarget)
    ) {
      setDiffBase(reconciled.base);
      setDiffTarget(reconciled.target);
    }
  }, [diffPreset, commits, diffBase, diffTarget, matchingBaseCommit, matchingTargetCommit]);

  // Poll while indexing; selection, node expansion and viewport survive the graph
  // replacement.
  React.useEffect(() => {
    if (!cwd || !tab.visible || state?.status !== 'indexing') return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      void fetchState(false, controller.signal);
    }, 900);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [cwd, tab.visible, state?.status, fetchState]);

  const pinsById = React.useMemo(() => {
    const pins = new Map<string, BreadboardPin>();
    if (graph) {
      for (const rail of graph.rails) {
        for (const section of rail.sections) {
          for (const pin of section.pins) pins.set(pin.id, pin);
        }
      }
    }
    return pins;
  }, [graph]);

  const symbolsById = React.useMemo(() => {
    const symbols = new Map<string, { pin: BreadboardPin; symbol: BreadboardSymbol }>();
    if (graph) {
      for (const rail of graph.rails) {
        for (const section of rail.sections) {
          for (const pin of section.pins) {
            for (const symbol of pin.symbols) symbols.set(symbol.id, { pin, symbol });
          }
        }
      }
    }
    return symbols;
  }, [graph]);

  const railViews = React.useMemo(
    () => (graph ? buildRailViews(graph, uiState) : []),
    [graph, uiState],
  );
  const visibleSymbolIds = React.useMemo(() => renderedSymbolIds(railViews), [railViews]);

  const selection = React.useMemo(
    () =>
      rawSelection.filter((id) => {
        const pin = pinsById.get(id);
        return pin !== undefined && isPinVisible(uiState, pin);
      }),
    [rawSelection, pinsById, uiState],
  );
  const symbolSelection = React.useMemo(
    () => rawSymbolSelection.filter((id) => symbolsById.has(id) && visibleSymbolIds.has(id)),
    [rawSymbolSelection, symbolsById, visibleSymbolIds],
  );
  const selectedParentPinIds = React.useMemo(() => {
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const id of symbolSelection) {
      const entry = symbolsById.get(id);
      if (!entry || seen.has(entry.pin.id)) continue;
      seen.add(entry.pin.id);
      ids.push(entry.pin.id);
    }
    return ids;
  }, [symbolSelection, symbolsById]);

  const selectionMode: 'files' | 'symbols' = symbolSelection.length > 0 ? 'symbols' : 'files';
  const activeFileId = selection.length > 0 ? selection[selection.length - 1]! : null;
  const activeSymbolId =
    selectionMode === 'symbols' ? symbolSelection[symbolSelection.length - 1]! : null;
  const activeSymbolEntry = activeSymbolId !== null ? symbolsById.get(activeSymbolId) ?? null : null;
  const activeSymbol = activeSymbolEntry?.symbol ?? null;
  const activePin =
    selectionMode === 'symbols'
      ? activeSymbolEntry?.pin ?? null
      : activeFileId !== null
        ? pinsById.get(activeFileId) ?? null
        : null;

  // Refresh can remove a file and hiding/folding can make one unreachable;
  // forget stale or hidden ids so they cannot resurrect a stale selection.
  React.useEffect(() => {
    // While a view switch is in flight the canvas has no pins; keep the
    // selection so returning to the same view restores it. A loaded graph with
    // a removed/hidden pin still prunes as usual.
    if (!graph) return;
    setRawSelection((previous) => {
      const next = previous.filter((id) => {
        const pin = pinsById.get(id);
        return pin !== undefined && isPinVisible(uiState, pin);
      });
      return next.length === previous.length ? previous : next;
    });
  }, [graph, pinsById, uiState]);

  React.useEffect(() => {
    if (!graph) return;
    setRawSymbolSelection((previous) => {
      const next = previous.filter((id) => symbolsById.has(id) && visibleSymbolIds.has(id));
      return next.length === previous.length ? previous : next;
    });
  }, [graph, symbolsById, visibleSymbolIds]);

  React.useEffect(() => {
    if (!graph || !focusSession) return;
    const next = pruneFocusSession(
      focusSession,
      (id) => {
        const pin = pinsById.get(id);
        return pin !== undefined && isPinVisible(uiState, pin);
      },
      (id) => symbolsById.has(id) && visibleSymbolIds.has(id),
    );
    if (next !== focusSession) {
      setFocusSession(next);
      if (next === null) {
        setFocusHistory([]);
        setFocusInspect(null);
      }
    }
  }, [graph, focusSession, pinsById, symbolsById, uiState, visibleSymbolIds]);

  // A refresh can remove the pin whose menu is open, and hiding its rail or
  // folding its section makes it unreachable.
  React.useEffect(() => {
    if (!menu) return;
    const pin = pinsById.get(menu.pinId);
    if (!pin || !isPinVisible(uiState, pin)) setMenu(null);
  }, [menu, pinsById, uiState]);

  React.useEffect(() => {
    if (!symbolMenu) return;
    if (!symbolsById.has(symbolMenu.symbolId) || !visibleSymbolIds.has(symbolMenu.symbolId)) {
      setSymbolMenu(null);
    }
  }, [symbolMenu, symbolsById, visibleSymbolIds]);

  const exitFocus = React.useCallback(() => {
    setFocusSession(null);
    setFocusHistory([]);
    setFocusInspect(null);
    setMenu(null);
    setSymbolMenu(null);
  }, []);

  React.useEffect(() => {
    if (!focusSession) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.defaultPrevented || menu || symbolMenu) return;
      event.preventDefault();
      exitFocus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [focusSession, menu, symbolMenu, exitFocus]);

  const handleSelectView = React.useCallback((nextView: GraphKind) => {
    setFocusSession(null);
    setFocusHistory([]);
    setFocusInspect(null);
    setMenu(null);
    setSymbolMenu(null);
    setView(nextView);
  }, []);

  const focusMode = focusSession !== null;
  const effectiveMode: 'files' | 'symbols' = focusSession ? focusSession.mode : selectionMode;
  const effectiveFileSelection = focusSession
    ? focusSession.mode === 'files'
      ? focusSession.seedIds
      : []
    : selection;
  const effectiveActiveFileId = focusSession
    ? focusSession.mode === 'files'
      ? focusSession.activeSeedId
      : null
    : activeFileId;
  const effectiveSymbolSelection = focusSession
    ? focusSession.mode === 'symbols'
      ? focusSession.seedIds
      : []
    : symbolSelection;
  const effectiveActiveSymbolId = focusSession
    ? focusSession.mode === 'symbols'
      ? focusSession.activeSeedId
      : null
    : activeSymbolId;

  const fileWireSelection = React.useMemo(
    () =>
      graph
        ? selectWireEdges(graph.edges, effectiveFileSelection, effectiveActiveFileId)
        : { wires: [], hiddenCount: 0 },
    [graph, effectiveFileSelection, effectiveActiveFileId],
  );
  const symbolWireSelection = React.useMemo(
    () =>
      buildSymbolWireSelection(
        graph?.symbolEdges ?? [],
        effectiveSymbolSelection,
        effectiveActiveSymbolId,
        pinsById,
        visibleSymbolIds,
        uiState,
      ),
    [graph, effectiveSymbolSelection, effectiveActiveSymbolId, pinsById, visibleSymbolIds, uiState],
  );

  const fileConnectedIds = React.useMemo(
    () => connectedPinIds(graph?.edges ?? [], effectiveFileSelection),
    [graph, effectiveFileSelection],
  );
  const connectedIds =
    effectiveMode === 'symbols' ? symbolWireSelection.connectedPinIds : fileConnectedIds;
  const muteUnrelatedPins =
    !focusMode && (selection.length > 0 || symbolSelection.length > 0);
  const muteInactiveSymbols =
    !focusMode && selectionMode === 'symbols' && symbolSelection.length > 0;

  const anchorForPin = React.useCallback(
    (pinId: string) => {
      const pin = pinsById.get(pinId);
      return pin ? pinAnchorId(uiState, pin) : pinId;
    },
    [pinsById, uiState],
  );
  const canvasWires = React.useMemo(
    () =>
      effectiveMode === 'symbols'
        ? symbolWireSelection.wires
        : groupCanvasWires(fileWireSelection.wires, anchorForPin, isHiddenAnchorId),
    [effectiveMode, symbolWireSelection.wires, fileWireSelection.wires, anchorForPin],
  );
  const hiddenWireCount =
    effectiveMode === 'symbols' ? symbolWireSelection.hiddenCount : fileWireSelection.hiddenCount;
  const hiddenAnchorCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    const add = (anchorId: string, count: number) => {
      if (!isHiddenAnchorId(anchorId)) return;
      counts.set(anchorId, (counts.get(anchorId) ?? 0) + count);
    };
    for (const wire of canvasWires) {
      add(wire.from, wire.count);
      add(wire.to, wire.count);
    }
    return counts;
  }, [canvasWires]);

  const focusedResult = React.useMemo(() => {
    if (!focusSession) return null;
    const visiblePins = focusedVisiblePinIds(
      focusSession.mode,
      focusSession.seedIds,
      connectedIds,
    );
    return filterRailsForFocus({
      rails: railViews,
      mode: focusSession.mode,
      visiblePinIds: visiblePins,
      visibleSymbolIds: symbolWireSelection.connectedSymbolIds,
      hiddenAnchorCounts,
    });
  }, [
    focusSession,
    connectedIds,
    railViews,
    symbolWireSelection.connectedSymbolIds,
    hiddenAnchorCounts,
  ]);
  const displayedRails = focusedResult ? focusedResult.rails : railViews;

  const protectedContainers = React.useMemo(
    () => focusProtectedContainers(focusSession, symbolsById),
    [focusSession, symbolsById],
  );

  const resolvedInspect = React.useMemo(
    () =>
      focusSession
        ? resolveVisibleFocusInspect(focusSession, focusInspect, displayedRails, symbolsById)
        : null,
    [focusSession, focusInspect, displayedRails, symbolsById],
  );
  const barSymbolEntry =
    focusSession && resolvedInspect?.kind === 'symbol'
      ? symbolsById.get(resolvedInspect.id) ?? null
      : null;
  const barSymbol = focusSession ? barSymbolEntry?.symbol ?? null : activeSymbol;
  const barPin = focusSession
    ? resolvedInspect?.kind === 'symbol'
      ? barSymbolEntry?.pin ?? null
      : resolvedInspect
        ? pinsById.get(resolvedInspect.id) ?? null
        : null
    : activePin;
  const barNodeState = barPin ? nodeStateOf(uiState, barPin.id) : 'collapsed';
  const barSymbolState = barSymbol ? symbolStateOf(uiState, barSymbol.id) : 'collapsed';
  const isBarFocusSeed =
    focusSession !== null &&
    resolvedInspect !== null &&
    isFocusSeed(focusSession, resolvedInspect.kind, resolvedInspect.id);
  const canRefocusBar =
    focusSession !== null &&
    resolvedInspect !== null &&
    !isSingleFocusSeed(focusSession, resolvedInspect.kind, resolvedInspect.id);

  const barExpandProtectedReason = React.useMemo(() => {
    if (!focusMode) return null;
    if (barSymbol && (barSymbol.memberCount ?? 0) > 0) {
      return barSymbolState === 'expanded' && protectedContainers.ownerSymbolIds.has(barSymbol.id)
        ? 'Focused symbol is inside this class'
        : null;
    }
    if (barSymbol?.parentId) {
      return protectedContainers.ownerSymbolIds.has(barSymbol.parentId)
        ? 'Focused symbol is inside this class'
        : null;
    }
    if (barPin) {
      return barNodeState === 'expanded' && protectedContainers.pinIds.has(barPin.id)
        ? 'Focused symbol is inside this file'
        : null;
    }
    return null;
  }, [focusMode, barSymbol, barSymbolState, barPin, barNodeState, protectedContainers]);

  const barConnectedDisabledReason =
    focusMode && !isBarFocusSeed ? 'Refocus on this node to expand its connections' : null;

  const communityLabel = React.useMemo(() => {
    if (!barPin) return 'Unclustered';
    if (barPin.community === null) return 'Unclustered';
    const community = graph?.communities.find((entry) => entry.id === barPin.community);
    return community?.label ?? `Community ${barPin.community}`;
  }, [barPin, graph]);

  const focusPinSeedIds = React.useMemo(
    () => new Set(focusSession?.mode === 'files' ? focusSession.seedIds : []),
    [focusSession],
  );
  const focusSymbolSeedIds = React.useMemo(
    () => new Set(focusSession?.mode === 'symbols' ? focusSession.seedIds : []),
    [focusSession],
  );
  const focusLabel = React.useMemo(
    () => (focusSession ? focusTargetLabel(focusSession, pinsById, symbolsById) : ''),
    [focusSession, pinsById, symbolsById],
  );
  const focusBackEntry = React.useMemo(
    () =>
      focusSession
        ? popValidFocusHistory(
            focusHistory,
            (id) => pinsById.has(id),
            (id) => symbolsById.has(id),
          )
        : null,
    [focusSession, focusHistory, pinsById, symbolsById],
  );
  const focusBackLabel = React.useMemo(
    () =>
      focusBackEntry ? focusTargetLabel(focusBackEntry.session, pinsById, symbolsById) : null,
    [focusBackEntry, pinsById, symbolsById],
  );

  const selectionCount = focusSession
    ? focusSession.seedIds.length
    : selectionMode === 'symbols'
      ? symbolSelection.length
      : selection.length;

  const expandedCount = React.useMemo(() => expandedNodeCount(railViews), [railViews]);
  const menuPin = menu ? pinsById.get(menu.pinId) ?? null : null;
  const symbolMenuEntry = symbolMenu ? symbolsById.get(symbolMenu.symbolId) ?? null : null;
  const activeConnectedSummary = React.useMemo(
    () =>
      effectiveMode === 'symbols'
        ? connectedSymbolsSummary(
            graph?.symbolEdges ?? [],
            effectiveActiveSymbolId,
            pinsById,
            uiState,
          )
        : connectedPinSummary(graph?.edges ?? [], effectiveActiveFileId, pinsById, uiState),
    [effectiveMode, graph, effectiveActiveSymbolId, effectiveActiveFileId, pinsById, uiState],
  );
  const pinMenuConnectedSummary = React.useMemo(() => {
    if (!menu) return null;
    if (effectiveMode === 'files' && menu.pinId === effectiveActiveFileId) {
      return activeConnectedSummary;
    }
    return connectedPinSummary(graph?.edges ?? [], menu.pinId, pinsById, uiState);
  }, [menu, effectiveMode, effectiveActiveFileId, activeConnectedSummary, graph, pinsById, uiState]);
  const symbolMenuConnectedSummary = React.useMemo(() => {
    if (!symbolMenu) return null;
    if (effectiveMode === 'symbols' && symbolMenu.symbolId === effectiveActiveSymbolId) {
      return activeConnectedSummary;
    }
    return connectedSymbolsSummary(
      graph?.symbolEdges ?? [],
      symbolMenu.symbolId,
      pinsById,
      uiState,
    );
  }, [
    symbolMenu,
    effectiveMode,
    effectiveActiveSymbolId,
    activeConnectedSummary,
    graph,
    pinsById,
    uiState,
  ]);

  const handleEnterFocus = React.useCallback(() => {
    const next =
      selectionMode === 'symbols'
        ? createFocusSession('symbols', symbolSelection, activeSymbolId)
        : createFocusSession('files', selection, activeFileId);
    if (!next) return;
    setMenu(null);
    setSymbolMenu(null);
    setFocusHistory([]);
    setFocusSession(next);
    setFocusInspect(defaultFocusInspect(next));
  }, [selectionMode, symbolSelection, activeSymbolId, selection, activeFileId]);

  const handleFocusPin = React.useCallback(
    (pinId: string) => {
      const seedIds =
        selectionMode === 'files' && selection.includes(pinId) ? selection : [pinId];
      const next = createFocusSession('files', seedIds, pinId);
      if (!next) return;
      setMenu(null);
      setSymbolMenu(null);
      setFocusHistory([]);
      setFocusSession(next);
      setFocusInspect(defaultFocusInspect(next));
    },
    [selectionMode, selection],
  );

  const handleFocusSymbol = React.useCallback(
    (symbolId: string) => {
      const seedIds =
        selectionMode === 'symbols' && symbolSelection.includes(symbolId)
          ? symbolSelection
          : [symbolId];
      const next = createFocusSession('symbols', seedIds, symbolId);
      if (!next) return;
      setMenu(null);
      setSymbolMenu(null);
      setFocusHistory([]);
      setFocusSession(next);
      setFocusInspect(defaultFocusInspect(next));
    },
    [selectionMode, symbolSelection],
  );

  const handleRefocus = React.useCallback(
    (kind: 'file' | 'symbol', id: string) => {
      if (!focusSession) return;
      const next = createFocusSession(kind === 'symbol' ? 'symbols' : 'files', [id], id);
      if (!next) return;
      setMenu(null);
      setSymbolMenu(null);
      setFocusHistory((previous) => pushFocusHistory(previous, focusSession));
      setFocusSession(next);
      setFocusInspect(defaultFocusInspect(next));
    },
    [focusSession],
  );

  const handleFocusBack = React.useCallback(() => {
    if (!focusBackEntry) {
      setFocusHistory([]);
      return;
    }
    const { session: previousSession, history: remainingHistory } = focusBackEntry;
    // Ensure the restored seed's containers are visible/expanded if they were collapsed while away.
    updateUiState((previous) => {
      let next = previous;
      for (const seedId of previousSession.seedIds) {
        if (previousSession.mode === 'symbols') {
          const entry = symbolsById.get(seedId);
          if (!entry) continue;
          next = setRailHidden(next, entry.pin.railId, false);
          next = setSectionFolded(next, entry.pin.railId, entry.pin.sectionId, false);
          next = withNodeState(next, entry.pin.id, 'expanded');
          let parentId = entry.symbol.parentId;
          const seen = new Set<string>([seedId]);
          while (parentId && !seen.has(parentId)) {
            seen.add(parentId);
            next = withSymbolState(next, parentId, 'expanded');
            parentId = symbolsById.get(parentId)?.symbol.parentId;
          }
        } else {
          const pin = pinsById.get(seedId);
          if (!pin) continue;
          next = setRailHidden(next, pin.railId, false);
          next = setSectionFolded(next, pin.railId, pin.sectionId, false);
        }
      }
      return next;
    });
    setMenu(null);
    setSymbolMenu(null);
    setFocusHistory(remainingHistory);
    setFocusSession(previousSession);
    setFocusInspect(defaultFocusInspect(previousSession));
  }, [focusBackEntry, pinsById, symbolsById, updateUiState]);

  const handlePinPress = React.useCallback(
    (id: string, additive: boolean) => {
      if (focusSession) {
        setFocusInspect({ kind: 'file', id });
        return;
      }
      setRawSymbolSelection((previous) => (previous.length === 0 ? previous : []));
      setRawSelection((previous) => {
        const current = previous.filter((entry) => pinsById.has(entry));
        if (!additive) return [id];
        if (current.includes(id)) return current.filter((entry) => entry !== id);
        return [...current, id];
      });
    },
    [focusSession, pinsById],
  );

  const handleSymbolPress = React.useCallback(
    (id: string, additive: boolean) => {
      if (focusSession) {
        setFocusInspect({ kind: 'symbol', id });
        return;
      }
      setRawSelection((previous) => (previous.length === 0 ? previous : []));
      setRawSymbolSelection((previous) => {
        const current = previous.filter(
          (entry) => symbolsById.has(entry) && visibleSymbolIds.has(entry),
        );
        return toggleSymbolSelection(
          current,
          id,
          additive,
          (symbolId) => symbolsById.get(symbolId)?.symbol.parentId,
        );
      });
    },
    [focusSession, symbolsById, visibleSymbolIds],
  );

  const clearSelection = React.useCallback(() => {
    setRawSelection((previous) => (previous.length === 0 ? previous : []));
    setRawSymbolSelection((previous) => (previous.length === 0 ? previous : []));
  }, []);

  const handleCanvasClick = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (target && typeof target.closest === 'function') {
        if (
          target.closest(
            '.bb-pin, .bb-symbols, .bb-menu, .bb-rail-head, .bb-section-head, .bb-hidden-run, .bb-rail-resize',
          )
        ) {
          return;
        }
      }
      if (focusSession) {
        setFocusInspect(defaultFocusInspect(focusSession));
        return;
      }
      setRawSelection((previous) => (previous.length === 0 ? previous : []));
      setRawSymbolSelection((previous) => (previous.length === 0 ? previous : []));
    },
    [focusSession],
  );

  const handleNodeAction = React.useCallback(
    (pinId: string, action: NodeAction) => {
      const pin = pinsById.get(pinId);
      if (!pin) return;
      if (pin.symbols.length === 0 && action !== 'collapse') return;
      updateUiState((previous) => {
        const nextState = nextNodeState(nodeStateOf(previous, pinId), action);
        if (nextState === 'collapsed' && protectedContainers.pinIds.has(pinId)) return previous;
        return withNodeState(previous, pinId, nextState);
      });
    },
    [pinsById, protectedContainers.pinIds, updateUiState],
  );

  const handlePinToggle = React.useCallback(
    (pinId: string) => {
      handleNodeAction(pinId, 'toggle');
    },
    [handleNodeAction],
  );

  const handleSymbolAction = React.useCallback(
    (symbolId: string, action: NodeAction) => {
      const entry = symbolsById.get(symbolId);
      if (!entry) return;
      if ((entry.symbol.memberCount ?? 0) === 0 && action !== 'collapse') return;
      updateUiState((previous) => {
        const nextState = nextNodeState(symbolStateOf(previous, symbolId), action);
        if (nextState === 'collapsed' && protectedContainers.ownerSymbolIds.has(symbolId)) {
          return previous;
        }
        return withSymbolState(previous, symbolId, nextState);
      });
    },
    [symbolsById, protectedContainers.ownerSymbolIds, updateUiState],
  );

  const handleSymbolToggle = React.useCallback(
    (symbolId: string) => {
      handleSymbolAction(symbolId, 'toggle');
    },
    [handleSymbolAction],
  );

  const handleSelectPinChildren = React.useCallback(
    (pinId: string) => {
      const pin = pinsById.get(pinId);
      if (!pin) return;
      const children = directPinChildSymbolIds(pin);
      if (children.length === 0) return;
      updateUiState((previous) => withNodeState(previous, pinId, 'expanded'));
      setRawSelection((previous) => (previous.length === 0 ? previous : []));
      setRawSymbolSelection(children);
    },
    [pinsById, updateUiState],
  );

  const handleSelectSymbolChildren = React.useCallback(
    (symbolId: string) => {
      const entry = symbolsById.get(symbolId);
      if (!entry) return;
      const children = directOwnerChildSymbolIds(entry.pin, symbolId);
      if (children.length === 0) return;
      updateUiState((previous) =>
        withSymbolState(withNodeState(previous, entry.pin.id, 'expanded'), symbolId, 'expanded'),
      );
      setRawSelection((previous) => (previous.length === 0 ? previous : []));
      setRawSymbolSelection(children);
    },
    [symbolsById, updateUiState],
  );

  const handleToggleConnectedSymbols = React.useCallback(
    (summary: typeof activeConnectedSummary) => {
      const action = summary.action;
      if (action === null) return;
      const safeSummary =
        action === 'collapse' && focusMode
          ? {
              ...summary,
              pins: summary.pins.filter((pin) => !protectedContainers.pinIds.has(pin.id)),
              ownerSymbolIds: summary.ownerSymbolIds.filter(
                (id) => !protectedContainers.ownerSymbolIds.has(id),
              ),
            }
          : summary;
      updateUiState((previous) => applyConnectedSymbolsAction(previous, safeSummary, action));
    },
    [focusMode, protectedContainers, updateUiState],
  );

  const handlePinContextMenu = React.useCallback(
    (pinId: string, event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      setSymbolMenu(null);
      if (focusSession) {
        setFocusInspect({ kind: 'file', id: pinId });
      } else {
        setRawSymbolSelection((previous) => (previous.length === 0 ? previous : []));
        setRawSelection((previous) => {
          const current = previous.filter((entry) => pinsById.has(entry));
          return current.includes(pinId) ? current : [pinId];
        });
      }
      const rect = rootRef.current?.getBoundingClientRect();
      setMenu({
        pinId,
        x: event.clientX - (rect?.left ?? 0),
        y: event.clientY - (rect?.top ?? 0),
      });
    },
    [focusSession, pinsById],
  );

  const handleSymbolContextMenu = React.useCallback(
    (symbolId: string, event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const entry = symbolsById.get(symbolId);
      if (!entry) return;
      setMenu(null);
      if (focusSession) {
        setFocusInspect({ kind: 'symbol', id: symbolId });
      } else {
        setRawSelection([]);
        setRawSymbolSelection((previous) => {
          const current = previous.filter(
            (id) => symbolsById.has(id) && visibleSymbolIds.has(id),
          );
          if (!current.includes(symbolId)) return [symbolId];
          return [...current.filter((id) => id !== symbolId), symbolId];
        });
      }
      const rect = rootRef.current?.getBoundingClientRect();
      setSymbolMenu({
        symbolId,
        x: event.clientX - (rect?.left ?? 0),
        y: event.clientY - (rect?.top ?? 0),
      });
    },
    [focusSession, symbolsById, visibleSymbolIds],
  );

  const handleCollapseAll = React.useCallback(() => {
    if (selectedParentPinIds.length > 0) {
      setRawSymbolSelection([]);
      setRawSelection(selectedParentPinIds);
    }
    updateUiState((previous) => collapseAllNodes(previous));
  }, [selectedParentPinIds, updateUiState]);

  const handleToggleActive = React.useCallback(() => {
    if (!barPin) return;
    if (barSymbol && (barSymbol.memberCount ?? 0) > 0) {
      handleSymbolAction(barSymbol.id, 'toggle');
      return;
    }
    if (barSymbol?.parentId) {
      const parentId = barSymbol.parentId;
      if (protectedContainers.ownerSymbolIds.has(parentId)) return;
      if (focusMode) {
        setFocusInspect({ kind: 'symbol', id: parentId });
      } else {
        setRawSymbolSelection((previous) => {
          const remaining = previous.filter(
            (id) =>
              id !== parentId &&
              symbolsById.get(id)?.symbol.parentId !== parentId &&
              symbolsById.has(id) &&
              visibleSymbolIds.has(id),
          );
          return [...remaining, parentId];
        });
      }
      handleSymbolAction(parentId, 'collapse');
      return;
    }
    if (nodeStateOf(uiState, barPin.id) === 'expanded' && protectedContainers.pinIds.has(barPin.id)) {
      return;
    }
    if (focusMode) {
      if (barSymbol && nodeStateOf(uiState, barPin.id) === 'expanded') {
        setFocusInspect({ kind: 'file', id: barPin.id });
      }
    } else if (selectionMode === 'symbols' && nodeStateOf(uiState, barPin.id) === 'expanded') {
      setRawSymbolSelection([]);
      setRawSelection([barPin.id]);
    }
    handleNodeAction(barPin.id, 'toggle');
  }, [
    barPin,
    barSymbol,
    focusMode,
    handleNodeAction,
    handleSymbolAction,
    protectedContainers,
    selectionMode,
    symbolsById,
    uiState,
    visibleSymbolIds,
  ]);

  const handleReorderRail = React.useCallback(
    (fromId: string, toId: string, position: DropPosition) => {
      if (!graph) return;
      updateUiState((previous) => reorderRails(graph, previous, fromId, toId, position));
    },
    [graph, updateUiState],
  );

  const handleReorderPin = React.useCallback(
    (railId: string, sectionId: string, fromId: string, toId: string, position: DropPosition) => {
      if (!graph) return;
      updateUiState((previous) =>
        reorderPins(graph, previous, railId, sectionId, fromId, toId, position),
      );
    },
    [graph, updateUiState],
  );

  const handleSetRailColumns = React.useCallback(
    (railId: string, columns: number) => {
      updateUiState((previous) => setRailColumns(previous, railId, columns));
    },
    [updateUiState],
  );

  const handleSetRailHidden = React.useCallback(
    (railId: string, hidden: boolean) => {
      updateUiState((previous) => setRailHidden(previous, railId, hidden));
    },
    [updateUiState],
  );

  const handleSetRailSectionsFolded = React.useCallback(
    (railId: string, sectionIds: readonly string[], folded: boolean) => {
      updateUiState((previous) => setRailSectionsFolded(previous, railId, sectionIds, folded));
    },
    [updateUiState],
  );

  const handleSetSectionFolded = React.useCallback(
    (railId: string, sectionId: string, folded: boolean) => {
      updateUiState((previous) => setSectionFolded(previous, railId, sectionId, folded));
    },
    [updateUiState],
  );

  const handlePresetChange = React.useCallback(
    (preset: DiffPreset) => {
      setDiffPreset(preset);
      if (preset === 'worktree') {
        setDiffBase('HEAD');
        setDiffTarget(null);
        return;
      }
      if (preset === 'lastCommit') {
        setDiffBase('HEAD~1');
        setDiffTarget('HEAD');
        return;
      }
      if (commits.length > 0) {
        const next = reconcileCustomRange(
          commits,
          diffBase,
          diffTarget,
          matchingBaseCommit,
          matchingTargetCommit,
        );
        if (next.base) {
          setDiffBase(next.base);
          setDiffTarget(next.target);
        }
      }
    },
    [commits, diffBase, diffTarget, matchingBaseCommit, matchingTargetCommit],
  );

  const handleBaseCommitChange = React.useCallback(
    (nextBaseSha: string) => {
      const currentTargetSha =
        diffTarget === null
          ? null
          : resolveCommitSha(commits, diffTarget, matchingTargetCommit);
      const next = selectCustomBase(commits, nextBaseSha, currentTargetSha);
      if (!next.base) return;
      setDiffBase(next.base);
      setDiffTarget(next.target);
    },
    [commits, diffTarget, matchingTargetCommit],
  );

  const handleTargetCommitChange = React.useCallback(
    (nextTargetSha: string | null) => {
      const currentBaseSha = resolveCommitSha(commits, diffBase, matchingBaseCommit);
      const next = selectCustomTarget(commits, currentBaseSha, nextTargetSha);
      if (!next.valid) return;
      setDiffTarget(next.target);
    },
    [commits, diffBase, matchingBaseCommit],
  );

  const handleRetryCommits = React.useCallback(() => {
    setGitLogNonce((value) => value + 1);
  }, []);

  const handleUseWorktree = React.useCallback(() => {
    setDiffPreset('worktree');
    setDiffBase('HEAD');
    setDiffTarget(null);
  }, []);

  const handleCopyPath = React.useCallback(
    async (pin: BreadboardPin) => {
      const copied = await copyToClipboard(pin.filePath);
      showNotice(copied ? `Copied ${pin.filePath}` : 'Could not copy path', copied ? 'info' : 'error');
    },
    [showNotice],
  );

  const handleOpenPreview = React.useCallback(
    (pin: BreadboardPin, symbol: BreadboardSymbol | null = null) => {
      if (pin.diffStatus === 'deleted') {
        showNotice('Deleted files cannot be previewed.', 'error');
        return;
      }
      if (typeof openResource !== 'function') {
        showNotice('DSH preview is unavailable in this build.', 'error');
        return;
      }
      if (!sessionId) {
        showNotice('No active session for the DSH preview.', 'error');
        return;
      }
      try {
        const address = sessionFileAddress(sessionId, pin.filePath);
        const line = symbol ? previewLine(symbol.sourceLocation) : undefined;
        if (line !== undefined) openResource(address, { params: { line } });
        else openResource(address);
      } catch (error) {
        showNotice(`Could not open DSH preview: ${errorMessage(error)}`, 'error');
      }
    },
    [openResource, sessionId, showNotice],
  );

  const previewAvailable = typeof openResource === 'function' && Boolean(sessionId);
  const canPreview = previewAvailable && barPin?.diffStatus !== 'deleted';
  const isIndexing = state?.status === 'indexing' || loading;
  const isViewPending = Boolean(state && state.graphKind !== view);
  const diffDisabled = state?.isGitRepo === false;
  const diffDisabledReason =
    state?.environment.gitAvailable === false
      ? 'Git is not installed or available on PATH.'
      : 'Diff graphs require a Git repository.';

  let centered: React.ReactNode;

  if (!cwd) {
    centered = (
      <div className="bb-center-card">
        <div className="bb-card-title">No workspace directory</div>
        <div className="bb-card-desc">
          Open a session backed by a workspace folder to build its Breadboard graph.
        </div>
      </div>
    );
  } else if (rpcError && !graph) {
    centered = (
      <div className="bb-center-card">
        <div className="bb-card-title">Connection error</div>
        <div className="bb-card-desc">{rpcError}</div>
        <div>
          <button type="button" className="bb-btn" onClick={() => void fetchState(true)}>
            Retry
          </button>
        </div>
      </div>
    );
  } else if (isViewPending) {
    centered = (
      <div className="bb-center-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="bb-spinner" />
          <span className="bb-card-title">
            {view === 'diff' ? 'Computing diff…' : 'Loading map…'}
          </span>
        </div>
        <div className="bb-card-desc">
          {view === 'diff'
            ? 'Comparing the selected revisions against the current AST index.'
            : 'Loading the codebase map.'}
        </div>
      </div>
    );
  } else if (state?.status === 'missing_cbm') {
    centered = (
      <div className="bb-center-card">
        <div className="bb-card-title">codebase-memory-mcp is not installed</div>
        <div className="bb-card-desc">
          Breadboard automatically manages CBM under the hood, but requires the{' '}
          <code>codebase-memory-mcp</code> binary on your machine.
        </div>
        <div className="bb-code">
          curl -fsSL https://raw.githubusercontent.com/DeusData/codebase-memory-mcp/main/install.sh | bash -s -- --skip-config
        </div>
        {state.error ? <div className="bb-card-desc">{state.error}</div> : null}
        <div>
          <button type="button" className="bb-btn" onClick={() => void handleRefresh()}>
            Re-check environment
          </button>
        </div>
      </div>
    );
  } else if (state?.status === 'error') {
    centered = (
      <div className="bb-center-card">
        <div className="bb-card-title">CBM indexing failed</div>
        <div className="bb-card-desc">{state.error ?? 'Unknown error while running code graph indexing.'}</div>
        <div>
          <button type="button" className="bb-btn" onClick={() => void handleRefresh()}>
            Retry
          </button>
        </div>
      </div>
    );
  } else if (view === 'diff' && diffInfo?.status === 'unavailable') {
    centered = (
      <div className="bb-center-card">
        <div className="bb-card-title">Diff graphs need Git</div>
        <div className="bb-card-desc">
          {diffInfo.error ?? 'Diff graphs require a Git repository.'}
        </div>
        <div>
          <button type="button" className="bb-btn" onClick={() => handleSelectView('map')}>
            Back to Map
          </button>
        </div>
      </div>
    );
  } else if (view === 'diff' && diffInfo?.status === 'error') {
    centered = (
      <div className="bb-center-card">
        <div className="bb-card-title">Diff comparison failed</div>
        <div className="bb-card-desc">{diffInfo.error ?? 'Git could not compute this comparison.'}</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="bb-btn" onClick={handleUseWorktree}>
            Use working tree
          </button>
          <button type="button" className="bb-btn" onClick={() => handleSelectView('map')}>
            Back to Map
          </button>
        </div>
      </div>
    );
  } else if (state?.status === 'empty') {
    centered = (
      <div className="bb-center-card">
        <div className="bb-card-title">No code files indexed yet</div>
        <div className="bb-card-desc">
          CBM scanned this workspace and found no supported code files yet. Add source files and click Refresh.
        </div>
        <div className="bb-workspace-line">{state.workspacePath}</div>
      </div>
    );
  } else {
    centered = (
      <div className="bb-center-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="bb-spinner" />
          <span className="bb-card-title">Indexing codebase…</span>
        </div>
        <div className="bb-card-desc">
          {state?.progress ?? 'Running CBM code graph indexing…'}
        </div>
        <div className="bb-workspace-line">{cwd}</div>
      </div>
    );
  }

  return (
    <div className="bb-root" ref={rootRef}>
      <style>{BREADBOARD_STYLES}</style>

      <TopBar
        graphName={state?.graphName ?? 'Standard'}
        view={view}
        status={state?.status ?? 'idle'}
        isIndexing={isIndexing}
        refreshDisabled={!cwd || isIndexing}
        diffDisabled={diffDisabled}
        diffDisabledReason={diffDisabledReason}
        expandedCount={expandedCount}
        focusMode={focusMode}
        onSelectView={handleSelectView}
        onRefresh={() => void handleRefresh()}
        onCollapseAll={handleCollapseAll}
        onExitFocus={exitFocus}
      />

      {view === 'diff' ? (
        <DiffBar
          diff={diffInfo}
          preset={diffPreset}
          diffBase={diffBase}
          diffTarget={diffTarget}
          commits={commits}
          commitsTruncated={gitLog?.truncated ?? false}
          commitsLoading={gitLogLoading}
          commitsError={gitLogError}
          onPresetChange={handlePresetChange}
          onBaseCommitChange={handleBaseCommitChange}
          onTargetCommitChange={handleTargetCommitChange}
          onRetryCommits={handleRetryCommits}
        />
      ) : null}

      {focusSession && focusedResult && graph ? (
        <FocusBar
          targetLabel={focusLabel}
          visibleFileCount={focusedResult.visibleFileCount}
          totalFileCount={graph.stats.fileCount}
          hiddenAnchorCount={focusedResult.hiddenAnchorCount}
          backLabel={focusBackLabel}
          onBack={handleFocusBack}
        />
      ) : null}

      <div className="bb-main">
        {!graph ? (
          <div className="bb-center-wrap">{centered}</div>
        ) : (
          <>
            {isIndexing ? (
              <div className="bb-banner bb-banner-warn" role="status">
                <div className="bb-banner-text">
                  <span className="bb-spinner" />
                  <span>{state?.progress ?? 'Refreshing directed AST index in background…'}</span>
                </div>
              </div>
            ) : null}
            {rpcError ? (
              <div className="bb-banner bb-banner-error" role="alert">
                <div className="bb-banner-text">
                  <span>{rpcError}</span>
                </div>
                <button type="button" className="bb-btn bb-btn-small" onClick={() => void fetchState(false)}>
                  Retry
                </button>
              </div>
            ) : null}
            {!isIndexing && !rpcError && state?.status === 'missing_cbm' ? (
              <div className="bb-banner bb-banner-error" role="alert">
                <div className="bb-banner-text">
                  <span>{state.error ?? 'CBM is unavailable; showing the last index.'}</span>
                </div>
                <button type="button" className="bb-btn bb-btn-small" onClick={() => void handleRefresh()}>
                  Re-check
                </button>
              </div>
            ) : null}
            {!isIndexing && !rpcError && state?.status === 'error' && state.error ? (
              <div className="bb-banner bb-banner-error" role="alert">
                <div className="bb-banner-text">
                  <span>{state.error}</span>
                </div>
                <button type="button" className="bb-btn bb-btn-small" onClick={() => void handleRefresh()}>
                  Retry
                </button>
              </div>
            ) : null}
            {notice ? (
              <div
                className={`bb-banner ${notice.tone === 'error' ? 'bb-banner-error' : 'bb-banner-info'}`}
                role={notice.tone === 'error' ? 'alert' : 'status'}
              >
                <div className="bb-banner-text">
                  <span>{notice.text}</span>
                </div>
                <button type="button" className="bb-btn bb-btn-small" onClick={() => setNotice(null)}>
                  Dismiss
                </button>
              </div>
            ) : null}

            <div className={`bb-canvas-wrap${focusMode ? ' bb-focus-mode' : ''}`}>
              <div
                className="bb-canvas"
                ref={viewport.viewportRef}
                onClick={handleCanvasClick}
                role="group"
                aria-label="Breadboard canvas"
              >
                <div className="bb-spacer" style={viewport.spacerStyle}>
                  <div className="bb-content" ref={viewport.contentRef} style={viewport.contentStyle}>
                    <RailCanvas
                      rails={displayedRails}
                      selection={selection}
                      connectedIds={connectedIds}
                      muteUnrelatedPins={muteUnrelatedPins}
                      symbolSelection={symbolSelection}
                      activeSymbolId={activeSymbolId}
                      connectedSymbolIds={symbolWireSelection.connectedSymbolIds}
                      muteInactiveSymbols={muteInactiveSymbols}
                      activeId={selectionMode === 'files' ? activeFileId : null}
                      focusMode={focusMode}
                      focusPinSeedIds={focusPinSeedIds}
                      focusSymbolSeedIds={focusSymbolSeedIds}
                      inspectedPinId={resolvedInspect?.kind === 'file' ? resolvedInspect.id : null}
                      inspectedSymbolId={
                        resolvedInspect?.kind === 'symbol' ? resolvedInspect.id : null
                      }
                      protectedPinIds={protectedContainers.pinIds}
                      protectedOwnerSymbolIds={protectedContainers.ownerSymbolIds}
                      wires={canvasWires}
                      hiddenAnchorCounts={hiddenAnchorCounts}
                      contentRef={viewport.contentRef}
                      contentSize={viewport.contentSize}
                      onPinPress={handlePinPress}
                      onPinToggle={handlePinToggle}
                      onPinContextMenu={handlePinContextMenu}
                      onSymbolPress={handleSymbolPress}
                      onSymbolToggle={handleSymbolToggle}
                      onSymbolContextMenu={handleSymbolContextMenu}
                      onReorderRail={handleReorderRail}
                      onReorderPin={handleReorderPin}
                      onSetRailColumns={handleSetRailColumns}
                      onSetRailHidden={handleSetRailHidden}
                      onSetRailSectionsFolded={handleSetRailSectionsFolded}
                      onSetSectionFolded={handleSetSectionFolded}
                    />
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {barPin ? (
        <ActiveNodeBar
          pin={barPin}
          symbol={barSymbol}
          communityLabel={communityLabel}
          nodeState={barNodeState}
          symbolState={barSymbolState}
          selectionCount={selectionCount}
          wireCount={canvasWires.length}
          hiddenWireCount={hiddenWireCount}
          canPreview={canPreview}
          connectedAction={activeConnectedSummary.action}
          focusMode={focusMode}
          isFocusSeedNode={isBarFocusSeed}
          canRefocus={canRefocusBar}
          expandProtectedReason={barExpandProtectedReason}
          connectedDisabledReason={barConnectedDisabledReason}
          onClear={clearSelection}
          onToggleExpand={handleToggleActive}
          onToggleConnected={() => handleToggleConnectedSymbols(activeConnectedSummary)}
          onEnterFocus={handleEnterFocus}
          onRefocus={() => {
            if (resolvedInspect) handleRefocus(resolvedInspect.kind, resolvedInspect.id);
          }}
          onOpenPreview={() => handleOpenPreview(barPin, barSymbol)}
        />
      ) : null}

      <StatusBar
        state={viewState}
        commits={commits}
        zoom={viewport.zoom}
        canZoomIn={viewport.canZoomIn}
        canZoomOut={viewport.canZoomOut}
        onZoomIn={viewport.zoomIn}
        onZoomOut={viewport.zoomOut}
        onResetZoom={viewport.resetZoom}
        onFit={viewport.fit}
      />

      {menu && menuPin && pinMenuConnectedSummary ? (
        <PinContextMenu
          pin={menuPin}
          nodeState={nodeStateOf(uiState, menuPin.id)}
          connectedAction={pinMenuConnectedSummary.action}
          focusMode={focusMode}
          canRefocus={focusMode && !isSingleFocusSeed(focusSession, 'file', menuPin.id)}
          collapseProtectedReason={
            focusMode && protectedContainers.pinIds.has(menuPin.id)
              ? 'Focused symbol is inside this file'
              : null
          }
          connectedDisabledReason={
            focusMode && !isFocusSeed(focusSession, 'file', menuPin.id)
              ? 'Refocus on this file to expand its connections'
              : null
          }
          point={{ x: menu.x, y: menu.y }}
          containerSize={rootSize}
          canPreview={previewAvailable && menuPin.diffStatus !== 'deleted'}
          onCopyPath={() => void handleCopyPath(menuPin)}
          onExpand={() => handleNodeAction(menuPin.id, 'expand')}
          onCollapse={() => handleNodeAction(menuPin.id, 'collapse')}
          onSelectChildren={() => handleSelectPinChildren(menuPin.id)}
          onToggleConnected={() => handleToggleConnectedSymbols(pinMenuConnectedSummary)}
          onFocus={() => handleFocusPin(menuPin.id)}
          onRefocus={() => handleRefocus('file', menuPin.id)}
          onExitFocus={exitFocus}
          onOpenPreview={() => handleOpenPreview(menuPin)}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {symbolMenu && symbolMenuEntry && symbolMenuConnectedSummary ? (
        <SymbolContextMenu
          symbol={symbolMenuEntry.symbol}
          nodeState={symbolStateOf(uiState, symbolMenuEntry.symbol.id)}
          connectedAction={symbolMenuConnectedSummary.action}
          focusMode={focusMode}
          canRefocus={
            focusMode && !isSingleFocusSeed(focusSession, 'symbol', symbolMenuEntry.symbol.id)
          }
          collapseProtectedReason={
            focusMode && protectedContainers.ownerSymbolIds.has(symbolMenuEntry.symbol.id)
              ? 'Focused symbol is inside this class'
              : null
          }
          connectedDisabledReason={
            focusMode && !isFocusSeed(focusSession, 'symbol', symbolMenuEntry.symbol.id)
              ? 'Refocus on this symbol to expand its connections'
              : null
          }
          point={{ x: symbolMenu.x, y: symbolMenu.y }}
          containerSize={rootSize}
          onExpand={() => handleSymbolAction(symbolMenuEntry.symbol.id, 'expand')}
          onCollapse={() => handleSymbolAction(symbolMenuEntry.symbol.id, 'collapse')}
          onSelectChildren={() => handleSelectSymbolChildren(symbolMenuEntry.symbol.id)}
          onToggleConnected={() => handleToggleConnectedSymbols(symbolMenuConnectedSummary)}
          onFocus={() => handleFocusSymbol(symbolMenuEntry.symbol.id)}
          onRefocus={() => handleRefocus('symbol', symbolMenuEntry.symbol.id)}
          onExitFocus={exitFocus}
          onPreview={() => handleOpenPreview(symbolMenuEntry.pin, symbolMenuEntry.symbol)}
          onClose={() => setSymbolMenu(null)}
        />
      ) : null}
    </div>
  );
}
