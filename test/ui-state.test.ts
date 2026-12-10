import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  readGraphUiState,
  sanitizeGraphUiState,
  writeGraphUiState,
} from '../src/host/ui-state.js';
import { emptyGraphUiState } from '../src/shared/types.js';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function tempFile(name = 'ui-state.json'): string {
  const root = mkdtempSync(join(tmpdir(), 'breadboard-ui-state-'));
  temporaryDirectories.push(root);
  return join(root, 'data', name);
}

describe('sanitizeGraphUiState', () => {
  test('returns an empty state for malformed input', () => {
    expect(sanitizeGraphUiState(null)).toEqual(emptyGraphUiState());
    expect(sanitizeGraphUiState([])).toEqual(emptyGraphUiState());
    expect(sanitizeGraphUiState('nope')).toEqual(emptyGraphUiState());
  });

  test('normalizes and dedupes ids without changing their spelling', () => {
    const state = sanitizeGraphUiState({
      railOrder: ['src', 'src', 7, '', 'src with spaces', null],
      pinOrder: {
        src: ['src/b.ts', 'src/b.ts', 'src/a.ts', 9],
        empty: [],
        bad: 'nope',
      },
      nodeStates: {
        'src/a.ts': 'expanded',
        'src/b.ts': 'collapsed',
        'src/c.ts': 'zoomed',
        'src/d.ts': 'expanded',
      },
      railColumns: { src: 2, lib: 9, test: 1, bad: 'x' },
      hiddenRails: ['(root)', '(root)', 'tools', 4],
      foldedSections: {
        src: ['client', 'client', 'host', 7],
        empty: [],
      },
    });

    expect(state.railOrder).toEqual(['src', 'src with spaces']);
    expect(state.pinOrder).toEqual({ src: ['src/b.ts', 'src/a.ts'] });
    expect(state.nodeStates).toEqual({ 'src/a.ts': 'expanded', 'src/d.ts': 'expanded' });
    expect(state.railColumns).toEqual({ src: 2, lib: 3 });
    expect(state.hiddenRails).toEqual(['(root)', 'tools']);
    expect(state.foldedSections).toEqual({ src: ['client', 'host'] });
  });

  test('drops prototype-polluting keys', () => {
    const parsed = JSON.parse(
      JSON.stringify({
        railOrder: [],
        pinOrder: { ['__proto__']: ['x'], constructor: ['y'], src: ['a.ts'] },
        nodeStates: { ['__proto__']: 'expanded', 'src/a.ts': 'expanded' },
        railColumns: { ['__proto__']: 2, src: 2 },
        foldedSections: { ['__proto__']: ['x'], src: ['client'] },
      }),
    );
    const state = sanitizeGraphUiState(parsed);
    expect(state.pinOrder).toEqual({ src: ['a.ts'] });
    expect(state.nodeStates).toEqual({ 'src/a.ts': 'expanded' });
    expect(state.railColumns).toEqual({ src: 2 });
    expect(state.foldedSections).toEqual({ src: ['client'] });
  });
});

