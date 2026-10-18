import { useEffectiveSize } from '@/features/editor/core/hooks/useEffectiveSize';
import { useCanvasPorts } from '@/features/editor/core/hooks/useCanvasState';
import { commonOrMixed } from '@/features/editor/core/utils/mixed';
import { useLiveSceneTargets } from '../../../core/hooks/useLiveSceneTargets';
import { flipTransform, type FlipAxis } from '@repo/engine/geometry';
import type { ResolvedSceneTarget, SceneTarget } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  type EditIntent,
} from '@repo/engine/operations';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import {
  useLiveEditSession,
  useOwnedLiveEditSession,
} from '@/features/editor/core/workspace/useLiveEditSession';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import { getNodePanelPosition } from '@/features/editor/ui/properties/utils/nodePanelPosition';
import { flipSelection } from '@/features/editor/core/operations/flipSelection';
import { PROPERTY_TARGET } from '../propertyTargets';
import { useCanvasRuntime } from '@/features/editor/core/hooks/useCanvasRuntime';
import { getNodeAutoLayout, hasAutoLayout } from '@repo/engine/layout';
import { useMemo } from 'react';
import { useSceneNodes } from '@/features/editor/core/hooks/useCanvasSceneNodes';
import type { NumberEditBinding } from '../inputs/NumberEditBinding';
import { createAutoLayoutResizeEditIntents } from '@/features/editor/core/operations/createLayoutChildEditIntents';
import { useOwnedLayoutEditSession } from '@/features/editor/core/workspace/useLayoutEditSession';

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
  x: PROPERTY_TARGET.transform.x,
  y: PROPERTY_TARGET.transform.y,
  width: PROPERTY_TARGET.transform.width,
  height: PROPERTY_TARGET.transform.height,
  rotation: PROPERTY_TARGET.transform.rotation,
  skew: PROPERTY_TARGET.transform.skew,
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
export interface UseTransformOptions {
  /**
   * Keep each element's width : height while W or H is edited: the other
   * dimension follows in the same write, so a typed or scrubbed change is one
   * edit. Each element keeps its OWN ratio across a multi-selection.
   */
  readonly lockAspectRatio?: boolean;
}

