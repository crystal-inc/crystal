import {
  flipTransform,
  getParentWorldOffset,
  type FlipAxis,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode, TransformComponent } from '@repo/engine/nodes';
import type { NodeLiveEditIntent } from '@repo/renderer';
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

const QUARTER_TURN_DEGREES = 90;

/**
 * Reactive transform bindings for a selection.
 *
 * Every write — single or multi, scrub or typed — produces per-id FULL-transform
 * component PATCHES and hands them to the live-edit binding (`useLiveEditSession().write`):
 * a scrub-drag previews each patch on the presence overlay every frame and
 * collapses to ONE labeled undo entry on release (pause-proof); a typed edit
 * writes a single atomic. The hook never mutates the graph itself — the gesture's
 * commit applies the patches.
 *
 * A transform patch's `x`/`y` are **WORLD-space** (the contract the presence
 * render path and `writeOverridesToGraph`'s world→local commit both assume). The
 * The panel edits LOCAL coordinates, so each patch converts local→world by
 * ADDING the parent's world offset (`getParentWorldOffset` — the SAME primitive
 * `writeOverridesToGraph` subtracts on commit, so the round-trip lands the exact
 * local value the panel intended, at any nesting depth). For a line/arrow, X/Y
 * are the minimum endpoint coordinates; changing either translates the stored
 * canonical transform without changing its length or rotation.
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
   * Build a per-id FULL-transform WORLD patch from a LOCAL partial: spread the
   * node's current transform, apply the change, convert x/y local→world. Returns
   * `null` when the node is gone.
   *
   * The partial arrives as a FUNCTION OF THE NODE, so this is the one place that
   * looks the node up. Callers need it — the X/Y write reads the node's panel
   * position, the flip reads its rotation and skew — and taking a plain object
   * would make each of them repeat the lookup and the missing-node guard.
   *
   * The partial is typed against the transform COMPONENT — the one vocabulary
   * for "some fields of a node's placement", shared with the canvas gestures.
   * `flipTransform` produces `flipHorizontal` and `skew` as well as the box
   * fields, and those have to be part of the checked contract rather than
   * surviving on the spread alone.
   */
  const transformTarget = (
    graph: SceneGraphLike,
    id: string,
    localPartial: (node: BaseNode) => Partial<TransformComponent>,
  ): NodeLiveEditIntent | null => {
    const node = graph.getNode(id);
    if (!node) return null;
    const merged = { ...node.components.transform, ...localPartial(node) };
    const off = getParentWorldOffset(graph, node.parentId);
    return {
      kind: 'node',
      id,
      patch: {
        transform: { ...merged, x: merged.x + off.x, y: merged.y + off.y },
      },
    };
  };

  /** Read the graph, build per-id targets, dispatch to the gesture (no-op if empty). */
  const emit = (
    label: string,
    build: (graph: SceneGraphLike) => (NodeLiveEditIntent | null)[],
  ) => {
    if (ids.length === 0) return;
    const graph = requireGraph();
    const targets = build(graph).filter(
      (t): t is NodeLiveEditIntent => t !== null,
    );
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
      ids.map((id) =>
        transformTarget(g, id, (node) => ({ [field]: valueFor(node) })),
      ),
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
    emit(label, (g) =>
      ids.map((id) =>
        transformTarget(g, id, ({ components: { transform: t } }) =>
          flipTransform(
            {
              flipHorizontal: t.flipHorizontal ?? false,
              rotation: t.rotation,
              skew: t.skew,
            },
            axis,
          ),
        ),
      ),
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
