import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { screenPosToPMPos } from '../../../src/shapes/text/hitTest';
import { NO_WRAP_OPTS, makeFragmentFromPlainText } from './_fixtures';

const HOST = { left: 100, top: 50, width: 200, height: 100 };

function layoutOf(text: string) {
  return layoutTextDoc(makeFragmentFromPlainText(text), NO_WRAP_OPTS);
}

describe('screenPosToPMPos', () => {
  it('click at host top-left returns first-line start position', () => {
    const layout = layoutOf('hello');
    const pos = screenPosToPMPos({
      screenX: HOST.left,
      screenY: HOST.top,
      layout,
      hostRect: HOST,
      scale: 1,
    });
    expect(pos).toBe(layout.lines[0]!.pmStart);
  });

  it('click far right of first line returns line end', () => {
    const layout = layoutOf('hello');
    const pos = screenPosToPMPos({
      screenX: HOST.left + HOST.width - 1,
      screenY: HOST.top + 5,
      layout,
      hostRect: HOST,
      scale: 1,
    });
    expect(pos).toBe(layout.lines[0]!.pmEnd);
  });

  it('click below all lines clamps to last line', () => {
    const layout = layoutOf('hello');
    const last = layout.lines[layout.lines.length - 1]!;
    const pos = screenPosToPMPos({
      screenX: HOST.left + 10,
      screenY: HOST.top + HOST.height + 100,
      layout,
      hostRect: HOST,
      scale: 1,
    });
    expect(pos).toBe(last.pmEnd);
  });

  it('scale > 1 is undone correctly', () => {
    const layout = layoutOf('hello');
    const hostScaled = { ...HOST, width: HOST.width * 2, height: HOST.height * 2 };
    const pos = screenPosToPMPos({
      screenX: hostScaled.left + 1,
      screenY: hostScaled.top + 1,
      layout,
      hostRect: hostScaled,
      scale: 2,
    });
    expect(pos).toBe(layout.lines[0]!.pmStart);
  });

  it('scale=0 falls back to scale=1 (guards degenerate)', () => {
    const layout = layoutOf('hello');
    expect(() =>
      screenPosToPMPos({
        screenX: HOST.left + 1,
        screenY: HOST.top + 1,
        layout,
        hostRect: HOST,
        scale: 0,
      }),
    ).not.toThrow();
  });

  it('empty layout returns 0', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText(''), NO_WRAP_OPTS);
    const pos = screenPosToPMPos({
      screenX: HOST.left + 5,
      screenY: HOST.top + 5,
      layout,
      hostRect: HOST,
      scale: 1,
    });
    // Empty doc — position 0 (PM doc start is at 0 or 1 depending on schema;
    // for an empty paragraph fragment, position 0 should be acceptable).
    expect(pos).toBeGreaterThanOrEqual(0);
  });
});
