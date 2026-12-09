import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import {
  bindingTargetKey,
  parseBindingTargetKey,
  preparePropertySource,
  type BindingTarget,
} from '@repo/engine/tokens';

const currentLayoutTargets = [
  { kind: 'layout', field: 'gap' },
  { kind: 'layout', field: 'counterAxisSpacing' },
  { kind: 'layout', field: 'paddingTop' },
  { kind: 'layout', field: 'paddingRight' },
  { kind: 'layout', field: 'paddingBottom' },
  { kind: 'layout', field: 'paddingLeft' },
  { kind: 'transform', field: 'width' },
  { kind: 'transform', field: 'height' },
  { kind: 'transform', field: 'minWidth' },
  { kind: 'transform', field: 'maxWidth' },
  { kind: 'transform', field: 'minHeight' },
  { kind: 'transform', field: 'maxHeight' },
  { kind: 'appearance-visibility' },
] as const satisfies readonly BindingTarget[];

const currentLayoutTarget = fc.constantFrom(...currentLayoutTargets);

describe('Auto Layout binding invariants', () => {
  it.prop([currentLayoutTarget], { numRuns: 100 })(
    '[AL-PROBE-081] every current bindable layout address round-trips without losing identity',
    (target) => {
      expect(parseBindingTargetKey(bindingTargetKey(target))).toEqual(target);
      const tokenValue =
        target.kind === 'appearance-visibility'
          ? { type: 'boolean' as const, source: 'true' }
          : target.kind === 'layout'
            ? { type: 'spacing' as const, source: '12' }
            : { type: 'sizing' as const, source: '12' };
      const input = {
        sceneTarget: { kind: 'node' as const, nodeId: 'frame' },
        bindingTarget: target,
        tokenSnapshot: {
          values: new Map([['layout.value', tokenValue]]),
          enabledPaths: new Set(['layout.value']),
        },
        environment: { baseFontSize: 16 },
      };
      const bound = preparePropertySource({
        ...input,
        authoredSource: '{layout.value}',
      });
      expect(bound.ok).toBe(true);
      if (bound.ok) {
        expect(bound.value.intents).toContainEqual(
          expect.objectContaining({
            kind: 'set-binding-source',
            binding: target,
          }),
        );
      }
      const unbound = preparePropertySource({
        ...input,
        authoredSource: null,
      });
      expect(unbound.ok).toBe(true);
      if (unbound.ok) {
        expect(unbound.value.resolvedValue).toBeNull();
        expect(unbound.value.intents).toContainEqual(
          expect.objectContaining({
            kind: 'clear-binding',
            binding: target,
          }),
        );
      }
    },
  );

  it.prop(
    [
      fc.constantFrom('gap' as const, 'counterAxisSpacing' as const),
      fc.double({ min: -10_000, max: 10_000, noNaN: true }),
    ],
    { numRuns: 200 },
  )(
    'every finite authored gap materializes once while retaining its source',
    (field, value) => {
      const result = preparePropertySource({
        sceneTarget: { kind: 'node', nodeId: 'frame' },
        bindingTarget: { kind: 'layout', field },
        authoredSource: '{layout.value}',
        tokenSnapshot: {
          values: new Map([
            ['layout.value', { type: 'spacing', source: String(value) }],
          ]),
          enabledPaths: new Set(['layout.value']),
        },
        environment: { baseFontSize: 16 },
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.resolvedValue).toBe(Object.is(value, -0) ? 0 : value);
      expect(result.value.intents[1]).toMatchObject({
        kind: 'set-binding-source',
        source: { source: '{layout.value}' },
      });
    },
  );
});
