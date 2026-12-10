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
import { COMMUNITY_PALETTE } from '../shared/lenses.js';
import {
  CUSTOM_SCHEME_ID_RE,
  parseCustomLensId,
  type CustomCommunityDefinition,
  type CustomCommunityScheme,
} from '../shared/types.js';
import { normalizePosixPath } from './projection.js';

export const BREADBOARD_COMMUNITIES_VERSION = 1;

interface CommunitiesEnvelope {
  readonly version: number;
  readonly schemes: readonly CustomCommunityScheme[];
}

export interface CustomCommunityInput {
  readonly key?: string;
  readonly label: string;
  readonly color?: string;
  readonly description?: string;
}

export interface SaveCustomSchemeInput {
  readonly id?: string;
  readonly name: string;
  readonly prompt?: string;
  readonly description?: string;
  readonly communities: readonly CustomCommunityInput[];
  readonly assignments: Readonly<Record<string, string>>;
  readonly fallbackCommunity?: string | null;
}

export interface CustomSchemeGraphSnapshot {
  readonly sourceCommit: string | null;
  readonly sourceIndexedAt: string | null;
  readonly sourceFiles: readonly string[];
}

export interface SaveCustomSchemeResult {
  readonly scheme: CustomCommunityScheme;
  readonly schemes: readonly CustomCommunityScheme[];
  readonly created: boolean;
  readonly countsByCommunity: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly color: string;
    readonly fileCount: number;
  }>;
  readonly unassignedCount: number;
  readonly unknownPaths: readonly string[];
}

const MAX_SCHEMES = 32;
const MAX_COMMUNITIES = 32;
const MAX_ASSIGNMENTS = 20_000;
const MAX_SOURCE_FILES = 20_000;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_NAME_LENGTH = 80;
const MAX_LABEL_LENGTH = 64;
const MAX_DESC_LENGTH = 240;
const MAX_PROMPT_LENGTH = 8_000;
const MAX_PATH_LENGTH = 4096;

const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const HEX_6_RE = /^#[0-9a-fA-F]{6}$/;
const HEX_3_RE = /^#[0-9a-fA-F]{3}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSafeKey(key: string): boolean {
  return key.length > 0 && !RESERVED_KEYS.has(key);
}

/** Turn arbitrary text into a safe slug id matching `CUSTOM_SCHEME_ID_RE`. */
export function slugifySchemeId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (!cleaned || !CUSTOM_SCHEME_ID_RE.test(cleaned) || RESERVED_KEYS.has(cleaned)) {
    return 'custom-scheme';
  }
  return cleaned;
}

/** Normalize an incoming scheme id (accepting either raw `<id>` or `custom:<id>`). */
export function normalizeSchemeIdInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = parseCustomLensId(trimmed);
  const candidate = parsed ?? trimmed;
  if (!CUSTOM_SCHEME_ID_RE.test(candidate) || RESERVED_KEYS.has(candidate)) return null;
  return candidate;
}

export function normalizeHexColor(raw: unknown, paletteIndex: number): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (HEX_6_RE.test(trimmed)) return trimmed.toUpperCase();
    if (HEX_3_RE.test(trimmed)) {
      const r = trimmed[1]!;
      const g = trimmed[2]!;
      const b = trimmed[3]!;
      return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
    }
  }
  return COMMUNITY_PALETTE[paletteIndex % COMMUNITY_PALETTE.length] ?? '#4E79A7';
}

function clampString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

function sanitizeCommunityDef(
  value: unknown,
  index: number,
  usedKeys: Set<string>,
): CustomCommunityDefinition | null {
  if (!isRecord(value)) return null;
  const label = clampString(value.label, MAX_LABEL_LENGTH);
  if (!label) return null;
  const rawKey = clampString(value.key, 64);
  let key = rawKey ? slugifySchemeId(rawKey) : slugifySchemeId(label);
  if (usedKeys.has(key)) {
    let suffix = 2;
    while (usedKeys.has(`${key}-${suffix}`)) suffix += 1;
    key = `${key}-${suffix}`.slice(0, 64);
  }
  usedKeys.add(key);
  const color = normalizeHexColor(value.color, index);
  const description = clampString(value.description, MAX_DESC_LENGTH);
  return {
    key,
    label,
    color,
    ...(description ? { description } : {}),
  };
}

