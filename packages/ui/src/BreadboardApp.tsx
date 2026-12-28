import React from 'react';
import {
  normalizeLensPreference,
  parseCustomLensId,
  type BreadboardPin,
  type BreadboardSymbol,
  type CommunityLensId,
  type CustomCommunityScheme,
  type CustomSchemeStaleness,
  type GitCommitSummary,
  type GraphKind,
  type WorkspaceGitLogResponse,
  type WorkspaceGitRecencyResponse,
  type WorkspaceGraphResponse,
} from '@breadboard/core/shared';
import {
  applyCommunityLensToGraph,
  buildLegendItems,
  buildRefreshSchemePrompt,
  computeCustomSchemeStaleness,
  evaluateCommunityLens,
  listCommunityLenses,
  resolvePinCommunityLabel,
  withLensPreference,
  type CommunityFilterKey,
} from '@breadboard/core/shared';
import {
  parseSourceLine,
  type BreadboardHost,
  type BreadboardOpenFileOptions,
} from './host.js';
import { BREADBOARD_STYLES } from './styles.js';
import { ActiveNodeBar, FocusBar, StatusBar, TopBar } from './BreadboardChrome.js';
import { CommunityLegend } from './CommunityLegend.js';
import { PinContextMenu, SymbolContextMenu } from './BreadboardMenu.js';
import { DiffBar, type DiffPreset } from './DiffBar.js';
import { SearchBar } from './SearchBar.js';
import {
  reconcileCustomRange,
  resolveCommitSha,
  selectCustomBase,
  selectCustomTarget,
} from './diff-range.js';
import { RailCanvas, type CanvasScrollTarget, type CenterPulseState } from './canvas/RailCanvas.js';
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
import {
  activeNodeScrollKey,
  connectedPinIds,
  focusSeedScrollKey,
  groupCanvasWires,
  resolveCanvasScrollTarget,
  selectWireEdges,
} from './canvas/model.js';
import {
  applySearchPeek,
  buildCanvasSearchHighlights,
  EMPTY_CANVAS_SEARCH_HIGHLIGHTS,
  focusedSliceSymbolIds,
  promotePinReveal,
  promoteSearchReveal,
  promoteSymbolReveal,
  searchGraph,
  searchSectionKey,
  stepSearchIndex,
  type SearchFocusScope,
  type SearchMatch,
  type SearchScopeFilter,
} from './canvas/search.js';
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

export interface BreadboardAppProps {
  readonly host: BreadboardHost;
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

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  const role = target.getAttribute('role');
  return role === 'textbox' || role === 'combobox' || role === 'searchbox';
}

function isInteractiveControl(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return (
    target.closest(
      'input, textarea, select, button, a, [contenteditable="true"], [role="textbox"], [role="combobox"], [role="searchbox"]',
    ) !== null
  );
}

