import { readFileSync, statSync } from 'node:fs';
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

interface RawGraphNode {
  readonly id: string;
  readonly label?: string;
  readonly source_file?: string;
  readonly source_location?: string;
  readonly file_type?: string;
  readonly community?: number | null;
  readonly community_name?: string;
  readonly kind?: string;
}

interface RawGraphLink {
  readonly source: string;
  readonly target: string;
  readonly relation?: string;
  readonly confidence?: string;
  readonly weight?: number;
}

interface RawGraphJson {
  readonly directed?: boolean;
  readonly built_at_commit?: string | null;
  readonly nodes?: readonly RawGraphNode[];
  readonly links?: readonly RawGraphLink[];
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
 * Declaration-level relations that describe a dependency between symbols.
 *
 * `contains`, `method`, `rationale_for`, and the file import relations are
 * structural rather than call/use dependencies, so they stay out of the
 * symbol-level wire graph.
 */
export const SYMBOL_DEPENDENCY_RELATIONS: ReadonlySet<string> = new Set([
  'calls',
  'uses',
  'references',
  'inherits',
  'indirect_call',
]);

function normalizeConfidence(value: unknown): BreadboardConfidence {
  if (typeof value !== 'string') return 'UNKNOWN';
  const normalized = value.trim().toUpperCase();
  return normalized === 'EXTRACTED' || normalized === 'INFERRED' ? normalized : 'UNKNOWN';
}

export function normalizePosixPath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '');
}

/**
 * Graphify emits Python/JS docstrings and `# NOTE:`-style comments as separate
 * `rationale` nodes linked by `rationale_for`.
 *
 * They annotate code rather than declare it, so the breadboard projection
 * excludes them: keeping them would add phantom symbol rows, inflate symbol
 * counts and pollute per-symbol degrees. The raw Graphify graph is untouched,
 * so a future semantic recipe can still use them.
 */
function isRationaleAnnotation(node: RawGraphNode): boolean {
  return node.file_type === 'rationale';
}

/**
 * Canonical Graphify id for a file's container node.
 *
 * Graphify anchors every file with one non-declaration node whose id is the
 * repo-relative path without its extension, normalized the same way it
 * normalizes symbol ids (for example `src/client/rpc.ts` -> `src_client_rpc`).
 */
function graphifyFileNodeId(sourceFile: string): string {
  const slash = sourceFile.lastIndexOf('/');
  const dot = sourceFile.lastIndexOf('.');
  const stem = dot > slash ? sourceFile.slice(0, dot) : sourceFile;
  return stem
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_]+/gu, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Whether a node is the file's container/anchor node rather than a declaration.
 *
 * The label check is a fallback for paths whose Graphify normalization differs
 * from the local approximation; a declaration cannot normally be spelled like
 * the file name (including its extension), and file nodes are always L1.
 */
function isGraphifyFileNode(node: RawGraphNode, sourceFile: string): boolean {
  if (node.id === graphifyFileNodeId(sourceFile)) return true;
  const base = sourceFile.slice(sourceFile.lastIndexOf('/') + 1);
  return node.label === base && node.source_location === 'L1';
}

/**
 * Whether a Graphify `source_file` is a real file inside the workspace.
 *
 * Graphify emits stub nodes for unresolved imports (`node:fs`, external
 * packages), and a graph can reference files that no longer exist. Neither is a
 * breadboard pin, so the projection drops them instead of inventing rails or
 * root-level rows for them. Config files that really exist (package.json,
 * tsconfig.json) are kept.
 */
function isWorkspaceFile(workspacePath: string, sourceFile: string): boolean {
  if (!sourceFile) return false;
  // Windows drive letters and URL-ish stubs (`node:fs`, `npm:react`) never
  // resolve to a workspace-relative file.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(sourceFile)) return false;
  if (sourceFile.startsWith('../') || sourceFile === '..') return false;
  try {
    const absolute = resolve(workspacePath, sourceFile);
    const inside = relative(workspacePath, absolute);
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) return false;
    return statSync(absolute).isFile();
  } catch {
    return false;
  }
}

/**
 * Drop nodes whose `source_file` is not a workspace file, plus every link that
 * touches a dropped node. Graphify's raw index stays untouched; this is a
 * projection-layer guard so a stale or external stub never becomes a pin.
 */
