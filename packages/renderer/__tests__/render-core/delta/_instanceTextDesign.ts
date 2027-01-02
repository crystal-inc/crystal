/**
 * Shared fixtures for instance occurrence text past one wire batch's
 * measurement budget: a hugging component with one overridable label, many
 * instances overriding it, a provider that sizes overrides, and a mirror of the
 * boxes the delta stream delivers.
 */
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { componentLayerId } from '@repo/engine/scene';
import {
  createInstanceNode,
  setPlainTextOnYFragment,
} from '@repo/engine/nodes';
import { setActiveTextLayoutMetricsProvider } from '../../../src/text-metrics';
import type { TextLayoutMetricsRequest } from '../../../src/text-metrics/types';
import {
  CORE_OFFSETS,
  HEADER_SIZE,
  OPS,
  RECORD_TAG_V2_SIZE,
} from '../../../src/render-core/generated/deltaLayoutV2';

/** The render-core mirror, reduced to each node's last upserted box. */
export class BoxMirror {
  private readonly boxes = new Map<number, { w: number; h: number }>();

  apply(buffer: ArrayBuffer): void {
    const view = new DataView(buffer);
    let off = HEADER_SIZE;
    while (off < view.byteLength) {
      const op = view.getUint8(off);
      const bodyLen = view.getUint32(off + 4, true);
      const body = off + RECORD_TAG_V2_SIZE;
      if (op === OPS.UPSERT) {
        this.boxes.set(view.getUint32(body + CORE_OFFSETS.id, true), {
          w: view.getFloat32(body + CORE_OFFSETS.w, true),
          h: view.getFloat32(body + CORE_OFFSETS.h, true),
        });
      }
      off = body + bodyLen;
    }
  }

  /** Every box the mirror currently holds. */
  all(): readonly { w: number; h: number }[] {
    return [...this.boxes.values()];
  }

  get(id: number | undefined) {
    return id === undefined ? undefined : this.boxes.get(id);
  }
}

const ZERO_PADDING = { top: 0, right: 0, bottom: 0, left: 0 } as const;

const HUG_ROW = {
  mode: 'flex',
  direction: 'horizontal',
  sizing: { horizontal: 'hug', vertical: 'hug' },
  alignment: { horizontal: 'start', vertical: 'start' },
  distribution: { mode: 'packed', gap: 0 },
  wrap: false,
  counterAxis: { mode: 'auto' },
  stacking: 'last-on-top',
  padding: { top: 5, right: 5, bottom: 5, left: 5 },
  strokesIncludedInLayout: true,
} as const;

function cardId(index: number): string {
  return `card-${String(index).padStart(3, '0')}`;
}

/** A hugging one-label component and `count` instances overriding the label. */
export function cardDesign(
  count: number,
  options: {
    readonly inColumn?: boolean;
    readonly overrideFor?: (index: number) => string;
    /** Leave the instances to `addInstances`, to land them as a later update. */
    readonly deferInstances?: boolean;
  } = {},
) {
  const graph = createStandaloneSceneGraph();
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  set.id = 'set';
  graph.addNode(set);
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
    children: { clipContent: false, flexLayout: HUG_ROW },
  });
  variant.id = 'variant';
  graph.addNode(variant, set.id);
  const labelLayer = componentLayerId('label');
  const label = createTestNode('text', {
    componentLayer: { id: labelLayer },
    transform: { x: 5, y: 5, width: 20, height: 10 },
  });
  label.id = 'label';
  label.components.text!.autoResize = 'auto-both';
  setPlainTextOnYFragment(label.components.text!.doc, 'Base');
  graph.addNode(label, variant.id);

  let columnId: string | undefined;
  if (options.inColumn) {
    const column = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 10, height: 10 },
      children: {
        clipContent: false,
        flexLayout: {
          ...HUG_ROW,
          direction: 'vertical',
          padding: ZERO_PADDING,
        },
      },
    });
    column.id = 'column';
    graph.addNode(column);
    columnId = column.id;
  }
  const instanceIds: string[] = [];
  const addInstances = () =>
    graph.batchUpdate(() => {
      for (let index = 0; index < count; index += 1) {
        const instance = createInstanceNode({
          transform: {
            x: 0,
            y: index * 40,
            width: 30,
            height: 20,
            rotation: 0,
          },
          componentSetId: set.id,
          variantId: variant.id,
        });
        instance.id = cardId(index);
        instance.components.instanceOverrides = {
          properties: [
            {
              layerPath: [labelLayer],
              property: { kind: 'text-field', field: 'content' },
              value: {
                kind: 'value',
                value:
                  options.overrideFor?.(index) ??
                  `Card ${index}: ${'override '.repeat(15)}`,
              },
            },
          ],
        };
        graph.addNode(instance, columnId);
      }
    });
  for (let index = 0; index < count; index += 1)
    instanceIds.push(cardId(index));
  if (!options.deferInstances) addInstances();
  return { graph, instanceIds, columnId, addInstances };
}

/** Every override measures `width` × 20; the base label measures 20 × 10. */
export function overrideProvider(width = 120) {
  const requests: TextLayoutMetricsRequest[] = [];
  setActiveTextLayoutMetricsProvider({
    internFont: () => 1,
    measureText: (request) => {
      requests.push(request);
      const overridden = new TextDecoder()
        .decode(request.document)
        .includes('override');
      return {
        revision: request.revision,
        logicalSize: overridden
          ? { width, height: 20 }
          : { width: 20, height: 10 },
        firstLine: { blockSize: 20, baselineFromTop: 15 },
      };
    },
  });
  return requests;
}
