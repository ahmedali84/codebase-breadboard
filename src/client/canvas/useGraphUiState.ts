import React from 'react';
import {
  emptyGraphUiState,
  normalizeGraphUiState,
  type BreadboardGraphUiState,
} from '../../shared/types.js';
import type { BreadboardRpcClient } from '../rpc.js';

export interface GraphUiStateOptions {
  readonly rpc: BreadboardRpcClient;
  readonly workspacePath: string | undefined;
  readonly graphId: string | null;
  readonly onError?: (message: string) => void;
}

export interface GraphUiStateController {
  readonly state: BreadboardGraphUiState;
  readonly loaded: boolean;
  /**
   * Apply one local mutation and persist the resulting full state.
   *
   * Saving immediately (rather than on a debounce) keeps a reload from losing
   * the last drag or expand; the queue serializes writes so a slow request can
   * never land out of order.
   */
  readonly update: (updater: (previous: BreadboardGraphUiState) => BreadboardGraphUiState) => void;
  /**
   * Apply a local state reconciliation (e.g. when the Host already persisted an
   * agent-triggered lens switch to `ui-state.json`) without re-saving.
   */
  readonly adoptLocal: (updater: (previous: BreadboardGraphUiState) => BreadboardGraphUiState) => void;
}

type UiStateUpdater = (previous: BreadboardGraphUiState) => BreadboardGraphUiState;

function failureMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Load and persist per-graph canvas state.
 *
 * The hook is keyed by workspace + graph id. Mutations made while the initial
 * GET is still in flight are queued as pure updaters and replayed on the loaded
 * state, so a fast expand/drag neither waits for nor overwrites the saved
 * layout. After the load settles, the stored state is adopted once and never
 * re-applied, so a graph refresh cannot snap the canvas back.
 */
export function useGraphUiState({
  rpc,
  workspacePath,
  graphId,
  onError,
}: GraphUiStateOptions): GraphUiStateController {
  const [state, setState] = React.useState<BreadboardGraphUiState>(emptyGraphUiState);
  const [loaded, setLoaded] = React.useState(false);

  const stateRef = React.useRef(state);
  const loadedRef = React.useRef(false);
  const pendingUpdatersRef = React.useRef<UiStateUpdater[]>([]);
  const loadTokenRef = React.useRef(0);
  const saveChainRef = React.useRef<Promise<void>>(Promise.resolve());
  const onErrorRef = React.useRef(onError);
  onErrorRef.current = onError;

  const persist = React.useCallback(
    (next: BreadboardGraphUiState, saveWorkspace: string, saveGraph: string) => {
      saveChainRef.current = saveChainRef.current.then(async () => {
        try {
          await rpc.saveUiState(saveWorkspace, saveGraph, next);
        } catch (error) {
          onErrorRef.current?.(`Could not save canvas layout: ${failureMessage(error)}`);
        }
      });
    },
    [rpc],
  );

  React.useEffect(() => {
    const token = loadTokenRef.current + 1;
    loadTokenRef.current = token;
    loadedRef.current = false;
    pendingUpdatersRef.current = [];
    setLoaded(false);

    const empty = emptyGraphUiState();
    stateRef.current = empty;
    setState(empty);

    if (!workspacePath || !graphId) return undefined;

    const controller = new AbortController();
    void rpc
      .getUiState(workspacePath, graphId, controller.signal)
      .then((response) => {
        if (controller.signal.aborted || loadTokenRef.current !== token) return;
        loadedRef.current = true;
        setLoaded(true);

        const pending = pendingUpdatersRef.current;
        pendingUpdatersRef.current = [];
        let next = normalizeGraphUiState(response.state);
        for (const updater of pending) next = updater(next);
        stateRef.current = next;
        setState(next);
        if (pending.length > 0) persist(next, workspacePath, graphId);
      })
      .catch((error) => {
        if (controller.signal.aborted || loadTokenRef.current !== token) return;
        // Keep the locally applied mutations and let the next update persist a
        // full state; do not overwrite the stored layout on an unreadable GET.
        loadedRef.current = true;
        pendingUpdatersRef.current = [];
        setLoaded(true);
        onErrorRef.current?.(`Could not load saved canvas layout: ${failureMessage(error)}`);
      });

    return () => controller.abort();
  }, [graphId, persist, rpc, workspacePath]);

  const update = React.useCallback(
    (updater: UiStateUpdater) => {
      const next = updater(stateRef.current);
      if (next === stateRef.current) return;

      stateRef.current = next;
      setState(next);

      if (!loadedRef.current) {
        pendingUpdatersRef.current.push(updater);
        return;
      }
      if (!workspacePath || !graphId) return;
      persist(next, workspacePath, graphId);
    },
    [graphId, persist, workspacePath],
  );

  const adoptLocal = React.useCallback((updater: UiStateUpdater) => {
    const next = updater(stateRef.current);
    if (next === stateRef.current) return;
    stateRef.current = next;
    setState(next);
  }, []);

  return { state, loaded, update, adoptLocal };
}