function filterGraphToWorkspace(raw: RawGraphJson, workspacePath: string): RawGraphJson {
  const nodes = (Array.isArray(raw.nodes) ? raw.nodes : []).filter(
    (node): node is RawGraphNode => Boolean(node) && typeof node.id === 'string',
  );
  const links = (Array.isArray(raw.links) ? raw.links : []).filter(Boolean);

  const fileCache = new Map<string, boolean>();
  const isProjectable = (node: RawGraphNode): boolean => {
    const sourceFile = normalizePosixPath(node.source_file ?? '');
    if (!sourceFile) return false;
    let projectable = fileCache.get(sourceFile);
    if (projectable === undefined) {
      projectable = isWorkspaceFile(workspacePath, sourceFile);
      fileCache.set(sourceFile, projectable);
    }
    return projectable;
  };

  const keptNodes = nodes.filter(isProjectable);
  const keptIds = new Set(keptNodes.map((node) => node.id));
  const keptLinks = links.filter(
    (link) =>
      typeof link.source === 'string' &&
      typeof link.target === 'string' &&
      keptIds.has(link.source) &&
      keptIds.has(link.target),
  );

  if (keptNodes.length === nodes.length && keptLinks.length === links.length) {
    return raw;
  }
  return { ...raw, nodes: keptNodes, links: keptLinks };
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

export function loadAndProjectGraph(
  graphJsonPath: string,
  builtAtFallback: string,
  workspacePath: string,
): ProjectedGraph {
  const raw = JSON.parse(readFileSync(graphJsonPath, 'utf-8')) as RawGraphJson;
  return projectGraphJson(filterGraphToWorkspace(raw, workspacePath), builtAtFallback);
}

export function projectGraphJson(raw: RawGraphJson, builtAtFallback: string): ProjectedGraph {
  const nodes = Array.isArray(raw.nodes) ? raw.nodes : [];
  const links = Array.isArray(raw.links) ? raw.links : [];

  // Map symbol node id -> file path & raw node
  const nodeFile = new Map<string, string>();
  const fileSymbols = new Map<string, RawGraphNode[]>();
  const communityLabels = new Map<number, string>();
  const communitySymbolCounts = new Map<number, number>();
  const symbolInDegree = new Map<string, number>();
  const symbolOutDegree = new Map<string, number>();
  const declarationNodeIds = new Set<string>();

  for (const node of nodes) {
    if (!node || typeof node.id !== 'string') continue;
    // Docstring/rationale annotations are not code symbols; skip them before
    // they can join fileSymbols, community counts or degree maps.
    if (isRationaleAnnotation(node)) continue;
    const src = normalizePosixPath(node.source_file ?? '');
    if (!src) continue;
    const isFileNode = isGraphifyFileNode(node, src);
    nodeFile.set(node.id, src);
    if (!isFileNode) declarationNodeIds.add(node.id);
    let list = fileSymbols.get(src);
    if (!list) {
      list = [];
      fileSymbols.set(src, list);
    }
    list.push(node);

    if (typeof node.community === 'number' && Number.isFinite(node.community)) {
      if (!isFileNode) {
        communitySymbolCounts.set(node.community, (communitySymbolCounts.get(node.community) ?? 0) + 1);
      }
      if (typeof node.community_name === 'string' && node.community_name.trim()) {
        communityLabels.set(node.community, node.community_name.trim());
      }
    }
  }

  // Declaration-to-declaration dependency edges. The raw graph also contains
  // file containers, `contains`/`method` structure and rationale annotations;
  // those are not symbol-level wires.
  const symbolEdges: BreadboardSymbolEdge[] = [];
  for (let index = 0; index < links.length; index += 1) {
    const link = links[index]!;
    if (!link || typeof link.source !== 'string' || typeof link.target !== 'string') continue;
    if (link.source === link.target) continue;
    if (!declarationNodeIds.has(link.source) || !declarationNodeIds.has(link.target)) continue;
    const relation = typeof link.relation === 'string' ? link.relation.trim() : '';
    if (!SYMBOL_DEPENDENCY_RELATIONS.has(relation)) continue;
    const weight = typeof link.weight === 'number' && Number.isFinite(link.weight) && link.weight > 0 ? link.weight : 1;
    symbolEdges.push({
      id: `${link.source}->${link.target}:${relation}:${index}`,
      source: link.source,
      target: link.target,
      relation,
      confidence: normalizeConfidence(link.confidence),
      weight,
    });
  }
  symbolEdges.sort(
    (a, b) =>
      a.source.localeCompare(b.source) ||
      a.target.localeCompare(b.target) ||
      a.relation.localeCompare(b.relation) ||
      a.id.localeCompare(b.id),
  );

  // Directed file-to-file edge aggregation
  const edgeMap = new Map<string, { source: string; target: string; weight: number; relations: Record<string, number> }>();

  for (const link of links) {
    if (!link || typeof link.source !== 'string' || typeof link.target !== 'string') continue;
    const fa = nodeFile.get(link.source);
    const fb = nodeFile.get(link.target);
    if (!fa || !fb) continue;

    symbolOutDegree.set(link.source, (symbolOutDegree.get(link.source) ?? 0) + 1);
    symbolInDegree.set(link.target, (symbolInDegree.get(link.target) ?? 0) + 1);

    if (fa === fb) continue;
    const key = `${fa}\0${fb}`;
    let agg = edgeMap.get(key);
    if (!agg) {
      agg = { source: fa, target: fb, weight: 0, relations: {} };
      edgeMap.set(key, agg);
    }
    const w = typeof link.weight === 'number' && Number.isFinite(link.weight) && link.weight > 0 ? link.weight : 1;
    agg.weight += w;
    const rel = typeof link.relation === 'string' && link.relation.trim() ? link.relation.trim() : 'related';
    agg.relations[rel] = (agg.relations[rel] ?? 0) + 1;
  }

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
  for (const filePath of fileSymbols.keys()) {
    const deg = (fileInDegree.get(filePath) ?? 0) + (fileOutDegree.get(filePath) ?? 0);
    if (deg > maxFileDegree) maxFileDegree = deg;
  }

  // Group files into rails -> sections
  const railMap = new Map<string, Map<string, BreadboardPin[]>>();
  const communityFileCounts = new Map<number, number>();
  let totalSymbols = 0;
  let totalOrphans = 0;

  for (const [filePath, rawSyms] of fileSymbols.entries()) {
    const { railId, sectionId, fileName } = splitPathForBreadboard(filePath);
    const fileNode = rawSyms.find((sym) => isGraphifyFileNode(sym, filePath));
    const declarations = rawSyms.filter((sym) => !isGraphifyFileNode(sym, filePath));

    // Pick dominant community among declarations in this file. An otherwise
    // empty file falls back to its container node so the pin keeps its color.
    const commCounts = new Map<number, number>();
    for (const s of declarations) {
      if (typeof s.community === 'number' && Number.isFinite(s.community)) {
        commCounts.set(s.community, (commCounts.get(s.community) ?? 0) + 1);
      }
    }
    let dominantCommunity: number | null = null;
    let bestCount = -1;
    for (const [cid, cnt] of commCounts.entries()) {
      if (cnt > bestCount || (cnt === bestCount && (dominantCommunity === null || cid < dominantCommunity))) {
        dominantCommunity = cid;
        bestCount = cnt;
      }
    }
    if (
      dominantCommunity === null &&
      fileNode &&
      typeof fileNode.community === 'number' &&
      Number.isFinite(fileNode.community)
    ) {
      dominantCommunity = fileNode.community;
    }
    if (dominantCommunity !== null) {
      communityFileCounts.set(dominantCommunity, (communityFileCounts.get(dominantCommunity) ?? 0) + 1);
    }

    const maxSymbolDegree = declarations.reduce((max, symbol) => {
      const degree = (symbolInDegree.get(symbol.id) ?? 0) + (symbolOutDegree.get(symbol.id) ?? 0);
      return Math.max(max, degree);
    }, 0);
    const symbols: BreadboardSymbol[] = declarations
      .map((s) => {
        const inDegree = symbolInDegree.get(s.id) ?? 0;
        const outDegree = symbolOutDegree.get(s.id) ?? 0;
        return {
          id: s.id,
          label: (s.label ?? s.id).trim(),
          kind: (s.kind ?? s.file_type ?? 'symbol').trim(),
          sourceLocation:
            typeof s.source_location === 'string' && s.source_location.trim()
              ? s.source_location.trim()
              : null,
          community: typeof s.community === 'number' && Number.isFinite(s.community) ? s.community : null,
          inDegree,
          outDegree,
          normalizedSize: maxSymbolDegree > 0 ? (inDegree + outDegree) / maxSymbolDegree : 0,
        };
      })
      .sort((a, b) => compareStableNames(a.label, b.label));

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
      community: dominantCommunity,
      communityColor: communityColor(dominantCommunity),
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

  const allCommunityIds = new Set<number>([
    ...communityFileCounts.keys(),
    ...communitySymbolCounts.keys(),
  ]);
  const communities: BreadboardCommunity[] = [...allCommunityIds]
    .sort((a, b) => a - b)
    .map((id) => ({
      id,
      label: communityLabels.get(id) ?? `Community ${id}`,
      color: communityColor(id),
      fileCount: communityFileCounts.get(id) ?? 0,
      symbolCount: communitySymbolCounts.get(id) ?? 0,
    }));

  const fileCount = fileSymbols.size;

  return {
    directed: raw.directed !== false,
    builtAt: builtAtFallback,
    builtAtCommit: typeof raw.built_at_commit === 'string' && raw.built_at_commit.trim() ? raw.built_at_commit.trim() : null,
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
