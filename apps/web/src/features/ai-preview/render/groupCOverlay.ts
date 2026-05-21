// apps/web/src/features/ai-preview/render/groupCOverlay.ts
import * as engine from '@repo/engine';
import { isRGBA } from '@repo/paint';
import type { Container as PixiContainer } from 'pixi.js';
import type { OverrideEntry } from '../DraftScene.types';
import { buildGhostShape } from './buildGhostShape';

/**
 * Optional callback that resolves a variable path to its concrete value.
 * Returns the resolved value (e.g. an RGBA object for color variables) or
 * null/undefined when the variable cannot be resolved.
 */
export type ResolveVariableFn = (path: string, expectedType: string) => unknown | null;

export interface MakeOverlayInput {
  realNode: engine.BaseNode;
  entries: readonly OverrideEntry[];
  /**
   * When provided, variable-binding overrides are resolved to their concrete
   * values and written into the cloned node's components before rendering.
   * Without this, the overlay falls back to the node's existing literal values
   * (v1.1 limitation: bindings without a resolver show the old colour).
   */
  resolveVariable?: ResolveVariableFn;
}

export function makeOverlay(input: MakeOverlayInput): PixiContainer {
  const cloned = engine.cloneNode(input.realNode);
  for (const e of input.entries) applyPatch(cloned, e, input.resolveVariable);
  return buildGhostShape(cloned);
}

function applyPatch(
  node: engine.BaseNode,
  entry: OverrideEntry,
  resolveVariable?: ResolveVariableFn,
): void {
  switch (entry.kind) {
    case 'layout-config-override': {
      const children = node.components.children;
      if (entry.patch === null) {
        if (children) {
          // Remove layout — keep other children-component fields if any.
          const { layout: _layout, ...rest } = children as Record<string, unknown>;
          node.components.children = rest as engine.NodeComponents['children'];
        }
      } else {
        node.components.children = {
          ...(children ?? {}),
          layout: { ...(children?.layout ?? {}), ...entry.patch } as engine.LayoutConfig,
        };
      }
      return;
    }
    case 'variable-binding-override': {
      const vb = node.components.variableBindings ?? { bindings: {} };
      const next = { ...vb.bindings };
      if (entry.binding === null) {
        delete next[entry.key];
      } else if (entry.binding.variablePath) {
        next[entry.key] = {
          variablePath: entry.binding.variablePath,
          subField: entry.binding.subField,
          expectedType: entry.binding.expectedType ?? 'color',
        };
      }
      node.components.variableBindings = { bindings: next };

      // Resolve the binding and embed the concrete value so that
      // buildGhostShape renders the variable's current colour rather than
      // the old literal.  Only color-typed paint targets are handled here;
      // other targets (opacity, dimensions, text fields, …) fall through
      // unchanged and will show the pre-binding literal — accepted v1.1 limit.
      if (entry.binding !== null && entry.binding.variablePath && resolveVariable) {
        applyResolvedBinding(node, entry.key, entry.binding.variablePath, entry.binding.expectedType ?? 'color', resolveVariable);
      }
      return;
    }
    case 'transform-override': {
      node.components.transform = { ...node.components.transform, ...entry.patch };
      return;
    }
    case 'strip-component-override': {
      if (entry.componentKey in node.components) {
        delete (node.components as unknown as Record<string, unknown>)[entry.componentKey];
      }
      return;
    }
  }
}

/**
 * Attempt to resolve the variable at `variablePath` and write the result
 * into the appropriate component of `node`.
 *
 * Key format emitted by the interpreter (interpreter/overrides.ts):
 *   `${target.kind}` or `${target.kind}.${target.field}`
 * e.g. "fill.paint", "stroke.paint", "fill", "stroke".
 *
 * For v1.1 only color overrides on fill/stroke paint are mutated.
 */
function applyResolvedBinding(
  node: engine.BaseNode,
  key: string,
  variablePath: string,
  expectedType: string,
  resolveVariable: ResolveVariableFn,
): void {
  const parts = key.split('.');
  const targetKind = parts[0];

  // Only handle fill/stroke paint targets.
  if (targetKind !== 'fill' && targetKind !== 'stroke') return;

  const field = parts[1]; // "paint" or undefined
  if (field !== undefined && field !== 'paint') return;

  const resolved = resolveVariable(variablePath, expectedType);
  if (!isRGBA(resolved)) return;

  if (targetKind === 'fill') {
    const fill = node.components.fills?.fills[0];
    if (fill?.paint.type === 'solid') {
      fill.paint = { ...fill.paint, color: resolved };
    }
  } else {
    const stroke = node.components.strokes?.strokes[0];
    if (stroke?.paint.type === 'solid') {
      stroke.paint = { ...stroke.paint, color: resolved };
    }
  }
}
