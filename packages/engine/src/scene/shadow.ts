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
  CornerRadiusComponent,
  EffectsComponent,
  FillComponent,
  ImageComponent,
  NodeComponents,
  NodeType,
  PathComponent,
  StrokeComponent,
  TextComponent,
  VariableBinding,
  VariableBindingsComponent,
  VariableModeOverridesComponent,
} from '../nodes/types';
import type { Fill, Stroke, Effect } from '@repo/paint';
import type { LayoutChildConfig, LayoutConfig } from '../layout/types';
import { DEFAULT_LAYOUT_CONFIG } from '../layout/defaults';
import {
  APPEARANCE_BLEND_MODE,
  APPEARANCE_LOCKED,
  APPEARANCE_OPACITY,
  APPEARANCE_VISIBLE,
  ARROWHEADS_END,
  ARROWHEADS_START,
  BINDINGS,
  CHILDREN_CLIP,
  CHILDREN_LAYOUT,
  LAYOUT_CHILD,
  COMPONENT_IS_COMPONENT,
  COMPONENT_PREFIXES,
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
  SYS_INDEX,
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
  TRANSFORM_FLIP_HORIZONTAL,
  TRANSFORM_FLIP_VERTICAL,
  TRANSFORM_HEIGHT,
  TRANSFORM_ROTATION,
  TRANSFORM_WIDTH,
  TRANSFORM_X,
  TRANSFORM_Y,
} from './keys';
import { IS_DEV } from '../utils/env';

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
): BaseNode | null {
  const id = yNode.get(SYS_ID);
  const type = yNode.get(SYS_TYPE);
  if (typeof id !== 'string' || typeof type !== 'string') {
    if (IS_DEV) {
      console.error('[sceneShadow] Skipping malformed node (missing sys:id or sys:type)', { id, type });
    }
    return null;
  }

  // Mutable dictionary form; narrowed back to NodeComponents at return.
  const components: { [K in keyof NodeComponents]?: NodeComponents[K] } =
    prev && touched ? { ...prev.components } : {};

  const prefixes = touched ?? new Set<keyof NodeComponents>(COMPONENT_PREFIXES);

  for (const prefix of prefixes) {
    assignComponent(components, yNode, prefix);
  }

  // Required components must always be present on a final POJO even if we
  // skipped them in the touched pass.
  if (!components.transform) assignComponent(components, yNode, 'transform');
  if (!components.appearance) assignComponent(components, yNode, 'appearance');

  const node: BaseNode = {
    id,
    type: type as NodeType,
    name: (yNode.get(SYS_NAME) as string | undefined) ?? '',
    parentId: (yNode.get(SYS_PARENT_ID) as string | null | undefined) ?? null,
    components: components as NodeComponents,
  };

  return node;
}

