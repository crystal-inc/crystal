/**
 * Pure Y.Map → BaseNode POJO rebuild with structural sharing.
 *
 * §4.3.1 contract: `rebuildShadow(yNode, prev?, touched?)` returns a fresh
 * top-level `BaseNode` object when anything changed, reusing the `prev`
 * node's component slots for components not in `touched`. Consumers do
 * `Object.is(node.components.fills, prev.components.fills)` to skip
 * unrelated re-renders.
 */

import type * as Y from 'yjs';
import type {
  AppearanceComponent,
  ArrowheadComponent,
  BaseNode,
  ChildrenComponent,
  ComponentComponent,
  ComponentSetComponent,
  CornerRadiusComponent,
  CornerSmoothingComponent,
  EffectsComponent,
  FillComponent,
  ImageComponent,
  InstanceComponent,
  NodeComponents,
  NodeType,
  PathComponent,
  PointsComponent,
  StrokeComponent,
  TextComponent,
  VariableBinding,
  VariableBindingsComponent,
  VariableModeOverridesComponent,
} from '@repo/engine/nodes';
import type { Fill, Stroke, Effect } from '@repo/paint';
import {
  APPEARANCE_BLEND_MODE,
  APPEARANCE_LOCKED,
  APPEARANCE_OPACITY,
  APPEARANCE_VISIBLE,
  ARROWHEADS_END,
  ARROWHEADS_START,
  BINDINGS,
  CHILDREN_CLIP,
  COMPONENT_IS_COMPONENT,
  COMPONENT_SET_DEFAULT_VARIANT_ID,
  CORNER_RADIUS,
  CORNER_SMOOTHING,
  EFFECTS,
  FILLS,
  IMAGE_FIT,
  IMAGE_SRC,
  INSTANCE_ACTIVE_VARIANT_ID,
  INSTANCE_MAIN_COMPONENT_ID,
  MODE_OVERRIDES,
  PATH,
  POINTS,
  STROKES,
  SYS_ID,
  SYS_NAME,
  SYS_PARENT_ID,
  SYS_TYPE,
  TEXT_ALIGN,
  TEXT_AUTO_RESIZE,
  TEXT_CONTENT,
  TEXT_DECORATION,
  TEXT_FONT_FAMILY,
  TEXT_FONT_SIZE,
  TEXT_FONT_WEIGHT,
  TEXT_LETTER_SPACING,
  TEXT_LINE_HEIGHT,
  TEXT_PARAGRAPH_SPACING,
  TEXT_TRANSFORM,
  TEXT_VERTICAL_ALIGN,
  TRANSFORM_HEIGHT,
  TRANSFORM_ROTATION,
  TRANSFORM_WIDTH,
  TRANSFORM_X,
  TRANSFORM_Y,
} from './sceneKeys';

const IS_DEV = typeof process !== 'undefined' && process.env?.NODE_ENV !== 'production';

/**
 * Full set of component prefixes that can appear on a node. Used as the
 * fallback "rebuild all" set when the observer didn't localize the change.
 */
export const ALL_COMPONENT_PREFIXES: ReadonlyArray<keyof NodeComponents> = [
  'transform',
  'appearance',
  'fills',
  'strokes',
  'effects',
  'cornerRadius',
  'cornerSmoothing',
  'children',
  'text',
  'points',
  'arrowheads',
  'image',
  'path',
  'component',
  'componentSet',
  'instance',
  'variableBindings',
  'variableModeOverrides',
];

/**
 * Build a fresh `BaseNode` POJO from a Y.Map, reusing unchanged component
 * slots from `prev` when `touched` is provided.
 *
 * If `touched` is omitted, rebuild every component from scratch (used for
 * new-node insert or cold shadow initialization).
 */
