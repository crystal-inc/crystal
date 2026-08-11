import { flipTransform, type FlipAxis } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  type EditIntent,
} from '@repo/engine/operations';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import {
  useSceneNodes,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { useLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import { getNodePanelPosition } from '@/features/editor/ui/properties/utils/nodePanelPosition';
import { flipSelection } from '@/features/editor/core/operations/flipSelection';

/**
 * The transform fields a panel field writes ONE NUMBER onto.
 *
 * Deliberately narrower than `keyof TransformComponent`: that type also admits
 * `flipHorizontal`, which is a boolean, and `skew`, which has no field — and a
 * computed key over the wider type would let a number land in either without the
 * checker saying a word.
 */
type PerElementField = 'x' | 'y' | 'width' | 'height' | 'rotation';
type NumericTransformField = PerElementField | 'skew';

const NUMERIC_TRANSFORM_PROPERTIES = {
  x: { kind: 'component-field', component: 'transform', path: ['x'] },
  y: { kind: 'component-field', component: 'transform', path: ['y'] },
  width: { kind: 'component-field', component: 'transform', path: ['width'] },
  height: { kind: 'component-field', component: 'transform', path: ['height'] },
  rotation: {
    kind: 'component-field',
    component: 'transform',
    path: ['rotation'],
  },
  skew: { kind: 'component-field', component: 'transform', path: ['skew'] },
} as const;

const QUARTER_TURN_DEGREES = 90;

/**
 * Reactive transform bindings for a selection.
 *
 * Every write — single or multi, scrub or typed — produces exact transform
 * property intents and hands them to the live-edit binding: a scrub previews
 * each batch on the LocalScene overlay every frame and
 * collapses to ONE labeled undo entry on release (pause-proof); a typed edit
 * writes a single atomic. Semantic values are canonical LOCAL component values;
 * projection and commit share that contract. For a line/arrow, X/Y are the
 * minimum endpoint coordinates; changing either translates the stored canonical
 * transform without changing its length or rotation.
 *
 * EVERY FIELD WRITES PER ELEMENT, AND SO DOES A MULTI-SELECTION. Typing a number
 * sets it on each selected element independently: three elements at 10°, 45° and
 * 80° all become 30° when 30 is typed, each spinning about its own centre and
 * none of them moving; and typing one X STACKS the whole selection on that
 * coordinate, so two elements 300 apart end up on top of one another. MEASURED —
 * probe N1 (X and width, with numbers) and R4 (rotation, in prose);
 * `__tests__/.../__goldens__/panelTransformFields.ts` carries the readings.
 *
 * SO THE PANEL IS NOT A SECOND SPELLING OF THE CANVAS GESTURE, and it does not
 * route through the selection-scope pipeline that `@repo/renderer` drives. A
 * rotate DRAG snaps the orientation of the scope whose handle is held and gives
 * every other scope the same delta; a rotate FIELD writes one absolute value to
 * everything. Two verbs, deliberately — R3c measured the drag landing on 30 and
 * 29 where an absolute rule would have given 30 and 30. A field that reached for
 * a pivot would be answering the drag's question.
 *
 * It is also the only reading under which what the field SHOWS and what it
 * WRITES share a unit. Every one of these fields has always READ per element
 * (`MIXED` when the selection disagrees), while W and H used to write the
 * selection BOX's size and X and Y used to translate the whole selection until
 * its box's edge landed on the typed number — so a user looking at `100` and
 * typing `200` halved both elements, and a user typing an X moved elements to
 * coordinates none of them displayed.
 *
 * A SCRUB SHARES THESE SETTERS and needs no rule of its own: `useScrub` adds its
 * travel to the value it captured at pointer-down and hands over the ABSOLUTE
 * result, so a drag is the same write a typed number is. It cannot run on a
 * MIXED field at all — there is no value to scrub from, and `Input.Provider`
 * refuses the gesture rather than starting it from the 0 the panel passes as a
 * display fallback, which would have flung the whole selection to the origin on
 * the first frame.
 *
 * - X/Y are the one pair whose displayed value is not always the stored one: a
 *   line/arrow shows the MINIMUM ENDPOINT coordinate rather than the canonical
 *   transform's origin, so their write closes the gap between the two and leaves
 *   length and rotation untouched. `getNodePanelPosition` is the single reader
 *   both the display and the write go through, which is what keeps them in the
 *   same unit.
 * - Flip (`toggleFlipHorizontal` / `toggleFlipVertical`) preserves the existing
 *   per-element behavior for one node. From two nodes upward it reflects each
 *   renderer-published selection scope around that scope's visible box.
 */
export function useTransform(ids: readonly string[]) {
  const { write } = useLiveEditSession();
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const isLineOrArrow =
    nodes.length > 0 &&
    nodes.every((n) => n.type === 'line' || n.type === 'arrow');
  const exists = nodes.length > 0;
  const rotation = read((n) => n.components.transform.rotation);

  /**
   * Build one exact transform property intent from a canonical local value.
   */
  const transformIntent = (
    nodeId: string,
    field: NumericTransformField,
    value: number,
  ): EditIntent =>
    createSetPropertyIntent(
      { kind: 'node', nodeId },
      NUMERIC_TRANSFORM_PROPERTIES[field],
      value,
    );

  /** Read the graph, build per-id targets, dispatch to the gesture (no-op if empty). */
  const emit = (
    label: string,
    build: (graph: SceneGraphLike) => (EditIntent | null)[],
  ) => {
    if (ids.length === 0) return;
    const graph = requireGraph();
    const targets = build(graph).filter((t): t is EditIntent => t !== null);
    if (targets.length === 0) return;
    write(label, targets);
  };

  /**
   * Write one field's typed value onto every selected element.
   *
   * `valueFor` resolves against the node instead of being a constant because two
   * of the five fields do not display what the transform stores: a polyline's
   * X/Y are its endpoint bounds, so the write has to move the stored origin by
   * the difference. W/H/R ignore the argument.
   */
  const setOnEach = (
    label: string,
    field: PerElementField,
    valueFor: (node: BaseNode) => number,
  ) =>
    emit(label, (g) =>
      ids.map((id) => {
        const node = g.getNode(id);
        return node === undefined
          ? null
          : transformIntent(id, field, valueFor(node));
      }),
    );

  /** The stored origin that puts this node's DISPLAYED coordinate on `v`. */
  const panelOrigin = (node: BaseNode, axis: 'x' | 'y', v: number) =>
    node.components.transform[axis] + v - getNodePanelPosition(node)[axis];

  const setX = (v: number) =>
    setOnEach(EDIT_LABEL.x, 'x', (n) => panelOrigin(n, 'x', v));
  const setY = (v: number) =>
    setOnEach(EDIT_LABEL.y, 'y', (n) => panelOrigin(n, 'y', v));
  const setWidth = (v: number) => setOnEach(EDIT_LABEL.width, 'width', () => v);
  const setHeight = (v: number) =>
    setOnEach(EDIT_LABEL.height, 'height', () => v);
  const setRotation = (v: number) =>
    setOnEach(EDIT_LABEL.rotation, 'rotation', () => v);
  const rotate90 = () => {
    const base =
      typeof rotation === 'number'
        ? rotation
        : (nodes[0]?.components.transform.rotation ?? 0);
    setRotation(base + QUARTER_TURN_DEGREES);
  };

  const writeFlip = (label: string, axis: FlipAxis) => {
    if (ids.length >= 2) {
      void flipSelection(ids, axis);
      return;
    }
    emit(label, (graph) =>
      ids.flatMap((id) => {
        const node = graph.getNode(id);
        if (!node) return [];
        const next = flipTransform(
          {
            flipHorizontal: node.components.transform.flipHorizontal ?? false,
            rotation: node.components.transform.rotation,
            skew: node.components.transform.skew,
          },
          axis,
        );
        return [
          createSetPropertyIntent(
            { kind: 'node', nodeId: id },
            {
              kind: 'component-field',
              component: 'transform',
              path: ['flipHorizontal'],
            },
            next.flipHorizontal,
          ),
          transformIntent(id, 'rotation', next.rotation),
          transformIntent(id, 'skew', next.skew),
        ];
      }),
    );
  };

  return {
    x: read((n) => getNodePanelPosition(n).x),
    y: read((n) => getNodePanelPosition(n).y),
    width: read((n) => n.components.transform.width),
    height: read((n) => n.components.transform.height),
    rotation,
    flipHorizontal: read((n) => n.components.transform.flipHorizontal ?? false),
    isLineOrArrow,
    exists,
    setX,
    setY,
    setWidth,
    setHeight,
    setRotation,
    rotate90,
    toggleFlipHorizontal: () =>
      writeFlip(EDIT_LABEL.flipHorizontal, 'horizontal'),
    toggleFlipVertical: () => writeFlip(EDIT_LABEL.flipVertical, 'vertical'),
  };
}
