import { statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import type {
  BreadboardCommunity,
  BreadboardConfidence,
  BreadboardEdge,
  BreadboardPin,
  BreadboardRail,
  BreadboardSection,
  BreadboardSymbol,
  BreadboardSymbolEdge,
  ProjectedGraph,
} from '../shared/types.js';
import { detectCommunities } from './louvain.js';
import { openReadOnlySqlite } from './sqlite.js';

export interface CbmNodeRow {
  readonly id: number;
  readonly label: string;
  readonly name: string;
  readonly qualified_name: string;
  readonly file_path?: string | null;
  readonly start_line?: number | null;
  readonly end_line?: number | null;
  readonly properties?: string | null;
}

export interface CbmEdgeRow {
  readonly id: number;
  readonly source_id: number;
  readonly target_id: number;
  readonly type: string;
  readonly properties?: string | null;
}

export interface CbmRawGraph {
  readonly nodes: readonly CbmNodeRow[];
  readonly edges: readonly CbmEdgeRow[];
  readonly builtAtCommit?: string | null;
}

export interface CbmFileHash {
  readonly sha256: string;
  readonly size: number;
}

export interface CbmProjectedSnapshot {
  readonly graph: ProjectedGraph;
  readonly fileHashes: ReadonlyMap<string, CbmFileHash>;
}

export interface ProjectCbmOptions {
  /** Louvain modularity resolution (default 1.0). */
  readonly resolution?: number;
}

export const COMMUNITY_PALETTE = [
  '#4E79A7',
  '#F28E2B',
  '#E15759',
  '#76B7B2',
  '#59A14F',
  '#EDC948',
  '#B07AA1',
  '#FF9DA7',
  '#9C755F',
  '#5B8FF9',
  '#36CFC9',
  '#9254DE',
] as const;

const UNCLUSTERED_COLOR = '#94A3B8';

/**
 * CBM node labels that represent expandable code declarations.
 *
 * `Variable` is excluded by default to keep expanded files uncluttered;
 * structural container labels (`File`, `Module`, `Folder`, `Project`, `Branch`,
 * `Section`, `Process`, `EnvVar`) stay out of the expanded symbol list.
 */
export const DECLARATION_NODE_LABELS: ReadonlySet<string> = new Set([
  'Function',
  'Method',
  'Class',
  'Interface',
  'Type',
  'Enum',
  'Struct',
  'Trait',
  'Macro',
  'Constructor',
  'Record',
  'Protocol',
]);

/**
 * CBM edge types that represent symbol-to-symbol code dependencies.
 *
 * Structural edges (`DEFINES`, `DEFINES_METHOD`, `CONTAINS_*`, `IMPORTS`),
 * git history (`FILE_CHANGES_WITH`), doc mentions (`MENTIONS`, `REFERENCES_FILE`),
 * and heuristic similarity (`SIMILAR_TO`, `SEMANTICALLY_RELATED`) stay out of
 * symbol wires.
 */
export const SYMBOL_DEPENDENCY_RELATIONS: ReadonlySet<string> = new Set([
  'CALLS',
  'CALL_REFERENCE',
  'ASYNC_CALLS',
  'HTTP_CALLS',
  'USAGE',
  'USES',
  'REFERENCES',
  'INHERITS',
  'IMPLEMENTS',
  'EXTENDS',
  'OVERRIDES',
  'INSTANTIATES',
  'DECORATES',
]);

/**
 * CBM edge types aggregated into file-to-file breadboard wires.
 *
 * Includes `IMPORTS` (often anchored on `Module`/`File` nodes) plus every
 * symbol dependency edge between distinct code files.
 */
export const FILE_DEPENDENCY_RELATIONS: ReadonlySet<string> = new Set([
  'IMPORTS',
  ...SYMBOL_DEPENDENCY_RELATIONS,
]);

/** Non-code file extensions excluded from the Standard Map graph. */
const NON_CODE_EXTENSIONS: ReadonlySet<string> = new Set([
  // Docs & prose
  '.md',
  '.mdx',
  '.markdown',
  '.mkd',
  '.rst',
  '.txt',
  '.adoc',
  '.asciidoc',
  '.org',
  '.rtf',
  '.pdf',
  // Data, configs & lockfiles
  '.json',
  '.jsonc',
  '.json5',
  '.jsonl',
  '.ndjson',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.cfg',
  '.conf',
  '.env',
  '.properties',
  '.xml',
  '.plist',
  '.csv',
  '.tsv',
  '.lock',
  '.sum',
  '.snap',
  '.map',
  '.log',
  // Binary / media assets
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.bmp',
  '.tiff',
  '.mp3',
  '.mp4',
  '.wav',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.otf',
]);

const EXTENSIONLESS_CODE_FILES: ReadonlySet<string> = new Set([
  'makefile',
  'gnumakefile',
  'dockerfile',
  'containerfile',
  'rakefile',
  'justfile',
  'vagrantfile',
  'procfile',
  'jenkinsfile',
  'gemfile',
  'podfile',
  'fastfile',
  'brewfile',
  'build',
  'workspace',
]);

/** Confidence threshold separating solid (`EXTRACTED`) from dashed (`INFERRED`) wires. */
const EXTRACTED_CONFIDENCE_THRESHOLD = 0.8;

export function normalizePosixPath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '');
}