export function rebuildShadow(
  yNode: Y.Map<unknown>,
  prev?: BaseNode,
  touched?: ReadonlySet<keyof NodeComponents>,
): BaseNode {
  const components = prev && touched
    ? ({ ...prev.components } as NodeComponents)
    : ({} as NodeComponents);

  const prefixes = touched ?? new Set<keyof NodeComponents>(ALL_COMPONENT_PREFIXES);

  for (const prefix of prefixes) {
    const value = readComponent(yNode, prefix);
    if (value === undefined) {
      delete (components as unknown as Record<string, unknown>)[prefix];
    } else {
      (components as unknown as Record<string, unknown>)[prefix] = value;
    }
  }

  // Required components must always be present on a final POJO even if we
  // skipped them in the touched pass (defensive — callers should always
  // include transform/appearance in the touched set after a structural add).
  if (!components.transform) {
    components.transform = readComponent(yNode, 'transform') as NonNullable<NodeComponents['transform']>;
  }
  if (!components.appearance) {
    components.appearance = readComponent(yNode, 'appearance') as NonNullable<NodeComponents['appearance']>;
  }

  const node: BaseNode = {
    id: yNode.get(SYS_ID) as string,
    type: yNode.get(SYS_TYPE) as NodeType,
    name: (yNode.get(SYS_NAME) as string | undefined) ?? '',
    parentId: (yNode.get(SYS_PARENT_ID) as string | null | undefined) ?? null,
    components,
  };

  return IS_DEV ? Object.freeze(node) : node;
}

