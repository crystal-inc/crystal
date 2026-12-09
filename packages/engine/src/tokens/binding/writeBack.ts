import { isProgramEffect, type Effect } from '@repo/paint';
import { inheritedTextFillSources } from './textFillSources';
import { cloneTextDocFragment } from '../../nodes/text/textDocFragment';
import { resolveTextRange } from '../../nodes/text/textRange';
import {
  canonicalJsonStringify,
  uniformValue,
  withCornerValue,
  withSideValue,
} from '@repo/shared';
import { mapTextRangeFills } from '../../nodes/text/textFills';
import type { SceneGraphLike } from '../../scene/SceneGraphLike';
import type { BindingTarget } from './targets';
import type { ParsedLiteral } from '../source/literalParsers';
import { hasComponent } from '../../nodes/guards';
import {
  DEFAULT_BASE_FONT_SIZE,
  narrowNumber,
  narrowBoolean,
  narrowRGBA,
  narrowPaint,
  narrowString,
} from '../narrowing';
import type {
  LineHeightValue,
  LetterSpacingValue,
} from '../../nodes/text/schema';
import { TEXT_FIELD_SCHEMA, type UnitKind } from './textFields';
import {
  resolveFromContext,
  resolvePrimitiveSourceLiteral,
  resolvedValueToParsedLiteral,
} from '../resolution/references';
import {
  asTokenResolutionContext,
  makeEvalContext,
} from '../resolution/context';
import { applyColorModifier } from '../resolution/modifier';
import { asPureReference } from '../source/references';
import { expectedTypeForTarget } from './scoping';
import { ensureCollectionReferenceId } from './valueSourceEntries';
import type { Token, TokenType, ColorModifier, ResolvedValue } from '../types';

export type ValueSourceWritePort = Pick<
  SceneGraphLike,
  | 'getNode'
  | 'updateComponent'
  | 'ensureCollectionItemId'
  | 'getCollectionItem'
  | 'updateCollectionItem'
  | 'editTextBody'
> &
  Partial<Pick<SceneGraphLike, 'getNodeLive'>>;

/**
 * Convert a parsed literal into the tagged-union shape the text-mark schema
 * stores for `lineHeight` / `letterSpacing` (and any future
 * `{ unit, value? }` mark). The supported `units` come from
 * `TEXT_FIELD_SCHEMA[field].units` so the function never invents a unit the
 * field doesn't declare — e.g. a `letterSpacing` write never produces
 * `{ unit: 'auto' }` because letterSpacing doesn't list `'auto'` in its
 * units.
 *
 * ATOMIC sources keep full unit fidelity: a directly-bound
 * `lineHeight`/`letterSpacing` token (or a literal/expression typed in the
 * panel) reaches here via `resolveAndWriteSource` → `resolveTokenSource`,
 * which preserves the literal's unit, so `'120%'` arrives as
 * `{ unit: '%', value: 120 }` and lands as `{ unit: 'percent', value: 120 }`.
 *
 * Typography composite parts also reach this function as their exact authored
 * source, so this narrowing sees the original unit rather than a reconstructed
 * normalized number.
 */