/** Read one component's POJO from its Y.Map keys into the passed slot. */
function assignComponent(
  components: { [K in keyof NodeComponents]?: NodeComponents[K] },
  yNode: Y.Map<unknown>,
  prefix: keyof NodeComponents,
): void {
  switch (prefix) {
    case 'transform': {
      const flipH = !!(yNode.get(TRANSFORM_FLIP_HORIZONTAL) as boolean | undefined);
      const flipV = !!(yNode.get(TRANSFORM_FLIP_VERTICAL) as boolean | undefined);
      const rotation = yNode.get(TRANSFORM_ROTATION) as number;
      // Lazy migration: pre-canonical docs stored a separate `flipVertical`
      // bit which the old renderer applied as `scale.y = -1`. The new model
      // only carries `flipHorizontal`, with scale.y always 1. To preserve the
      // legacy *render* (scale(-1,-1) = rotation(180°), scale(1,-1) =
      // reflectX ∘ rotation(180°)), each legacy flipV=true is absorbed as
      // `flipH ↦ !flipH, rotation += 180°`. This is the storage-preservation
      // identity — NOT the user-clicks-flip-vertical visual op (which uses
      // a different formula; see `flipTransform`).
      const migratedFlipH = flipV ? !flipH : flipH;
      const migratedRotation = flipV ? (((rotation + 180) % 360) + 360) % 360 : rotation;
      components.transform = {
        x: yNode.get(TRANSFORM_X) as number,
        y: yNode.get(TRANSFORM_Y) as number,
        width: yNode.get(TRANSFORM_WIDTH) as number,
        height: yNode.get(TRANSFORM_HEIGHT) as number,
        rotation: migratedRotation,
        ...(migratedFlipH ? { flipHorizontal: true } : {}),
      };
      return;
    }
    case 'appearance':
      components.appearance = {
        opacity: yNode.get(APPEARANCE_OPACITY) as number,
        visible: yNode.get(APPEARANCE_VISIBLE) as boolean,
        locked: yNode.get(APPEARANCE_LOCKED) as boolean,
        blendMode: yNode.get(APPEARANCE_BLEND_MODE) as AppearanceComponent['blendMode'],
      };
      return;
    case 'cornerRadius':
      if (yNode.has(CORNER_RADIUS)) {
        components.cornerRadius = {
          cornerRadius: yNode.get(CORNER_RADIUS) as CornerRadiusComponent['cornerRadius'],
        };
      } else {
        delete components.cornerRadius;
      }
      return;
    case 'cornerSmoothing':
      if (yNode.has(CORNER_SMOOTHING)) {
        components.cornerSmoothing = { cornerSmoothing: yNode.get(CORNER_SMOOTHING) as number };
      } else {
        delete components.cornerSmoothing;
      }
      return;
    case 'children':
      if (yNode.has(CHILDREN_CLIP)) {
        const clipContent = yNode.get(CHILDREN_CLIP) as boolean;
        const stored = yNode.get(CHILDREN_LAYOUT) as Partial<LayoutConfig> | null | undefined;
        // Backfill defaults for `widthSizing`/`heightSizing` so legacy persisted
        // docs (predating these required keys) don't surface as runtime
        // `undefined` despite the type contract.
        const layout: LayoutConfig | null = stored ? { ...DEFAULT_LAYOUT_CONFIG, ...stored } : null;
        components.children = { clipContent, layout };
      } else {
        delete components.children;
      }
      return;
    case 'layoutChild':
      if (yNode.has(LAYOUT_CHILD)) {
        components.layoutChild = yNode.get(LAYOUT_CHILD) as LayoutChildConfig;
      } else {
        delete components.layoutChild;
      }
      return;
    case 'fills':
      components.fills = readFills(yNode);
      if (!components.fills) delete components.fills;
      return;
    case 'strokes':
      components.strokes = readStrokes(yNode);
      if (!components.strokes) delete components.strokes;
      return;
    case 'effects':
      components.effects = readEffects(yNode);
      if (!components.effects) delete components.effects;
      return;
    case 'text':
      if (yNode.has(TEXT_CONTENT)) components.text = readText(yNode);
      else delete components.text;
      return;
    case 'points':
      if (yNode.has(POINTS)) {
        components.points = { points: yNode.get(POINTS) as [number, number][] };
      } else {
        delete components.points;
      }
      return;
    case 'arrowheads':
      if (yNode.has(ARROWHEADS_START) || yNode.has(ARROWHEADS_END)) {
        components.arrowheads = {
          startArrowhead: (yNode.get(ARROWHEADS_START) as ArrowheadComponent['startArrowhead']) ?? 'none',
          endArrowhead: (yNode.get(ARROWHEADS_END) as ArrowheadComponent['endArrowhead']) ?? 'none',
        };
      } else {
        delete components.arrowheads;
      }
      return;
    case 'image':
      if (yNode.has(IMAGE_SRC)) {
        components.image = {
          src: yNode.get(IMAGE_SRC) as string,
          fit: yNode.get(IMAGE_FIT) as ImageComponent['fit'],
        };
      } else {
        delete components.image;
      }
      return;
    case 'path':
      if (yNode.has(PATH)) components.path = yNode.get(PATH) as PathComponent;
      else delete components.path;
      return;
    case 'component':
      if (yNode.get(COMPONENT_IS_COMPONENT)) components.component = { isComponent: true };
      else delete components.component;
      return;
    case 'componentSet':
      if (yNode.has(COMPONENT_SET_DEFAULT_VARIANT_ID)) {
        components.componentSet = {
          defaultVariantId: yNode.get(COMPONENT_SET_DEFAULT_VARIANT_ID) as string,
        };
      } else {
        delete components.componentSet;
      }
      return;
    case 'instance':
      if (yNode.has(INSTANCE_MAIN_COMPONENT_ID)) {
        components.instance = {
          mainComponentId: yNode.get(INSTANCE_MAIN_COMPONENT_ID) as string,
          activeVariantId: yNode.get(INSTANCE_ACTIVE_VARIANT_ID) as string,
        };
      } else {
        delete components.instance;
      }
      return;
    case 'variableBindings': {
      const bindings = readBindings(yNode);
      if (bindings) components.variableBindings = bindings;
      else delete components.variableBindings;
      return;
    }
    case 'variableModeOverrides': {
      const overrides = readModeOverrides(yNode);
      if (overrides) components.variableModeOverrides = overrides;
      else delete components.variableModeOverrides;
      return;
    }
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
  // Single pass: map→sort→strip in place, avoiding two intermediate array
  // allocations on every fills/strokes/effects rebuild.
  const out: Array<Record<string, unknown>> = arr.map((yMap) => yMap.toJSON() as Record<string, unknown>);
  out.sort((a, b) => {
    const ai = (a[SYS_INDEX] as string | undefined) ?? '';
    const bi = (b[SYS_INDEX] as string | undefined) ?? '';
    return ai < bi ? -1 : ai > bi ? 1 : 0;
  });
  // Strip the internal ordering field from the emitted POJO so Fill /
  // Stroke / Effect shapes stay clean at the domain boundary.
  for (const entry of out) delete entry[SYS_INDEX];
  return out;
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
