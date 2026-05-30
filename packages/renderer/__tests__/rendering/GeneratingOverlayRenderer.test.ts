import { describe, it, expect } from 'vitest';
import { parseGeneratingMarker } from '../../src/rendering/GeneratingOverlayRenderer';

describe('parseGeneratingMarker — ghost', () => {
  it('parses a ghost element marker with active flag', () => {
    const m = parseGeneratingMarker({ kind: 'element', id: 'n1', shape: 'ghost', active: true });
    expect(m).toEqual({ kind: 'element', id: 'n1', shape: 'ghost', active: true, filled: false });
  });
  it('defaults active to false for a ghost marker', () => {
    const m = parseGeneratingMarker({ kind: 'element', id: 'n1', shape: 'ghost' });
    expect(m).toMatchObject({ kind: 'element', id: 'n1', shape: 'ghost', active: false });
  });
  it('still parses legacy shapes (back-compat)', () => {
    expect(parseGeneratingMarker({ kind: 'element', id: 'n1', shape: 'image' })).toMatchObject({ shape: 'image' });
    expect(parseGeneratingMarker({ kind: 'element', id: 'n1', shape: 'plainBorder' })).toMatchObject({ shape: 'plainBorder' });
  });
  it('returns null for malformed values', () => {
    expect(parseGeneratingMarker(null)).toBeNull();
    expect(parseGeneratingMarker({ kind: 'element' })).toBeNull(); // no id
  });
});