function narrowToTaggedDimension(
  literal: ParsedLiteral,
  baseFontSize: number,
  units: readonly UnitKind[],
): LineHeightValue | LetterSpacingValue {
  if (
    literal.type === 'string' &&
    literal.value === 'auto' &&
    units.includes('auto')
  ) {
    return { unit: 'auto' };
  }
  if (literal.type === 'dimension') {
    if (literal.unit === '%' && units.includes('percent')) {
      return { unit: 'percent', value: literal.value };
    }
    if (
      (literal.unit === 'rem' || literal.unit === 'em') &&
      units.includes('px')
    ) {
      return { unit: 'px', value: literal.value * baseFontSize };
    }
    if (units.includes('px')) {
      return { unit: 'px', value: literal.value };
    }
  }
  // Fallback — preserves the shape contract even when the literal can't be
  // narrowed cleanly. Prefer auto when supported (matches lineHeight's
  // sensible default); otherwise zero px (letterSpacing's default).
  return units.includes('auto') ? { unit: 'auto' } : { unit: 'px', value: 0 };
}
/**
 * Write a resolved token value into the node property addressed by
 * `target`.
 *
 * Collection items (fill/stroke/effect) are addressed by the target's item key
 * — the item's `referenceId` — and read through `graph.getCollectionItem`,
 * which reads the live CRDT state instead of the POJO shadow — correct even when called inside the same Yjs
 * transaction that just stamped a `referenceId` (the shadow hasn't rebuilt
 * yet at that point).
 *
 * For collection targets we FIRST `ensureCollectionReferenceId`: most callers
 * stamp the id up front via `writeValueSourceEntries` (a no-op here), but the
 * trivial plain-number `setValueSource` path writes a resolved value to a
 * collection item with NO source entry to hang identity off — without this the
 * item is unaddressable (no item carries the key) and the write is
 * silently dropped (a typed stroke width reverting to its prior value).
 *
 * `baseFontSize` is used for rem→px conversion when narrowing dimension
 * literals. It defaults to `DEFAULT_BASE_FONT_SIZE` for callers that write a
 * literal with no document in hand (tests, a caller narrowing a plain px
 * number); every production write path threads the document's own.
 */