export function useTransformActions(
  targets: readonly ResolvedSceneTarget[],
  { lockAspectRatio = false }: UseTransformOptions = {},
) {
  const ports = useCanvasPorts();
  const { getLocalScene, session, capturePropertyEditState } =
    useCanvasRuntime();
  const { write } = useLiveEditSession();
  const readTargets = useLiveSceneTargets(targets);
  const ownedLayoutEdit = useOwnedLayoutEditSession();
  const ownedSizeEdit = useOwnedLiveEditSession();
  const nodes = targets.map(({ node }) => node);
  const read = useNodeReader(nodes);
  const parentIds = useMemo(
    () =>
      Array.from(
        new Set(
          nodes.map((node) => node.parentId).filter((id): id is string => !!id),
        ),
      ),
    [nodes],
  );
  const parentById = new Map(
    useSceneNodes(parentIds, 'except-position').map((parent) => [
      parent.id,
      parent,
    ]),
  );

  const isLineOrArrow =
    nodes.length > 0 &&
    nodes.every((n) => n.type === 'line' || n.type === 'arrow');
  const exists = nodes.length > 0;
  const positionReadOnly = nodes.some((node) => {
    if (
      !node.parentId ||
      node.components.layoutChild?.participation === 'absolute'
    )
      return false;
    const parent = parentById.get(node.parentId);
    return parent ? hasAutoLayout(parent) : false;
  });
  const rotation = read((n) => n.components.transform.rotation);

  /**
   * Build one exact transform property intent from a canonical local value.
   */
  const transformIntent = (
    target: SceneTarget,
    field: NumericTransformField,
    value: number,
  ): EditIntent =>
    createSetPropertyIntent(target, NUMERIC_TRANSFORM_PROPERTIES[field], value);

  /** Build exact target intents and dispatch to the gesture (no-op if empty). */
  const emit = (label: string, build: () => (EditIntent | null)[]) => {
    if (targets.length === 0) return;
    const intents = build().filter(
      (intent): intent is EditIntent => intent !== null,
    );
    if (intents.length === 0) return;
    write(label, intents);
  };

  /**
   * Write one field's typed value onto every selected element.
   *
   * `valueFor` resolves against the node instead of being a constant because two
   * of the five fields do not display what the transform stores: a polyline's
   * X/Y are its endpoint bounds, so the write has to move the stored origin by
   * the difference. W/H/R ignore the argument.
   */
  const fieldIntents = (
    field: PerElementField,
    valueFor: (node: BaseNode) => number,
  ): EditIntent[] =>
    readTargets().flatMap((entry) => {
      const value = valueFor(entry.node);
      if (field !== 'width' && field !== 'height') {
        return [transformIntent(entry.target, field, value)];
      }
      return sizeIntentsFor(entry, field, value);
    });

  /** One element's size write, through its parent's auto layout when it has one. */
  function sizeIntentsFor(
    { target, node }: ResolvedSceneTarget,
    field: 'width' | 'height',
    value: number,
  ): ReturnType<typeof createAutoLayoutResizeEditIntents> {
    const parent = node.parentId
      ? (getLocalScene()?.getEffectiveNode(node.parentId) ??
        ports.scene.getState().graph?.getNode(node.parentId) ??
        null)
      : null;
    return createAutoLayoutResizeEditIntents(
      target,
      node,
      parent ? (getNodeAutoLayout(parent) ?? null) : null,
      field,
      value,
    );
  }

  const setOnEach = (
    label: string,
    field: PerElementField,
    valueFor: (node: BaseNode) => number,
  ) => emit(label, () => fieldIntents(field, valueFor));

  /** The other dimension that keeps this node's ratio when `field` becomes `value`,
   *  or null where the node has no ratio to keep (a zero-sized side). */
  const proportionalValue = (
    node: BaseNode,
    field: 'width' | 'height',
    value: number,
  ): number | null => {
    const { width, height } = node.components.transform;
    if (width <= 0 || height <= 0) return null;
    return field === 'width'
      ? (value * height) / width
      : (value * width) / height;
  };

  /** Write a size; with the ratio locked, the other side follows in the same write. */
  const setSize = (field: 'width' | 'height', label: string, value: number) => {
    if (!lockAspectRatio) {
      setOnEach(label, field, () => value);
      return;
    }
    const other = field === 'width' ? 'height' : 'width';
    emit(label, () =>
      readTargets().flatMap((entry) => {
        const follow = proportionalValue(entry.node, field, value);
        return [
          ...sizeIntentsFor(entry, field, value),
          ...(follow === null ? [] : sizeIntentsFor(entry, other, follow)),
        ];
      }),
    );
  };

  const hasSizingAwareAxis = (field: 'width' | 'height'): boolean =>
    targets.some(({ node }) => {
      const ownLayout = getNodeAutoLayout(node);
      const axis = field === 'width' ? 'horizontal' : 'vertical';
      if (ownLayout?.sizing[axis] === 'hug') return true;
      const child = node.components.layoutChild;
      if (!child) return false;
      const { min, max } = child.bounds[axis];
      if (min !== undefined || max !== undefined) return true;
      if (!node.parentId) return false;
      const parent = parentById.get(node.parentId);
      const parentLayout = parent ? getNodeAutoLayout(parent) : null;
      if (!parentLayout) return false;
      return child.sizing[axis] === 'fill';
    });

  /** One size edit's intents: the edited side, the proportional side when the
   *  ratio is locked, and the Tokens those typed sides replace. */
  const sizeEditIntents = (field: 'width' | 'height', value: number) => {
    const other = field === 'width' ? 'height' : 'width';
    const live = readTargets();
    const intents = live.flatMap((entry) => {
      const follow = lockAspectRatio
        ? proportionalValue(entry.node, field, value)
        : null;
      return [
        ...sizeIntentsFor(entry, field, value),
        ...(follow === null ? [] : sizeIntentsFor(entry, other, follow)),
      ];
    });
    const cleared: readonly ('width' | 'height')[] = lockAspectRatio
      ? [field, other]
      : [field];
    for (const { target } of live) {
      for (const side of cleared) {
        intents.push({
          kind: 'clear-binding',
          target,
          binding: { kind: 'transform', field: side },
        });
      }
    }
    return intents;
  };

  const sizeEditBinding = (
    field: 'width' | 'height',
    label: string,
  ): NumberEditBinding | undefined => {
    // An axis auto layout resolves (hug, fill, min/max) previews through the
    // layout projection.
    if (hasSizingAwareAxis(field)) {
      return {
        begin: ownedLayoutEdit.begin,
        write: (value) =>
          ownedLayoutEdit.preview(sizeEditIntents(field, value)),
        end: () => void ownedLayoutEdit.commit(label),
        cancel: ownedLayoutEdit.cancel,
      };
    }
    // A locked ratio needs a binding on every size field: it is the one path a
    // bindable field's typed AND scrubbed values both take, so the other side
    // follows inside the same edit.
    if (lockAspectRatio) {
      return {
        begin: ownedSizeEdit.begin,
        write: (value) =>
          ownedSizeEdit.write(label, sizeEditIntents(field, value)),
        end: ownedSizeEdit.end,
        cancel: ownedSizeEdit.cancel,
      };
    }
    return undefined;
  };

  /** The stored origin that puts this node's DISPLAYED coordinate on `v`. */
  const panelOrigin = (node: BaseNode, axis: 'x' | 'y', v: number) =>
    node.components.transform[axis] + v - getNodePanelPosition(node)[axis];

  const setX = (v: number) =>
    setOnEach(EDIT_LABEL.x, 'x', (n) => panelOrigin(n, 'x', v));
  const setY = (v: number) =>
    setOnEach(EDIT_LABEL.y, 'y', (n) => panelOrigin(n, 'y', v));
  const setWidth = (v: number) => setSize('width', EDIT_LABEL.width, v);
  const setHeight = (v: number) => setSize('height', EDIT_LABEL.height, v);
  const setRotation = (v: number) =>
    setOnEach(EDIT_LABEL.rotation, 'rotation', () => v);
  const rotate90 = () => {
    const liveNodes = readTargets().map(({ node }) => node);
    const currentRotation = commonOrMixed(
      liveNodes,
      (n) => n.components.transform.rotation,
    );
    const base =
      typeof currentRotation === 'number'
        ? currentRotation
        : (liveNodes[0]?.components.transform.rotation ?? 0);
    setRotation(base + QUARTER_TURN_DEGREES);
  };

  const writeFlip = (label: string, axis: FlipAxis) => {
    const live = readTargets();
    const nodeIds = live.flatMap(({ target }) =>
      target.kind === 'node' ? [target.nodeId] : [],
    );
    if (live.length >= 2 && nodeIds.length === live.length) {
      const state = capturePropertyEditState();
      if (state) void flipSelection(nodeIds, axis, session ?? undefined, state);
      return;
    }
    emit(label, () =>
      readTargets().flatMap(({ target, node }) => {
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
            target,
            PROPERTY_TARGET.transform.flipHorizontal,
            next.flipHorizontal,
          ),
          transformIntent(target, 'rotation', next.rotation),
          transformIntent(target, 'skew', next.skew),
        ];
      }),
    );
  };

  return {
    rotation,
    flipHorizontal: read((n) => n.components.transform.flipHorizontal ?? false),
    isLineOrArrow,
    positionReadOnly,
    exists,
    setX,
    setY,
    setWidth,
    setHeight,
    widthEdit: sizeEditBinding('width', EDIT_LABEL.width),
    heightEdit: sizeEditBinding('height', EDIT_LABEL.height),
    setRotation,
    rotate90,
    toggleFlipHorizontal: () =>
      writeFlip(EDIT_LABEL.flipHorizontal, 'horizontal'),
    toggleFlipVertical: () => writeFlip(EDIT_LABEL.flipVertical, 'vertical'),
  };
}

/** Size fields share the same actions without subscribing position-only UI to
 * occurrence resolution. Explicit reads retain the live effective-size contract. */
export function useTransform(
  targets: readonly ResolvedSceneTarget[],
  options: UseTransformOptions = {},
) {
  const actions = useTransformActions(targets, options);
  const size = useEffectiveSize(targets);
  return { ...actions, width: size.width, height: size.height };
}
