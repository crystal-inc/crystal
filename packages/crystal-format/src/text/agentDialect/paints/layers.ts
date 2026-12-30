import { asPureReference } from '@repo/engine/tokens';
import {
  EXPECTED_FILL_LAYER,
  hexToRgba,
  parseCssFillLayer,
  printCssFillLayer,
  splitCssList,
  type CssDiagnostic,
  type CssNote,
  type Fill,
  type Paint,
} from '@repo/paint';
import { HEX } from '../../../model/attrs';
import type { CrystalAttrValue } from '../../../model/types';
import { canonicalModel, printCanonical } from './exact';

/**
 * Paint layer lists of the agent dialect, shared by `fill` and `stroke`: comma-separated,
 * FIRST LAYER ON TOP as in CSS `background` (the model is bottom first). A layer is a
 * `<color>`, a gradient, `url(<image>) [cover|contain] [pixelated]` or `{token}`, each followed by the
 * optional modifiers `<n>%` (the layer's opacity), a blend mode and `hidden`.
 *
 * Colours and gradients are the `@repo/paint` CSS codecs'. `{token}` and `url()` layers are
 * read here: their modifiers are read by the same codec, on a stand-in colour.
 */

export type PaintKind = 'fill' | 'stroke';

/** What a layer list lowers to: the items' paint parts and the `bind` entries of its `{token}` layers. */
export type PaintLayer = Fill;

type Json = Readonly<Record<string, CrystalAttrValue>>;

export interface LayerReadContext {
  readonly kind: PaintKind;
  readonly nodeId: string;
  /** The items the writer read on this node (model order), when it read one. */
  readonly sourceItems: readonly Json[];
  /** The `bind` of the node the writer read: which source item each `{token}` stood for. */
  readonly sourceBind?: Json;
}

export const EXPECTED_PAINT_LAYER = `${EXPECTED_FILL_LAYER} | url(<image>) [cover|contain] [pixelated] | {token}`;

const STAND_IN = '#000000';
const STAND_IN_PAINT: Paint = {
  type: 'solid',
  color: { r: 0, g: 0, b: 0, a: 1 },
};
const TOKEN_LAYER = /^(\{[^{}]*\})(?=\s|$)/;
const URL_LAYER =
  /^url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s()'"]*))\s*\)(?:\s+(cover|contain)(?=\s|$))?(?:\s+(pixelated)(?=\s|$))?/i;