export function writeResolvedValue(
  graph: ValueSourceWritePort,
  nodeId: string,
  target: BindingTarget,
  literal: ParsedLiteral,
  baseFontSize = DEFAULT_BASE_FONT_SIZE,
  tokenPath: string | null = null,
): void {
  const node = graph.getNode(nodeId);
  if (!node) return;

  // Make sure a collection item (fill/stroke/effect) carries the target key as
  // its `referenceId` before the lookup below. No-op for non-collection
  // targets and for items already stamped.
  ensureCollectionReferenceId(graph, nodeId, target);

  switch (target.kind) {
    case 'transform': {
      const value = narrowNumber(literal, baseFontSize);
      if (
        target.field === 'minWidth' ||
        target.field === 'maxWidth' ||
        target.field === 'minHeight' ||
        target.field === 'maxHeight'
      ) {
        const item = node.components.layoutChild;
        if (!item) break;
        const axis = target.field.endsWith('Width') ? 'horizontal' : 'vertical';
        const bound = target.field.startsWith('min') ? 'min' : 'max';
        graph.updateComponent(nodeId, 'layoutChild', {
          bounds: {
            ...item.bounds,
            [axis]: { ...item.bounds[axis], [bound]: value },
          },
        });
        break;
      }
      graph.updateComponent(nodeId, 'transform', { [target.field]: value });
      break;
    }

    case 'appearance':
      graph.updateComponent(nodeId, 'appearance', {
        [target.field]: narrowNumber(literal, baseFontSize),
      });
      break;

    case 'appearance-visibility':
      graph.updateComponent(nodeId, 'appearance', {
        visible: narrowBoolean(literal),
      });
      break;

    case 'fill': {
      if (target.range !== undefined && node.components.text !== undefined) {
        const live = graph.getNodeLive?.(nodeId) ?? node;
        const before = {
          ...live,
          components: {
            ...live.components,
            text: {
              ...live.components.text!,
              doc: cloneTextDocFragment(live.components.text!.doc),
            },
          },
        };
        let inherited: Record<string, import('../../nodes/types').ValueSource> =
          {};
        graph.editTextBody(nodeId, (body) => {
          const edited = resolveTextRange(body.fragment, target.range!);
          mapTextRangeFills(
            body.fragment,
            node.components.fills?.fills ?? [],
            target.range!,
            (fills) =>
              fills.map((fill) => {
                if (fill.referenceId !== target.fillKey) return fill;
                if (target.field === 'opacity')
                  return { ...fill, opacity: narrowNumber(literal, 1) };
                if (target.stopId === undefined)
                  return { ...fill, paint: narrowPaint(literal) };
                const paint = fill.paint;
                return paint.type === 'solid' ||
                  paint.type === 'image' ||
                  paint.type === 'program'
                  ? fill
                  : {
                      ...fill,
                      paint: {
                        ...paint,
                        stops: paint.stops.map((stop) =>
                          stop.id === target.stopId
                            ? { ...stop, color: narrowRGBA(literal) }
                            : stop,
                        ),
                      },
                    };
              }),
          );
          inherited = inheritedTextFillSources(
            before,
            {
              ...live,
              components: {
                ...live.components,
                text: { ...live.components.text!, doc: body.fragment },
              },
            },
            edited,
            body.fragment,
          );
        });
        if (Object.keys(inherited).length > 0) {
          const current =
            (graph.getNodeLive?.(nodeId) ?? graph.getNode(nodeId))?.components
              .valueSources?.sources ?? {};
          const sources = { ...inherited, ...current };
          if (
            canonicalJsonStringify(sources) !== canonicalJsonStringify(current)
          )
            graph.updateComponent(nodeId, 'valueSources', { sources });
        }
        break;
      }
      if (!hasComponent(node, 'fills')) break;
      const itemId = target.fillKey;
      const current = graph.getCollectionItem(nodeId, 'fills', itemId);
      if (!current) break;
      if (target.field === 'paint') {
        if (target.stopId !== undefined) {
          const paint = current.paint;
          if (
            !paint ||
            paint.type === 'solid' ||
            paint.type === 'image' ||
            paint.type === 'program'
          )
            break;
          graph.updateCollectionItem(nodeId, 'fills', itemId, {
            paint: {
              ...paint,
              stops: paint.stops.map((stop) =>
                stop.id === target.stopId
                  ? { ...stop, color: narrowRGBA(literal) }
                  : stop,
              ),
            },
          });
          break;
        }
        graph.updateCollectionItem(nodeId, 'fills', itemId, {
          paint: narrowPaint(literal),
        });
      } else {
        graph.updateCollectionItem(nodeId, 'fills', itemId, {
          opacity: narrowNumber(literal, 1),
        });
      }
      break;
    }

    case 'stroke': {
      if (!hasComponent(node, 'strokes')) break;
      const itemId = target.strokeKey;
      const current = graph.getCollectionItem(nodeId, 'strokes', itemId);
      if (!current) break;
      if (target.field === 'paint') {
        if (target.stopId !== undefined) {
          const paint = current.paint;
          if (
            !paint ||
            paint.type === 'solid' ||
            paint.type === 'image' ||
            paint.type === 'program'
          )
            break;
          graph.updateCollectionItem(nodeId, 'strokes', itemId, {
            paint: {
              ...paint,
              stops: paint.stops.map((stop) =>
                stop.id === target.stopId
                  ? { ...stop, color: narrowRGBA(literal) }
                  : stop,
              ),
            },
          });
          break;
        }
        graph.updateCollectionItem(nodeId, 'strokes', itemId, {
          paint: narrowPaint(literal),
        });
      } else if (target.field === 'width') {
        // A stroke/width binding sets the UNIFORM weight — byte-identical to the
        // pre-per-side behaviour. Per-side edges bind through the `borderSide`
        // target below.
        graph.updateCollectionItem(nodeId, 'strokes', itemId, {
          weight: uniformValue(narrowNumber(literal, baseFontSize)),
        });
      } else if (target.field === 'style') {
        const style = narrowString(literal);
        const width =
          current.weight.kind === 'uniform' ? current.weight.value : 1;
        graph.updateCollectionItem(
          nodeId,
          'strokes',
          itemId,
          style === 'solid'
            ? { dashPattern: [], dashCap: 'butt', dashOffset: 0 }
            : style === 'dotted'
              ? {
                  dashPattern: [0, Math.max(2, Math.round(width * 2))],
                  dashCap: 'round',
                }
              : { dashPattern: [8, 4], dashCap: 'butt' },
        );
      } else {
        graph.updateCollectionItem(nodeId, 'strokes', itemId, {
          opacity: narrowNumber(literal, baseFontSize),
        });
      }
      break;
    }

    case 'effect': {
      if (!hasComponent(node, 'effects')) break;
      const itemId = target.effectKey;
      // `cur.offset` is read LIVE to preserve the untouched axis on
      // offsetX/offsetY writes, so two axis writes in one transaction compose.
      const cur = graph.getCollectionItem(nodeId, 'effects', itemId);
      // A program effect carries no built-in fields to bind.
      if (!cur || isProgramEffect(cur)) break;
      switch (target.field) {
        case 'type':
          graph.updateCollectionItem(nodeId, 'effects', itemId, {
            type: narrowString(literal) as Effect['type'],
          });
          break;
        case 'color':
          graph.updateCollectionItem(nodeId, 'effects', itemId, {
            color: narrowRGBA(literal),
          });
          break;
        case 'radius':
          graph.updateCollectionItem(nodeId, 'effects', itemId, {
            radius: narrowNumber(literal, baseFontSize),
          });
          break;
        case 'offsetX':
          graph.updateCollectionItem(nodeId, 'effects', itemId, {
            offset: {
              ...(cur.offset ?? { x: 0, y: 0 }),
              x: narrowNumber(literal, baseFontSize),
            },
          });
          break;
        case 'offsetY':
          graph.updateCollectionItem(nodeId, 'effects', itemId, {
            offset: {
              ...(cur.offset ?? { x: 0, y: 0 }),
              y: narrowNumber(literal, baseFontSize),
            },
          });
          break;
        case 'spread':
          graph.updateCollectionItem(nodeId, 'effects', itemId, {
            spread: narrowNumber(literal, baseFontSize),
          });
          break;
        case 'blendMode':
          graph.updateCollectionItem(nodeId, 'effects', itemId, {
            blendMode: narrowString(literal) as never,
          });
          break;
      }
      break;
    }

    case 'cornerRadius': {
      const radius = Math.max(0, narrowNumber(literal, baseFontSize));
      if (target.field === 'all') {
        graph.updateComponent(nodeId, 'cornerRadius', {
          cornerRadius: uniformValue(radius),
        });
      } else {
        const existing =
          node.components.cornerRadius?.cornerRadius ?? uniformValue(0);
        graph.updateComponent(nodeId, 'cornerRadius', {
          cornerRadius: withCornerValue(existing, target.field, radius),
        });
      }
      break;
    }

    case 'text': {
      if (!hasComponent(node, 'text')) break;

      const meta =
        TEXT_FIELD_SCHEMA[target.field as keyof typeof TEXT_FIELD_SCHEMA];
      if (!meta) break; // unknown field — skip

      // Fields whose mark schema stores a tagged-unit object (lineHeight,
      // letterSpacing) build their value via `narrowToTaggedDimension` so
      // the mark holds the `{ unit, value? }` shape the renderer expects.
      // Scalar fields (fontSize, fontWeight, fontFamily, …) narrow
      // straight to string|number.
      //
      // Unit fidelity: an ATOMIC source (a `lineHeight`/`letterSpacing`
      // token bound directly, or a literal/expression typed in the panel)
      // reaches here via `resolveAndWriteSource` → `resolveTokenSource`, which
      // preserves the literal's unit — so bound `120%` lands as
      // `{ unit:'percent', value:120 }` faithfully.
      // Typography composite parts use their exact authored source in
      // `resolveAndWriteSource`, so the literal reaching this branch still
      // carries its original unit.
      const units = 'units' in meta ? meta.units : undefined;
      let fieldValue: string | number | LineHeightValue | LetterSpacingValue;
      if (units) {
        fieldValue = narrowToTaggedDimension(literal, baseFontSize, units);
      } else if (literal.type === 'dimension') {
        fieldValue = narrowNumber(literal, baseFontSize);
      } else if (literal.type === 'fontWeight') {
        fieldValue = literal.value;
      } else if (literal.type === 'string') {
        fieldValue = literal.value;
      } else if (literal.type === 'boolean') {
        fieldValue = String(literal.value);
      } else {
        fieldValue = String(literal);
      }

      switch (meta.storage) {
        case 'mark':
          // Apply uniformly across the whole doc, stamping the token ref so
          // downstream reads (properties panel, future range-binding UI) know
          // this run is bound.
          graph.editTextBody(nodeId, (body) =>
            body.applyMark(target.field, fieldValue, {
              tokenRef: tokenPath ?? null,
            }),
          );
          break;
        case 'paragraph-attr':
          // Paragraph attrs don't currently track which binding wrote them —
          // tokenRef is intentionally omitted here.
          graph.editTextBody(nodeId, (body) =>
            body.applyParagraphAttr(target.field, fieldValue),
          );
          break;
        case 'content':
          // No-op for now — content binding doesn't ride the typography fanout
          // and the dedicated content-rewrite path is out of scope here.
          break;
        // Note: 'container' is part of the schema's satisfies type but no
        // current TEXT_FIELD_SCHEMA entry uses it. When the first container-
        // level text field lands, add a case here and an entry in textFields.ts.
      }
      break;
    }

    case 'layout': {
      if (
        !hasComponent(node, 'children') ||
        !node.components.children.flexLayout
      )
        break;
      const current = node.components.children.flexLayout;
      const value = narrowNumber(literal, baseFontSize);
      const flexLayout =
        target.field === 'gap'
          ? {
              ...current,
              distribution: { ...current.distribution, gap: value },
            }
          : target.field === 'counterAxisSpacing'
            ? {
                ...current,
                counterAxis: {
                  ...current.counterAxis,
                  gap: value,
                },
              }
            : {
                ...current,
                padding: {
                  ...current.padding,
                  [target.field.slice('padding'.length).toLowerCase()]: value,
                },
              };
      graph.updateComponent(nodeId, 'children', { flexLayout });
      break;
    }

    case 'borderSide': {
      // Per-side WIDTH writes the addressed edge of the FIRST stroke's weight
      // (the "stroke"), preserving the other sides — a uniform weight expands to
      // per-side first. The current weight is read LIVE from the CRDT (via
      // `getCollectionItem`), NOT the entry-time shadow, so multiple edge writes
      // in ONE transaction compose: a second edge sees the first edge's write
      // (the shadow hasn't rebuilt mid-batch) instead of re-expanding the
      // original weight and clobbering it. Per-side COLOR is out of the width
      // model (a stroke has one paint), so `aspect: 'color'` stays a typed no-op.
      // TODO: Add per-side stroke COLOUR to the model after the per-side border
      // geometry contract is approved.
      if (target.aspect !== 'width') break;
      if (!hasComponent(node, 'strokes')) break;
      // "The first stroke" is positional by definition: resolve the row the
      // stroke list currently shows first to its id, then address it by that.
      const firstId = graph.ensureCollectionItemId(nodeId, 'strokes', 0);
      if (firstId === undefined) break;
      const first = graph.getCollectionItem(nodeId, 'strokes', firstId);
      if (!first) break;
      const next = withSideValue(
        first.weight,
        target.side,
        narrowNumber(literal, baseFontSize),
      );
      graph.updateCollectionItem(nodeId, 'strokes', firstId, { weight: next });
      break;
    }
  }
}