function sanitizeStringList(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string' || item.length === 0 || item.length > MAX_PATH_LENGTH) continue;
    const normalized = normalizePosixPath(item);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
    if (out.length >= limit) break;
  }
  return out.sort((a, b) => a.localeCompare(b));
}

function sanitizeScheme(value: unknown): CustomCommunityScheme | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'string' ? normalizeSchemeIdInput(value.id) : null;
  const name = clampString(value.name, MAX_NAME_LENGTH);
  const prompt = clampString(value.prompt, MAX_PROMPT_LENGTH);
  if (!id || !name || !prompt) return null;

  if (!Array.isArray(value.communities)) return null;
  const usedKeys = new Set<string>();
  const communities: CustomCommunityDefinition[] = [];
  for (const rawComm of value.communities) {
    if (communities.length >= MAX_COMMUNITIES) break;
    const def = sanitizeCommunityDef(rawComm, communities.length, usedKeys);
    if (def) communities.push(def);
  }
  if (communities.length === 0) return null;

  const assignments: Record<string, string> = {};
  if (isRecord(value.assignments)) {
    let count = 0;
    for (const [rawPath, rawKey] of Object.entries(value.assignments)) {
      if (count >= MAX_ASSIGNMENTS) break;
      if (!isSafeKey(rawPath) || rawPath.length > MAX_PATH_LENGTH) continue;
      if (typeof rawKey !== 'string' || !usedKeys.has(rawKey)) continue;
      const filePath = normalizePosixPath(rawPath);
      if (!filePath || !isSafeKey(filePath)) continue;
      assignments[filePath] = rawKey;
      count += 1;
    }
  }

  const rawFallback = typeof value.fallbackCommunity === 'string' ? value.fallbackCommunity.trim() : null;
  const fallbackCommunity = rawFallback && usedKeys.has(rawFallback) ? rawFallback : null;
  const description = clampString(value.description, MAX_DESC_LENGTH);
  const sourceCommit =
    typeof value.sourceCommit === 'string' && value.sourceCommit.trim()
      ? value.sourceCommit.trim().slice(0, 64)
      : null;
  const sourceIndexedAt =
    typeof value.sourceIndexedAt === 'string' && value.sourceIndexedAt.trim()
      ? value.sourceIndexedAt.trim().slice(0, 64)
      : null;
  const sourceFiles = sanitizeStringList(value.sourceFiles, MAX_SOURCE_FILES);
  const createdAt =
    typeof value.createdAt === 'string' && value.createdAt.trim()
      ? value.createdAt.trim()
      : new Date(0).toISOString();
  const updatedAt =
    typeof value.updatedAt === 'string' && value.updatedAt.trim()
      ? value.updatedAt.trim()
      : createdAt;

  return {
    id,
    name,
    prompt,
    ...(description ? { description } : {}),
    communities,
    assignments,
    ...(fallbackCommunity ? { fallbackCommunity } : {}),
    sourceCommit,
    sourceIndexedAt,
    sourceFiles,
    createdAt,
    updatedAt,
  };
}

/** Read all persisted custom community schemes for one workspace. */
export function readCommunitySchemes(communitiesPath: string): CustomCommunityScheme[] {
  if (!existsSync(communitiesPath)) return [];
  try {
    if (statSync(communitiesPath).size > MAX_FILE_BYTES) return [];
    const parsed = JSON.parse(readFileSync(communitiesPath, 'utf-8')) as unknown;
    if (
      !isRecord(parsed) ||
      parsed.version !== BREADBOARD_COMMUNITIES_VERSION ||
      !Array.isArray(parsed.schemes)
    ) {
      return [];
    }
    const seenIds = new Set<string>();
    const schemes: CustomCommunityScheme[] = [];
    for (const raw of parsed.schemes) {
      if (schemes.length >= MAX_SCHEMES) break;
      const scheme = sanitizeScheme(raw);
      if (!scheme || seenIds.has(scheme.id)) continue;
      seenIds.add(scheme.id);
      schemes.push(scheme);
    }
    return schemes;
  } catch {
    return [];
  }
}

