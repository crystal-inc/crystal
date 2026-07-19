/**
 * `defaultTargetsForVariable` returns the binding targets that a left-click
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
 * `applyVariable`; this helper only describes the click-without-context
 * default.
 */
import { uniformValue } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import { defaultTargetsForVariable } from '../../src/variables/apply';
import { createNode } from '../../src/nodes/factory';
import { uniformCornerRadius } from '../../src/nodes/components/CornerRadius';

const FILL = { paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, opacity: 1, visible: true, blendMode: 'normal' } as const;
const STROKE = { paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, weight: uniformValue(1), opacity: 1, visible: true, blendMode: 'normal', position: 'center' } as const;

describe('defaultTargetsForVariable', () => {
  it('sizing fans out to width AND height', () => {
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    const targets = defaultTargetsForVariable(rect, 'sizing');
    expect(targets).toEqual([
      { kind: 'transform', field: 'width' },
      { kind: 'transform', field: 'height' },
    ]);
  });

  it('borderRadius defaults to a single "all" target', () => {
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    rect.components.cornerRadius = { cornerRadius: uniformCornerRadius(0) };
    const targets = defaultTargetsForVariable(rect, 'borderRadius');
    expect(targets).toEqual([{ kind: 'cornerRadius', field: 'all' }]);
  });

  it('borderWidth fans out to every stroke', () => {
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    rect.components.strokes = {
      strokes: [
        { ...STROKE, referenceId: 'stroke-A' },
        { ...STROKE, referenceId: 'stroke-B' },
      ],
    };
    const targets = defaultTargetsForVariable(rect, 'borderWidth');
    expect(targets).toEqual([
      { kind: 'stroke', strokeKey: 'stroke-A', field: 'width', itemIndex: 0 },
      { kind: 'stroke', strokeKey: 'stroke-B', field: 'width', itemIndex: 1 },
    ]);
  });

  it('color defaults to the first fill (TS parity: left-click = fill)', () => {
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    rect.components.fills = { fills: [{ ...FILL, referenceId: 'fill-A' }] };
    rect.components.strokes = { strokes: [{ ...STROKE, referenceId: 'stroke-A' }] };
    const targets = defaultTargetsForVariable(rect, 'color');
    expect(targets).toEqual([{ kind: 'fill', fillKey: 'fill-A', field: 'paint', itemIndex: 0 }]);
  });

  it('returns [] when no target exists (e.g. fontSize on a non-text node)', () => {
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    expect(defaultTargetsForVariable(rect, 'fontSize')).toEqual([]);
    expect(defaultTargetsForVariable(rect, 'lineHeight')).toEqual([]);
    expect(defaultTargetsForVariable(rect, 'letterSpacing')).toEqual([]);
  });

  it('opacity defaults to layer opacity (any node)', () => {
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    expect(defaultTargetsForVariable(rect, 'opacity')).toEqual([
      { kind: 'appearance', field: 'opacity' },
    ]);
  });
});
