import { describe, expect, test } from 'bun:test';
import {
  buildRailViews,
  collapseAllNodes,
  expandedNodeCount,
  groupRailRuns,
  hiddenRailAnchorId,
  hiddenSectionAnchorId,
  isPinVisible,
  MAX_VISIBLE_SYMBOLS,
  moveWithinList,
  nextNodeState,
  orderedPins,
  pinAnchorId,
  railColumnsFor,
  railFoldSummary,
  railWidth,
  reorderPins,
  reorderRails,
  sectionColumnCount,
  setRailColumns,
  setRailHidden,
  setRailSectionsFolded,
  setSectionFolded,
  splitPinsIntoColumns,
  symbolStateOf,
  withNodeState,
  withSymbolState,
  type RailView,
} from '../src/client/canvas/layout.js';
import { nodeActionAvailability } from '../src/client/canvas/node-actions.js';
import { projectCbmGraph } from '../src/host/projection.js';
import {
  emptyGraphUiState,
  normalizeGraphUiState,
  type BreadboardDiffStatus,
  type BreadboardGraphUiState,
} from '../src/shared/types.js';

const rawGraph = {
  nodes: [
    { id: 1, label: 'Function', name: 'alpha', qualified_name: 'src.a.alpha', file_path: 'src/a.ts', start_line: 1 },
    { id: 2, label: 'Function', name: 'beta', qualified_name: 'src.a.beta', file_path: 'src/a.ts', start_line: 4 },
    { id: 3, label: 'Function', name: 'gamma', qualified_name: 'src.b.gamma', file_path: 'src/b.ts', start_line: 1 },
    { id: 4, label: 'Function', name: 'delta', qualified_name: 'src.deep.c.delta', file_path: 'src/deep/c.ts', start_line: 1 },
    { id: 5, label: 'Function', name: 'epsilon', qualified_name: 'lib.x.epsilon', file_path: 'lib/x.ts', start_line: 1 },
    { id: 6, label: 'Function', name: 'rootMain', qualified_name: 'index.rootMain', file_path: 'index.ts', start_line: 1 },
  ],
  edges: [
    { id: 1, source_id: 1, target_id: 3, type: 'IMPORTS' },
    { id: 2, source_id: 3, target_id: 4, type: 'IMPORTS' },
    { id: 3, source_id: 5, target_id: 1, type: 'IMPORTS' },
  ],
};

function makeGraph() {
  return projectCbmGraph(rawGraph, '2026-01-01T00:00:00.000Z');
}

function withDiffStatuses(
  graph: ReturnType<typeof makeGraph>,
  statuses: Record<string, BreadboardDiffStatus>,
) {
  return {
    ...graph,
    rails: graph.rails.map((rail) => ({
      ...rail,
      sections: rail.sections.map((section) => ({
        ...section,
        pins: section.pins.map((pin) =>
          statuses[pin.filePath] ? { ...pin, diffStatus: statuses[pin.filePath] } : pin,
        ),
      })),
    })),
  };
}

function makeWideGraph() {
  return projectCbmGraph(
    {
      nodes: Array.from({ length: MAX_VISIBLE_SYMBOLS + 3 }, (_, index) => ({
        id: index + 1,
        label: 'Function',
        name: `symbol ${String(index).padStart(3, '0')}`,
        qualified_name: `src.wide.sym_${index}`,
        file_path: 'src/wide.ts',
        start_line: index + 1,
      })),
      edges: [],
    },
    '2026-01-01T00:00:00.000Z',
  );
}

function stateWith(patch: Partial<BreadboardGraphUiState>): BreadboardGraphUiState {
  return { ...emptyGraphUiState(), ...patch };
}

/** Three subfolder sections in one rail, a root-only rail and a second rail. */
function makeFoldGraph() {
  return projectCbmGraph(
    {
      nodes: [
        { id: 1, label: 'Function', name: 'rootEntry', qualified_name: 'index.rootEntry', file_path: 'index.ts', start_line: 1 },
        { id: 2, label: 'Function', name: 'pkg inner', qualified_name: 'pkg.inner.x.fn', file_path: 'pkg/inner/x.ts', start_line: 1 },
        { id: 3, label: 'Function', name: 'main', qualified_name: 'src.index.main', file_path: 'src/index.ts', start_line: 1 },
        { id: 4, label: 'Function', name: 'alpha', qualified_name: 'src.client.a.alpha', file_path: 'src/client/a.ts', start_line: 1 },
        { id: 5, label: 'Function', name: 'beta', qualified_name: 'src.host.b.beta', file_path: 'src/host/b.ts', start_line: 1 },
        { id: 6, label: 'Function', name: 'gamma', qualified_name: 'src.client.deep.c.gamma', file_path: 'src/client/deep/c.ts', start_line: 1 },
      ],
      edges: [],
    },
    '2026-01-01T00:00:00.000Z',
  );
}