/** Read one component's POJO from its Y.Map keys. Returns `undefined` when absent. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function readComponent(yNode: Y.Map<unknown>, prefix: keyof NodeComponents): any {
  switch (prefix) {
    case 'transform':
      return {
        x: yNode.get(TRANSFORM_X) as number,
        y: yNode.get(TRANSFORM_Y) as number,
        width: yNode.get(TRANSFORM_WIDTH) as number,
        height: yNode.get(TRANSFORM_HEIGHT) as number,
        rotation: yNode.get(TRANSFORM_ROTATION) as number,
      };
    case 'appearance':
      return {
        opacity: yNode.get(APPEARANCE_OPACITY) as number,
        visible: yNode.get(APPEARANCE_VISIBLE) as boolean,
        locked: yNode.get(APPEARANCE_LOCKED) as boolean,
        blendMode: yNode.get(APPEARANCE_BLEND_MODE) as AppearanceComponent['blendMode'],
      };
    case 'cornerRadius':
      return yNode.has(CORNER_RADIUS)
        ? { cornerRadius: yNode.get(CORNER_RADIUS) as CornerRadiusComponent['cornerRadius'] }
        : undefined;
    case 'cornerSmoothing':
      return yNode.has(CORNER_SMOOTHING)
        ? { cornerSmoothing: yNode.get(CORNER_SMOOTHING) as number }
        : undefined;
    case 'children':
      // `childrenIds` is derived from the parent-link index at the SceneGraph
      // level; sceneShadow cannot see it here. The SceneGraph layer injects
      // the computed childrenIds before freezing the node.
      return yNode.has(CHILDREN_CLIP)
        ? ({ childrenIds: [], clipContent: yNode.get(CHILDREN_CLIP) as boolean, layout: null } as ChildrenComponent)
        : undefined;
    case 'fills':
      return readFills(yNode);
    case 'strokes':
      return readStrokes(yNode);
    case 'effects':
      return readEffects(yNode);
    case 'text':
      return yNode.has(TEXT_CONTENT) ? readText(yNode) : undefined;
    case 'points':
      return yNode.has(POINTS)
        ? ({ points: yNode.get(POINTS) as [number, number][] } as PointsComponent)
        : undefined;
    case 'arrowheads':
      return yNode.has(ARROWHEADS_START) || yNode.has(ARROWHEADS_END)
        ? ({
            startArrowhead: (yNode.get(ARROWHEADS_START) as ArrowheadComponent['startArrowhead']) ?? 'none',
            endArrowhead: (yNode.get(ARROWHEADS_END) as ArrowheadComponent['endArrowhead']) ?? 'none',
          } as ArrowheadComponent)
        : undefined;
    case 'image':
      return yNode.has(IMAGE_SRC)
        ? ({
            src: yNode.get(IMAGE_SRC) as string,
            fit: yNode.get(IMAGE_FIT) as ImageComponent['fit'],
          } as ImageComponent)
        : undefined;
    case 'path':
      return yNode.has(PATH) ? (yNode.get(PATH) as PathComponent) : undefined;
    case 'component':
      return yNode.get(COMPONENT_IS_COMPONENT)
        ? ({ isComponent: true } as ComponentComponent)
        : undefined;
    case 'componentSet':
      return yNode.has(COMPONENT_SET_DEFAULT_VARIANT_ID)
        ? ({ defaultVariantId: yNode.get(COMPONENT_SET_DEFAULT_VARIANT_ID) as string } as ComponentSetComponent)
        : undefined;
    case 'instance':
      return yNode.has(INSTANCE_MAIN_COMPONENT_ID)
        ? ({
            mainComponentId: yNode.get(INSTANCE_MAIN_COMPONENT_ID) as string,
            activeVariantId: yNode.get(INSTANCE_ACTIVE_VARIANT_ID) as string,
          } as InstanceComponent)
        : undefined;
    case 'variableBindings':
      return readBindings(yNode);
    case 'variableModeOverrides':
      return readModeOverrides(yNode);
    default:
      return undefined;
  }
}

function readFills(yNode: Y.Map<unknown>): FillComponent | undefined {
  const arr = yNode.get(FILLS) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) return undefined;
  return { fills: readSortedByIndex(arr) as Fill[] };
}
function readStrokes(yNode: Y.Map<unknown>): StrokeComponent | undefined {
  const arr = yNode.get(STROKES) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) return undefined;
  return { strokes: readSortedByIndex(arr) as Stroke[] };
}
function readEffects(yNode: Y.Map<unknown>): EffectsComponent | undefined {
  const arr = yNode.get(EFFECTS) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) return undefined;
  return { effects: readSortedByIndex(arr) as Effect[] };
}

function readSortedByIndex(arr: Y.Array<Y.Map<unknown>>): unknown[] {
  return arr
    .toArray()
    .map((yMap) => yMap.toJSON())
    .sort((a: unknown, b: unknown) => {
      const ai = (a as { index?: string }).index ?? '';
      const bi = (b as { index?: string }).index ?? '';
      return ai < bi ? -1 : ai > bi ? 1 : 0;
    });
}

function readText(yNode: Y.Map<unknown>): TextComponent {
  const content = yNode.get(TEXT_CONTENT);
  // Y.Text exposes a toString(); plain string is accepted as a fallback
  // during shadow rehydration if something writes a string directly.
  const text =
    content != null && typeof (content as { toString: () => string }).toString === 'function'
      ? (content as { toString: () => string }).toString()
      : '';
  return {
    content: text,
    fontSize: yNode.get(TEXT_FONT_SIZE) as number,
    fontFamily: yNode.get(TEXT_FONT_FAMILY) as string,
    fontWeight: yNode.get(TEXT_FONT_WEIGHT) as number,
    lineHeight: yNode.get(TEXT_LINE_HEIGHT) as TextComponent['lineHeight'],
    letterSpacing: yNode.get(TEXT_LETTER_SPACING) as number,
    paragraphSpacing: yNode.get(TEXT_PARAGRAPH_SPACING) as number,
    textAlign: yNode.get(TEXT_ALIGN) as TextComponent['textAlign'],
    verticalAlign: yNode.get(TEXT_VERTICAL_ALIGN) as TextComponent['verticalAlign'],
    autoResize: yNode.get(TEXT_AUTO_RESIZE) as TextComponent['autoResize'],
    textDecoration: yNode.get(TEXT_DECORATION) as TextComponent['textDecoration'],
    textTransform: yNode.get(TEXT_TRANSFORM) as TextComponent['textTransform'],
  };
}

function readBindings(yNode: Y.Map<unknown>): VariableBindingsComponent | undefined {
  const yMap = yNode.get(BINDINGS) as Y.Map<VariableBinding> | undefined;
  if (!yMap || yMap.size === 0) return undefined;
  const bindings: Record<string, VariableBinding> = {};
  yMap.forEach((value, key) => {
    bindings[key] = value;
  });
  return { bindings };
}

function readModeOverrides(yNode: Y.Map<unknown>): VariableModeOverridesComponent | undefined {
  const yMap = yNode.get(MODE_OVERRIDES) as Y.Map<string> | undefined;
  if (!yMap || yMap.size === 0) return undefined;
  const overrides: Record<string, string> = {};
  yMap.forEach((value, key) => {
    overrides[key] = value;
  });
  return { overrides };
}
