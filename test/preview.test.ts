import { describe, expect, test } from 'bun:test';
import { sessionFileAddress } from '../src/client/preview.js';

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