function rail(view: readonly RailView[], id: string): RailView {
  const found = view.find((entry) => entry.id === id);
  if (!found) throw new Error(`missing rail ${id}`);
  return found;
}

describe('buildRailViews', () => {
  test('defaults to the projection order and keeps pins collapsed', () => {
    const views = buildRailViews(makeGraph(), emptyGraphUiState());

    expect(views.map((entry) => entry.id)).toEqual(['(root)', 'lib', 'src']);
    expect(rail(views, 'src').sections.map((section) => section.label)).toEqual(['', 'deep']);
    expect(rail(views, 'src').sections[0]!.pins.map((pin) => pin.pin.id)).toEqual([
      'src/a.ts',
      'src/b.ts',
    ]);
    expect(rail(views, 'src').sections[0]!.pins[0]!.nodeState).toBe('collapsed');
    expect(expandedNodeCount(views)).toBe(0);
  });

  test('applies rail order and ignores unknown saved ids', () => {
    const views = buildRailViews(
      makeGraph(),
      stateWith({ railOrder: ['src', 'missing', '(root)', 'lib'] }),
    );
    expect(views.map((entry) => entry.id)).toEqual(['src', '(root)', 'lib']);
  });

  test('applies pin order within a section only', () => {
    const views = buildRailViews(
      makeGraph(),
      stateWith({
        pinOrder: {
          src: ['src/b.ts', 'src/a.ts', 'src/deep/c.ts'],
        },
      }),
    );

    const src = rail(views, 'src');
    expect(src.sections[0]!.pins.map((pin) => pin.pin.id)).toEqual(['src/b.ts', 'src/a.ts']);
    expect(src.sections[1]!.pins.map((pin) => pin.pin.id)).toEqual(['src/deep/c.ts']);
  });

  test('expanded pins carry their symbols inline and stay in the base rail', () => {
    const views = buildRailViews(
      makeGraph(),
      stateWith({ nodeStates: { 'src/b.ts': 'expanded' } }),
    );

    const src = rail(views, 'src');
    const expanded = src.sections[0]!.pins.find((pin) => pin.pin.id === 'src/b.ts')!;
    expect(expanded.nodeState).toBe('expanded');
    expect(expanded.symbols.map((symbol) => symbol.label)).toEqual(['gamma']);
    expect(expandedNodeCount(views)).toBe(1);
  });

  test('ignores states for pins that do not exist', () => {
    const views = buildRailViews(
      makeGraph(),
      stateWith({ nodeStates: { 'src/gone.ts': 'expanded' } }),
    );
    expect(
      views.every((entry) =>
        entry.sections.every((section) =>
          section.pins.every((pin) => pin.nodeState === 'collapsed'),
        ),
      ),
    ).toBe(true);
    expect(expandedNodeCount(views)).toBe(0);
  });

  test('caps rendered symbols and reports the remainder', () => {
    const graph = makeWideGraph();
    const expanded = buildRailViews(graph, stateWith({ nodeStates: { 'src/wide.ts': 'expanded' } }));
    const inline = rail(expanded, 'src').sections[0]!.pins[0]!;
    expect(inline.symbols).toHaveLength(MAX_VISIBLE_SYMBOLS);
    expect(inline.hiddenSymbolCount).toBe(3);
  });
});