/**
 * Resolve ONE value source for a target and write the resolved value into the
 * component.
 *
 * Two paths:
 *  - Atomic (no `subField`): direct, unit-faithful — `resolveTokenSource` keeps
 *    the literal's unit until the single narrow inside `writeResolvedValue`, so
 *    tagged-unit fields (lineHeight `120%`) stay faithful, and reference-free
 *    arithmetic / unit literals resolve directly.
 *  - Composite (`subField` set): typography resolves the exact authored part
 *    source so unit tags survive; other composites retain the resolved-value
 *    projection used by their scalar scene fields.
 *
 * Returns false (writes nothing) when the source can't be resolved.
 */
export function resolveAndWriteSource(
  graph: ValueSourceWritePort,
  nodeId: string,
  target: BindingTarget,
  source: string,
  context: ReadonlyMap<string, Token>,
  baseFontSize = DEFAULT_BASE_FONT_SIZE,
  modifier?: ColorModifier,
  subField?: string,
): boolean {
  const literal = resolveBindingSourceLiteral(
    target,
    source,
    context,
    baseFontSize,
    modifier,
    subField,
  );
  if (!literal) return false;
  writeResolvedValue(
    graph,
    nodeId,
    target,
    literal,
    baseFontSize,
    asPureReference(source),
  );
  return true;
}