export function BreadboardApp({ host }: BreadboardAppProps) {
  const {
    rpc,
    workspacePath: cwd,
    visible,
    sessionRunning = false,
    themeClassName,
    extraStyles,
    openFile,
    supportsDiffPreview = false,
    sendPrompt: onSendPrompt,
    copyText,
    bindCommands,
    availableWorkspaces,
    onSelectWorkspace,
  } = host;
  const copyTextFn = copyText ?? copyToClipboard;
  const [workspaceDraft, setWorkspaceDraft] = React.useState<string>('');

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
  const [legendOpen, setLegendOpen] = React.useState<boolean>(false);
  const [isolatedCommunities, setIsolatedCommunities] = React.useState<
    ReadonlySet<CommunityFilterKey>
  >(() => new Set());
  const [gitRecency, setGitRecency] = React.useState<WorkspaceGitRecencyResponse | null>(null);
  const [gitRecencyLoading, setGitRecencyLoading] = React.useState<boolean>(false);
  const [gitRecencyError, setGitRecencyError] = React.useState<string | null>(null);
  const [gitRecencyNonce, setGitRecencyNonce] = React.useState<number>(0);
  const [customSchemes, setCustomSchemes] = React.useState<readonly CustomCommunityScheme[]>([]);
  const [schemesNonce, setSchemesNonce] = React.useState<number>(0);
  const [refreshingSchemeId, setRefreshingSchemeId] = React.useState<string | null>(null);
  const schemeRevisionRef = React.useRef<number | null>(null);
  const schemeActivationRef = React.useRef<number | null>(null);
  const [searchOpen, setSearchOpen] = React.useState<boolean>(false);
  const [searchDropdownOpen, setSearchDropdownOpen] = React.useState<boolean>(false);
  const [searchQuery, setSearchQuery] = React.useState<string>('');
  const [searchFilter, setSearchFilter] = React.useState<SearchScopeFilter>('all');
  const [searchActiveIndex, setSearchActiveIndex] = React.useState<number>(0);
  const [searchPeekArmed, setSearchPeekArmed] = React.useState<boolean>(false);
  const [searchScrollNonce, setSearchScrollNonce] = React.useState<number>(0);
  const [centerScrollRequest, setCenterScrollRequest] = React.useState<{
    readonly key: string;
    readonly nonce: number;
  } | null>(null);
  const [centerPulse, setCenterPulse] = React.useState<{
    readonly key: string;
    readonly nonce: number;
  } | null>(null);
  const [searchOverlayHeight, setSearchOverlayHeight] = React.useState<number>(48);
  const scrollNonceRef = React.useRef<number>(0);
  const nextScrollNonce = React.useCallback(() => {
    scrollNonceRef.current += 1;
    return scrollNonceRef.current;
  }, []);

  // A response that belongs to the previous view stays out of the canvas while
  // the new request is in flight; it still supplies workspace/Git facts for the
  // chrome so the Map/Diff switch does not flicker.
  const viewState = state && state.graphKind === view ? state : null;
  const diffInfo = viewState?.diff ?? null;
  const rawGraph = viewState?.graph ?? null;
  const viewport = useCanvasViewport(Boolean(rawGraph));
  const resetViewport = viewport.reset;
  const cwdRef = React.useRef<string | undefined>(cwd);
  cwdRef.current = cwd;
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);

  React.useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => setRootSize({ width: root.clientWidth, height: root.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [visible]);

  const showNotice = React.useCallback((text: string, tone: Notice['tone'] = 'info') => {
    setNotice({ text, tone });
  }, []);

  const graphId = viewState?.graphId ?? null;
  const {
    state: uiState,
    update: updateUiState,
    adoptLocal: adoptLocalUiState,
  } = useGraphUiState({
    rpc,
    workspacePath: cwd,
    graphId,
    onError: (message) => showNotice(message, 'error'),
  });

  const headCommit = state?.headCommit ?? null;
  const isNonGitRepo = state?.isGitRepo === false;
  const lensPreference = React.useMemo(() => normalizeLensPreference(uiState.lens), [uiState.lens]);
  const activeCustomId = React.useMemo(
    () => parseCustomLensId(lensPreference.lensId),
    [lensPreference.lensId],
  );
  const activeCustomScheme = React.useMemo(
    () =>
      activeCustomId !== null
        ? customSchemes.find((entry) => entry.id === activeCustomId) ?? null
        : null,
    [activeCustomId, customSchemes],
  );
  const effectiveLensPreference = React.useMemo(() => {
    if (isNonGitRepo && lensPreference.lensId === 'recency') {
      return { ...lensPreference, lensId: 'coupling' as const };
    }
    if (activeCustomId !== null && !activeCustomScheme) {
      return { ...lensPreference, lensId: 'coupling' as const };
    }
    return lensPreference;
  }, [isNonGitRepo, lensPreference, activeCustomId, activeCustomScheme]);
  const availableLenses = React.useMemo(
    () => listCommunityLenses({ isGitRepo: !isNonGitRepo }),
    [isNonGitRepo],
  );
  const stalenessBySchemeId = React.useMemo(() => {
    const map = new Map<string, CustomSchemeStaleness>();
    if (!rawGraph) return map;
    for (const scheme of customSchemes) {
      map.set(scheme.id, computeCustomSchemeStaleness(scheme, rawGraph, headCommit));
    }
    return map;
  }, [customSchemes, rawGraph, headCommit]);
  const activeCustomStaleness = activeCustomScheme
    ? stalenessBySchemeId.get(activeCustomScheme.id) ?? null
    : null;
  const evaluatedLens = React.useMemo(
    () =>
      rawGraph && view === 'map'
        ? evaluateCommunityLens(rawGraph, effectiveLensPreference, gitRecency, customSchemes)
        : null,
    [rawGraph, view, effectiveLensPreference, gitRecency, customSchemes],
  );
  const graph = React.useMemo(
    () =>
      rawGraph && evaluatedLens ? applyCommunityLensToGraph(rawGraph, evaluatedLens) : rawGraph,
    [rawGraph, evaluatedLens],
  );

  React.useEffect(() => {
    if (!notice || notice.tone !== 'info') return;
    const timer = window.setTimeout(() => setNotice(null), 1800);
    return () => window.clearTimeout(timer);
  }, [notice]);

  React.useEffect(() => {
    if (!centerPulse) return;
    const timer = window.setTimeout(() => setCenterPulse(null), 700);
    return () => window.clearTimeout(timer);
  }, [centerPulse]);

  React.useEffect(() => {
    if (!visible) {
      setMenu(null);
      setLegendOpen(false);
    }
  }, [visible]);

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
    if (view === 'map' && effectiveLensPreference.lensId === 'recency') {
      setGitRecencyNonce((value) => value + 1);
    }
    if (view === 'map') {
      schemeRevisionRef.current = null;
      setSchemesNonce((value) => value + 1);
    }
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
  }, [cwd, rpc, view, diffBase, diffTarget, effectiveLensPreference.lensId]);

  // Optional host panel refresh shortcut
  React.useEffect(() => {
    if (!bindCommands) return undefined;
    return bindCommands({ refresh: () => void handleRefresh() });
  }, [bindCommands, handleRefresh]);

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
    setLegendOpen(false);
    setIsolatedCommunities(new Set());
    setGitRecency(null);
    setGitRecencyLoading(false);
    setGitRecencyError(null);
    setGitRecencyNonce(0);
    setCustomSchemes([]);
    setSchemesNonce(0);
    setRefreshingSchemeId(null);
    schemeRevisionRef.current = null;
    schemeActivationRef.current = null;
    setSearchOpen(false);
    setSearchDropdownOpen(false);
    setSearchQuery('');
    setSearchFilter('all');
    setSearchActiveIndex(0);
    setSearchPeekArmed(false);
    setSearchScrollNonce(0);
    setCenterScrollRequest(null);
    setCenterPulse(null);
    resetViewport();
  }, [cwd, resetViewport]);

  // Initial load, plus a reload whenever the workspace, view or comparison range
  // changes or the tab becomes visible.
  React.useEffect(() => {
    if (!cwd || !visible) return;
    const controller = new AbortController();
    void fetchState(true, controller.signal);
    return () => controller.abort();
  }, [cwd, visible, fetchState]);

  // Load first-parent commit history whenever Diff view is active, refreshing
  // automatically if HEAD advances or the user triggers a manual refresh.
  React.useEffect(() => {
    if (!cwd || !visible || view !== 'diff' || isNonGitRepo) return;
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
  }, [cwd, visible, view, isNonGitRepo, headCommit, gitLogNonce, rpc]);

  // Sample per-file Git modification timestamps on demand only when the
  // Recency lens is active in Map mode.
  React.useEffect(() => {
    if (
      !cwd ||
      !visible ||
      view !== 'map' ||
      effectiveLensPreference.lensId !== 'recency' ||
      isNonGitRepo
    ) {
      return;
    }
    const controller = new AbortController();
    setGitRecencyLoading(true);
    setGitRecencyError(null);
    void rpc
      .getGitRecency(cwd, {}, controller.signal)
      .then((response) => {
        if (controller.signal.aborted || cwdRef.current !== cwd) return;
        setGitRecency(response);
        setGitRecencyError(response.error);
      })
      .catch((err) => {
        if (controller.signal.aborted || cwdRef.current !== cwd) return;
        setGitRecencyError(errorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted && cwdRef.current === cwd) {
          setGitRecencyLoading(false);
        }
      });
    return () => controller.abort();
  }, [
    cwd,
    visible,
    view,
    effectiveLensPreference.lensId,
    isNonGitRepo,
    headCommit,
    gitRecencyNonce,
    rpc,
  ]);

  // Drop vanished community ids from ephemeral isolation after a refresh or
  // lens update so stale filters never leave the canvas unexpectedly grey.
  React.useEffect(() => {
    setIsolatedCommunities((previous) => {
      if (previous.size === 0) return previous;
      if (!evaluatedLens || evaluatedLens.lensId === 'off') return new Set();
      const valid = new Set<CommunityFilterKey>(
        evaluatedLens.communities.map((community) => community.id),
      );
      if (evaluatedLens.showUnclusteredInLegend) valid.add(null);
      let changed = false;
      const next = new Set<CommunityFilterKey>();
      for (const key of previous) {
        if (valid.has(key)) next.add(key);
        else changed = true;
      }
      return changed ? next : previous;
    });
  }, [evaluatedLens]);

  // Clear the Refresh button's brief "Sent..." cue after a short cooldown.
  React.useEffect(() => {
    if (!refreshingSchemeId) return;
    const timer = window.setTimeout(() => setRefreshingSchemeId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [refreshingSchemeId]);

  // Load saved custom community schemes and stay live-synced with Host Agent
  // Tool calls while the Breadboard tab is visible in Map mode.
  React.useEffect(() => {
    if (!cwd || !visible || view !== 'map') return;
    let disposed = false;
    let inFlight = false;

    const syncSchemes = async (forceFull: boolean) => {
      if (inFlight && !forceFull) return;
      inFlight = true;
      try {
        const sinceRevision =
          forceFull || schemeRevisionRef.current === null ? undefined : schemeRevisionRef.current;
        const response = await rpc.getCommunitySchemes(cwd, { sinceRevision });
        if (disposed || cwdRef.current !== cwd) return;

        const isInitialSync = schemeRevisionRef.current === null;
        schemeRevisionRef.current = response.revision;

        if (response.changed && response.schemes) {
          setCustomSchemes(response.schemes);
          setRefreshingSchemeId(null);
        }

        const prevActivation = schemeActivationRef.current;
        schemeActivationRef.current = response.activationRevision;
        if (
          !isInitialSync &&
          prevActivation !== null &&
          response.activationRevision > prevActivation &&
          response.activatedLensId
        ) {
          const nextLensId = response.activatedLensId;
          setIsolatedCommunities(new Set());
          adoptLocalUiState((previous) =>
            withLensPreference(previous, {
              ...normalizeLensPreference(previous.lens),
              lensId: nextLensId,
            }),
          );
        }
      } catch {
        // Silent background sync: do not spam banners on transient transport blips.
      } finally {
        inFlight = false;
      }
    };

    void syncSchemes(true);
    const timer = window.setInterval(() => {
      void syncSchemes(false);
    }, 2000);
    const onFocus = () => {
      void syncSchemes(false);
    };
    window.addEventListener('focus', onFocus);

    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [cwd, visible, view, schemesNonce, rpc, adoptLocalUiState]);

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
  // replacement. Serialize polls with chained setTimeout so a slow/chunked ready
  // graph response over a remote server never triggers overlapping poll storms.
  // Pause polling if an RPC error occurs so the user can retry cleanly.
  React.useEffect(() => {
    if (!cwd || !visible || state?.status !== 'indexing' || rpcError) return;
    const controller = new AbortController();
    let timer: number | null = null;
    const schedule = () => {
      if (controller.signal.aborted) return;
      timer = window.setTimeout(async () => {
        timer = null;
        if (controller.signal.aborted) return;
        await fetchState(false, controller.signal);
        schedule();
      }, 900);
    };
    schedule();
    return () => {
      controller.abort();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [cwd, visible, state?.status, rpcError, fetchState]);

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

  const searchFocusScope = React.useMemo<SearchFocusScope | null>(() => {
    if (!focusSession || !graph) return null;
    if (focusSession.mode === 'symbols') {
      const allowedSymbolIds = focusedSliceSymbolIds(graph, focusSession, symbolsById);
      const allowedPinIds = new Set<string>();
      if (allowedSymbolIds) {
        for (const id of allowedSymbolIds) {
          const entry = symbolsById.get(id);
          if (entry) allowedPinIds.add(entry.pin.id);
        }
      }
      return { allowedPinIds, allowedSymbolIds };
    }
    const connected = connectedPinIds(graph.edges, focusSession.seedIds);
    return {
      allowedPinIds: focusedVisiblePinIds('files', focusSession.seedIds, connected),
      allowedSymbolIds: null,
    };
  }, [focusSession, graph, symbolsById]);

  const searchResults = React.useMemo(
    () =>
      searchGraph({
        graph,
        uiState,
        query: searchOpen ? searchQuery : '',
        filter: searchFilter,
        scope: searchFocusScope,
      }),
    [graph, uiState, searchOpen, searchQuery, searchFilter, searchFocusScope],
  );

  const clampedSearchIndex =
    searchResults.matches.length === 0
      ? -1
      : Math.min(Math.max(0, searchActiveIndex), searchResults.matches.length - 1);
  const activeSearchMatch =
    searchOpen && clampedSearchIndex >= 0 ? searchResults.matches[clampedSearchIndex]! : null;
  const peekedSearchMatch = searchOpen && searchPeekArmed ? activeSearchMatch : null;

  const { state: effectiveUiState, peek: searchPeek } = React.useMemo(
    () => applySearchPeek(uiState, peekedSearchMatch),
    [uiState, peekedSearchMatch],
  );

  const persistedRailViews = React.useMemo(
    () => (graph ? buildRailViews(graph, uiState) : []),
    [graph, uiState],
  );
  const railViews = React.useMemo(() => {
    if (!graph) return [];
    if (effectiveUiState === uiState && !searchPeek.targetSymbolId) return persistedRailViews;
    return buildRailViews(graph, effectiveUiState, {
      ensureSymbolId: searchPeek.targetSymbolId,
    });
  }, [graph, uiState, effectiveUiState, searchPeek.targetSymbolId, persistedRailViews]);
  const visibleSymbolIds = React.useMemo(() => renderedSymbolIds(railViews), [railViews]);

  const searchHighlights = React.useMemo(
    () =>
      searchOpen
        ? buildCanvasSearchHighlights(
            searchResults.matches,
            peekedSearchMatch,
            searchResults.needle,
            effectiveUiState,
            visibleSymbolIds,
          )
        : EMPTY_CANVAS_SEARCH_HIGHLIGHTS,
    [searchOpen, searchResults.matches, searchResults.needle, peekedSearchMatch, effectiveUiState, visibleSymbolIds],
  );

  const searchScrollTarget = React.useMemo<CanvasScrollTarget | null>(
    () =>
      peekedSearchMatch && searchScrollNonce > 0
        ? { key: peekedSearchMatch.id, nonce: searchScrollNonce, topInset: searchOverlayHeight }
        : null,
    [peekedSearchMatch, searchScrollNonce, searchOverlayHeight],
  );
  const centerScrollTarget = React.useMemo<CanvasScrollTarget | null>(
    () =>
      centerScrollRequest
        ? {
            key: centerScrollRequest.key,
            nonce: centerScrollRequest.nonce,
            topInset: searchOpen ? searchOverlayHeight : 0,
          }
        : null,
    [centerScrollRequest, searchOpen, searchOverlayHeight],
  );
  const canvasScrollTarget = React.useMemo(
    () => resolveCanvasScrollTarget(searchScrollTarget, centerScrollTarget),
    [searchScrollTarget, centerScrollTarget],
  );
  const activeCenterPulse = React.useMemo<CenterPulseState | null>(
    () =>
      centerPulse
        ? { key: centerPulse.key, phase: centerPulse.nonce % 2 === 0 ? 'b' : 'a' }
        : null,
    [centerPulse],
  );

  const selection = React.useMemo(
    () =>
      rawSelection.filter((id) => {
        const pin = pinsById.get(id);
        return pin !== undefined && isPinVisible(effectiveUiState, pin);
      }),
    [rawSelection, pinsById, effectiveUiState],
  );
  const symbolSelection = React.useMemo(
    () => rawSymbolSelection.filter((id) => symbolsById.has(id) && visibleSymbolIds.has(id)),
    [rawSymbolSelection, symbolsById, visibleSymbolIds],
  );
  const selectedPinIdSet = React.useMemo(() => new Set(selection), [selection]);
  const selectedSymbolIdSet = React.useMemo(() => new Set(symbolSelection), [symbolSelection]);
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
        return pin !== undefined && isPinVisible(effectiveUiState, pin);
      });
      return next.length === previous.length ? previous : next;
    });
  }, [graph, pinsById, effectiveUiState]);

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
        return pin !== undefined && isPinVisible(effectiveUiState, pin);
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
  }, [graph, focusSession, pinsById, symbolsById, effectiveUiState, visibleSymbolIds]);

  // A refresh can remove the pin whose menu is open, and hiding its rail or
  // folding its section makes it unreachable.
  React.useEffect(() => {
    if (!menu) return;
    const pin = pinsById.get(menu.pinId);
    if (!pin || !isPinVisible(effectiveUiState, pin)) setMenu(null);
  }, [menu, pinsById, effectiveUiState]);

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
    if (!legendOpen || searchOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.defaultPrevented || menu || symbolMenu) return;
      event.preventDefault();
      setLegendOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [legendOpen, searchOpen, menu, symbolMenu]);

  React.useEffect(() => {
    if (!focusSession || searchOpen || legendOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.defaultPrevented || menu || symbolMenu) return;
      event.preventDefault();
      exitFocus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [focusSession, searchOpen, legendOpen, menu, symbolMenu, exitFocus]);

  const handleSelectView = React.useCallback((nextView: GraphKind) => {
    setFocusSession(null);
    setFocusHistory([]);
    setFocusInspect(null);
    setMenu(null);
    setSymbolMenu(null);
    setLegendOpen(false);
    setCenterScrollRequest(null);
    setCenterPulse(null);
    setView(nextView);
  }, []);

  const handleSelectLens = React.useCallback(
    (lensId: CommunityLensId) => {
      setIsolatedCommunities(new Set());
      updateUiState((previous) =>
        withLensPreference(previous, { ...normalizeLensPreference(previous.lens), lensId }),
      );
    },
    [updateUiState],
  );

  const handleResolutionChange = React.useCallback(
    (couplingResolution: number) => {
      setIsolatedCommunities(new Set());
      updateUiState((previous) =>
        withLensPreference(previous, {
          ...normalizeLensPreference(previous.lens),
          lensId: 'coupling',
          couplingResolution,
        }),
      );
    },
    [updateUiState],
  );

  const handleRecencyBandsChange = React.useCallback(
    (recencyBands: number) => {
      setIsolatedCommunities(new Set());
      updateUiState((previous) =>
        withLensPreference(previous, {
          ...normalizeLensPreference(previous.lens),
          lensId: 'recency',
          recencyBands,
        }),
      );
    },
    [updateUiState],
  );

  const handleRetryRecency = React.useCallback(() => {
    setGitRecencyNonce((value) => value + 1);
  }, []);

  const handleRefreshCustomScheme = React.useCallback(
    async (scheme: CustomCommunityScheme) => {
      const staleness = stalenessBySchemeId.get(scheme.id) ?? null;
      const promptText = buildRefreshSchemePrompt(scheme, staleness);
      setRefreshingSchemeId(scheme.id);

      if (onSendPrompt) {
        const result = await onSendPrompt(promptText);
        if (result.sent) {
          showNotice(
            sessionRunning
              ? `Queued refresh prompt for "${scheme.name}" in chat`
              : `Sent refresh prompt for "${scheme.name}" to chat`,
          );
          return;
        }
      }

      setRefreshingSchemeId(null);
      const copied = await copyTextFn(promptText);
      showNotice(
        copied
          ? `Refresh prompt for "${scheme.name}" copied — paste into chat`
          : `Could not send refresh prompt for "${scheme.name}"`,
        copied ? 'info' : 'error',
      );
    },
    [onSendPrompt, sessionRunning, stalenessBySchemeId, showNotice, copyTextFn],
  );

  const handleDeleteCustomScheme = React.useCallback(
    async (schemeId: string) => {
      if (!cwd) return;
      try {
        const response = await rpc.deleteCommunityScheme(cwd, schemeId);
        if (cwdRef.current !== cwd) return;
        schemeRevisionRef.current = response.revision;
        schemeActivationRef.current = response.activationRevision;
        setCustomSchemes(response.schemes);
        if (parseCustomLensId(lensPreference.lensId) === schemeId) {
          setIsolatedCommunities(new Set());
          adoptLocalUiState((previous) =>
            withLensPreference(previous, {
              ...normalizeLensPreference(previous.lens),
              lensId: 'coupling',
            }),
          );
        }
      } catch (err) {
        showNotice(`Could not delete custom scheme: ${errorMessage(err)}`, 'error');
      }
    },
    [cwd, rpc, lensPreference.lensId, adoptLocalUiState, showNotice],
  );

  const handleToggleIsolateCommunity = React.useCallback((key: CommunityFilterKey) => {
    setIsolatedCommunities((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleIsolateSingleCommunity = React.useCallback((key: CommunityFilterKey) => {
    setIsolatedCommunities(new Set([key]));
  }, []);

  const handleClearIsolation = React.useCallback(() => {
    setIsolatedCommunities(new Set());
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
        effectiveUiState,
      ),
    [
      graph,
      effectiveSymbolSelection,
      effectiveActiveSymbolId,
      pinsById,
      visibleSymbolIds,
      effectiveUiState,
    ],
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
      return pin ? pinAnchorId(effectiveUiState, pin) : pinId;
    },
    [pinsById, effectiveUiState],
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
  const barNodeState = barPin ? nodeStateOf(effectiveUiState, barPin.id) : 'collapsed';
  const barSymbolState = barSymbol ? symbolStateOf(effectiveUiState, barSymbol.id) : 'collapsed';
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

  const focusedLegendPinIds = React.useMemo<ReadonlySet<string> | null>(() => {
    if (!focusedResult) return null;
    const ids = new Set<string>();
    for (const rail of focusedResult.rails) {
      if (rail.hidden) continue;
      for (const section of rail.sections) {
        if (section.folded) continue;
        for (const pinView of section.pins) ids.add(pinView.pin.id);
      }
    }
    return ids;
  }, [focusedResult]);

  const legendItems = React.useMemo(
    () =>
      evaluatedLens
        ? buildLegendItems(evaluatedLens, {
            visiblePinIds: focusedLegendPinIds,
            isolatedKeys: isolatedCommunities,
          })
        : [],
    [evaluatedLens, focusedLegendPinIds, isolatedCommunities],
  );

  const communityLabel = React.useMemo(() => {
    if (!barPin) return 'Unclustered';
    return resolvePinCommunityLabel(
      barPin,
      graph?.communities ?? [],
      evaluatedLens?.unclusteredLabel ?? 'Unclustered',
    );
  }, [barPin, graph, evaluatedLens]);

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

  const expandedCount = React.useMemo(
    () => expandedNodeCount(persistedRailViews),
    [persistedRailViews],
  );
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

  const focusRoot = React.useCallback(() => {
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  const openSearch = React.useCallback((selectText = true) => {
    setMenu(null);
    setSymbolMenu(null);
    setSearchOpen(true);
    setSearchDropdownOpen(true);
    const focusInput = () => {
      const input = searchInputRef.current;
      if (!input) return;
      input.focus({ preventScroll: true });
      if (selectText) input.select();
    };
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(focusInput);
    } else {
      focusInput();
    }
  }, []);

  const closeSearch = React.useCallback(() => {
    setSearchOpen(false);
    setSearchDropdownOpen(false);
    setSearchQuery('');
    setSearchFilter('all');
    setSearchActiveIndex(0);
    setSearchPeekArmed(false);
    setSearchScrollNonce(0);
    focusRoot();
  }, [focusRoot]);

  const handleToggleSearch = React.useCallback(() => {
    if (searchOpen) closeSearch();
    else openSearch(true);
  }, [searchOpen, closeSearch, openSearch]);

  const handleSearchQueryChange = React.useCallback((nextQuery: string) => {
    setSearchQuery(nextQuery);
    setSearchActiveIndex(0);
    setSearchPeekArmed(false);
  }, []);

  const handleSearchFilterChange = React.useCallback(
    (nextFilter: SearchScopeFilter) => {
      setSearchFilter(nextFilter);
      // If the user typed `@...` as a symbol prefix shortcut and then switches
      // to a different filter chip, drop the leading `@` so it matches normally.
      if (nextFilter !== 'all' && nextFilter !== 'symbol' && searchQuery.trimStart().startsWith('@')) {
        setSearchQuery(searchQuery.trimStart().slice(1));
      }
      setSearchActiveIndex(0);
      setSearchPeekArmed(false);
    },
    [searchQuery],
  );

  const handleSearchStep = React.useCallback(
    (delta: 1 | -1) => {
      if (searchResults.matches.length === 0) return;
      const nextIndex = stepSearchIndex(clampedSearchIndex, searchResults.matches.length, delta);
      setSearchActiveIndex(nextIndex);
      setSearchPeekArmed(true);
      setCenterScrollRequest(null);
      setSearchScrollNonce(nextScrollNonce());
    },
    [clampedSearchIndex, searchResults.matches.length, nextScrollNonce],
  );

  const handleSearchCommitToPill = React.useCallback(() => {
    if (searchResults.matches.length === 0) return;
    setSearchDropdownOpen(false);
    setSearchPeekArmed(true);
    setCenterScrollRequest(null);
    setSearchScrollNonce(nextScrollNonce());
  }, [searchResults.matches.length, nextScrollNonce]);

  const handleCommitSearchSelection = React.useCallback(
    (match: SearchMatch, additive: boolean) => {
      updateUiState((previous) => promoteSearchReveal(previous, match));
      if (match.kind === 'folder') return;
      if (match.kind === 'file') {
        if (focusSession) {
          setFocusInspect({ kind: 'file', id: match.pinId });
          return;
        }
        setRawSymbolSelection((previous) => (previous.length === 0 ? previous : []));
        setRawSelection((previous) => {
          const current = previous.filter((entry) => pinsById.has(entry));
          if (!additive) return [match.pinId];
          if (current.includes(match.pinId)) return current.filter((entry) => entry !== match.pinId);
          return [...current, match.pinId];
        });
        return;
      }
      if (focusSession) {
        setFocusInspect({ kind: 'symbol', id: match.symbolId });
        return;
      }
      setRawSelection((previous) => (previous.length === 0 ? previous : []));
      setRawSymbolSelection((previous) => {
        const current = previous.filter((entry) => symbolsById.has(entry));
        return toggleSymbolSelection(
          current,
          match.symbolId,
          additive,
          (symbolId) => symbolsById.get(symbolId)?.symbol.parentId,
        );
      });
    },
    [focusSession, pinsById, symbolsById, updateUiState],
  );

  const handleSearchRowClick = React.useCallback(
    (match: SearchMatch, index: number, additive: boolean) => {
      setSearchActiveIndex(index);
      setSearchPeekArmed(true);
      setCenterScrollRequest(null);
      setSearchScrollNonce(nextScrollNonce());
      if (additive) {
        handleCommitSearchSelection(match, true);
        return;
      }
      // Plain click is strictly jump & peek (selection stays deliberate).
      setSearchDropdownOpen(false);
    },
    [handleCommitSearchSelection, nextScrollNonce],
  );

  const handleExitFocusAndKeepSearch = React.useCallback(() => {
    exitFocus();
    setSearchActiveIndex(0);
    if (!searchDropdownOpen) {
      setSearchPeekArmed(true);
      setCenterScrollRequest(null);
      setSearchScrollNonce(nextScrollNonce());
    } else {
      setSearchPeekArmed(false);
    }
  }, [exitFocus, searchDropdownOpen, nextScrollNonce]);

  const requestCenterOnKey = React.useCallback(
    (key: string | null) => {
      if (!key) return;
      const nonce = nextScrollNonce();
      setCenterScrollRequest({ key, nonce });
      setCenterPulse({ key, nonce });
    },
    [nextScrollNonce],
  );

  const activeCenterKey = activeNodeScrollKey(barPin?.id, barSymbol?.id);
  const focusSeedKey = focusSeedScrollKey(focusSession);

  const handleCenterActive = React.useCallback(() => {
    requestCenterOnKey(activeCenterKey);
  }, [requestCenterOnKey, activeCenterKey]);

  const handleCenterFocusSeed = React.useCallback(() => {
    requestCenterOnKey(focusSeedKey);
  }, [requestCenterOnKey, focusSeedKey]);

  const scrollToPoint = viewport.scrollToPoint;
  const handleScrollToPoint = React.useCallback(
    (point: { readonly x: number; readonly y: number }, topInset: number) => {
      scrollToPoint(point, { topInset, behavior: 'smooth' });
    },
    [scrollToPoint],
  );

  const handleRootPointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (isInteractiveControl(event.target)) return;
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  // Scoped keyboard shortcuts for canvas navigation & graph search (`/`,
  // `Ctrl+F`, `c`, `n`, `Shift+N`, `Enter`, `Ctrl+Enter`, `Esc`). Never fires
  // unless focus is inside the Breadboard pane so DSH chat input and other
  // panes remain completely untouched.
  React.useEffect(() => {
    if (!visible || !graph) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const root = rootRef.current;
      if (!root) return;
      const activeEl = document.activeElement;
      const focusInside =
        (activeEl instanceof Node && root.contains(activeEl)) ||
        (event.target instanceof Node && root.contains(event.target));

      // Closing an open search bar with Escape must work even when focus is on
      // the Stage 1 input, a filter chip, or fell back to `document.body` (e.g.
      // after an extension blurred the input), while never hijacking DSH chat
      // inputs, Diff CommitCombobox, or open context menus.
      if (searchOpen && event.key === 'Escape' && !menu && !symbolMenu) {
        const insideCombobox =
          (event.target instanceof Element && event.target.closest('.bb-combo') !== null) ||
          (activeEl instanceof Element && activeEl.closest('.bb-combo') !== null);
        const outsideEditable =
          !focusInside && (isEditableTarget(event.target) || isEditableTarget(activeEl));
        if (!insideCombobox && !outsideEditable) {
          event.preventDefault();
          event.stopPropagation();
          closeSearch();
          return;
        }
      }

      if (!focusInside) return;

      // Intercept Ctrl+F / Cmd+F exclusively when focus is inside Breadboard.
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'f'
      ) {
        event.preventDefault();
        event.stopPropagation();
        openSearch(true);
        return;
      }

      if (isEditableTarget(event.target)) return;
      if (menu || symbolMenu) return;

      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        openSearch(true);
        return;
      }

      if (
        !searchDropdownOpen &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'c' &&
        activeCenterKey !== null
      ) {
        event.preventDefault();
        requestCenterOnKey(activeCenterKey);
        return;
      }

      if (!searchOpen) return;

      if (searchDropdownOpen) return;

      if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        if (event.key === 'n' && !event.shiftKey) {
          event.preventDefault();
          handleSearchStep(1);
          return;
        }
        if (event.key === 'N' || (event.key === 'n' && event.shiftKey)) {
          event.preventDefault();
          handleSearchStep(-1);
          return;
        }
      }

      if (event.key === 'Enter' && !event.altKey && activeSearchMatch) {
        const canvasFocused =
          activeEl === root ||
          activeEl === viewport.viewportRef.current ||
          (activeEl instanceof Element && activeEl.closest('.bb-search-overlay') !== null);
        if (!canvasFocused) return;
        event.preventDefault();
        setSearchPeekArmed(true);
        setCenterScrollRequest(null);
        setSearchScrollNonce(nextScrollNonce());
        handleCommitSearchSelection(activeSearchMatch, event.ctrlKey || event.metaKey);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    visible,
    graph,
    menu,
    symbolMenu,
    searchOpen,
    searchDropdownOpen,
    activeSearchMatch,
    activeCenterKey,
    openSearch,
    closeSearch,
    handleSearchStep,
    handleCommitSearchSelection,
    requestCenterOnKey,
    nextScrollNonce,
    viewport.viewportRef,
  ]);

  const handlePinPress = React.useCallback(
    (id: string, additive: boolean) => {
      const pin = pinsById.get(id);
      if (pin && !isPinVisible(uiState, pin)) {
        updateUiState((previous) => promotePinReveal(previous, pin));
      }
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
    [focusSession, pinsById, uiState, updateUiState],
  );

  const handleSymbolPress = React.useCallback(
    (id: string, additive: boolean) => {
      const entry = symbolsById.get(id);
      if (entry) {
        const needsPromote =
          !isPinVisible(uiState, entry.pin) ||
          nodeStateOf(uiState, entry.pin.id) !== 'expanded' ||
          (entry.symbol.parentId !== undefined &&
            symbolStateOf(uiState, entry.symbol.parentId) !== 'expanded');
        if (needsPromote) {
          updateUiState((previous) =>
            promoteSymbolReveal(previous, entry.pin, entry.symbol, symbolsById),
          );
        }
      }
      if (focusSession) {
        setFocusInspect({ kind: 'symbol', id });
        return;
      }
      setRawSelection((previous) => (previous.length === 0 ? previous : []));
      setRawSymbolSelection((previous) => {
        const current = previous.filter(
          (entryId) => symbolsById.has(entryId) && visibleSymbolIds.has(entryId),
        );
        return toggleSymbolSelection(
          current,
          id,
          additive,
          (symbolId) => symbolsById.get(symbolId)?.symbol.parentId,
        );
      });
    },
    [focusSession, symbolsById, visibleSymbolIds, uiState, updateUiState],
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
      if (searchOpen && searchDropdownOpen) {
        if (searchQuery.trim().length === 0) closeSearch();
        else setSearchDropdownOpen(false);
      }
      if (focusSession) {
        setFocusInspect(defaultFocusInspect(focusSession));
        return;
      }
      setRawSelection((previous) => (previous.length === 0 ? previous : []));
      setRawSymbolSelection((previous) => (previous.length === 0 ? previous : []));
    },
    [focusSession, searchOpen, searchDropdownOpen, searchQuery, closeSearch],
  );

  const handleNodeAction = React.useCallback(
    (pinId: string, action: NodeAction) => {
      const pin = pinsById.get(pinId);
      if (!pin) return;
      if (pin.symbols.length === 0 && action !== 'collapse') return;
      const visibleState = nodeStateOf(effectiveUiState, pinId);
      const nextState = nextNodeState(visibleState, action);
      if (nextState === 'collapsed' && protectedContainers.pinIds.has(pinId)) return;
      if (nextState === 'collapsed' && searchPeek.pinId === pinId) {
        setSearchPeekArmed(false);
      }
      updateUiState((previous) => {
        let next = previous;
        if (nextState === 'expanded' && !isPinVisible(next, pin)) {
          next = promotePinReveal(next, pin);
        }
        return withNodeState(next, pinId, nextState);
      });
    },
    [pinsById, effectiveUiState, protectedContainers.pinIds, searchPeek.pinId, updateUiState],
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
      const visibleState = symbolStateOf(effectiveUiState, symbolId);
      const nextState = nextNodeState(visibleState, action);
      if (nextState === 'collapsed' && protectedContainers.ownerSymbolIds.has(symbolId)) return;
      if (nextState === 'collapsed' && searchPeek.ownerSymbolIds.has(symbolId)) {
        setSearchPeekArmed(false);
      }
      updateUiState((previous) => {
        let next = previous;
        if (nextState === 'expanded') {
          next = promoteSymbolReveal(next, entry.pin, entry.symbol, symbolsById);
        }
        return withSymbolState(next, symbolId, nextState);
      });
    },
    [
      symbolsById,
      effectiveUiState,
      protectedContainers.ownerSymbolIds,
      searchPeek.ownerSymbolIds,
      updateUiState,
    ],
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
      updateUiState((previous) =>
        withNodeState(promotePinReveal(previous, pin), pinId, 'expanded'),
      );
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
        withSymbolState(
          promoteSymbolReveal(previous, entry.pin, entry.symbol, symbolsById),
          symbolId,
          'expanded',
        ),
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
      const pin = pinsById.get(pinId);
      if (pin && !isPinVisible(uiState, pin)) {
        updateUiState((previous) => promotePinReveal(previous, pin));
      }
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
    [focusSession, pinsById, uiState, updateUiState],
  );

  const handleSymbolContextMenu = React.useCallback(
    (symbolId: string, event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const entry = symbolsById.get(symbolId);
      if (!entry) return;
      const needsPromote =
        !isPinVisible(uiState, entry.pin) ||
        nodeStateOf(uiState, entry.pin.id) !== 'expanded' ||
        (entry.symbol.parentId !== undefined &&
          symbolStateOf(uiState, entry.symbol.parentId) !== 'expanded');
      if (needsPromote) {
        updateUiState((previous) =>
          promoteSymbolReveal(previous, entry.pin, entry.symbol, symbolsById),
        );
      }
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
    [focusSession, symbolsById, visibleSymbolIds, uiState, updateUiState],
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
    if (
      nodeStateOf(effectiveUiState, barPin.id) === 'expanded' &&
      protectedContainers.pinIds.has(barPin.id)
    ) {
      return;
    }
    if (focusMode) {
      if (barSymbol && nodeStateOf(effectiveUiState, barPin.id) === 'expanded') {
        setFocusInspect({ kind: 'file', id: barPin.id });
      }
    } else if (
      selectionMode === 'symbols' &&
      nodeStateOf(effectiveUiState, barPin.id) === 'expanded'
    ) {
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
    effectiveUiState,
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
      if (hidden && searchPeek.railId === railId) {
        setSearchPeekArmed(false);
      }
      updateUiState((previous) => setRailHidden(previous, railId, hidden));
    },
    [searchPeek.railId, updateUiState],
  );

  const handleSetRailSectionsFolded = React.useCallback(
    (railId: string, sectionIds: readonly string[], folded: boolean) => {
      if (
        folded &&
        searchPeek.sectionKey &&
        sectionIds.some((sectionId) => searchSectionKey(railId, sectionId) === searchPeek.sectionKey)
      ) {
        setSearchPeekArmed(false);
      }
      updateUiState((previous) => setRailSectionsFolded(previous, railId, sectionIds, folded));
    },
    [searchPeek.sectionKey, updateUiState],
  );

  const handleSetSectionFolded = React.useCallback(
    (railId: string, sectionId: string, folded: boolean) => {
      if (folded && searchPeek.sectionKey === searchSectionKey(railId, sectionId)) {
        setSearchPeekArmed(false);
      }
      updateUiState((previous) => setSectionFolded(previous, railId, sectionId, folded));
    },
    [searchPeek.sectionKey, updateUiState],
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
      const copied = await copyTextFn(pin.filePath);
      showNotice(copied ? `Copied ${pin.filePath}` : 'Could not copy path', copied ? 'info' : 'error');
    },
    [copyTextFn, showNotice],
  );

  const canPreviewDeletedInDiff = view === 'diff' && Boolean(supportsDiffPreview);

  const handleOpenPreview = React.useCallback(
    async (pin: BreadboardPin, symbol: BreadboardSymbol | null = null) => {
      if (pin.diffStatus === 'deleted' && !canPreviewDeletedInDiff) {
        showNotice('Deleted files cannot be previewed.', 'error');
        return;
      }
      if (typeof openFile !== 'function') {
        showNotice('File preview is unavailable in this host.', 'error');
        return;
      }
      try {
        const line = symbol ? parseSourceLine(symbol.sourceLocation) : undefined;
        let options: BreadboardOpenFileOptions | undefined;
        if (view === 'diff' && supportsDiffPreview) {
          options = {
            ...(line !== undefined ? { line } : {}),
            diff: {
              base: diffInfo?.base ?? diffBase,
              target: diffInfo ? diffInfo.target : diffTarget,
              status: pin.diffStatus,
              rangeLabel: diffInfo?.rangeLabel,
            },
          };
        } else if (line !== undefined) {
          options = { line };
        }
        const result = await openFile(pin.filePath, options);
        if (result && result.opened === false) {
          showNotice(result.error || 'Could not open file preview.', 'error');
        }
      } catch (error) {
        showNotice(`Could not open file preview: ${errorMessage(error)}`, 'error');
      }
    },
    [
      canPreviewDeletedInDiff,
      diffBase,
      diffInfo,
      diffTarget,
      openFile,
      showNotice,
      supportsDiffPreview,
      view,
    ],
  );

  const previewAvailable = typeof openFile === 'function';
  const canPreview =
    previewAvailable && (barPin?.diffStatus !== 'deleted' || canPreviewDeletedInDiff);
  const isIndexing = (!rpcError && state?.status === 'indexing') || loading;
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
          {onSelectWorkspace
            ? 'Select a workspace folder or enter its absolute path to build its Breadboard graph.'
            : 'Open a session backed by a workspace folder to build its Breadboard graph.'}
        </div>
        {onSelectWorkspace && availableWorkspaces && availableWorkspaces.length > 0 ? (
          <div className="bb-workspace-list">
            {availableWorkspaces.map((dir) => (
              <button
                key={dir}
                type="button"
                className="bb-workspace-choice"
                title={dir}
                onClick={() => onSelectWorkspace(dir)}
              >
                {dir}
              </button>
            ))}
          </div>
        ) : null}
        {onSelectWorkspace ? (
          <form
            className="bb-workspace-form"
            onSubmit={(event) => {
              event.preventDefault();
              const next = workspaceDraft.trim();
              if (next) onSelectWorkspace(next);
            }}
          >
            <input
              type="text"
              className="bb-workspace-input"
              placeholder="/absolute/path/to/workspace"
              value={workspaceDraft}
              onChange={(event) => setWorkspaceDraft(event.target.value)}
            />
            <button type="submit" className="bb-btn bb-btn-small" disabled={!workspaceDraft.trim()}>
              Open
            </button>
          </form>
        ) : null}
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

  const rootClassName = themeClassName ? `bb-root ${themeClassName}` : 'bb-root';

  return (
    <div className={rootClassName} ref={rootRef} tabIndex={-1} onPointerDown={handleRootPointerDown}>
      <style>{extraStyles ? `${BREADBOARD_STYLES}\n${extraStyles}` : BREADBOARD_STYLES}</style>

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
        searchOpen={searchOpen}
        searchDisabled={!graph}
        onToggleSearch={handleToggleSearch}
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
          onCenterTarget={handleCenterFocusSeed}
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
              {searchOpen ? (
                <SearchBar
                  query={searchQuery}
                  filter={searchFilter}
                  results={searchResults}
                  activeIndex={clampedSearchIndex}
                  dropdownOpen={searchDropdownOpen}
                  focusMode={focusMode}
                  selectedPinIds={selectedPinIdSet}
                  selectedSymbolIds={selectedSymbolIdSet}
                  inspectedTarget={resolvedInspect}
                  inputRef={searchInputRef}
                  onQueryChange={handleSearchQueryChange}
                  onFilterChange={handleSearchFilterChange}
                  onStep={handleSearchStep}
                  onCommitToPill={handleSearchCommitToPill}
                  onReopenDropdown={() => openSearch(true)}
                  onRowClick={handleSearchRowClick}
                  onCommitSelection={handleCommitSearchSelection}
                  onExitFocusAndKeepSearch={handleExitFocusAndKeepSearch}
                  onClose={closeSearch}
                  onOverlayHeightChange={setSearchOverlayHeight}
                />
              ) : null}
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
                      isolatedCommunities={view === 'map' ? isolatedCommunities : undefined}
                      focusMode={focusMode}
                      focusPinSeedIds={focusPinSeedIds}
                      focusSymbolSeedIds={focusSymbolSeedIds}
                      inspectedPinId={resolvedInspect?.kind === 'file' ? resolvedInspect.id : null}
                      inspectedSymbolId={
                        resolvedInspect?.kind === 'symbol' ? resolvedInspect.id : null
                      }
                      protectedPinIds={protectedContainers.pinIds}
                      protectedOwnerSymbolIds={protectedContainers.ownerSymbolIds}
                      searchHighlights={searchHighlights}
                      searchPeek={searchPeek}
                      scrollTarget={canvasScrollTarget}
                      centerPulse={activeCenterPulse}
                      onScrollToPoint={handleScrollToPoint}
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
              {view === 'map' && evaluatedLens ? (
                <CommunityLegend
                  open={legendOpen}
                  lenses={availableLenses}
                  customSchemes={customSchemes}
                  stalenessBySchemeId={stalenessBySchemeId}
                  activeCustomScheme={activeCustomScheme}
                  activeCustomStaleness={activeCustomStaleness}
                  refreshingSchemeId={refreshingSchemeId}
                  preference={effectiveLensPreference}
                  evaluated={evaluatedLens}
                  items={legendItems}
                  isolatedKeys={isolatedCommunities}
                  focusMode={focusMode}
                  totalFileCount={graph.stats.fileCount}
                  visibleFileCount={focusedResult?.visibleFileCount ?? graph.stats.fileCount}
                  recencyLoading={gitRecencyLoading}
                  recencyError={gitRecencyError}
                  onToggleOpen={() => setLegendOpen((previous) => !previous)}
                  onClose={() => setLegendOpen(false)}
                  onSelectLens={handleSelectLens}
                  onResolutionChange={handleResolutionChange}
                  onRecencyBandsChange={handleRecencyBandsChange}
                  onRetryRecency={handleRetryRecency}
                  onRefreshCustomScheme={(scheme) => void handleRefreshCustomScheme(scheme)}
                  onDeleteCustomScheme={(schemeId) => void handleDeleteCustomScheme(schemeId)}
                  onToggleIsolate={handleToggleIsolateCommunity}
                  onClearIsolation={handleClearIsolation}
                />
              ) : null}
            </div>
          </>
        )}
      </div>

      {barPin ? (
        <ActiveNodeBar
          pin={barPin}
          symbol={barSymbol}
          communityLabel={communityLabel}
          showCommunity={view === 'map' && effectiveLensPreference.lensId !== 'off'}
          communityIsolated={view === 'map' && isolatedCommunities.has(barPin.community)}
          onToggleCommunityIsolate={
            view === 'map' &&
            evaluatedLens !== null &&
            evaluatedLens.lensId !== 'off' &&
            (barPin.community !== null || evaluatedLens.showUnclusteredInLegend)
              ? () => handleToggleIsolateCommunity(barPin.community)
              : undefined
          }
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
          onCenter={handleCenterActive}
          onToggleExpand={handleToggleActive}
          onToggleConnected={() => handleToggleConnectedSymbols(activeConnectedSummary)}
          onEnterFocus={handleEnterFocus}
          onRefocus={() => {
            if (resolvedInspect) handleRefocus(resolvedInspect.kind, resolvedInspect.id);
          }}
          onOpenPreview={() => void handleOpenPreview(barPin, barSymbol)}
          onCopyText={copyTextFn}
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
          nodeState={nodeStateOf(effectiveUiState, menuPin.id)}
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
          communityAction={
            view === 'map' &&
            evaluatedLens !== null &&
            evaluatedLens.lensId !== 'off' &&
            (menuPin.community !== null || evaluatedLens.showUnclusteredInLegend)
              ? {
                  label: resolvePinCommunityLabel(
                    menuPin,
                    graph?.communities ?? [],
                    evaluatedLens.unclusteredLabel,
                  ),
                  isSoleIsolated:
                    isolatedCommunities.size === 1 && isolatedCommunities.has(menuPin.community),
                  hasAnyIsolation: isolatedCommunities.size > 0,
                  onIsolate: () => handleIsolateSingleCommunity(menuPin.community),
                  onClearIsolation: handleClearIsolation,
                }
              : null
          }
          point={{ x: menu.x, y: menu.y }}
          containerSize={rootSize}
          canPreview={
            previewAvailable && (menuPin.diffStatus !== 'deleted' || canPreviewDeletedInDiff)
          }
          onCopyPath={() => void handleCopyPath(menuPin)}
          onExpand={() => handleNodeAction(menuPin.id, 'expand')}
          onCollapse={() => handleNodeAction(menuPin.id, 'collapse')}
          onSelectChildren={() => handleSelectPinChildren(menuPin.id)}
          onToggleConnected={() => handleToggleConnectedSymbols(pinMenuConnectedSummary)}
          onFocus={() => handleFocusPin(menuPin.id)}
          onRefocus={() => handleRefocus('file', menuPin.id)}
          onExitFocus={exitFocus}
          onOpenPreview={() => void handleOpenPreview(menuPin)}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {symbolMenu && symbolMenuEntry && symbolMenuConnectedSummary ? (
        <SymbolContextMenu
          symbol={symbolMenuEntry.symbol}
          nodeState={symbolStateOf(effectiveUiState, symbolMenuEntry.symbol.id)}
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
          onPreview={() => void handleOpenPreview(symbolMenuEntry.pin, symbolMenuEntry.symbol)}
          onClose={() => setSymbolMenu(null)}
        />
      ) : null}
    </div>
  );
}
