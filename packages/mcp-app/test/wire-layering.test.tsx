import { describe, expect, test } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BreadboardPin, BreadboardSymbol } from '@breadboard/core/shared';
import { BREADBOARD_STYLES } from '../../ui/src/styles.js';
import { hiddenRailAnchorId } from '../../ui/src/canvas/layout.js';
import { WireLayer } from '../../ui/src/canvas/WireLayer.js';
import { PinRow, type PinDragController } from '../../ui/src/canvas/PinRow.js';
import { SymbolList } from '../../ui/src/canvas/SymbolList.js';

const NOOP = () => {};
const NOOP_DND: PinDragController = {
  start: NOOP,
  end: NOOP,
  over: NOOP,
  leave: NOOP,
  drop: NOOP,
};

function makeSymbol(id: string, label: string): BreadboardSymbol {
  return {
    id,
    label,
    kind: 'Function',
    outDegree: 1,
    inDegree: 1,
    normalizedSize: 0.4,
  };
}

function makePin(id: string, fileName: string, symbols: readonly BreadboardSymbol[] = []): BreadboardPin {
  return {
    id,
    railId: 'packages',
    sectionId: 'core/src',
    filePath: `packages/core/src/${fileName}`,
    fileName,
    community: 0,
    communityColor: '#38bdf8',
    symbolCount: symbols.length,
    outDegree: 2,
    inDegree: 1,
    normalizedSize: 0.5,
    isOrphan: false,
    symbols,
  };
}

describe('WireLayer split layering', () => {
  test('renders curves in bb-wires-underlay and target dots + count badges in bb-wires-overlay', () => {
    const html = renderToStaticMarkup(
      <WireLayer
        wires={[
          { id: 'a->b', from: 'a', to: 'b', direction: 'out', count: 3, inferred: false },
          { id: 'c->a', from: 'c', to: 'a', direction: 'in', count: 1, inferred: true },
        ]}
        anchors={
          new Map([
            ['a', { x: 180, y: 100 }],
            ['b', { x: 390, y: 100 }],
            ['c', { x: 180, y: 126 }],
          ])
        }
        width={600}
        height={300}
      />,
    );

    const svgs = html.match(/<svg[\s\S]*?<\/svg>/g) ?? [];
    expect(svgs).toHaveLength(2);

    const [underlay, overlay] = svgs;
    expect(underlay).toContain('class="bb-wires bb-wires-underlay"');
    expect(underlay).toContain('class="bb-wire bb-wire-out"');
    expect(underlay).toContain('class="bb-wire bb-wire-in bb-wire-inferred"');
    expect(underlay).not.toContain('bb-wire-dot');
    expect(underlay).not.toContain('bb-wire-count-label');

    expect(overlay).toContain('class="bb-wires bb-wires-overlay"');
    expect(overlay).toContain('class="bb-wire-dot bb-wire-dot-out"');
    expect(overlay).toContain('class="bb-wire-dot bb-wire-dot-in"');
    expect(overlay).toContain('class="bb-wire-count-label"');
    expect(overlay).toContain('>3</text>');
    expect(overlay).not.toContain('class="bb-wire ');
  });

  test('omits overlay SVG when wires only land on hidden anchors', () => {
    const hiddenTo = hiddenRailAnchorId('scripts');
    const html = renderToStaticMarkup(
      <WireLayer
        wires={[{ id: 'a->hidden', from: 'a', to: hiddenTo, direction: 'out', count: 2, inferred: false }]}
        anchors={
          new Map([
            ['a', { x: 180, y: 100 }],
            [hiddenTo, { x: 420, y: 40 }],
          ])
        }
        width={600}
        height={300}
      />,
    );

    const svgs = html.match(/<svg[\s\S]*?<\/svg>/g) ?? [];
    expect(svgs).toHaveLength(1);
    expect(svgs[0]).toContain('bb-wires-underlay');
    expect(svgs[0]).toContain('bb-wire-out');
  });

  test('renders nothing when no wire has resolvable anchors', () => {
    const html = renderToStaticMarkup(
      <WireLayer
        wires={[{ id: 'a->b', from: 'a', to: 'b', direction: 'out', count: 1, inferred: false }]}
        anchors={new Map()}
        width={600}
        height={300}
      />,
    );
    expect(html).toBe('');
  });

  test('spotlights incident wires and dims non-incident wires, dots, and counts when hovering a connected endpoint', () => {
    const anchors = new Map([
      ['a', { x: 180, y: 100 }],
      ['b', { x: 390, y: 100 }],
      ['c', { x: 390, y: 140 }],
    ]);
    const wires = [
      { id: 'a->b', from: 'a', to: 'b', direction: 'out' as const, count: 2, inferred: false },
      { id: 'a->c', from: 'a', to: 'c', direction: 'out' as const, count: 3, inferred: false },
    ];

    const hoveredEndpointHtml = renderToStaticMarkup(
      <WireLayer wires={wires} anchors={anchors} width={600} height={300} hoveredAnchorId="b" />,
    );
    expect(hoveredEndpointHtml).toContain('class="bb-wire bb-wire-out bb-wire-spotlight"');
    expect(hoveredEndpointHtml).toContain('class="bb-wire bb-wire-out bb-wire-dimmed"');
    expect(hoveredEndpointHtml).toContain('class="bb-wire-dot-group"');
    expect(hoveredEndpointHtml).toContain('class="bb-wire-dot-group bb-wire-dot-dimmed"');
    expect(hoveredEndpointHtml).toContain('class="bb-wire-count-label"');
    expect(hoveredEndpointHtml).toContain('class="bb-wire-count-label bb-wire-count-dimmed"');

    // Hovering the sole shared hub touches every rendered wire, so nothing dims.
    const hoveredHubHtml = renderToStaticMarkup(
      <WireLayer wires={wires} anchors={anchors} width={600} height={300} hoveredAnchorId="a" />,
    );
    expect(hoveredHubHtml).not.toContain('bb-wire-spotlight');
    expect(hoveredHubHtml).not.toContain('bb-wire-dimmed');
    expect(hoveredHubHtml).not.toContain('bb-wire-dot-dimmed');

    // Hovering an unrelated node also leaves wires calm (no dimming flicker).
    const hoveredUnrelatedHtml = renderToStaticMarkup(
      <WireLayer wires={wires} anchors={anchors} width={600} height={300} hoveredAnchorId="unrelated" />,
    );
    expect(hoveredUnrelatedHtml).not.toContain('bb-wire-spotlight');
    expect(hoveredUnrelatedHtml).not.toContain('bb-wire-dimmed');
  });
});