describe('rail layout state', () => {
  test('fills fields missing from a legacy state response', () => {
    expect(normalizeGraphUiState({ railOrder: ['src'], pinOrder: {}, nodeStates: {} })).toEqual({
      railOrder: ['src'],
      pinOrder: {},
      nodeStates: {},
      symbolStates: {},
      railColumns: {},
      hiddenRails: [],
      foldedSections: {},
    });
  });

  test('clamps rail columns and keeps one column implicit', () => {
    const base = emptyGraphUiState();
    expect(railColumnsFor(base, 'src')).toBe(1);
    const two = setRailColumns(base, 'src', 2);
    expect(railColumnsFor(two, 'src')).toBe(2);
    expect(railWidth(2)).toBe(396);
    expect(railWidth(3)).toBe(602);

    const capped = setRailColumns(base, 'src', 9);
    expect(railColumnsFor(capped, 'src')).toBe(3);
    expect(setRailColumns(two, 'src', 1)).toEqual(base);
    expect(setRailColumns(base, 'src', 1)).toBe(base);
  });

  test('splits pins column-major and never invents empty columns', () => {
    const pins = [0, 1, 2, 3, 4, 5, 6];
    expect(splitPinsIntoColumns(pins, 2)).toEqual([
      [0, 1, 2, 3],
      [4, 5, 6],
    ]);
    expect(splitPinsIntoColumns([0, 1], 3)).toEqual([[0], [1]]);
    expect(splitPinsIntoColumns([], 3)).toEqual([]);
    expect(sectionColumnCount(3, 1)).toBe(1);
    expect(sectionColumnCount(3, 7)).toBe(3);
    expect(sectionColumnCount(3, 0)).toBe(0);
  });

  test('hides rails and folds sections, with pin anchors following visibility', () => {
    const graph = makeGraph();
    const src = graph.rails.find((rail) => rail.id === 'src')!;
    const pin = src.sections.find((section) => section.id === 'deep')!.pins[0]!;

    const base = emptyGraphUiState();
    expect(pinAnchorId(base, pin)).toBe(pin.id);
    expect(isPinVisible(base, pin)).toBe(true);
    expect(setSectionFolded(base, 'src', '(root)', true)).toBe(base);

    const folded = setSectionFolded(base, 'src', 'deep', true);
    expect(pinAnchorId(folded, pin)).toBe(hiddenSectionAnchorId('src', 'deep'));
    expect(isPinVisible(folded, pin)).toBe(false);

    const hidden = setRailHidden(folded, 'src', true);
    expect(pinAnchorId(hidden, pin)).toBe(hiddenRailAnchorId('src'));
    expect(isPinVisible(hidden, pin)).toBe(false);
    expect(setRailHidden(hidden, 'src', false).foldedSections).toEqual({ src: ['deep'] });
    expect(setSectionFolded(folded, 'src', 'deep', false)).toEqual(base);
  });

  test('builds column, folded and hidden rail views', () => {
    const graph = makeGraph();
    const state = setRailHidden(
      setSectionFolded(setRailColumns(emptyGraphUiState(), 'src', 2), 'src', 'deep', true),
      '(root)',
      true,
    );
    const views = buildRailViews(graph, state);
    const src = rail(views, 'src');
    const root = rail(views, '(root)');

    expect(src.columns).toBe(2);
    expect(src.hidden).toBe(false);
    expect(src.sections[0]).toMatchObject({ id: '(root)', folded: false, fileCount: 2 });
    expect(src.sections[1]).toMatchObject({ id: 'deep', folded: true, fileCount: 1, pins: [] });
    expect(root.hidden).toBe(true);
  });

  test('keeps diff summaries while rails are hidden and sections are folded', () => {
    const graph = withDiffStatuses(makeGraph(), {
      'src/a.ts': 'modified',
      'src/b.ts': 'added',
      'src/deep/c.ts': 'deleted',
    });
    const state = setRailHidden(
      setSectionFolded(emptyGraphUiState(), 'src', 'deep', true),
      'src',
      true,
    );
    const views = buildRailViews(graph, state);
    const src = rail(views, 'src');

    expect(src.hidden).toBe(true);
    expect(src.sections.every((section) => section.pins.length === 0)).toBe(true);
    expect(src.diffSummary).toEqual({ added: 1, modified: 1, deleted: 1, changed: 3 });
    expect(src.sections[0]!.diffSummary).toEqual({
      added: 1,
      modified: 1,
      deleted: 0,
      changed: 2,
    });
    expect(src.sections[1]!.diffSummary).toEqual({
      added: 0,
      modified: 0,
      deleted: 1,
      changed: 1,
    });

    const mapSummary = rail(buildRailViews(makeGraph(), emptyGraphUiState()), 'src').diffSummary;
    expect(mapSummary).toEqual({ added: 0, modified: 0, deleted: 0, changed: 0 });
  });

  test('groups consecutive hidden rails into one strip item', () => {
    const graph = makeGraph();
    const views = buildRailViews(
      graph,
      setRailHidden(setRailHidden(emptyGraphUiState(), '(root)', true), 'lib', true),
    );
    const items = groupRailRuns(views);

    expect(items.map((item) => item.kind)).toEqual(['hidden', 'rail']);
    const hidden = items[0]!;
    expect(hidden.kind === 'hidden' ? hidden.rails.map((entry) => entry.id) : []).toEqual([
      '(root)',
      'lib',
    ]);
  });
});

