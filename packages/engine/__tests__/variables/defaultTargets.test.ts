/**
 * `defaultTargetsForToken` returns the binding targets that a left-click
 * apply should fan out to — matches Tokens Studio's default behaviour.
 *
 *   sizing       → [width, height]              (fan-out: both axes)
 *   borderWidth  → every stroke's width         (fan-out: all sides)
 *   borderRadius → [cornerRadius.all]           (single — writes 4 corners internally)
 *   color        → [first fill]                 (single — TS default: "fill")
 *   spacing      → [gap]                        (single — TS default: "gap")
 *   text fields  → [single field]               (single)
 *
 * Right-click overrides go through the explicit `target` option on
 * `applyToken`; this helper only describes the click-without-context
 * default.
 */
import { uniformValue } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import { defaultTargetsForToken } from '../../src/variables/apply';
import { createNode } from '../../src/nodes/factory';


const FILL = { paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, opacity: 1, visible: true, blendMode: 'normal' } as const;
const STROKE = { paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, weight: uniformValue(1), opacity: 1, visible: true, blendMode: 'normal', position: 'center' } as const;

describe('defaultTargetsForToken', () => {
  it('sizing fans out to width AND height', () => {
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    const targets = defaultTargetsForToken(rect, 'sizing');
    expect(targets).toEqual([
      { kind: 'transform', field: 'width' },
      { kind: 'transform', field: 'height' },
    ]);
  });

  it('borderRadius defaults to a single "all" target', () => {
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    rect.components.cornerRadius = { cornerRadius: uniformValue(0) };
    const targets = defaultTargetsForToken(rect, 'borderRadius');
    expect(targets).toEqual([{ kind: 'cornerRadius', field: 'all' }]);
  });

  it('borderWidth fans out to every stroke', () => {
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    rect.components.strokes = {
      strokes: [
        { ...STROKE, referenceId: 'stroke-A' },
        { ...STROKE, referenceId: 'stroke-B' },
      ],
    };
    const targets = defaultTargetsForToken(rect, 'borderWidth');
    expect(targets).toEqual([
      { kind: 'stroke', strokeKey: 'stroke-A', field: 'width', itemIndex: 0 },
      { kind: 'stroke', strokeKey: 'stroke-B', field: 'width', itemIndex: 1 },
    ]);
  });

  it('color defaults to the first fill (TS parity: left-click = fill)', () => {
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    rect.components.fills = { fills: [{ ...FILL, referenceId: 'fill-A' }] };
    rect.components.strokes = { strokes: [{ ...STROKE, referenceId: 'stroke-A' }] };
    const targets = defaultTargetsForToken(rect, 'color');
    expect(targets).toEqual([{ kind: 'fill', fillKey: 'fill-A', field: 'paint', itemIndex: 0 }]);
  });

  it('returns [] when no target exists (e.g. fontSize on a non-text node)', () => {
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    expect(defaultTargetsForToken(rect, 'fontSize')).toEqual([]);
    expect(defaultTargetsForToken(rect, 'lineHeight')).toEqual([]);
    expect(defaultTargetsForToken(rect, 'letterSpacing')).toEqual([]);
  });

  it('opacity defaults to layer opacity (any node)', () => {
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    expect(defaultTargetsForToken(rect, 'opacity')).toEqual([
      { kind: 'appearance', field: 'opacity' },
    ]);
  });
});
