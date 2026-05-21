import type { SceneGraphLike } from '../../scene/SceneGraphLike';
import type { BindingTarget } from './targets';
import type { ParsedLiteral } from '../source/literalParsers';
import { hasComponent } from '../../nodes/guards';
import {
  narrowNumber,
  narrowBoolean,
  narrowRGBA,
  narrowPaint,
} from '../narrowing';
import { applyMarkToYFragment, applyParagraphAttrToYFragment } from '../../nodes/text/markOps';
import { TEXT_FIELD_SCHEMA } from './textFields';

/**
 * Write a resolved variable value into the node property addressed by
 * `target`.
 *
 * Collection-item lookups (fill/stroke/effect) go through
 * `graph.findCollectionItemIndex`, which reads the live CRDT state instead
 * of the POJO shadow — correct even when called inside the same Yjs
 * transaction that just stamped a `referenceId` (the shadow hasn't rebuilt
 * yet at that point).
 *
 * `baseFontSize` is used for rem→px conversion when narrowing dimension
 * literals. Defaults to 16 (the CSS browser default).
 */
export function writeResolvedValue(
  graph: SceneGraphLike,
  nodeId: string,
  target: BindingTarget,
  literal: ParsedLiteral,
  baseFontSize = 16,
  variablePath: string | null = null,
): void {
  const node = graph.getNode(nodeId);
  if (!node) return;

  switch (target.kind) {
    case 'transform':
      // Generic dispatch for x/y/width/height/rotation. Min/max width/height
      // are scaffolded — TransformComponent doesn't carry those fields yet,
      // so updateComponent silently drops unknown keys until the scene model
      // + auto-layout sizing constraints land.
      graph.updateComponent(nodeId, 'transform', { [target.field]: narrowNumber(literal, baseFontSize) });
      break;

    case 'appearance':
      graph.updateComponent(nodeId, 'appearance', { [target.field]: narrowNumber(literal, baseFontSize) });
      break;

    case 'appearance-visibility':
      graph.updateComponent(nodeId, 'appearance', { visible: narrowBoolean(literal) });
      break;

    case 'fill': {
      if (!hasComponent(node, 'fills')) break;
      const idx = graph.findCollectionItemIndex(nodeId, 'fills', target.fillKey);
      if (idx < 0) break;
      if (target.field === 'paint') {
        graph.updateCollectionItem(nodeId, 'fills', idx, { paint: narrowPaint(literal) });
      } else {
        graph.updateCollectionItem(nodeId, 'fills', idx, { opacity: narrowNumber(literal, baseFontSize) });
      }
      break;
    }

    case 'stroke': {
      if (!hasComponent(node, 'strokes')) break;
      const idx = graph.findCollectionItemIndex(nodeId, 'strokes', target.strokeKey);
      if (idx < 0) break;
      if (target.field === 'paint') {
        graph.updateCollectionItem(nodeId, 'strokes', idx, { paint: narrowPaint(literal) });
      } else if (target.field === 'width') {
        graph.updateCollectionItem(nodeId, 'strokes', idx, { width: narrowNumber(literal, baseFontSize) });
      } else {
        graph.updateCollectionItem(nodeId, 'strokes', idx, { opacity: narrowNumber(literal, baseFontSize) });
      }
      break;
    }

    case 'effect': {
      if (!hasComponent(node, 'effects')) break;
      const idx = graph.findCollectionItemIndex(nodeId, 'effects', target.effectKey);
      if (idx < 0) break;
      // `cur.offset` is read from the shadow to preserve the untouched axis
      // on offsetX/offsetY writes. Safe here because this write only mutates
      // the effect's own fields — no other write in the same transaction
      // touches `offset`, so the shadow's value is still current.
      const cur = node.components.effects.effects[idx];
      if (!cur) break;
      switch (target.field) {
        case 'color':
          graph.updateCollectionItem(nodeId, 'effects', idx, { color: narrowRGBA(literal) });
          break;
        case 'radius':
          graph.updateCollectionItem(nodeId, 'effects', idx, { radius: narrowNumber(literal, baseFontSize) });
          break;
        case 'offsetX':
          graph.updateCollectionItem(nodeId, 'effects', idx, {
            offset: { ...(cur.offset ?? { x: 0, y: 0 }), x: narrowNumber(literal, baseFontSize) },
          });
          break;
        case 'offsetY':
          graph.updateCollectionItem(nodeId, 'effects', idx, {
            offset: { ...(cur.offset ?? { x: 0, y: 0 }), y: narrowNumber(literal, baseFontSize) },
          });
          break;
        case 'spread':
          graph.updateCollectionItem(nodeId, 'effects', idx, { spread: narrowNumber(literal, baseFontSize) });
          break;
      }
      break;
    }

    case 'cornerRadius': {
      if (target.field === 'all') {
        graph.updateComponent(nodeId, 'cornerRadius', { cornerRadius: narrowNumber(literal, baseFontSize) });
      } else {
        const existing = node.components.cornerRadius?.cornerRadius ?? 0;
        const tuple: [number, number, number, number] =
          typeof existing === 'number' ? [existing, existing, existing, existing] : [...existing];
        const idx = { topLeft: 0, topRight: 1, bottomRight: 2, bottomLeft: 3 }[target.field];
        tuple[idx] = narrowNumber(literal, baseFontSize);
        graph.updateComponent(nodeId, 'cornerRadius', { cornerRadius: tuple });
      }
      break;
    }

    case 'text': {
      if (!hasComponent(node, 'text')) break;

      // Numeric / boolean / string narrowing — produces the final value to
      // write, regardless of where it lands in the PM model.
      //
      // TODO(typography-tagged-units): `lineHeight` and `letterSpacing` marks
      // expect a tagged union (`{ unit, value? }`), not a plain number.
      // `narrowDimension` below collapses `%` to a fraction and drops the
      // unit tag, so a bound `lineHeight: '120%'` lands in the mark as `1.2`
      // and the renderer falls through to NaN. See the matching TODO on
      // `ResolvedTypographyValue.lineHeight` in `../types.ts` for the fix
      // sketch.
      let fieldValue: string | number;
      if (literal.type === 'dimension') {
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

      const meta = TEXT_FIELD_SCHEMA[target.field as keyof typeof TEXT_FIELD_SCHEMA];
      if (!meta) break; // unknown field — skip

      const fragment = node.components.text.doc;
      switch (meta.storage) {
        case 'mark':
          // Apply uniformly across the whole doc, stamping the variable ref so
          // downstream reads (properties panel, future range-binding UI) know
          // this run is bound.
          applyMarkToYFragment(fragment, target.field, fieldValue, {
            variableRef: variablePath ?? null,
          });
          break;
        case 'paragraph-attr':
          // Paragraph attrs don't currently track which binding wrote them —
          // variableRef is intentionally omitted here.
          applyParagraphAttrToYFragment(fragment, target.field, fieldValue);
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
      if (!hasComponent(node, 'children') || !node.components.children.layout) break;
      const cur = node.components.children.layout;
      graph.updateComponent(nodeId, 'children', {
        layout: { ...cur, [target.field]: narrowNumber(literal, baseFontSize) },
      });
      break;
    }

    case 'borderSide':
      // TODO: scene model has flat Stroke[] without per-side semantics. When
      // per-side stroke support lands (T/R/B/L colors and widths), wire here.
      // Until then this is a typed contract no-op so the contract exists for
      // future implementation without crashing existing flows.
      break;
  }
}