describe('node action availability', () => {
  test('a collapsed pin with symbols can expand or select children', () => {
    expect(nodeActionAvailability(3, 'collapsed')).toEqual({
      expand: true,
      collapse: false,
      selectChildren: true,
    });
  });

  test('an expanded pin can collapse or select children', () => {
    expect(nodeActionAvailability(3, 'expanded')).toEqual({
      expand: false,
      collapse: true,
      selectChildren: true,
    });
  });

  test('a pin without symbols cannot expand or select children', () => {
    expect(nodeActionAvailability(0, 'collapsed')).toEqual({
      expand: false,
      collapse: false,
      selectChildren: false,
    });
    expect(nodeActionAvailability(0, 'expanded')).toEqual({
      expand: false,
      collapse: true,
      selectChildren: false,
    });
  });
});

describe('node state transitions', () => {
  test('toggle opens a collapsed pin and closes an expanded one', () => {
    expect(nextNodeState('collapsed', 'toggle')).toBe('expanded');
    expect(nextNodeState('expanded', 'toggle')).toBe('collapsed');
    expect(nextNodeState('collapsed', 'expand')).toBe('expanded');
    expect(nextNodeState('expanded', 'collapse')).toBe('collapsed');
  });

  test('withNodeState stores an expanded state and drops the collapsed entry', () => {
    const base = emptyGraphUiState();
    const expanded = withNodeState(base, 'src/a.ts', 'expanded');
    expect(expanded.nodeStates).toEqual({ 'src/a.ts': 'expanded' });
    expect(base.nodeStates).toEqual({});

    const collapsed = withNodeState(expanded, 'src/a.ts', 'collapsed');
    expect(collapsed.nodeStates).toEqual({});
    expect(withNodeState(collapsed, 'src/a.ts', 'collapsed')).toBe(collapsed);
  });

  test('collapseAllNodes clears expanded pins and symbols while preserving order', () => {
    const open = stateWith({
      railOrder: ['src', '(root)'],
      pinOrder: { src: ['src/b.ts', 'src/a.ts'] },
      nodeStates: { 'src/a.ts': 'expanded', 'src/b.ts': 'expanded' },
      symbolStates: { 'ops.AddRule': 'expanded' },
    });
    const collapsed = collapseAllNodes(open);
    expect(collapsed.nodeStates).toEqual({});
    expect(collapsed.symbolStates).toEqual({});
    expect(collapsed.railOrder).toEqual(['src', '(root)']);
    expect(collapsed.pinOrder).toEqual({ src: ['src/b.ts', 'src/a.ts'] });
    expect(collapseAllNodes(collapsed)).toBe(collapsed);
  });

  test('level-1 owner symbols start collapsed, expand inline, and preserve expansion across file collapse', () => {
    const graph = projectCbmGraph(
      {
        nodes: [
          { id: 1, label: 'Class', name: 'AddRule', qualified_name: 'ops.AddRule', file_path: 'ops.py', start_line: 1 },
          { id: 2, label: 'Method', name: 'execute', qualified_name: 'ops.AddRule.execute', file_path: 'ops.py', start_line: 2 },
          { id: 3, label: 'Method', name: 'poll', qualified_name: 'ops.AddRule.poll', file_path: 'ops.py', start_line: 5 },
          { id: 4, label: 'Function', name: 'register', qualified_name: 'ops.register', file_path: 'ops.py', start_line: 10 },
        ],
        edges: [
          { id: 1, source_id: 1, target_id: 2, type: 'DEFINES_METHOD' },
          { id: 2, source_id: 1, target_id: 3, type: 'DEFINES_METHOD' },
        ],
      },
      '2026-01-01T00:00:00.000Z',
    );

    // Expanding the file shows only level-1 symbols (AddRule collapsed by default).
    const fileExpanded = withNodeState(emptyGraphUiState(), 'ops.py', 'expanded');
    const pinCollapsedClass = buildRailViews(graph, fileExpanded)[0]!.sections[0]!.pins[0]!;
    expect(pinCollapsedClass.symbols.map((s) => s.label)).toEqual(['AddRule', 'register']);
    expect(pinCollapsedClass.expandedSymbolIds.size).toBe(0);

    // Expanding AddRule reveals its indented methods inline.
    const classExpanded = withSymbolState(fileExpanded, 'ops.AddRule', 'expanded');
    const pinExpandedClass = buildRailViews(graph, classExpanded)[0]!.sections[0]!.pins[0]!;
    expect(pinExpandedClass.symbols.map((s) => s.label)).toEqual([
      'AddRule',
      'execute',
      'poll',
      'register',
    ]);
    expect(pinExpandedClass.expandedSymbolIds).toEqual(new Set(['ops.AddRule']));

    // Collapsing and re-expanding the file preserves AddRule's expanded state.
    const fileCollapsedAgain = withNodeState(classExpanded, 'ops.py', 'collapsed');
    expect(symbolStateOf(fileCollapsedAgain, 'ops.AddRule')).toBe('expanded');
    const fileReExpanded = withNodeState(fileCollapsedAgain, 'ops.py', 'expanded');
    const pinReExpanded = buildRailViews(graph, fileReExpanded)[0]!.sections[0]!.pins[0]!;
    expect(pinReExpanded.symbols.map((s) => s.label)).toEqual([
      'AddRule',
      'execute',
      'poll',
      'register',
    ]);

    // Collapse All clears both file and class expansion states.
    const afterCollapseAll = collapseAllNodes(fileReExpanded);
    expect(symbolStateOf(afterCollapseAll, 'ops.AddRule')).toBe('collapsed');
  });
});

