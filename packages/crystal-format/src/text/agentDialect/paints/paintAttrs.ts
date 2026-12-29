import type { NodeType } from '@repo/engine/nodes';
import {
  createDefaultStroke,
  hexToRgba,
  type Effect,
  type Fill,
  type Stroke,
} from '@repo/paint';
import { createCacheScope, uniformValue } from '@repo/shared';
import { HEX, fillsToAttrValue, strokesToAttrs } from '../../../model/attrs';
import { sameCanonical } from '../../../model/canonical';
import { listError, strokeError } from '../../../model/paintShape';
import type { CrystalAttrValue, CrystalAttrs } from '../../../model/types';
import { lowerInlineReferences } from '../../inlineReferences';
import { reconcileWithSource } from '../reconcile';
import { printEffects, readEffects } from './effects';
import {
  canonicalModel,
  paintDiagnostic,
  paintNote,
  type PaintDiagnostic,
  type PaintNote,
} from './exact';
import {
  isPureReference,
  printLayers,
  readLayers,
  sourceItemsOf,
  type PaintKind,
} from './layers';
import {
  printStrokeCompanions,
  readStrokeCompanions,
  withStrokeCompanions,
  type StrokeCompanions,
} from './strokes';

/**
 * `fill`, `stroke*` and `effects` in the agent dialect, both directions. Reading lowers a
 * CSS spelling to the v1 value v1 would hold for the same paint (a single plain solid back
 * to `"#hex"`, everything else the canonical JSON list), so the rest of the parse is v1's.
 * Printing spells a v1 value in CSS only when reading that spelling back gives the very same
 * attributes: otherwise the attribute keeps its JSON form.
 */

type Attrs = Record<string, CrystalAttrValue>;

export interface PaintReadContext {
  readonly nodeId: string;
  /** The attributes of the node the writer read, when it read one. */
  readonly source?: CrystalAttrs;
}

export interface PaintRead {
  readonly attrs: CrystalAttrs;
  readonly diagnostics: readonly PaintDiagnostic[];
  /** Values read, but not exactly as written (a colour clipped into sRGB): not refused. */
  readonly notes: readonly PaintNote[];
  /** The attributes this text spelled in the dialect: only they are reconciled with source. */
  readonly spelled: ReadonlySet<string>;
  /**
   * Stroke attributes written beside a `stroke="{token}"`, which apply to the stroke the
   * token lowers to: run once the reference is lowered (`compositeNodes` in `parse`).
   */
  readonly afterLowering?: (attrs: CrystalAttrs) => CrystalAttrs;
}

function object(
  value: CrystalAttrValue | undefined,
): value is Readonly<Record<string, CrystalAttrValue>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isCssList(value: CrystalAttrValue | undefined): value is string {
  return (
    typeof value === 'string' && !HEX.test(value) && !isPureReference(value)
  );
}

function addBindings(
  attrs: Attrs,
  attr: string,
  bindings: Readonly<Record<string, CrystalAttrValue>>,
  diagnostics: PaintDiagnostic[],
): void {
  if (Object.keys(bindings).length === 0) return;
  const bind: Attrs = object(attrs.bind) ? { ...attrs.bind } : {};
  for (const [key, value] of Object.entries(bindings)) {
    if (Object.hasOwn(bind, key) && !sameCanonical(bind[key], value)) {
      diagnostics.push({
        attr,
        message: `${attr}: conflicts with explicit bind target "${key}"`,
        expected: `no other bind for "${key}"`,
        got: JSON.stringify(bind[key]),
      });
      continue;
    }
    bind[key] = value;
  }
  attrs.bind = bind;
}

function readList(
  attrs: Attrs,
  kind: PaintKind,
  context: PaintReadContext,
  diagnostics: PaintDiagnostic[],
  notes: PaintNote[],
): readonly Fill[] | undefined {
  const sourceBind = context.source?.bind;
  const read = readLayers(attrs[kind] as string, {
    kind,
    nodeId: context.nodeId,
    sourceItems: sourceItemsOf(context.source?.[kind]),
    ...(object(sourceBind) ? { sourceBind } : {}),
  });
  if (!read.ok) {
    diagnostics.push(...read.errors.map((e) => paintDiagnostic(kind, e)));
    delete attrs[kind];
    return undefined;
  }
  addBindings(attrs, kind, read.value.bindings, diagnostics);
  notes.push(...read.value.notes.map((n) => paintNote(kind, n)));
  return read.value.items;
}