describe('graph UI state persistence', () => {
  test('round-trips one graph and preserves the others', () => {
    const path = tempFile();
    const standard = {
      railOrder: ['src', '(root)'],
      pinOrder: { src: ['src/b.ts', 'src/a.ts'] },
      nodeStates: { 'src/a.ts': 'expanded' as const },
      symbolStates: { 'src.a.Service': 'expanded' as const },
      railColumns: { src: 2 },
      hiddenRails: ['(root)'],
      foldedSections: { src: ['client'] },
    };

    expect(writeGraphUiState(path, 'standard', standard)).toEqual(standard);
    expect(readGraphUiState(path, 'standard')).toEqual(standard);

    writeGraphUiState(path, 'diff', {
      railOrder: ['(root)'],
      pinOrder: {},
      nodeStates: {},
    });

    expect(readGraphUiState(path, 'standard')).toEqual(standard);
    expect(readGraphUiState(path, 'diff')).toEqual({
      railOrder: ['(root)'],
      pinOrder: {},
      nodeStates: {},
      symbolStates: {},
      railColumns: {},
      hiddenRails: [],
      foldedSections: {},
    });

    const envelope = JSON.parse(readFileSync(path, 'utf-8'));
    expect(envelope.version).toBe(3);
    expect(Object.keys(envelope.graphs).sort()).toEqual(['diff', 'standard']);
  });

  test('migrates version-1 and version-2 envelopes with the new fields defaulted', () => {
    const path = tempFile();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        graphs: {
          standard: {
            railOrder: ['src'],
            pinOrder: { src: ['src/a.ts'] },
            nodeStates: { 'src/a.ts': 'expanded' },
          },
        },
      }),
      'utf-8',
    );

    expect(readGraphUiState(path, 'standard')).toEqual({
      railOrder: ['src'],
      pinOrder: { src: ['src/a.ts'] },
      nodeStates: { 'src/a.ts': 'expanded' },
      symbolStates: {},
      railColumns: {},
      hiddenRails: [],
      foldedSections: {},
    });

    writeFileSync(
      path,
      JSON.stringify({
        version: 2,
        graphs: {
          standard: {
            railOrder: ['src'],
            pinOrder: { src: ['src/a.ts'] },
            nodeStates: { 'src/a.ts': 'expanded' },
            railColumns: { src: 2 },
            hiddenRails: [],
            foldedSections: {},
          },
        },
      }),
      'utf-8',
    );

    expect(readGraphUiState(path, 'standard')).toEqual({
      railOrder: ['src'],
      pinOrder: { src: ['src/a.ts'] },
      nodeStates: { 'src/a.ts': 'expanded' },
      symbolStates: {},
      railColumns: { src: 2 },
      hiddenRails: [],
      foldedSections: {},
    });

    writeGraphUiState(path, 'standard', readGraphUiState(path, 'standard'));
    expect(JSON.parse(readFileSync(path, 'utf-8')).version).toBe(3);
  });

  test('returns empty for a missing file or unknown graph', () => {
    const path = tempFile();
    expect(readGraphUiState(path, 'standard')).toEqual(emptyGraphUiState());

    writeGraphUiState(path, 'standard', emptyGraphUiState());
    expect(readGraphUiState(path, 'other')).toEqual(emptyGraphUiState());
  });

  test('falls back to empty for corrupt JSON or a future version', () => {
    const path = tempFile();
    writeGraphUiState(path, 'standard', {
      railOrder: ['src'],
      pinOrder: {},
      nodeStates: {},
    });

    writeFileSync(path, '{not json', 'utf-8');
    expect(readGraphUiState(path, 'standard')).toEqual(emptyGraphUiState());

    writeFileSync(path, JSON.stringify({ version: 999, graphs: { standard: { railOrder: ['x'] } } }));
    expect(readGraphUiState(path, 'standard')).toEqual(emptyGraphUiState());
  });

  test('sanitizes and persists sparse community lens preferences', () => {
    const path = tempFile();

    // Default lens preference is omitted sparsely.
    const defaultLens = sanitizeGraphUiState({
      lens: { lensId: 'coupling', couplingResolution: 1.0, recencyBands: 4 },
    });
    expect(defaultLens.lens).toBeUndefined();

    // Out-of-range and invalid lens values are clamped/fallback cleanly.
    const clamped = sanitizeGraphUiState({
      lens: { lensId: 'not-a-valid-lens', couplingResolution: 9.9, recencyBands: 1 },
    });
    expect(clamped.lens).toEqual({
      lensId: 'coupling',
      couplingResolution: 2.5,
      recencyBands: 2,
    });

    // Non-default built-in and custom lens ids round-trip cleanly.
    const saved = writeGraphUiState(path, 'standard', {
      ...emptyGraphUiState(),
      lens: { lensId: 'recency', couplingResolution: 1.6, recencyBands: 5 },
    });
    expect(saved.lens).toEqual({
      lensId: 'recency',
      couplingResolution: 1.6,
      recencyBands: 5,
    });
    expect(readGraphUiState(path, 'standard').lens).toEqual(saved.lens);

    const customLens = sanitizeGraphUiState({
      lens: { lensId: 'custom:mvc', couplingResolution: 1.0, recencyBands: 4 },
    });
    expect(customLens.lens?.lensId).toBe('custom:mvc');
  });

  test('leaves no temporary files behind', () => {
    const path = tempFile();
    writeGraphUiState(path, 'standard', emptyGraphUiState());
    const files = readdirSync(join(path, '..'));
    expect(files.some((file) => file.endsWith('.tmp'))).toBe(false);
  });
});