/**
 * Whether a normalized workspace-relative file path belongs on the Standard
 * (code-only) Map graph.
 *
 * Non-code docs, data, config, lockfiles, hidden dotfiles, and extensionless
 * prose files (`README`, `LICENSE`, ...) are excluded unless CBM parsed real
 * code declarations inside them.
 */
export function isCodeFilePath(filePath: string): boolean {
  const normalized = normalizePosixPath(filePath);
  if (!normalized) return false;
  const slash = normalized.lastIndexOf('/');
  const base = (slash >= 0 ? normalized.slice(slash + 1) : normalized).toLowerCase();
  if (!base) return false;

  // Dotfiles (`.gitignore`, `.env`, `.editorconfig`, ...) are config, not source code.
  if (base.startsWith('.')) return false;

  const dot = base.lastIndexOf('.');
  if (dot <= 0) {
    return EXTENSIONLESS_CODE_FILES.has(base);
  }

  const ext = base.slice(dot);
  return !NON_CODE_EXTENSIONS.has(ext);
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw || raw === '{}') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function inferEdgeConfidence(edgeType: string, props: Record<string, unknown>): BreadboardConfidence {
  const confidence = props.confidence;
  if (typeof confidence === 'number' && Number.isFinite(confidence)) {
    return confidence >= EXTRACTED_CONFIDENCE_THRESHOLD ? 'EXTRACTED' : 'INFERRED';
  }
  if (typeof confidence === 'string') {
    const upper = confidence.trim().toUpperCase();
    if (upper === 'EXTRACTED' || upper === 'INFERRED') return upper;
  }

  const strategy = typeof props.strategy === 'string' ? props.strategy.toLowerCase() : '';
  if (
    edgeType === 'CALL_REFERENCE' ||
    strategy.includes('heuristic') ||
    strategy.includes('fuzzy') ||
    strategy.includes('fallback')
  ) {
    return 'INFERRED';
  }

  return 'EXTRACTED';
}

/**
 * Whether a CBM `file_path` resolves to an existing regular file inside the
 * workspace. Drops external stubs, stale deleted files, directories, and
 * path-traversal escapes.
 */
function isWorkspaceFile(workspacePath: string, filePath: string): boolean {
  if (!filePath) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(filePath)) return false;
  if (filePath.startsWith('../') || filePath === '..') return false;
  try {
    const absolute = resolve(workspacePath, filePath);
    const inside = relative(workspacePath, absolute);
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) return false;
    return statSync(absolute).isFile();
  } catch {
    return false;
  }
}

function filterGraphToWorkspace(raw: CbmRawGraph, workspacePath: string): CbmRawGraph {
  const fileCache = new Map<string, boolean>();
  const keptNodes: CbmNodeRow[] = [];
  const keptIds = new Set<number>();

  for (const node of raw.nodes) {
    if (!node || typeof node.id !== 'number') continue;
    const filePath = normalizePosixPath(node.file_path ?? '');
    if (!filePath) continue;
    let exists = fileCache.get(filePath);
    if (exists === undefined) {
      exists = isWorkspaceFile(workspacePath, filePath);
      fileCache.set(filePath, exists);
    }
    if (!exists) continue;
    keptNodes.push(node);
    keptIds.add(node.id);
  }

  const keptEdges = raw.edges.filter(
    (edge) =>
      edge &&
      typeof edge.source_id === 'number' &&
      typeof edge.target_id === 'number' &&
      keptIds.has(edge.source_id) &&
      keptIds.has(edge.target_id),
  );

  return {
    nodes: keptNodes,
    edges: keptEdges,
    builtAtCommit: raw.builtAtCommit,
  };
}