/** Stroke companions the text wrote, with a `strokeWidth="{token}"` left to v1's lowering. */
function takeCompanions(
  attrs: Attrs,
  diagnostics: PaintDiagnostic[],
): StrokeCompanions {
  const widthReference = isPureReference(attrs.strokeWidth);
  const written: Attrs = {};
  for (const attr of [
    'strokeWidth',
    'strokeAlign',
    'strokeDash',
    'strokeCap',
  ]) {
    if (attr === 'strokeWidth' && widthReference) continue;
    if (attrs[attr] === undefined) continue;
    written[attr] = attrs[attr]!;
    delete attrs[attr];
  }
  const { companions, errors } = readStrokeCompanions(written);
  for (const error of errors)
    diagnostics.push({
      ...error,
      message: `${error.attr}: expected ${error.expected}; got "${error.got}"`,
    });
  return companions;
}

/** `strokes` with `companions` as attributes, v1's form for the same strokes. */
function storeStrokes(
  attrs: Attrs,
  strokes: readonly Stroke[],
  companions: StrokeCompanions,
): void {
  const shown = strokesToAttrs(
    canonicalModel(strokes.map((s) => withStrokeCompanions(s, companions))),
  );
  attrs.stroke = shown.stroke;
  if (!isPureReference(attrs.strokeWidth)) {
    if (shown.strokeWidth === undefined) delete attrs.strokeWidth;
    else attrs.strokeWidth = shown.strokeWidth;
  }
  if (shown.strokeAlign === undefined) delete attrs.strokeAlign;
  else attrs.strokeAlign = shown.strokeAlign;
}

function hasDialectCompanion(attrs: CrystalAttrs): boolean {
  return (
    attrs.strokeDash !== undefined ||
    attrs.strokeCap !== undefined ||
    (typeof attrs.strokeWidth === 'string' &&
      !isPureReference(attrs.strokeWidth))
  );
}

function readStroke(
  attrs: Attrs,
  context: PaintReadContext,
  diagnostics: PaintDiagnostic[],
  notes: PaintNote[],
  spelled: Set<string>,
): PaintRead['afterLowering'] {
  const stroke = attrs.stroke;
  const dialect = hasDialectCompanion(attrs);
  const anyCompanion =
    dialect ||
    attrs.strokeAlign !== undefined ||
    (attrs.strokeWidth !== undefined && !isPureReference(attrs.strokeWidth));
  if (isCssList(stroke) || (typeof stroke === 'string' && dialect)) {
    if (isPureReference(stroke)) {
      // The token lowers later (a stroke Token is composite): apply the companions then.
      const companions = takeCompanions(attrs, diagnostics);
      spelled.add('stroke');
      return (lowered) => {
        const next: Attrs = { ...lowered };
        const current = next.stroke;
        const strokes: Stroke[] = Array.isArray(current)
          ? (current as unknown as Stroke[])
          : typeof current === 'string' && HEX.test(current)
            ? [
                {
                  ...createDefaultStroke(),
                  paint: { type: 'solid', color: hexToRgba(current) },
                  weight: uniformValue(
                    typeof next.strokeWidth === 'number' ? next.strokeWidth : 1,
                  ),
                  position:
                    next.strokeAlign === 'inside' ||
                    next.strokeAlign === 'outside'
                      ? next.strokeAlign
                      : 'center',
                },
              ]
            : [];
        if (strokes.length > 0) storeStrokes(next, strokes, companions);
        return next;
      };
    }
    const layers = readList(attrs, 'stroke', context, diagnostics, notes);
    const companions = takeCompanions(attrs, diagnostics);
    if (!layers) {
      delete attrs.stroke;
      return undefined;
    }
    storeStrokes(
      attrs,
      layers.map((layer) => ({ ...createDefaultStroke(), ...layer })),
      companions,
    );
    spelled.add('stroke');
    return undefined;
  }
  if (Array.isArray(stroke) && anyCompanion) {
    // v1 refuses a companion beside a list; the dialect applies it to every item.
    if (listError(stroke, 'stroke', strokeError) !== undefined)
      return undefined;
    const companions = takeCompanions(attrs, diagnostics);
    storeStrokes(attrs, stroke as unknown as Stroke[], companions);
    spelled.add('stroke');
    return undefined;
  }
  if (stroke === undefined && dialect) {
    for (const attr of ['strokeWidth', 'strokeDash', 'strokeCap']) {
      const value = attrs[attr];
      if (
        value === undefined ||
        (attr === 'strokeWidth' && typeof value !== 'string')
      )
        continue;
      diagnostics.push({
        attr,
        message: `${attr}: requires stroke`,
        expected: 'a stroke on the same element',
        got: typeof value === 'string' ? value : JSON.stringify(value),
      });
      delete attrs[attr];
    }
  }
  return undefined;
}

