import { useMemo } from 'react';
import { expandShorthandToCorners } from '@repo/ui-kit/inputs/parseCssShorthand';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { commonOrMixed, type WithMixed } from '@/features/editor/core/utils/mixed';
import type { BaseNode, NodeComponents } from '@repo/engine/nodes';

type RadiusValue = number | [number, number, number, number];

function radiusEq(a: RadiusValue, b: RadiusValue): boolean {
  if (typeof a === 'number' && typeof b === 'number') return a === b;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
  }
  return false;
}

/**
 * Reactive corner-radius bindings for a selection.
 *
 * Multi-id behaviour: per-corner mode is reported only when every node carries
 * the same shape (uniform vs tuple). When shapes differ, callers treat the
 * read as MIXED. Writes fan out to every id.
 */
export function useCornerRadius(ids: readonly string[]) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const doc = useWorkspaceDoc();
  const nodes = useSceneNodes(ids);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const read = <T,>(
    reader: (n: BaseNode) => T,
    eq: (a: T, b: T) => boolean = Object.is,
  ): WithMixed<T> | undefined =>
    commonOrMixed(
      ids,
      (id) => {
        const n = nodeById.get(id);
        return n ? reader(n) : (undefined as unknown as T);
      },
      eq,
    );

  const writeRadius = (label: string, value: RadiusValue) => {
    const partial: Partial<NonNullable<NodeComponents['cornerRadius']>> = {
      cornerRadius: value,
    };
    if (ids.length === 0) return;
    if (ids.length === 1) {
      updateComponent(ids[0], 'cornerRadius', partial);
      return;
    }
    doc
      .atomic(label, () => {
        for (const id of ids) updateComponent(id, 'cornerRadius', partial);
      })
      .catch((e: unknown) => console.error(`${label} failed:`, e));
  };

  const writeSmoothing = (label: string, value: number) => {
    const partial: Partial<NonNullable<NodeComponents['cornerSmoothing']>> = {
      cornerSmoothing: value,
    };
    if (ids.length === 0) return;
    if (ids.length === 1) {
      updateComponent(ids[0], 'cornerSmoothing', partial);
      return;
    }
    doc
      .atomic(label, () => {
        for (const id of ids) updateComponent(id, 'cornerSmoothing', partial);
      })
      .catch((e: unknown) => console.error(`${label} failed:`, e));
  };

  const cr = read<RadiusValue>(
    (n) => n.components.cornerRadius?.cornerRadius ?? 0,
    radiusEq,
  );
  const cs = read((n) => n.components.cornerSmoothing?.cornerSmoothing ?? 0);
  // For UI shaping we degrade MIXED reads to the first node's value — the
  // section component can detect MIXED and surface it visually if needed.
  const concreteCr: RadiusValue = (() => {
    if (cr === undefined || cr === ('symbol' as never)) return 0;
    if (typeof cr === 'symbol') return 0;
    return cr as RadiusValue;
  })();

  const perCorner = Array.isArray(concreteCr);
  const values: [number, number, number, number] = perCorner
    ? (concreteCr as [number, number, number, number])
    : [concreteCr as number, concreteCr as number, concreteCr as number, concreteCr as number];
  const hasRadius = perCorner ? values.some((v) => v > 0) : (concreteCr as number) > 0;

  return {
    /** Raw multi-selection read of cornerRadius — may be `MIXED`. */
    cornerRadius: cr,
    /** Raw multi-selection read of cornerSmoothing — may be `MIXED`. */
    cornerSmoothing: cs,
    perCorner,
    values,
    uniformValue: typeof concreteCr === 'number' ? concreteCr : values[0],
    hasRadius,
    smoothing: typeof cs === 'number' ? cs : 0,
    toggleMode: () => {
      if (perCorner) {
        writeRadius('Edit selection: Corner radius mode', values[0]);
      } else {
        const v = typeof concreteCr === 'number' ? concreteCr : 0;
        writeRadius('Edit selection: Corner radius mode', [v, v, v, v]);
      }
    },
    setUniform: (v: number) => {
      writeRadius('Edit selection: Corner radius', v);
    },
    /** Apply a CSS-style shorthand (1/2/3/4 values). 1 value → uniform scalar;
     *  2-4 values → expanded tuple per CSS border-radius rules. */
    setShorthand: (parsed: number[]) => {
      if (parsed.length === 1) {
        writeRadius('Edit selection: Corner radius', parsed[0]!);
        return;
      }
      const c = expandShorthandToCorners(parsed);
      writeRadius('Edit selection: Corner radius', [
        c.topLeft,
        c.topRight,
        c.bottomRight,
        c.bottomLeft,
      ]);
    },
    setCorner: (index: number, v: number) => {
      const next = [values[0], values[1], values[2], values[3]] as [
        number,
        number,
        number,
        number,
      ];
      next[index] = v;
      writeRadius('Edit selection: Corner radius', next);
    },
    setSmoothing: (v: number) => {
      writeSmoothing('Edit selection: Corner smoothing', Math.max(0, Math.min(1, v / 100)));
    },
  };
}