describe('ordering helpers', () => {
  test('orderedPins keeps untouched pins stable after saved ones', () => {
    const graph = makeGraph();
    const pins = graph.rails.find((entry) => entry.id === 'src')!.sections[0]!.pins;
    expect(orderedPins(pins, undefined)).toBe(pins);
    expect(orderedPins(pins, ['src/b.ts']).map((pin) => pin.id)).toEqual(['src/b.ts', 'src/a.ts']);
  });

  test('moveWithinList moves before and after without reordering the rest', () => {
    const ids = ['a', 'b', 'c', 'd'];
    expect(moveWithinList(ids, 'a', 'c', 'after')).toEqual(['b', 'c', 'a', 'd']);
    expect(moveWithinList(ids, 'd', 'b', 'before')).toEqual(['a', 'd', 'b', 'c']);
    expect(moveWithinList(ids, 'a', 'a', 'before')).toBe(ids);
    expect(moveWithinList(ids, 'a', 'missing', 'before')).toBe(ids);
  });

  test('reorderRails stores the full visible rail order', () => {
    const graph = makeGraph();
    const next = reorderRails(graph, emptyGraphUiState(), 'src', '(root)', 'before');
    expect(next.railOrder).toEqual(['src', '(root)', 'lib']);
    expect(reorderRails(graph, next, 'src', 'src', 'before')).toBe(next);
  });

  test('reorderPins moves within its section and rejects cross-section drops', () => {
    const graph = makeGraph();
    const moved = reorderPins(graph, emptyGraphUiState(), 'src', '(root)', 'src/b.ts', 'src/a.ts', 'before');
    expect(moved.pinOrder.src).toEqual(['src/b.ts', 'src/a.ts', 'src/deep/c.ts']);

    const rejected = reorderPins(graph, emptyGraphUiState(), 'src', '(root)', 'src/a.ts', 'src/deep/c.ts', 'before');
    expect(rejected).toEqual(emptyGraphUiState());
  });
});

