/**
 * The CORE-blend container gate (`coreBlendMode` / `CONTAINER_WIRE_KINDS`) is
 * DATA-DRIVEN off the engine's `typeConfig.parenting.acceptsChildren`, never a
 * hand-listed set of kinds. A container with a `'normal'` blend maps to
 * `pass-through` (a normal container does not flatten its children into an
 * isolated group); everything else maps through `BLEND_MODES`.
 *
 * This suite is the DRIFT ALARM. The expected container set below is recomputed
 * INDEPENDENTLY from the engine's authoritative `NODE_TYPES` list — so if
 * someone ever re-hardcodes `CONTAINER_WIRE_KINDS` to a literal set (or forgets
 * to include a newly-added `acceptsChildren` type), the two diverge and this
 * fails. Only a type that genuinely carries the config can be a container —
 * nothing else can accidentally get in.
 */
import { describe, it, expect } from 'vitest';
import { NODE_TYPES, getParentingConfigByType, type NodeType } from '@repo/engine/nodes';
import { KINDS_V2, BLEND_MODES } from '../../../src/render-core/generated/deltaLayoutV2';
import { CONTAINER_WIRE_KINDS, coreBlendMode } from '../../../src/render-core/delta/DeltaSerializerV2';

// Independent recomputation — derived from the engine, NOT from
// CONTAINER_WIRE_KINDS. If the serializer's set drifts from this, the equality
// assertion below breaks.
const expectedContainerKinds = new Set(
  NODE_TYPES.filter((t) => getParentingConfigByType(t).acceptsChildren).map((t) => KINDS_V2[t]),
);

const sorted = (s: Iterable<number>): number[] => [...s].sort((a, b) => a - b);

describe('container-blend gate is derived from typeConfig.acceptsChildren', () => {
  it('CONTAINER_WIRE_KINDS equals EXACTLY the wire kinds of every acceptsChildren NodeType', () => {
    expect(sorted(CONTAINER_WIRE_KINDS)).toEqual(sorted(expectedContainerKinds));
  });

  it('today that set is exactly frame + section + group (snapshot of current types)', () => {
    expect(sorted(CONTAINER_WIRE_KINDS)).toEqual(
      sorted([KINDS_V2.frame, KINDS_V2.section, KINDS_V2.group]),
    );
  });

  it('every included kind maps back to a NodeType whose config genuinely opts in', () => {
    const kindToName = new Map<number, string>(
      Object.entries(KINDS_V2).map(([name, num]) => [num, name]),
    );
    for (const kind of CONTAINER_WIRE_KINDS) {
      const name = kindToName.get(kind);
      expect(name).toBeDefined();
      // Must be a real NodeType (excludes synthetic wire kinds like `instance`)…
      expect(NODE_TYPES).toContain(name as NodeType);
      // …and its typeConfig must actually declare it a container.
      expect(getParentingConfigByType(name as NodeType).acceptsChildren).toBe(true);
    }
  });

  it("container + 'normal' → pass-through", () => {
    for (const kind of [KINDS_V2.frame, KINDS_V2.section, KINDS_V2.group]) {
      expect(coreBlendMode(kind, 'normal')).toBe(BLEND_MODES['pass-through']);
    }
  });

  it("non-container + 'normal' → normal (rect / text / instance / ellipse / image never pass-through)", () => {
    for (const kind of [
      KINDS_V2.rect,
      KINDS_V2.text,
      KINDS_V2.instance,
      KINDS_V2.ellipse,
      KINDS_V2.image,
      KINDS_V2.line,
      KINDS_V2.path,
      KINDS_V2.slice,
    ]) {
      expect(coreBlendMode(kind, 'normal')).toBe(BLEND_MODES.normal);
    }
  });

  it('a non-normal blend is passed straight through for containers AND leaves alike', () => {
    expect(coreBlendMode(KINDS_V2.frame, 'multiply')).toBe(BLEND_MODES.multiply);
    expect(coreBlendMode(KINDS_V2.section, 'screen')).toBe(BLEND_MODES.screen);
    expect(coreBlendMode(KINDS_V2.rect, 'multiply')).toBe(BLEND_MODES.multiply);
  });
});
