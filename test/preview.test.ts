import { describe, expect, test } from 'bun:test';
import {
  buildUnifiedDiffFromTexts,
  parseUnifiedDiff,
} from '../packages/ui/src/preview/diff-utils.js';
import { previewLine, sessionFileAddress } from '../hosts/dsh/src/preview.js';

describe('sessionFileAddress', () => {
  test('builds a session-scoped file address', () => {
    expect(sessionFileAddress('s1', 'src/a.ts')).toBe('dsh-resource://file/session/s1/src/a.ts');
  });

  test('encodes every segment and keeps reserved characters safe', () => {
    expect(sessionFileAddress('session 1', 'src/a b#c?.ts')).toBe(
      'dsh-resource://file/session/session%201/src/a%20b%23c%3F.ts',
    );
  });

  test('normalizes leading ./ and Windows separators', () => {
    expect(sessionFileAddress('s1', './src\\deep\\a.ts')).toBe(
      'dsh-resource://file/session/s1/src/deep/a.ts',
    );
  });

  test('keeps unicode encoded and drive-letter colons literal', () => {
    expect(sessionFileAddress('s1', 'src/ü.ts')).toBe(
      'dsh-resource://file/session/s1/src/%C3%BC.ts',
    );
    expect(sessionFileAddress('s1', 'C:/project/a.ts')).toBe(
      'dsh-resource://file/session/s1/C:/project/a.ts',
    );
  });
});

describe('previewLine', () => {
  test('converts L-locations to 1-based lines', () => {
    expect(previewLine('L68')).toBe(68);
    expect(previewLine(' L1 ')).toBe(1);
    expect(previewLine('L12-L15')).toBe(12);
    expect(previewLine('68')).toBe(undefined);
    expect(previewLine(null)).toBe(undefined);
  });
});

describe('@breadboard/ui/preview diff utilities', () => {
  test('parseUnifiedDiff parses modified, added, deleted, and binary patches accurately', () => {
    const patch = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1111111..2222222 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,3 +1,4 @@',
      ' export const a = 1;',
      '-export const b = 2;',
      '+export const b = 20;',
      '+export const c = 30;',
      ' export const d = 4;',
      '\\ No newline at end of file',
    ].join('\n');

    const parsed = parseUnifiedDiff(patch);
    expect(parsed.status).toBe('modified');
    expect(parsed.binary).toBe(false);
    expect(parsed.additions).toBe(2);
    expect(parsed.deletions).toBe(1);
    expect(parsed.hunks).toHaveLength(1);
    expect(parsed.hunks[0]!.lines).toEqual([
      { kind: 'context', oldLine: 1, newLine: 1, text: 'export const a = 1;' },
      { kind: 'delete', oldLine: 2, newLine: null, text: 'export const b = 2;' },
      { kind: 'add', oldLine: null, newLine: 2, text: 'export const b = 20;' },
      { kind: 'add', oldLine: null, newLine: 3, text: 'export const c = 30;' },
      { kind: 'context', oldLine: 3, newLine: 4, text: 'export const d = 4;' },
    ]);

    const deletedPatch = [
      'diff --git a/old.ts b/old.ts',
      'deleted file mode 100644',
      '--- a/old.ts',
      '+++ /dev/null',
      '@@ -1,2 +0,0 @@',
      '-const x = 1;',
      '-const y = 2;',
    ].join('\n');
    const del = parseUnifiedDiff(deletedPatch);
    expect(del.status).toBe('deleted');
    expect(del.deletions).toBe(2);
    expect(del.additions).toBe(0);

    const bin = parseUnifiedDiff('Binary files a/img.png and b/img.png differ\n');
    expect(bin.binary).toBe(true);
    expect(bin.status).toBe('modified');
  });

  test('buildUnifiedDiffFromTexts builds accurate multi-hunk diffs and handles add/delete/equal', () => {
    const baseLines = Array.from({ length: 20 }, (_, i) => `const line${i + 1} = ${i + 1};`);
    const nextLines = [...baseLines];
    nextLines[1] = 'const line2 = 200;';
    nextLines[17] = 'const line18 = 1800;';

    const diff = buildUnifiedDiffFromTexts(baseLines.join('\n') + '\n', nextLines.join('\n') + '\n');
    expect(diff.status).toBe('modified');
    expect(diff.additions).toBe(2);
    expect(diff.deletions).toBe(2);
    expect(diff.hunks).toHaveLength(2);
    expect(diff.hunks[0]!.lines.some((l) => l.kind === 'add' && l.newLine === 2)).toBe(true);
    expect(diff.hunks[1]!.lines.some((l) => l.kind === 'add' && l.newLine === 18)).toBe(true);

    const added = buildUnifiedDiffFromTexts(null, 'a\nb\n');
    expect(added.status).toBe('added');
    expect(added.additions).toBe(2);

    const deleted = buildUnifiedDiffFromTexts('a\nb\n', null);
    expect(deleted.status).toBe('deleted');
    expect(deleted.deletions).toBe(2);

    const same = buildUnifiedDiffFromTexts('same\n', 'same\n');
    expect(same.status).toBe('unchanged');
    expect(same.hunks).toHaveLength(0);
  });
});