describe('rail fold-all', () => {
  test('summarizes foldable sections and the next action', () => {
    const graph = makeFoldGraph();
    const views = buildRailViews(graph, emptyGraphUiState());

    expect(railFoldSummary(rail(views, '(root)'))).toEqual({
      sectionIds: [],
      foldedCount: 0,
      action: null,
    });

    const src = railFoldSummary(rail(views, 'src'));
    expect(new Set(src.sectionIds)).toEqual(new Set(['client', 'client/deep', 'host']));
    expect(src.foldedCount).toBe(0);
    expect(src.action).toBe('collapse');

    const mixed = setSectionFolded(emptyGraphUiState(), 'src', 'host', true);
    const mixedSummary = railFoldSummary(rail(buildRailViews(graph, mixed), 'src'));
    expect(mixedSummary.foldedCount).toBe(1);
    expect(mixedSummary.action).toBe('collapse');

    const allFolded = setRailSectionsFolded(emptyGraphUiState(), 'src', src.sectionIds, true);
    expect(railFoldSummary(rail(buildRailViews(graph, allFolded), 'src'))).toMatchObject({
      foldedCount: 3,
      action: 'expand',
    });
  });

  test('folds every subfolder section in one state change and keeps root files', () => {
    const graph = makeFoldGraph();
    const summary = railFoldSummary(rail(buildRailViews(graph, emptyGraphUiState()), 'src'));
    const state = setRailSectionsFolded(emptyGraphUiState(), 'src', summary.sectionIds, true);

    expect(Object.keys(state.foldedSections)).toEqual(['src']);
    expect(new Set(state.foldedSections.src!)).toEqual(new Set(summary.sectionIds));

    const src = rail(buildRailViews(graph, state), 'src');
    const subfolders = src.sections.filter((section) => section.id !== '(root)');
    expect(subfolders.every((section) => section.folded && section.pins.length === 0)).toBe(true);
    const rootSection = src.sections.find((section) => section.id === '(root)')!;
    expect(rootSection.folded).toBe(false);
    expect(rootSection.pins.map((pin) => pin.pin.id)).toEqual(['src/index.ts']);
  });

  test('unfolds back to the empty state', () => {
    const graph = makeFoldGraph();
    const summary = railFoldSummary(rail(buildRailViews(graph, emptyGraphUiState()), 'src'));
    const base = emptyGraphUiState();
    const folded = setRailSectionsFolded(base, 'src', summary.sectionIds, true);
    const unfolded = setRailSectionsFolded(folded, 'src', summary.sectionIds, false);

    expect(unfolded).toEqual(base);
    expect('src' in unfolded.foldedSections).toBe(false);
  });

  test('leaves state untouched when nothing changes and ignores the root section', () => {
    const base = emptyGraphUiState();
    expect(setRailSectionsFolded(base, 'src', ['(root)'], true)).toBe(base);
    expect(setRailSectionsFolded(base, 'src', [], false)).toBe(base);

    const folded = setRailSectionsFolded(base, 'src', ['client', 'client', '(root)'], true);
    expect(folded.foldedSections).toEqual({ src: ['client'] });
    expect(setRailSectionsFolded(folded, 'src', ['client'], true)).toBe(folded);
  });

  test('keeps an existing folded section and appends the rest', () => {
    const mixed = setRailSectionsFolded(emptyGraphUiState(), 'src', ['host'], true);
    const next = setRailSectionsFolded(mixed, 'src', ['client', 'client/deep', 'host'], true);
    expect(next.foldedSections.src).toEqual(['host', 'client', 'client/deep']);
  });

  test('preserves other rails and unrelated layout fields', () => {
    const base = stateWith({
      railOrder: ['src'],
      pinOrder: { src: ['src/index.ts'] },
      nodeStates: { 'src/index.ts': 'expanded' },
      railColumns: { src: 2 },
      hiddenRails: ['(root)'],
      foldedSections: { pkg: ['inner'] },
    });
    const next = setRailSectionsFolded(base, 'src', ['client', 'client/deep', 'host'], true);

    expect(next.foldedSections).toEqual({
      pkg: ['inner'],
      src: ['client', 'client/deep', 'host'],
    });
    expect(next.railOrder).toEqual(['src']);
    expect(next.pinOrder).toEqual({ src: ['src/index.ts'] });
    expect(next.nodeStates).toEqual({ 'src/index.ts': 'expanded' });
    expect(next.railColumns).toEqual({ src: 2 });
    expect(next.hiddenRails).toEqual(['(root)']);
  });

  test('anchors folded pins to the hidden section', () => {
    const graph = makeFoldGraph();
    const pin = graph.rails
      .find((entry) => entry.id === 'src')!
      .sections.find((entry) => entry.id === 'client/deep')!
      .pins[0]!;
    const state = setRailSectionsFolded(
      emptyGraphUiState(),
      'src',
      ['client', 'client/deep', 'host'],
      true,
    );

    expect(pinAnchorId(state, pin)).toBe(hiddenSectionAnchorId('src', 'client/deep'));
    expect(isPinVisible(state, pin)).toBe(false);
  });
});