function writeCommunitySchemesAtomic(
  communitiesPath: string,
  schemes: readonly CustomCommunityScheme[],
): void {
  const envelope: CommunitiesEnvelope = {
    version: BREADBOARD_COMMUNITIES_VERSION,
    schemes,
  };
  mkdirSync(dirname(communitiesPath), { recursive: true });
  const tempPath = `${communitiesPath}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tempPath, JSON.stringify(envelope, null, 2), 'utf-8');
    renameSync(tempPath, communitiesPath);
  } catch (error) {
    try {
      unlinkSync(tempPath);
    } catch {
      // Original write error is authoritative.
    }
    throw error;
  }
}

/**
 * Validate and persist (create or update in place) one custom community scheme.
 *
 * Unknown file paths not present in `snapshot.sourceFiles` are dropped from
 * `assignments` and reported in `unknownPaths` so the calling agent can spot
 * typos without immediately flagging the saved scheme as stale.
 */
export function saveCustomCommunityScheme(
  communitiesPath: string,
  input: SaveCustomSchemeInput,
  snapshot: CustomSchemeGraphSnapshot,
): SaveCustomSchemeResult {
  const name = clampString(input.name, MAX_NAME_LENGTH);
  if (!name) {
    throw new Error('Community scheme "name" is required.');
  }

  const existingSchemes = readCommunitySchemes(communitiesPath);
  let id: string;
  if (typeof input.id === 'string' && input.id.trim()) {
    const normalizedId = normalizeSchemeIdInput(input.id);
    if (!normalizedId) {
      throw new Error(
        `Invalid scheme id "${input.id}". Use 1-64 characters matching [A-Za-z0-9._-].`,
      );
    }
    id = normalizedId;
  } else {
    id = slugifySchemeId(name);
  }

  const existingIndex = existingSchemes.findIndex((entry) => entry.id === id);
  const existing = existingIndex >= 0 ? existingSchemes[existingIndex]! : null;
  if (!existing && existingSchemes.length >= MAX_SCHEMES) {
    throw new Error(`Maximum of ${MAX_SCHEMES} custom community schemes reached for this workspace.`);
  }

  const prompt = clampString(input.prompt, MAX_PROMPT_LENGTH) || existing?.prompt || '';
  if (!prompt) {
    throw new Error(
      'Community scheme "prompt" is required so the scheme can be refreshed later.',
    );
  }

  if (!Array.isArray(input.communities) || input.communities.length === 0) {
    throw new Error('At least one community definition is required in "communities".');
  }
  if (input.communities.length > MAX_COMMUNITIES) {
    throw new Error(`At most ${MAX_COMMUNITIES} communities are allowed per scheme.`);
  }

  const usedKeys = new Set<string>();
  const keyAliases = new Map<string, string>();
  const communities: CustomCommunityDefinition[] = [];
  for (let i = 0; i < input.communities.length; i += 1) {
    const raw = input.communities[i];
    const def = sanitizeCommunityDef(raw, i, usedKeys);
    if (!def) {
      throw new Error(`Community at index ${i} must have a non-empty "label".`);
    }
    communities.push(def);
    keyAliases.set(def.key, def.key);
    keyAliases.set(def.label.toLowerCase(), def.key);
    if (raw && typeof raw.key === 'string' && raw.key.trim()) {
      keyAliases.set(raw.key.trim().toLowerCase(), def.key);
    }
  }

  const resolveKey = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (usedKeys.has(trimmed)) return trimmed;
    const byAlias = keyAliases.get(trimmed.toLowerCase());
    if (byAlias) return byAlias;
    const slug = slugifySchemeId(trimmed);
    return usedKeys.has(slug) ? slug : null;
  };

  let fallbackCommunity: string | null = null;
  if (typeof input.fallbackCommunity === 'string' && input.fallbackCommunity.trim()) {
    const resolved = resolveKey(input.fallbackCommunity);
    if (!resolved) {
      throw new Error(
        `Unknown fallbackCommunity "${input.fallbackCommunity}". Expected one of: ${[...usedKeys].join(', ')}.`,
      );
    }
    fallbackCommunity = resolved;
  }

  const sourceFiles = sanitizeStringList(snapshot.sourceFiles, MAX_SOURCE_FILES);
  const indexedSet = new Set<string>(sourceFiles);

  const assignments: Record<string, string> = {};
  const unknownPaths: string[] = [];
  const invalidKeys = new Set<string>();

  if (isRecord(input.assignments)) {
    let count = 0;
    for (const [rawPath, rawKey] of Object.entries(input.assignments)) {
      if (count >= MAX_ASSIGNMENTS) break;
      if (!isSafeKey(rawPath) || typeof rawKey !== 'string') continue;
      const filePath = normalizePosixPath(rawPath);
      if (!filePath || !isSafeKey(filePath)) continue;
      const resolvedKey = resolveKey(rawKey);
      if (!resolvedKey) {
        invalidKeys.add(rawKey);
        continue;
      }
      if (indexedSet.size > 0 && !indexedSet.has(filePath)) {
        unknownPaths.push(filePath);
        continue;
      }
      assignments[filePath] = resolvedKey;
      count += 1;
    }
  }

  if (invalidKeys.size > 0) {
    throw new Error(
      `Assignments referenced unknown community key(s): ${[...invalidKeys].join(', ')}. Expected one of: ${[...usedKeys].join(', ')}.`,
    );
  }

  unknownPaths.sort((a, b) => a.localeCompare(b));

  const nowIso = new Date().toISOString();
  const description = clampString(input.description, MAX_DESC_LENGTH);
  const scheme: CustomCommunityScheme = {
    id,
    name,
    prompt,
    ...(description ? { description } : {}),
    communities,
    assignments,
    ...(fallbackCommunity ? { fallbackCommunity } : {}),
    sourceCommit: snapshot.sourceCommit,
    sourceIndexedAt: snapshot.sourceIndexedAt,
    sourceFiles,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  const nextSchemes =
    existingIndex >= 0
      ? existingSchemes.map((entry, idx) => (idx === existingIndex ? scheme : entry))
      : [...existingSchemes, scheme];

  writeCommunitySchemesAtomic(communitiesPath, nextSchemes);

  // Compute per-community file counts over the current indexed graph.
  const counts = new Map<string, number>();
  let unassignedCount = 0;
  const countedFiles = sourceFiles.length > 0 ? sourceFiles : Object.keys(assignments);
  for (const filePath of countedFiles) {
    const key = assignments[filePath] ?? fallbackCommunity;
    if (!key) {
      unassignedCount += 1;
    } else {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  const countsByCommunity = communities.map((def) => ({
    key: def.key,
    label: def.label,
    color: def.color,
    fileCount: counts.get(def.key) ?? 0,
  }));

  return {
    scheme,
    schemes: nextSchemes,
    created: existingIndex < 0,
    countsByCommunity,
    unassignedCount,
    unknownPaths,
  };
}

/** Delete one custom community scheme by id (accepts `<id>` or `custom:<id>`). */
export function deleteCustomCommunityScheme(
  communitiesPath: string,
  rawId: string,
): { readonly deleted: boolean; readonly id: string | null; readonly schemes: CustomCommunityScheme[] } {
  const id = normalizeSchemeIdInput(rawId);
  const existing = readCommunitySchemes(communitiesPath);
  if (!id) return { deleted: false, id: null, schemes: existing };

  const next = existing.filter((entry) => entry.id !== id);
  if (next.length === existing.length) {
    return { deleted: false, id, schemes: existing };
  }
  writeCommunitySchemesAtomic(communitiesPath, next);
  return { deleted: true, id, schemes: next };
}
