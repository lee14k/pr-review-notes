import * as assert from 'assert';
import { resolveAnchor } from '../../noteStore';

function lines(...arr: string[]): string[] { return arr; }

suite('resolveAnchor', () => {
  test('unchanged when anchor still matches', () => {
    const file = lines('a', 'b', 'const x = 1;', 'd');
    const r = resolveAnchor(file, 3, 3, 'const x = 1;');
    assert.deepStrictEqual(r, { kind: 'unchanged' });
  });

  test('relocated when line shifted within window', () => {
    // Inserted two lines above the anchor
    const file = lines('a', 'INSERTED1', 'INSERTED2', 'b', 'const x = 1;', 'd');
    const r = resolveAnchor(file, 3, 3, 'const x = 1;');
    assert.deepStrictEqual(r, { kind: 'relocated', lineStart: 5, lineEnd: 5 });
  });

  test('relocated maintains range size', () => {
    const file = lines('a', 'b', 'INSERT', 'start', 'middle', 'end', 'd');
    const r = resolveAnchor(file, 1, 3, 'start');
    assert.deepStrictEqual(r, { kind: 'relocated', lineStart: 4, lineEnd: 6 });
  });

  test('orphaned when snippet not found anywhere', () => {
    const file = lines('a', 'b', 'c', 'd');
    const r = resolveAnchor(file, 2, 2, 'NOT THERE');
    assert.deepStrictEqual(r, { kind: 'orphaned' });
  });

  test('orphaned when multiple matches exist within window', () => {
    // Original line was 'foo' but is now 'CHANGED'. 'foo' still appears multiple
    // times nearby — algorithm cannot disambiguate, so orphaned.
    const file = lines('foo', 'foo', 'CHANGED', 'foo', 'foo');
    const r = resolveAnchor(file, 3, 3, 'foo');
    assert.deepStrictEqual(r, { kind: 'orphaned' });
  });

  test('relocated via full-file scan when only one global match exists outside window', () => {
    // Build a file >40 lines so the unique match falls outside ±20 of original line 5
    const noisy = Array.from({ length: 50 }, (_, i) => `line ${i}`);
    noisy.push('UNIQUE_TARGET');
    // anchor was originally at line 5 (1-indexed)
    const r = resolveAnchor(noisy, 5, 5, 'UNIQUE_TARGET');
    assert.deepStrictEqual(r, { kind: 'relocated', lineStart: 51, lineEnd: 51 });
  });

  test('whitespace-only differences are ignored (trim)', () => {
    const file = lines('a', '  const x = 1;  ', 'c');
    const r = resolveAnchor(file, 2, 2, 'const x = 1;');
    assert.deepStrictEqual(r, { kind: 'unchanged' });
  });

  test('window scan: unique in-window match resolves without full-file scan', () => {
    // Snippet appears within window once, and once outside window — pick the in-window one
    const noisy = Array.from({ length: 60 }, (_, i) => `line ${i}`);
    noisy[10] = 'TARGET';
    noisy[55] = 'TARGET';
    const r = resolveAnchor(noisy, 5, 5, 'TARGET'); // window = [1, 25]
    assert.deepStrictEqual(r, { kind: 'relocated', lineStart: 11, lineEnd: 11 });
  });

  test('out-of-bounds lineStart treated as orphaned candidate, falls back to full-file scan', () => {
    const file = lines('a', 'UNIQUE', 'c');
    const r = resolveAnchor(file, 99, 99, 'UNIQUE');
    assert.deepStrictEqual(r, { kind: 'relocated', lineStart: 2, lineEnd: 2 });
  });
});
