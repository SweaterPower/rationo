import { describe, it, expect } from 'vitest';
import { parseIfMatch, IfMatchError } from '../utils/version.js';

/**
 * Unit tests for the `If-Match` reader. The interesting part is the boundary
 * between "no guard" (absent header → last-write-wins) and "broken guard"
 * (present but unreadable → 400): a broken guard must never look absent.
 */
describe('parseIfMatch', () => {
  it('returns undefined when the client sent no header', () => {
    expect(parseIfMatch(undefined)).toBeUndefined();
    expect(parseIfMatch(null)).toBeUndefined();
    expect(parseIfMatch('')).toBeUndefined();
    expect(parseIfMatch('   ')).toBeUndefined();
  });

  it('reads a plain version number', () => {
    expect(parseIfMatch('3')).toBe(3);
    expect(parseIfMatch(' 12 ')).toBe(12);
  });

  it('reads a quoted entity tag and a weak tag', () => {
    expect(parseIfMatch('"4"')).toBe(4);
    expect(parseIfMatch('W/"4"')).toBe(4);
  });

  it('rejects free text instead of parsing digits out of it', () => {
    // `parseInt('version-3')` would have yielded NaN and the guard silently
    // disappeared; `parseInt('abc3')` used to yield 3 — a made-up version.
    expect(() => parseIfMatch('garbage')).toThrow(IfMatchError);
    expect(() => parseIfMatch('version-3')).toThrow(IfMatchError);
    expect(() => parseIfMatch('abc3')).toThrow(IfMatchError);
  });

  it('rejects lists, ranges and decimals', () => {
    expect(() => parseIfMatch('1, 2')).toThrow(IfMatchError);
    expect(() => parseIfMatch('1-3')).toThrow(IfMatchError);
    expect(() => parseIfMatch('1.5')).toThrow(IfMatchError);
    expect(() => parseIfMatch('-1')).toThrow(IfMatchError);
    expect(() => parseIfMatch('0')).toThrow(IfMatchError);
  });

  it('keeps the original value in the message so the caller can see it', () => {
    expect(() => parseIfMatch('garbage')).toThrow(/"garbage"/);
  });
});