describe('PinRow and SymbolList row surface layers', () => {
  test('renders bb-row-bg inside pin and expanded symbol buttons', () => {
    const symbol = makeSymbol('sym:1', 'renderGraph');
    const pin = makePin('file:1', 'louvain.ts', [symbol]);

    const pinHtml = renderToStaticMarkup(
      <PinRow
        pin={pin}
        nodeState="expanded"
        symbols={[symbol]}
        expandedSymbolIds={new Set()}
        hiddenSymbolCount={0}
        selected={false}
        active={false}
        muted
        focusMode={false}
        isFocusSeed={false}
        isInspected={false}
        collapseProtected={false}
        focusSymbolSeedIds={new Set()}
        inspectedSymbolId={null}
        protectedOwnerSymbolIds={new Set()}
        dragging={false}
        dropPosition={null}
        railId="packages"
        sectionId="core/src"
        dnd={NOOP_DND}
        register={NOOP}
        onPress={NOOP}
        onToggle={NOOP}
        onContextMenu={NOOP}
        symbolSelection={new Set()}
        activeSymbolId={null}
        connectedSymbolIds={new Set()}
        muteInactiveSymbols={false}
        onSymbolPress={NOOP}
        onSymbolToggle={NOOP}
        onSymbolContextMenu={NOOP}
        registerSymbol={NOOP}
      />,
    );

    expect(pinHtml).toContain('<span class="bb-row-bg" aria-hidden="true"></span>');
    // One for the pin button and one for the inline symbol button
    expect(pinHtml.match(/class="bb-row-bg"/g)?.length).toBe(2);
    // Avoid native browser hover tooltips that would obscure spotlighted wires on hover
    expect(pinHtml).not.toMatch(/<button[^>]*\btitle="/);

    const symbolListHtml = renderToStaticMarkup(
      <SymbolList
        pin={pin}
        symbols={[symbol]}
        expandedIds={new Set()}
        hiddenSymbolCount={0}
        selectedIds={new Set()}
        activeId={null}
        connectedIds={new Set()}
        muteInactive
        onPress={NOOP}
        onToggle={NOOP}
        onContextMenu={NOOP}
        register={NOOP}
      />,
    );
    expect(symbolListHtml).toContain('class="bb-symbol bb-symbol-muted"');
    expect(symbolListHtml).toContain('<span class="bb-row-bg" aria-hidden="true"></span>');
    expect(symbolListHtml).not.toMatch(/<button[^>]*\btitle="/);
  });
});

describe('BREADBOARD_STYLES wire/node stacking invariants', () => {
  test('isolates canvas content and avoids trapping rails in a z-index stacking context', () => {
    const contentBlock = BREADBOARD_STYLES.match(/\.bb-content\s*\{[^}]*\}/)?.[0] ?? '';
    const railsBlock = BREADBOARD_STYLES.match(/\.bb-rails\s*\{[^}]*\}/)?.[0] ?? '';
    const rowBgBlock = BREADBOARD_STYLES.match(/\.bb-row-bg\s*\{[^}]*\}/)?.[0] ?? '';
    const underlayBlock = BREADBOARD_STYLES.match(/\.bb-wires-underlay\s*\{[^}]*\}/)?.[0] ?? '';
    const overlayBlock = BREADBOARD_STYLES.match(/\.bb-wires-overlay\s*\{[^}]*\}/)?.[0] ?? '';

    expect(contentBlock).toContain('isolation: isolate;');
    expect(railsBlock).not.toMatch(/\bz-index\s*:/);
    expect(rowBgBlock).toContain('z-index: -2;');
    expect(underlayBlock).toContain('z-index: -1;');
    expect(overlayBlock).toContain('z-index: 2;');
  });

  test('lifts hovered muted pins and symbols to opacity 1 above wire curves with opaque hover fill', () => {
    expect(BREADBOARD_STYLES).toContain('--bb-pin-hover-bg: color-mix(');
    expect(BREADBOARD_STYLES).toMatch(
      /\.bb-pin-unit\.bb-muted\s*>\s*\.bb-pin:hover[\s\S]*?opacity:\s*1;[\s\S]*?z-index:\s*1;/,
    );
    expect(BREADBOARD_STYLES).toMatch(
      /\.bb-symbol\.bb-symbol-muted:hover[\s\S]*?opacity:\s*1;[\s\S]*?z-index:\s*1;/,
    );
  });
});
