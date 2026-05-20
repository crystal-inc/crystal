// apps/web/src/features/ai-preview/render/groupCOverlay.ts
import * as engine from '@repo/engine';
import type { Container as PixiContainer } from 'pixi.js';
import type { OverrideEntry } from '../DraftScene.types';
import { buildGhostShape } from './buildGhostShape';

export interface MakeOverlayInput {
  realNode: engine.BaseNode;
  entries: readonly OverrideEntry[];
}

export function makeOverlay(input: MakeOverlayInput): PixiContainer {
  const cloned = engine.cloneNode(input.realNode);
  for (const e of input.entries) applyPatch(cloned, e);
  return buildGhostShape(cloned);
}

function applyPatch(node: engine.BaseNode, entry: OverrideEntry): void {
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
      } else {
        next[entry.key] = entry.binding;
      }
      node.components.variableBindings = { bindings: next };
      return;
    }
    case 'transform-override': {
      node.components.transform = { ...node.components.transform, ...entry.patch };
      return;
    }
  }
}
