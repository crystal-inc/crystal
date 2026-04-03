import { describe, it, expect } from 'vitest';
import { TextMeasurer } from '../../src/shapes/TextMeasurer';

describe('TextMeasurer', () => {
  const style = {
    fontFamily: 'Arial',
    fontSize: 16,
    fontWeight: 400,
    lineHeight: 19.2, // 16 * 1.2
  };

  it('returns empty metrics for empty string', () => {
    const m = new TextMeasurer();
    const metrics = m.measure('', style, null);
    expect(metrics.lines).toHaveLength(1);
    expect(metrics.lines[0]!.text).toBe('');
    expect(metrics.cursorSlots).toHaveLength(1);
    expect(metrics.cursorSlots[0]!.x).toBe(0);
  });

  it('creates correct number of cursor slots for simple text', () => {
    const m = new TextMeasurer();
    const metrics = m.measure('Hello', style, null);
    expect(metrics.lines).toHaveLength(1);
    expect(metrics.lines[0]!.text).toBe('Hello');
    expect(metrics.cursorSlots).toHaveLength(6);
  });

  it('cursor slots have increasing x positions', () => {
    const m = new TextMeasurer();
    const metrics = m.measure('Hello', style, null);
    for (let i = 1; i < metrics.cursorSlots.length; i++) {
      expect(metrics.cursorSlots[i]!.x).toBeGreaterThan(metrics.cursorSlots[i - 1]!.x);
    }
  });

  it('wraps text when wrapWidth is set', () => {
    const m = new TextMeasurer();
    const metrics = m.measure('Hello World Test', style, 40);
    expect(metrics.lines.length).toBeGreaterThan(1);
  });

  it('does not wrap when wrapWidth is null (auto-width)', () => {
    const m = new TextMeasurer();
    const metrics = m.measure('Hello World This Is A Long Text', style, null);
    expect(metrics.lines).toHaveLength(1);
  });

  it('hitTest returns 0 for click before first character', () => {
    const m = new TextMeasurer();
    const metrics = m.measure('Hello', style, null);
    const pos = m.hitTestPoint(metrics, -10, 5);
    expect(pos).toBe(0);
  });

  it('hitTest returns length for click after last character', () => {
    const m = new TextMeasurer();
    const metrics = m.measure('Hello', style, null);
    const pos = m.hitTestPoint(metrics, 9999, 5);
    expect(pos).toBe(5);
  });

  it('findWordBoundary returns word boundaries', () => {
    const m = new TextMeasurer();
    const [start, end] = m.findWordBoundary('Hello World', 2);
    expect(start).toBe(0);
    expect(end).toBe(5);
  });

  it('findWordBoundary handles word at end', () => {
    const m = new TextMeasurer();
    const [start, end] = m.findWordBoundary('Hello World', 8);
    expect(start).toBe(6);
    expect(end).toBe(11);
  });

  it('findLineBoundary returns line start and end', () => {
    const m = new TextMeasurer();
    const metrics = m.measure('Hello World', style, null);
    const [start, end] = m.findLineBoundary(metrics, 3);
    expect(start).toBe(0);
    expect(end).toBe(11);
  });
});