/** An image reference that prints bare inside `url()` and splits from nothing around it. */
const BARE_URL = /^[^\s()'"\\,]+$/;
const ID_PREFIX: Readonly<Record<PaintKind, string>> = {
  fill: 'f',
  stroke: 'st',
};

function object(value: CrystalAttrValue | undefined): value is Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** A source attribute (`"#hex"` or a JSON list) as items, model order. */
export function sourceItemsOf(value: CrystalAttrValue | undefined): Json[] {
  if (Array.isArray(value)) return value.filter(object);
  if (typeof value === 'string' && HEX.test(value))
    return [
      {
        paint: {
          type: 'solid',
          color: hexToRgba(value),
        } as unknown as CrystalAttrValue,
      },
    ];
  return [];
}

export function isPureReference(value: CrystalAttrValue | undefined): boolean {
  return (
    typeof value === 'string' &&
    value.trim().startsWith('{') &&
    asPureReference(value) !== null
  );
}

/** The stop ids of the source's gradient at `layer`, else `<nodeId>-f<layer>-s<stop>`. */
function stopIdFor(context: LayerReadContext, layer: number) {
  const paint = context.sourceItems[layer]?.paint;
  const stops =
    object(paint) && Array.isArray(paint.stops) ? paint.stops : undefined;
  return (stop: number): string => {
    const id = stops && object(stops[stop]) ? stops[stop].id : undefined;
    return typeof id === 'string' && id !== ''
      ? id
      : `${context.nodeId}-${ID_PREFIX[context.kind]}${layer}-s${stop}`;
  };
}

/** Modifiers after a layer's value, read by the codec on a stand-in colour. */
function readModifiers(
  rest: string,
  layer: string,
): { ok: true; fill: Fill } | { ok: false; error: CssDiagnostic } {
  const read = parseCssFillLayer(`${STAND_IN}${rest}`);
  if (read.ok) return { ok: true, fill: read.value };
  const error = read.errors[0]!;
  return {
    ok: false,
    error: {
      ...error,
      expected:
        error.expected === EXPECTED_FILL_LAYER
          ? `${EXPECTED_PAINT_LAYER} [<opacity>%] [<blend-mode>] [hidden]`
          : error.expected,
      got: layer.trim(),
    },
  };
}

type LayerRead =
  | {
      ok: true;
      item: PaintLayer;
      token?: string;
      notes: readonly CssNote[];
    }
  | { ok: false; error: CssDiagnostic };

function readLayer(
  text: string,
  layer: number,
  context: LayerReadContext,
): LayerRead {
  const trimmed = text.trim();
  const token = TOKEN_LAYER.exec(trimmed);
  if (token) {
    if (asPureReference(token[1]!) === null)
      return {
        ok: false,
        error: { expected: '{token.path}', got: token[1]! },
      };
    const modifiers = readModifiers(trimmed.slice(token[0].length), trimmed);
    if (!modifiers.ok) return modifiers;
    // The paint comes from the source item the layer stands for (`readLayers`).
    return {
      ok: true,
      item: { ...modifiers.fill, paint: STAND_IN_PAINT },
      token: token[1]!,
      notes: [],
    };
  }
  const url = URL_LAYER.exec(trimmed);
  if (url) {
    const imageHash = url[1] ?? url[2] ?? url[3] ?? '';
    if (imageHash === '')
      return { ok: false, error: { expected: 'url(<image>)', got: url[0] } };
    const modifiers = readModifiers(trimmed.slice(url[0].length), trimmed);
    if (!modifiers.ok) return modifiers;
    const scaleMode = url[4]?.toLowerCase() === 'contain' ? 'fit' : 'fill';
    return {
      ok: true,
      item: {
        ...modifiers.fill,
        paint: {
          type: 'image',
          imageHash,
          scaleMode,
          ...(url[5] ? { scaling: 'pixelated' as const } : {}),
        },
      },
      notes: [],
    };
  }
  const read = parseCssFillLayer(trimmed, {
    stopId: stopIdFor(context, layer),
  });
  if (!read.ok) {
    const error = read.errors[0]!;
    return {
      ok: false,
      error:
        error.expected === EXPECTED_FILL_LAYER
          ? { ...error, expected: EXPECTED_PAINT_LAYER }
          : error,
    };
  }
  return { ok: true, item: read.value, notes: read.notes };
}

export interface LayersRead {
  /** Model order (bottom first), canonical. */
  readonly items: readonly PaintLayer[];
  /** `bind` entries of the `{token}` layers, by target key. */
  readonly bindings: Readonly<Record<string, CrystalAttrValue>>;
  /** What was read, but not exactly as written (a colour clipped into sRGB), with its layer. */
  readonly notes: readonly CssNote[];
}

/**
 * The source item each `{token}` layer stands for, by position (model order): first the
 * item the source bound to that very token, so a token layer moved or with layers inserted
 * around it keeps its own item's identity and paint; else the item at the layer's position,
 * as `applyPatch` carries identities; else none.
 */
function tokenSources(
  tokens: readonly (string | undefined)[],
  context: LayerReadContext,
): (number | undefined)[] {
  const boundTo = (index: number): string | null => {
    const id = context.sourceItems[index]?.referenceId;
    if (typeof id !== 'string' || id === '') return null;
    const target = context.sourceBind?.[`${context.kind}:${id}:paint`];
    return object(target) && typeof target.source === 'string'
      ? target.source
      : null;
  };
  const taken = new Set<number>();
  const chosen: (number | undefined)[] = tokens.map(() => undefined);
  tokens.forEach((token, position) => {
    if (token === undefined) return;
    const candidates = context.sourceItems
      .map((_, index) => index)
      .filter((index) => !taken.has(index) && boundTo(index) === token);
    if (candidates.length === 0) return;
    // Several items bound to one token: the nearest to the layer's position.
    const index = candidates.reduce((best, next) =>
      Math.abs(next - position) < Math.abs(best - position) ? next : best,
    );
    chosen[position] = index;
    taken.add(index);
  });
  tokens.forEach((token, position) => {
    if (token === undefined || chosen[position] !== undefined) return;
    if (position < context.sourceItems.length && !taken.has(position)) {
      chosen[position] = position;
      taken.add(position);
    }
  });
  return chosen;
}

/**
 * Reads a layer list into canonical items in model order, with every diagnostic. A `{token}`
 * layer keeps the identity (`referenceId`) and paint of the source item it stands for
 * (`tokenSources`), so its binding addresses the item the writer read; a new one gets
 * `<kind>-<position>`.
 */
export function readLayers(
  text: string,
  context: LayerReadContext,
):
  | { ok: true; value: LayersRead }
  | { ok: false; errors: readonly CssDiagnostic[] } {
  const layers = splitCssList(text);
  const count = layers.length;
  const items: PaintLayer[] = new Array<PaintLayer>(count);
  const tokens: (string | undefined)[] = new Array<string | undefined>(count);
  const errors: CssDiagnostic[] = [];
  const notes: CssNote[] = [];
  layers.forEach((layer, index) => {
    const position = count - 1 - index;
    const read = readLayer(layer, position, context);
    if (read.ok) {
      items[position] = read.item;
      tokens[position] = read.token;
      for (const note of read.notes)
        notes.push({
          ...note,
          at: note.at ? `layer ${index + 1}, ${note.at}` : `layer ${index + 1}`,
        });
    } else {
      const at = read.error.at
        ? `layer ${index + 1}, ${read.error.at}`
        : `layer ${index + 1}`;
      errors.push({ ...read.error, at });
    }
  });
  if (errors.length > 0) return { ok: false, errors };
  const bindings: Record<string, CrystalAttrValue> = {};
  const used = new Set<string>();
  const sources = tokenSources(tokens, context);
  tokens.forEach((token, position) => {
    if (token === undefined) return;
    const source =
      sources[position] === undefined
        ? undefined
        : context.sourceItems[sources[position]];
    // The paint is the value the token had when the writer read it; the write resolves it.
    if (object(source?.paint))
      items[position] = {
        ...items[position]!,
        paint: source.paint as unknown as Paint,
      };
    const previous = source?.referenceId;
    let id =
      typeof previous === 'string' && previous !== '' && !used.has(previous)
        ? previous
        : `${context.kind}-${position}`;
    for (let n = 1; used.has(id); n++) id = `${context.kind}-${position}-${n}`;
    used.add(id);
    items[position] = { ...items[position]!, referenceId: id };
    bindings[`${context.kind}:${id}:paint`] = { source: token };
  });
  return {
    ok: true,
    value: { items: canonicalModel(items), bindings, notes },
  };
}

// ── printing ────────────────────────────────────────────────────

export interface LayerPrintContext {
  readonly kind: PaintKind;
  readonly bind: Json | undefined;
  /** The agent view, read back with its source: item identities come back from it. */
  readonly inlineReferences: boolean;
}

function pureSource(value: CrystalAttrValue | undefined): string | null {
  return object(value) &&
    Object.keys(value).length === 1 &&
    isPureReference(value.source)
    ? (value.source as string)
    : null;
}

/** ` 50% multiply hidden` for an item, or `null` when the codec has no exact spelling. */
function modifiersOf(item: PaintLayer): string | null {
  const text = printCssFillLayer({
    paint: STAND_IN_PAINT,
    opacity: item.opacity,
    visible: item.visible,
    ...(item.blendMode === undefined ? {} : { blendMode: item.blendMode }),
  });
  return text?.startsWith(STAND_IN) ? text.slice(STAND_IN.length) : null;
}

function paintOnly(item: PaintLayer): Fill {
  return {
    paint: item.paint,
    opacity: item.opacity,
    visible: item.visible,
    ...(item.blendMode === undefined ? {} : { blendMode: item.blendMode }),
  };
}

function printLayer(
  item: PaintLayer,
  context: LayerPrintContext,
  usedKeys: string[],
): string | null {
  const id = item.referenceId;
  if (id !== undefined) {
    const prefix = `${context.kind}:${id}:`;
    const paintKey = `${prefix}paint`;
    const source = pureSource(context.bind?.[paintKey]);
    const others = Object.keys(context.bind ?? {}).some(
      (key) => key.startsWith(prefix) && key !== paintKey,
    );
    if (context.inlineReferences && source !== null && !others) {
      const modifiers = modifiersOf(item);
      if (modifiers === null) return null;
      usedKeys.push(paintKey);
      return `${source}${modifiers}`;
    }
    // Without its source a reader could not give the item its identity back.
    if (!context.inlineReferences) return null;
  }
  const paint = item.paint;
  if (paint.type === 'image') {
    const { type: _type, imageHash, scaleMode, scaling, ...rest } = paint;
    if (
      Object.keys(rest).length > 0 ||
      (scaling !== undefined && scaling !== 'pixelated') ||
      (scaleMode !== 'fill' && scaleMode !== 'fit') ||
      !BARE_URL.test(imageHash)
    )
      return null;
    const modifiers = modifiersOf(item);
    if (modifiers === null) return null;
    const fit = scaleMode === 'fit' ? 'contain' : 'cover';
    return `url(${imageHash}) ${fit}${scaling ? ` ${scaling}` : ''}${modifiers}`;
  }
  if (paint.type === 'program') return null;
  return printCanonical(paintOnly(item), printCssFillLayer, (text) =>
    parseCssFillLayer(text),
  );
}

/**
 * Prints items (model order) as a layer list (top first), with the `bind` keys its `{token}`
 * layers stand for, or `null` when any layer has no exact spelling.
 */
export function printLayers(
  items: readonly PaintLayer[],
  context: LayerPrintContext,
): { text: string; usedKeys: readonly string[] } | null {
  const layers: string[] = [];
  const usedKeys: string[] = [];
  for (const item of items) {
    const layer = printLayer(item, context, usedKeys);
    if (layer === null) return null;
    layers.unshift(layer);
  }
  return { text: layers.join(', '), usedKeys };
}