/** Parse side: the dialect's `fill`, `stroke*` and `effects` spellings as v1 values. */
export function readAgentPaints(
  attrs: CrystalAttrs,
  context: PaintReadContext,
): PaintRead {
  const out: Attrs = { ...attrs };
  const diagnostics: PaintDiagnostic[] = [];
  const notes: PaintNote[] = [];
  const spelled = new Set<string>();
  if (isCssList(out.fill)) {
    const fills = readList(out, 'fill', context, diagnostics, notes);
    if (fills) {
      out.fill = fillsToAttrValue(fills);
      spelled.add('fill');
    }
  }
  const afterLowering = readStroke(out, context, diagnostics, notes, spelled);
  if (typeof out.effects === 'string' && !isPureReference(out.effects)) {
    const read = readEffects(out.effects);
    if (read.ok) {
      out.effects = read.value as unknown as CrystalAttrValue;
      notes.push(...read.notes.map((n) => paintNote('effects', n)));
      spelled.add('effects');
    } else {
      diagnostics.push(
        ...read.errors.map((e) => paintDiagnostic('effects', e)),
      );
      delete out.effects;
    }
  }
  if (spelled.size === 0 && diagnostics.length === 0)
    return { attrs, diagnostics, notes, spelled };
  return {
    attrs: out,
    diagnostics,
    notes,
    spelled,
    ...(afterLowering ? { afterLowering } : {}),
  };
}

// ── printing ────────────────────────────────────────────────────

export interface PaintPrintContext {
  readonly type: NodeType;
  readonly nodeId: string;
  /**
   * The agent view, read back with its source (`sourceDocuments`): `{token}` layers and item
   * identities come back from the node it was printed from.
   */
  readonly inlineReferences: boolean;
}

const GROUPS: Readonly<Record<string, readonly string[]>> = {
  fill: ['fill', 'bind'],
  stroke: [
    'stroke',
    'strokeWidth',
    'strokeAlign',
    'strokeDash',
    'strokeCap',
    'bind',
  ],
  effects: ['effects', 'bind'],
};

function withoutKeys(attrs: Attrs, keys: readonly string[]): void {
  if (keys.length === 0 || !object(attrs.bind)) return;
  const bind: Attrs = { ...attrs.bind };
  for (const key of keys) delete bind[key];
  if (Object.keys(bind).length === 0) delete attrs.bind;
  else attrs.bind = bind;
}

/** Whether reading `candidate` back gives `attrs` in every attribute of `group`. */
function readsBack(
  candidate: CrystalAttrs,
  attrs: CrystalAttrs,
  group: string,
  context: PaintPrintContext,
): boolean {
  const source = context.inlineReferences ? attrs : undefined;
  const read = readAgentPaints(candidate, { nodeId: context.nodeId, source });
  if (read.diagnostics.length > 0 || read.notes.length > 0) return false;
  let lowered = read.attrs;
  if (read.afterLowering) {
    // A one-layer `stroke="{token}"` lowers as v1 lowers it, then takes its companions.
    const inline = lowerInlineReferences(lowered, source);
    if (inline.errors.length > 0) return false;
    lowered = read.afterLowering(inline.attrs);
  }
  const back = source
    ? reconcileWithSource(
        context.type,
        lowered,
        { type: context.type, attrs: source },
        undefined,
        read.spelled,
      )
    : lowered;
  return GROUPS[group]!.every((key) => sameCanonical(back[key], attrs[key]));
}

function fillCandidate(attrs: Attrs, context: PaintPrintContext): Attrs | null {
  const fills = attrs.fill;
  if (!Array.isArray(fills) || fills.length === 0) return null;
  const printed = printLayers(fills as unknown as Fill[], {
    kind: 'fill',
    bind: object(attrs.bind) ? attrs.bind : undefined,
    inlineReferences: context.inlineReferences,
  });
  if (!printed) return null;
  const candidate: Attrs = { ...attrs, fill: printed.text };
  withoutKeys(candidate, printed.usedKeys);
  return candidate;
}