/** Resolve an authored binding once, before either graph writes or semantic edit planning. */
export function resolveBindingSourceLiteral(
  target: BindingTarget,
  source: string,
  context: ReadonlyMap<string, Token>,
  baseFontSize = DEFAULT_BASE_FONT_SIZE,
  modifier?: ColorModifier,
  subField?: string,
): ParsedLiteral | null {
  if (subField) {
    const path = asPureReference(source);
    if (!path) return null;
    const authoredTypographyPart = resolveTypographyPartSource(
      path,
      subField,
      context,
    );
    if (authoredTypographyPart !== null) {
      const partType = expectedTypeForTarget(target);
      if (partType === 'boolean' || partType === 'keyword') return null;
      const literal = resolvePrimitiveSourceLiteral(
        authoredTypographyPart,
        partType,
        context,
        baseFontSize,
      );
      if (literal === null) return null;
      return literal;
    }
    // The composite is read AS this document reads it: the context is a bare
    // map, so the base font size has to be attached or every `rem` part
    // narrows against 16.
    const resolved = resolveFromContext(
      path,
      asTokenResolutionContext(context, baseFontSize),
    );
    if (
      resolved.kind !== 'Resolved' ||
      typeof resolved.value !== 'object' ||
      Array.isArray(resolved.value)
    )
      return null;
    const part = (resolved.value as unknown as Record<string, unknown>)[
      subField
    ];
    if (part === undefined) return null;
    let literal = resolvedValueToParsedLiteral(part as ResolvedValue);
    if (!literal) return null;
    if (modifier && literal.type === 'color') {
      const color = applyColorModifier(
        literal.rgba,
        modifier,
        makeEvalContext(context, new Set(), undefined, baseFontSize),
      );
      if (!color) return null;
      literal = { type: 'color', rgba: color };
    }
    return literal;
  }

  const type = expectedTypeForTarget(target) as TokenType;
  const ctx = makeEvalContext(context, new Set(), undefined, baseFontSize);
  let literal = resolvePrimitiveSourceLiteral(
    source,
    type,
    context,
    baseFontSize,
  );
  if (literal === null) return null;
  if (modifier && literal.type === 'color') {
    const modified = applyColorModifier(literal.rgba, modifier, ctx);
    if (!modified) return null;
    literal = { type: 'color', rgba: modified };
  }

  return literal;
}

function resolveTypographyPartSource(
  path: string,
  subField: string,
  context: ReadonlyMap<string, Token>,
  visited: Set<string> = new Set(),
): string | null {
  if (visited.has(path)) return null;
  visited.add(path);
  const token = context.get(path);
  if (!token || token.type !== 'typography') return null;
  const value = token.value;
  if ('parts' in value && value.parts && !Array.isArray(value.parts)) {
    const part = (value.parts as Readonly<Record<string, unknown>>)[subField];
    return typeof part === 'string' ? part : null;
  }
  if ('source' in value && typeof value.source === 'string') {
    const referencedPath = asPureReference(value.source);
    return referencedPath === null
      ? null
      : resolveTypographyPartSource(referencedPath, subField, context, visited);
  }
  return null;
}
