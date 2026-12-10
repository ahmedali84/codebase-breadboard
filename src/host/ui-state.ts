import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import {
  BREADBOARD_UI_STATE_VERSION,
  emptyGraphUiState,
  isDefaultLensPreference,
  normalizeLensPreference,
  type BreadboardGraphUiState,
  type BreadboardLensPreference,
} from '../shared/types.js';

/**
 * Per-graph canvas state, stored beside the CBM cache.
 *
 * The envelope keeps one entry per graph id so Phase 5's multiple graphs can
 * share a workspace file. Reads are deliberately forgiving: a corrupt or
 * future-version file falls back to an empty state rather than blocking the
 * canvas.
 */
interface UiStateEnvelope {
  readonly version: number;
  readonly graphs: Readonly<Record<string, unknown>>;
}

/** Defensive caps; a corrupt or hostile file cannot allocate unbounded state. */
const MAX_RAILS = 2000;
const MAX_PINS_PER_RAIL = 20000;
const MAX_NODE_STATES = 20000;
const MAX_FOLDED_SECTIONS_PER_RAIL = 5000;
const MAX_ID_LENGTH = 4096;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_RAIL_COLUMNS = 3;
const SUPPORTED_VERSIONS = new Set([1, 2, BREADBOARD_UI_STATE_VERSION]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSafeKey(key: string): boolean {
  return key !== '__proto__' && key !== 'constructor' && key !== 'prototype';
}

function sanitizeId(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ID_LENGTH) return null;
  return value;
}

function sanitizeIdList(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const id = sanitizeId(entry);
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= limit) break;
  }
  return ids;
}

function sanitizePinOrder(value: unknown): Record<string, readonly string[]> {
  if (!isRecord(value)) return {};
  const order: Record<string, readonly string[]> = {};
  let count = 0;
  for (const [railId, list] of Object.entries(value)) {
    if (count >= MAX_RAILS) break;
    if (!isSafeKey(railId) || sanitizeId(railId) === null) continue;
    const ids = sanitizeIdList(list, MAX_PINS_PER_RAIL);
    if (ids.length === 0) continue;
    order[railId] = ids;
    count += 1;
  }
  return order;
}

function sanitizeNodeStates(value: unknown): Record<string, 'expanded'> {
  if (!isRecord(value)) return {};
  const states: Record<string, 'expanded'> = {};
  let count = 0;
  for (const [pinId, state] of Object.entries(value)) {
    if (count >= MAX_NODE_STATES) break;
    if (state !== 'expanded') continue;
    if (!isSafeKey(pinId) || sanitizeId(pinId) === null) continue;
    states[pinId] = 'expanded';
    count += 1;
  }
  return states;
}

function sanitizeRailColumns(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  const columns: Record<string, number> = {};
  let count = 0;
  for (const [railId, raw] of Object.entries(value)) {
    if (count >= MAX_RAILS) break;
    if (!isSafeKey(railId) || sanitizeId(railId) === null) continue;
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const rounded = Math.round(raw);
    if (rounded <= 1) continue;
    columns[railId] = Math.min(MAX_RAIL_COLUMNS, rounded);
    count += 1;
  }
  return columns;
}

function sanitizeFoldedSections(value: unknown): Record<string, readonly string[]> {
  if (!isRecord(value)) return {};
  const folded: Record<string, readonly string[]> = {};
  let count = 0;
  for (const [railId, list] of Object.entries(value)) {
    if (count >= MAX_RAILS) break;
    if (!isSafeKey(railId) || sanitizeId(railId) === null) continue;
    const ids = sanitizeIdList(list, MAX_FOLDED_SECTIONS_PER_RAIL);
    if (ids.length === 0) continue;
    folded[railId] = ids;
    count += 1;
  }
  return folded;
}

function sanitizeLensPreference(value: unknown): BreadboardLensPreference | undefined {
  if (!isRecord(value)) return undefined;
  const normalized = normalizeLensPreference(value as Partial<BreadboardLensPreference>);
  return isDefaultLensPreference(normalized) ? undefined : normalized;
}

/** Normalize arbitrary JSON into the exact on-disk graph state shape. */
export function sanitizeGraphUiState(value: unknown): BreadboardGraphUiState {
  if (!isRecord(value)) return emptyGraphUiState();
  const base: BreadboardGraphUiState = {
    railOrder: sanitizeIdList(value.railOrder, MAX_RAILS),
    pinOrder: sanitizePinOrder(value.pinOrder),
    nodeStates: sanitizeNodeStates(value.nodeStates),
    symbolStates: sanitizeNodeStates(value.symbolStates),
    railColumns: sanitizeRailColumns(value.railColumns),
    hiddenRails: sanitizeIdList(value.hiddenRails, MAX_RAILS),
    foldedSections: sanitizeFoldedSections(value.foldedSections),
  };
  const lens = sanitizeLensPreference(value.lens);
  return lens ? { ...base, lens } : base;
}

function readEnvelope(uiStatePath: string): UiStateEnvelope {
  if (!existsSync(uiStatePath)) {
    return { version: BREADBOARD_UI_STATE_VERSION, graphs: {} };
  }
  try {
    if (statSync(uiStatePath).size > MAX_FILE_BYTES) {
      return { version: BREADBOARD_UI_STATE_VERSION, graphs: {} };
    }
    const parsed = JSON.parse(readFileSync(uiStatePath, 'utf-8')) as unknown;
    if (
      !isRecord(parsed) ||
      typeof parsed.version !== 'number' ||
      !SUPPORTED_VERSIONS.has(parsed.version) ||
      !isRecord(parsed.graphs)
    ) {
      return { version: BREADBOARD_UI_STATE_VERSION, graphs: {} };
    }
    return { version: BREADBOARD_UI_STATE_VERSION, graphs: parsed.graphs };
  } catch {
    return { version: BREADBOARD_UI_STATE_VERSION, graphs: {} };
  }
}

/** Read one graph's state; missing, corrupt or future-version data is empty. */
export function readGraphUiState(uiStatePath: string, graphId: string): BreadboardGraphUiState {
  const envelope = readEnvelope(uiStatePath);
  return sanitizeGraphUiState(envelope.graphs[graphId]);
}

/**
 * Persist one graph's state and return the normalized value written.
 *
 * The whole envelope is rewritten atomically (temp file + rename) so a crash or
 * concurrent refresh cannot leave a half-written JSON file.
 */
export function writeGraphUiState(
  uiStatePath: string,
  graphId: string,
  value: unknown,
): BreadboardGraphUiState {
  const envelope = readEnvelope(uiStatePath);
  const state = sanitizeGraphUiState(value);
  const graphs = { ...envelope.graphs, [graphId]: state };
  const next: UiStateEnvelope = { version: BREADBOARD_UI_STATE_VERSION, graphs };

  mkdirSync(dirname(uiStatePath), { recursive: true });
  const tempPath = `${uiStatePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tempPath, JSON.stringify(next, null, 2), 'utf-8');
    renameSync(tempPath, uiStatePath);
  } catch (error) {
    try {
      unlinkSync(tempPath);
    } catch {
      // Temporary file may not exist; the original write error is authoritative.
    }
    throw error;
  }
  return state;
}