function strokeCandidate(
  attrs: Attrs,
  context: PaintPrintContext,
): Attrs | null {
  const value = attrs.stroke;
  if (!Array.isArray(value) || value.length === 0) return null;
  const strokes = value as unknown as Stroke[];
  const companions = printStrokeCompanions(strokes);
  if (!companions) return null;
  const printed = printLayers(strokes, {
    kind: 'stroke',
    bind: object(attrs.bind) ? attrs.bind : undefined,
    inlineReferences: context.inlineReferences,
  });
  if (!printed) return null;
  const candidate: Attrs = { ...attrs, stroke: printed.text, ...companions };
  withoutKeys(candidate, printed.usedKeys);
  return candidate;
}

function effectsCandidate(
  attrs: Attrs,
  context: PaintPrintContext,
): Attrs | null {
  const value = attrs.effects;
  if (!Array.isArray(value)) return null;
  const text = printEffects(
    value as unknown as Effect[],
    context.inlineReferences,
  );
  return text === null ? null : { ...attrs, effects: text };
}

// The dialect owns a process-bounded table of exact CSS spellings, never
// nodes. The first occurrence still passes through readsBack. A different
// paint or effect gets a different key. Only the stop ids vary on a hit:
// stopIdFor takes each of them from that read's source at the same position.
// There is no token, stroke companion or generated identity in this case.
const spellings = createCacheScope().boundedMap<string, CrystalAttrs>(1024);

function gradientKey(
  attrs: CrystalAttrs,
  context: PaintPrintContext,
): string | undefined {
  const { fill, effects } = attrs;
  if (
    !context.inlineReferences ||
    !Array.isArray(fill) ||
    fill.length !== 1 ||
    attrs.bind !== undefined ||
    Object.keys(attrs).some((key) => key.startsWith('stroke'))
  )
    return;
  const layer: CrystalAttrValue = fill[0];
  if (!object(layer) || layer.referenceId !== undefined) return;
  const paint = layer.paint;
  if (
    !object(paint) ||
    paint.type !== 'linear-gradient' ||
    !Array.isArray(paint.stops) ||
    paint.stops.length < 2 ||
    paint.stops.length > 8
  )
    return;
  if (effects !== undefined) {
    if (!Array.isArray(effects) || effects.length > 4) return;
    for (const effect of effects as readonly CrystalAttrValue[]) {
      if (
        !object(effect) ||
        effect.referenceId !== undefined ||
        (effect.type !== 'dropShadow' && effect.type !== 'innerShadow')
      )
        return;
    }
  }
  const stops: CrystalAttrs[] = [];
  for (const stop of paint.stops as readonly CrystalAttrValue[]) {
    if (!object(stop) || typeof stop.id !== 'string' || !stop.id) return;
    stops.push({ ...stop, id: '' });
  }
  // Crystal attributes are JSON. Include every other property, even ones
  // introduced by a newer client. A different key order is only a miss.
  const key = JSON.stringify([
    context.type,
    { ...layer, paint: { ...paint, stops } },
    effects,
  ]);
  if (key.length <= 2048) return key;
}

/**
 * Print side: `fill`, `stroke` (with its companions) and `effects` spelled in CSS wherever
 * that is exact, each decided on its own. A single plain solid keeps its v1 `"#hex"`.
 */
export function printAgentPaints(
  attrs: CrystalAttrs,
  context: PaintPrintContext,
): CrystalAttrs {
  const key = gradientKey(attrs, context);
  const cached = key === undefined ? undefined : spellings.get(key);
  if (cached) return { ...attrs, ...cached };
  let out: Attrs | undefined;
  const steps: [string, typeof fillCandidate][] = [
    ['fill', fillCandidate],
    ['stroke', strokeCandidate],
    ['effects', effectsCandidate],
  ];
  for (const [group, candidateOf] of steps) {
    const current = out ?? attrs;
    const candidate = candidateOf({ ...current }, context);
    if (candidate && readsBack(candidate, current, group, context))
      out = candidate;
  }
  if (
    key !== undefined &&
    typeof out?.fill === 'string' &&
    (out.effects === undefined || typeof out.effects === 'string') &&
    out.fill.length + (out.effects?.length ?? 0) <= 2048
  ) {
    spellings.set(
      key,
      out.effects === undefined
        ? { fill: out.fill }
        : { fill: out.fill, effects: out.effects },
    );
  }
  return out ?? attrs;
}