export function splitPathForBreadboard(filePath: string): {
  railId: string;
  sectionId: string;
  fileName: string;
} {
  const parts = filePath.split('/').filter(Boolean);
  if (parts.length <= 1) {
    return {
      railId: '(root)',
      sectionId: '(root)',
      fileName: parts[0] ?? filePath,
    };
  }
  const railId = parts[0]!;
  const fileName = parts[parts.length - 1]!;
  const middle = parts.slice(1, -1);
  const sectionId = middle.length === 0 ? '(root)' : middle.join('/');
  return { railId, sectionId, fileName };
}

export function compareStableNames(a: string, b: string): number {
  if (a === '(root)' && b !== '(root)') return -1;
  if (b === '(root)' && a !== '(root)') return 1;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export function communityColor(communityId: number | null): string {
  if (communityId === null || communityId < 0) return UNCLUSTERED_COLOR;
  return COMMUNITY_PALETTE[communityId % COMMUNITY_PALETTE.length] ?? UNCLUSTERED_COLOR;
}

function deriveCommunityLabels(
  communityFiles: ReadonlyMap<number, readonly string[]>,
): Map<number, string> {
  const candidates = new Map<number, string>();
  const labelCounts = new Map<string, number>();

  for (const [cid, files] of communityFiles.entries()) {
    const dirCounts = new Map<string, number>();
    for (const filePath of files) {
      const slash = filePath.lastIndexOf('/');
      const dir = slash >= 0 ? filePath.slice(0, slash) : '(root)';
      dirCounts.set(dir, (dirCounts.get(dir) ?? 0) + 1);
    }
    let bestDir: string | null = null;
    let bestCount = 0;
    for (const [dir, count] of dirCounts.entries()) {
      if (count > bestCount || (count === bestCount && bestDir !== null && dir.localeCompare(bestDir) < 0)) {
        bestDir = dir;
        bestCount = count;
      }
    }
    if (bestDir && bestCount / files.length >= 0.6) {
      candidates.set(cid, bestDir);
      labelCounts.set(bestDir, (labelCounts.get(bestDir) ?? 0) + 1);
    }
  }

  const seenLabel = new Map<string, number>();
  const labels = new Map<number, string>();
  const sortedIds = [...communityFiles.keys()].sort((a, b) => a - b);

  for (const cid of sortedIds) {
    const base = candidates.get(cid);
    if (!base) {
      labels.set(cid, `Community ${cid}`);
      continue;
    }
    const total = labelCounts.get(base) ?? 0;
    if (total <= 1) {
      labels.set(cid, base);
    } else {
      const idx = (seenLabel.get(base) ?? 0) + 1;
      seenLabel.set(base, idx);
      labels.set(cid, `${base} #${idx}`);
    }
  }

  return labels;
}

function compareSymbols(a: BreadboardSymbol, b: BreadboardSymbol): number {
  return compareStableNames(a.label, b.label) || a.id.localeCompare(b.id);
}

/**
 * Project one file's declarations into Breadboard's 2-level symbol list
 * (`top-level symbol -> direct member`).
 *
 * `DEFINES_METHOD` attaches methods beneath their owning type in the same file.
 * Deeper nested types (e.g. `Outer.Inner`) stay at level 1 with a flattened
 * container label — matching how subdirectories flatten into `/a/b` sections —
 * with their own methods indented underneath.
 *
 * Owner symbols aggregate external edges across themselves and their members
 * (dropping intra-owner calls, just as files drop intra-file edges). Marker
 * sizes normalize separately within level-1 symbols and level-2 members so
 * aggregated class totals do not squash individual method markers.
 */
function buildFileSymbols(
  declarations: ReadonlyArray<{ readonly id: string; readonly node: CbmNodeRow }>,
  methodOwnerBySymbolId: ReadonlyMap<string, string>,
  symbolInDegree: ReadonlyMap<string, number>,
  symbolOutDegree: ReadonlyMap<string, number>,
  symbolIncoming: ReadonlyMap<string, readonly string[]>,
  symbolOutgoing: ReadonlyMap<string, readonly string[]>,
  communityId: number | null,
): BreadboardSymbol[] {
  if (declarations.length === 0) return [];

  const declById = new Map<string, { readonly id: string; readonly node: CbmNodeRow }>();
  for (const entry of declarations) declById.set(entry.id, entry);

  // Only declarations that do not themselves own members become level-2 children.
  // This enforces a single extra level and makes ownership cycles impossible.
  const ownersWithMembers = new Set<string>();
  for (const { id } of declarations) {
    const ownerId = methodOwnerBySymbolId.get(id);
    if (ownerId && ownerId !== id && declById.has(ownerId)) {
      ownersWithMembers.add(ownerId);
    }
  }

  const memberOwner = new Map<string, string>();
  const memberIdsByOwner = new Map<string, string[]>();
  const topLevelDecls: Array<{ readonly id: string; readonly node: CbmNodeRow }> = [];
  for (const entry of declarations) {
    const ownerId = methodOwnerBySymbolId.get(entry.id);
    if (
      ownerId &&
      ownerId !== entry.id &&
      declById.has(ownerId) &&
      !ownersWithMembers.has(entry.id)
    ) {
      memberOwner.set(entry.id, ownerId);
      let list = memberIdsByOwner.get(ownerId);
      if (!list) {
        list = [];
        memberIdsByOwner.set(ownerId, list);
      }
      list.push(entry.id);
    } else {
      topLevelDecls.push(entry);
    }
  }

  // Index unambiguous qualified names among top-level declarations so nested
  // classes (e.g. `mod.Outer.Inner`) inherit a flattened `Outer.Inner` label.
  const topLevelByQName = new Map<string, { readonly id: string; readonly node: CbmNodeRow } | null>();
  for (const entry of topLevelDecls) {
    const qname = (entry.node.qualified_name ?? '').trim();
    if (!qname) continue;
    topLevelByQName.set(qname, topLevelByQName.has(qname) ? null : entry);
  }

  const topLevelLabelById = new Map<string, string>();
  for (const entry of topLevelDecls) {
    const baseName = (entry.node.name || entry.id).trim();
    const qname = (entry.node.qualified_name ?? '').trim();
    const ancestors: string[] = [];
    const visited = new Set<string>([entry.id]);

    let cursor = qname;
    while (cursor) {
      const dot = cursor.lastIndexOf('.');
      if (dot <= 0) break;
      cursor = cursor.slice(0, dot);
      const ancestor = topLevelByQName.get(cursor);
      if (!ancestor || visited.has(ancestor.id)) continue;
      visited.add(ancestor.id);
      const ancestorName = (ancestor.node.name || ancestor.id).trim();
      if (ancestorName) ancestors.unshift(ancestorName);
    }

    const prefix = ancestors.join('.');
    const label =
      prefix && !baseName.startsWith(`${prefix}.`) ? `${prefix}.${baseName}` : baseName;
    topLevelLabelById.set(entry.id, label);
  }

  // Compute external degrees for top-level symbols (owners aggregate their
  // members' external edges and drop intra-owner calls).
  const topLevelDegrees = new Map<string, { readonly inDegree: number; readonly outDegree: number }>();
  let maxTopLevelDegree = 0;
  for (const entry of topLevelDecls) {
    const memberIds = memberIdsByOwner.get(entry.id);
    let inDegree: number;
    let outDegree: number;
    if (memberIds && memberIds.length > 0) {
      const scope = new Set<string>([entry.id, ...memberIds]);
      inDegree = 0;
      outDegree = 0;
      for (const scopedId of scope) {
        const incoming = symbolIncoming.get(scopedId);
        if (incoming) {
          for (const source of incoming) {
            if (!scope.has(source)) inDegree += 1;
          }
        }
        const outgoing = symbolOutgoing.get(scopedId);
        if (outgoing) {
          for (const target of outgoing) {
            if (!scope.has(target)) outDegree += 1;
          }
        }
      }
    } else {
      inDegree = symbolInDegree.get(entry.id) ?? 0;
      outDegree = symbolOutDegree.get(entry.id) ?? 0;
    }
    topLevelDegrees.set(entry.id, { inDegree, outDegree });
    maxTopLevelDegree = Math.max(maxTopLevelDegree, inDegree + outDegree);
  }

  let maxMemberDegree = 0;
  for (const memberId of memberOwner.keys()) {
    const degree = (symbolInDegree.get(memberId) ?? 0) + (symbolOutDegree.get(memberId) ?? 0);
    maxMemberDegree = Math.max(maxMemberDegree, degree);
  }

  const toSymbol = (
    entry: { readonly id: string; readonly node: CbmNodeRow },
    label: string,
    inDegree: number,
    outDegree: number,
    maxTierDegree: number,
    options: { readonly memberCount?: number; readonly parentId?: string; readonly parentLabel?: string } = {},
  ): BreadboardSymbol => {
    const startLine =
      typeof entry.node.start_line === 'number' &&
      Number.isInteger(entry.node.start_line) &&
      entry.node.start_line > 0
        ? entry.node.start_line
        : null;
    const rawEndLine =
      typeof entry.node.end_line === 'number' &&
      Number.isInteger(entry.node.end_line) &&
      entry.node.end_line > 0
        ? entry.node.end_line
        : null;
    const endLine = startLine !== null ? Math.max(startLine, rawEndLine ?? startLine) : null;
    const base: BreadboardSymbol = {
      id: entry.id,
      label,
      kind: entry.node.label.trim().toLowerCase(),
      sourceLocation: startLine !== null ? `L${startLine}` : null,
      ...(startLine !== null && endLine !== null ? { startLine, endLine } : {}),
      community: communityId,
      inDegree,
      outDegree,
      normalizedSize: maxTierDegree > 0 ? (inDegree + outDegree) / maxTierDegree : 0,
    };
    if (options.memberCount && options.memberCount > 0) {
      return { ...base, memberCount: options.memberCount };
    }
    if (options.parentId && options.parentLabel) {
      return { ...base, parentId: options.parentId, parentLabel: options.parentLabel };
    }
    return base;
  };

  const membersByOwner = new Map<string, BreadboardSymbol[]>();
  for (const [memberId, ownerId] of memberOwner.entries()) {
    const entry = declById.get(memberId);
    const parentLabel = topLevelLabelById.get(ownerId);
    if (!entry || !parentLabel) continue;
    const label = (entry.node.name || entry.id).trim();
    const inDegree = symbolInDegree.get(entry.id) ?? 0;
    const outDegree = symbolOutDegree.get(entry.id) ?? 0;
    const member = toSymbol(entry, label, inDegree, outDegree, maxMemberDegree, {
      parentId: ownerId,
      parentLabel,
    });
    let list = membersByOwner.get(ownerId);
    if (!list) {
      list = [];
      membersByOwner.set(ownerId, list);
    }
    list.push(member);
  }

  const topLevelSymbols = topLevelDecls
    .map((entry) => {
      const degrees = topLevelDegrees.get(entry.id) ?? { inDegree: 0, outDegree: 0 };
      const memberCount = membersByOwner.get(entry.id)?.length;
      return toSymbol(
        entry,
        topLevelLabelById.get(entry.id) ?? (entry.node.name || entry.id).trim(),
        degrees.inDegree,
        degrees.outDegree,
        maxTopLevelDegree,
        { memberCount },
      );
    })
    .sort(compareSymbols);

  const ordered: BreadboardSymbol[] = [];
  for (const parent of topLevelSymbols) {
    ordered.push(parent);
    const children = membersByOwner.get(parent.id);
    if (children) {
      children.sort(compareSymbols);
      ordered.push(...children);
    }
  }
  return ordered;
}

interface CbmFileHashRow {
  readonly rel_path?: string | null;
  readonly sha256?: string | null;
  readonly size?: number | null;
}

/**
 * Load a workspace's CBM SQLite database and return both Breadboard's canonical
 * `ProjectedGraph` and CBM's recorded per-file content hashes (used to detect
 * working-tree drift without scanning untouched files).
 */
export async function loadCbmSnapshot(
  dbPath: string,
  projectName: string,
  builtAtFallback: string,
  workspacePath: string,
  commitFallback: string | null = null,
  options: ProjectCbmOptions = {},
): Promise<CbmProjectedSnapshot> {
  const db = await openReadOnlySqlite(dbPath);
  try {
    const allNodes = db.queryAll<CbmNodeRow>(
      `SELECT id, label, name, qualified_name, file_path, start_line, end_line, properties
       FROM nodes
       WHERE project = ?`,
      projectName,
    );

    const allEdges = db.queryAll<CbmEdgeRow>(
      `SELECT id, source_id, target_id, type, properties
       FROM edges
       WHERE project = ?`,
      projectName,
    );

    const fileHashes = new Map<string, CbmFileHash>();
    try {
      const hashRows = db.queryAll<CbmFileHashRow>(
        `SELECT rel_path, sha256, size
         FROM file_hashes
         WHERE project = ?`,
        projectName,
      );
      for (const row of hashRows) {
        const relPath = normalizePosixPath(row.rel_path ?? '');
        const sha256 = typeof row.sha256 === 'string' ? row.sha256.trim().toLowerCase() : '';
        if (!relPath || !sha256 || relPath.startsWith('.codebase-memory/')) continue;
        const size = typeof row.size === 'number' && Number.isFinite(row.size) ? row.size : -1;
        fileHashes.set(relPath, { sha256, size });
      }
    } catch {
      // Older or minimal test databases may omit the `file_hashes` table.
    }

    let headSha: string | null = null;
    for (const node of allNodes) {
      if (node.label === 'Branch') {
        const props = parseJsonObject(node.properties);
        if (typeof props.head_sha === 'string' && props.head_sha.trim()) {
          headSha = props.head_sha.trim();
          break;
        }
      }
    }

    const filtered = filterGraphToWorkspace(
      {
        nodes: allNodes,
        edges: allEdges,
        builtAtCommit: headSha ?? commitFallback,
      },
      workspacePath,
    );
    return {
      graph: projectCbmGraph(filtered, builtAtFallback, options),
      fileHashes,
    };
  } finally {
    db.close();
  }
}

/**
 * Load a workspace's CBM SQLite database and project it into Breadboard's
 * canonical `ProjectedGraph`.
 */
export async function loadAndProjectCbmGraph(
  dbPath: string,
  projectName: string,
  builtAtFallback: string,
  workspacePath: string,
  commitFallback: string | null = null,
  options: ProjectCbmOptions = {},
): Promise<ProjectedGraph> {
  const snapshot = await loadCbmSnapshot(
    dbPath,
    projectName,
    builtAtFallback,
    workspacePath,
    commitFallback,
    options,
  );
  return snapshot.graph;
}

export function projectCbmGraph(
  raw: CbmRawGraph,
  builtAtFallback: string,
  options: ProjectCbmOptions = {},
): ProjectedGraph {
  const rawNodes = Array.isArray(raw.nodes) ? raw.nodes : [];
  const rawEdges = Array.isArray(raw.edges) ? raw.edges : [];

  // First pass: discover candidate files and which files contain code declarations.
  const filesWithDeclarations = new Set<string>();
  const candidateFiles = new Set<string>();
  for (const node of rawNodes) {
    if (!node || typeof node.id !== 'number') continue;
    const filePath = normalizePosixPath(node.file_path ?? '');
    if (!filePath) continue;
    if (DECLARATION_NODE_LABELS.has(node.label)) {
      filesWithDeclarations.add(filePath);
      candidateFiles.add(filePath);
    } else if (node.label === 'File' || node.label === 'Module') {
      candidateFiles.add(filePath);
    }
  }

  // Standard Map graph covers code files only.
  const codeFiles = new Set<string>();
  for (const filePath of candidateFiles) {
    if (isCodeFilePath(filePath) || filesWithDeclarations.has(filePath)) {
      codeFiles.add(filePath);
    }
  }

  // Map every node belonging to a surviving code file (including File, Module,
  // and Variable) so IMPORTS and cross-file USAGE edges still aggregate onto
  // file-level wires even though only declaration nodes appear as symbols.
  const nodeFile = new Map<number, string>();
  const declarationKeyByNodeId = new Map<number, string>();
  const fileDeclarations = new Map<string, Array<{ id: string; node: CbmNodeRow }>>();
  for (const filePath of codeFiles) {
    fileDeclarations.set(filePath, []);
  }

  const usedDeclarationIds = new Set<string>();
  for (const node of rawNodes) {
    if (!node || typeof node.id !== 'number') continue;
    const filePath = normalizePosixPath(node.file_path ?? '');
    if (!filePath || !codeFiles.has(filePath)) continue;

    nodeFile.set(node.id, filePath);

    if (!DECLARATION_NODE_LABELS.has(node.label)) continue;
    const baseKey = (node.qualified_name || `${filePath}::${node.name || node.id}`).trim();
    const stableId = usedDeclarationIds.has(baseKey) ? `${baseKey}#${node.id}` : baseKey;
    usedDeclarationIds.add(stableId);
    declarationKeyByNodeId.set(node.id, stableId);
    fileDeclarations.get(filePath)!.push({ id: stableId, node });
  }

  // Build declaration-to-declaration symbol edges, same-file DEFINES_METHOD
  // ownership, and file-to-file edges.
  const symbolEdges: BreadboardSymbolEdge[] = [];
  const symbolInDegree = new Map<string, number>();
  const symbolOutDegree = new Map<string, number>();
  const symbolIncoming = new Map<string, string[]>();
  const symbolOutgoing = new Map<string, string[]>();
  const methodOwnerBySymbolId = new Map<string, string>();
  const edgeMap = new Map<
    string,
    { source: string; target: string; weight: number; relations: Record<string, number> }
  >();

  for (let index = 0; index < rawEdges.length; index += 1) {
    const edge = rawEdges[index]!;
    if (!edge || typeof edge.source_id !== 'number' || typeof edge.target_id !== 'number') continue;
    const edgeType = typeof edge.type === 'string' ? edge.type.trim().toUpperCase() : '';
    if (!edgeType) continue;

    if (edgeType === 'DEFINES_METHOD' && edge.source_id !== edge.target_id) {
      const fa = nodeFile.get(edge.source_id);
      const fb = nodeFile.get(edge.target_id);
      if (fa && fa === fb) {
        const ownerId = declarationKeyByNodeId.get(edge.source_id);
        const memberId = declarationKeyByNodeId.get(edge.target_id);
        if (ownerId && memberId && ownerId !== memberId) {
          const existing = methodOwnerBySymbolId.get(memberId);
          if (!existing || ownerId.localeCompare(existing) < 0) {
            methodOwnerBySymbolId.set(memberId, ownerId);
          }
        }
      }
      continue;
    }

    if (!FILE_DEPENDENCY_RELATIONS.has(edgeType)) continue;

    const fa = nodeFile.get(edge.source_id);
    const fb = nodeFile.get(edge.target_id);
    if (!fa || !fb) continue;

    const relation = edgeType.toLowerCase();

    // Symbol-level dependency edge (only between surviving declaration nodes).
    if (SYMBOL_DEPENDENCY_RELATIONS.has(edgeType) && edge.source_id !== edge.target_id) {
      const symA = declarationKeyByNodeId.get(edge.source_id);
      const symB = declarationKeyByNodeId.get(edge.target_id);
      if (symA && symB && symA !== symB) {
        const props = parseJsonObject(edge.properties);
        const confidence = inferEdgeConfidence(edgeType, props);
        symbolEdges.push({
          id: `${symA}->${symB}:${relation}:${edge.id ?? index}`,
          source: symA,
          target: symB,
          relation,
          confidence,
          weight: 1,
        });
        symbolOutDegree.set(symA, (symbolOutDegree.get(symA) ?? 0) + 1);
        symbolInDegree.set(symB, (symbolInDegree.get(symB) ?? 0) + 1);
        let outList = symbolOutgoing.get(symA);
        if (!outList) {
          outList = [];
          symbolOutgoing.set(symA, outList);
        }
        outList.push(symB);
        let inList = symbolIncoming.get(symB);
        if (!inList) {
          inList = [];
          symbolIncoming.set(symB, inList);
        }
        inList.push(symA);
      }
    }

    // Directed file-to-file edge aggregation (cross-file only).
    if (fa === fb) continue;
    const key = `${fa}\0${fb}`;
    let agg = edgeMap.get(key);
    if (!agg) {
      agg = { source: fa, target: fb, weight: 0, relations: {} };
      edgeMap.set(key, agg);
    }
    agg.weight += 1;
    agg.relations[relation] = (agg.relations[relation] ?? 0) + 1;
  }

  symbolEdges.sort(
    (a, b) =>
      a.source.localeCompare(b.source) ||
      a.target.localeCompare(b.target) ||
      a.relation.localeCompare(b.relation) ||
      a.id.localeCompare(b.id),
  );

  const edges: BreadboardEdge[] = [...edgeMap.values()]
    .sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target))
    .map((e) => ({
      id: `${e.source}->${e.target}`,
      source: e.source,
      target: e.target,
      weight: e.weight,
      relations: e.relations,
    }));

  const fileInDegree = new Map<string, number>();
  const fileOutDegree = new Map<string, number>();
  for (const e of edges) {
    fileOutDegree.set(e.source, (fileOutDegree.get(e.source) ?? 0) + 1);
    fileInDegree.set(e.target, (fileInDegree.get(e.target) ?? 0) + 1);
  }

  let maxFileDegree = 0;
  for (const filePath of codeFiles) {
    const deg = (fileInDegree.get(filePath) ?? 0) + (fileOutDegree.get(filePath) ?? 0);
    if (deg > maxFileDegree) maxFileDegree = deg;
  }

  // Deterministic Louvain communities over the file dependency graph.
  const fileCommunity = detectCommunities(
    [...codeFiles],
    edges.map((e) => ({ source: e.source, target: e.target, weight: e.weight })),
    options.resolution ?? 1.0,
  );

  const communityFilePaths = new Map<number, string[]>();
  const communitySymbolCounts = new Map<number, number>();
  const railMap = new Map<string, Map<string, BreadboardPin[]>>();
  let totalSymbols = 0;
  let totalOrphans = 0;

  for (const [filePath, declarations] of fileDeclarations.entries()) {
    const { railId, sectionId, fileName } = splitPathForBreadboard(filePath);
    const communityId = fileCommunity.get(filePath) ?? null;

    if (communityId !== null) {
      let members = communityFilePaths.get(communityId);
      if (!members) {
        members = [];
        communityFilePaths.set(communityId, members);
      }
      members.push(filePath);
      communitySymbolCounts.set(
        communityId,
        (communitySymbolCounts.get(communityId) ?? 0) + declarations.length,
      );
    }

    const symbols = buildFileSymbols(
      declarations,
      methodOwnerBySymbolId,
      symbolInDegree,
      symbolOutDegree,
      symbolIncoming,
      symbolOutgoing,
      communityId,
    );

    totalSymbols += symbols.length;

    const inDeg = fileInDegree.get(filePath) ?? 0;
    const outDeg = fileOutDegree.get(filePath) ?? 0;
    const totalDeg = inDeg + outDeg;
    const isOrphan = totalDeg === 0;
    if (isOrphan) totalOrphans += 1;

    const pin: BreadboardPin = {
      id: filePath,
      filePath,
      fileName,
      railId,
      sectionId,
      community: communityId,
      communityColor: communityColor(communityId),
      symbolCount: symbols.length,
      symbols,
      inDegree: inDeg,
      outDegree: outDeg,
      totalDegree: totalDeg,
      normalizedSize: maxFileDegree > 0 ? totalDeg / maxFileDegree : 0,
      isOrphan,
    };

    let sections = railMap.get(railId);
    if (!sections) {
      sections = new Map<string, BreadboardPin[]>();
      railMap.set(railId, sections);
    }
    let pins = sections.get(sectionId);
    if (!pins) {
      pins = [];
      sections.set(sectionId, pins);
    }
    pins.push(pin);
  }

  const rails: BreadboardRail[] = [...railMap.entries()]
    .sort(([a], [b]) => compareStableNames(a, b))
    .map(([railId, sectionMap]) => {
      const sections: BreadboardSection[] = [...sectionMap.entries()]
        .sort(([a], [b]) => compareStableNames(a, b))
        .map(([sectionId, pins]) => ({
          id: sectionId,
          label: sectionId === '(root)' ? '' : sectionId,
          pins: pins.sort((a, b) => compareStableNames(a.fileName, b.fileName)),
        }));
      let fileCount = 0;
      let symbolCount = 0;
      let orphanCount = 0;
      for (const sec of sections) {
        fileCount += sec.pins.length;
        for (const pin of sec.pins) {
          symbolCount += pin.symbolCount;
          if (pin.isOrphan) orphanCount += 1;
        }
      }
      return {
        id: railId,
        label: railId,
        sections,
        fileCount,
        symbolCount,
        orphanCount,
      };
    });

  const communityLabels = deriveCommunityLabels(communityFilePaths);
  const communities: BreadboardCommunity[] = [...communityFilePaths.keys()]
    .sort((a, b) => a - b)
    .map((id) => ({
      id,
      label: communityLabels.get(id) ?? `Community ${id}`,
      color: communityColor(id),
      fileCount: communityFilePaths.get(id)?.length ?? 0,
      symbolCount: communitySymbolCounts.get(id) ?? 0,
    }));

  const fileCount = codeFiles.size;
  const builtAtCommit =
    typeof raw.builtAtCommit === 'string' && raw.builtAtCommit.trim() ? raw.builtAtCommit.trim() : null;

  return {
    directed: true,
    builtAt: builtAtFallback,
    builtAtCommit,
    rails,
    edges,
    symbolEdges,
    communities,
    stats: {
      totalNodes: fileCount + totalSymbols,
      fileCount,
      symbolCount: totalSymbols,
      edgeCount: edges.length,
      symbolEdgeCount: symbolEdges.length,
      orphanCount: totalOrphans,
      communityCount: communities.length,
      railCount: rails.length,
    },
  };
}
