/**
 * Compute which property-panel sections should render for a multi-selection.
 *
 * Two policies, both strict on TYPE support — every node's type must support
 * the section, or the section is hidden entirely:
 * - **Strict on instance** (`transform`, `appearance`, `text`, `arrowheads`,
 *   `image`, `autoLayout`) — always `presence: 'all'`; these sections live on
 *   required components or on type-driven shape, no per-instance gating.
 * - **Lenient on instance** (`fill`, `stroke`, `effects`, `cornerRadius`) —
 *   shown as long as at least one node currently has the component instance.
 *   Nodes whose type supports the section but lack the component instance
 *   are reported in `missingIds`; presence flips to `'partial'` so the
 *   section can show "add" affordances for those nodes.
 *
 * Single-selection callers should bypass this helper and use the
 * `ELEMENT_SECTIONS[node.type]` map directly — strict-on-instance for `fill`
 * etc. would be too conservative (a single rect with no fills should still
 * show the Fill section).
 */

import type { SceneGraphLike } from '@repo/engine/scene';
import { hasComponent } from '@repo/engine/nodes';
import { hasAutoLayout } from '@repo/engine/layout';
import {
  ELEMENT_SECTIONS,
  hasFill,
  hasStroke,
  hasCornerRadius,
  hasEffects,
  type SectionType,
} from '@/features/editor/core/constants/elementSections';

export interface MultiSectionState {
  type: SectionType;
  presence: 'all' | 'partial';
  /** Ids whose type supports the component but instance currently lacks it. Empty when presence='all'. */
  missingIds: readonly string[];
}

type EngineNode = NonNullable<ReturnType<SceneGraphLike['getNode']>>;

const LENIENT: Array<{
  type: SectionType;
  runtime: (id: string, g: SceneGraphLike) => boolean;
  typeSupports: (n: EngineNode) => boolean;
}> = [
  {
    type: 'fill',
    runtime: (id, g) => {
      const n = g.getNode(id);
      return !!n && hasComponent(n, 'fills');
    },
    typeSupports: (n) => hasFill(n),
  },
  {
    type: 'stroke',
    runtime: (id, g) => {
      const n = g.getNode(id);
      return !!n && hasComponent(n, 'strokes');
    },
    typeSupports: (n) => hasStroke(n),
  },
  {
    type: 'effects',
    runtime: (id, g) => {
      const n = g.getNode(id);
      return !!n && hasComponent(n, 'effects');
    },
    typeSupports: (n) => hasEffects(n),
  },
  {
    type: 'cornerRadius',
    runtime: (id, g) => {
      const n = g.getNode(id);
      return !!n && hasComponent(n, 'cornerRadius');
    },
    typeSupports: (n) => hasCornerRadius(n),
  },
];

const STRICT: SectionType[] = [
  'transform',
  'constraints',
  'layoutGrid',
  'radialShape',
  'appearance',
  'text',
  'arrowheads',
  'image',
  'autoLayout',
  'export',
];

export function getMultiSelectionSections(
  graph: SceneGraphLike,
  ids: readonly string[],
): readonly MultiSectionState[] {
  if (ids.length === 0) return [];
  const nodes = ids
    .map((id) => graph.getNode(id))
    .filter((n): n is EngineNode => !!n);
  if (nodes.length === 0) return [];

  const out: MultiSectionState[] = [];

  for (const type of STRICT) {
    let included: boolean;
    if (type === 'autoLayout') {
      included = nodes.every((n) => hasAutoLayout(n));
    } else {
      included = nodes.every((n) =>
        ELEMENT_SECTIONS[n.type]?.some((s) => s.type === type),
      );
    }
    if (included) out.push({ type, presence: 'all', missingIds: [] });
  }

  for (const cfg of LENIENT) {
    // Strict on type capability — every node's type must support the section.
    if (!nodes.every((n) => cfg.typeSupports(n))) continue;

    const idsWithComponent: string[] = [];
    const missingIds: string[] = [];
    for (const id of ids) {
      const node = graph.getNode(id);
      if (!node) continue;
      if (cfg.runtime(id, graph)) idsWithComponent.push(id);
      else missingIds.push(id);
    }
    if (idsWithComponent.length === 0) continue;
    out.push({
      type: cfg.type,
      presence: missingIds.length === 0 ? 'all' : 'partial',
      missingIds,
    });
  }
  return out;
}
