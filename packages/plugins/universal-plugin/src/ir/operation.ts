import type { Paint } from '../paint';
import type { Stroke } from '../stroke';
import type { Effect } from '../effect';
import type { Constraints } from '../constraints';
import type { LayoutGrid } from '../layoutGrid';
import type { ImageNodePropertiesPatch } from '../image';
import type { FlexChildLayoutConfig, FlexLayoutConfig } from '../flexLayout';
import type {
  NeutralVariableValue,
  VariableRef,
  VariableSetRef,
} from '../variable';

export type NodeId = string & { readonly __node: unique symbol };
export const nodeId = (s: string): NodeId => s as NodeId;

/** The createable node kinds (the operation/config surface is deliberately narrow). */
export type NodeKind = 'rect' | 'ellipse' | 'frame' | 'text' | 'line';

/**
 * Every node kind the neutral read model can carry. This is intentionally wider
 * than {@link NodeKind}: reading an existing host document must not pretend every
 * node is creatable. Additions fail the facade type maps exhaustively.
 */
export type ReadableNodeKind =
  | NodeKind
  | 'group'
  | 'arrow'
  | 'image'
  | 'path'
  | 'slice'
  | 'section'
  | 'polygon'
  | 'star';

/** Per-corner radius, or a single uniform value. */
export type CornerRadius = number | [number, number, number, number];

/** The readable common shape a host hydrates a node into. */
export interface NodeSnapshot {
  readonly id: NodeId;
  readonly kind: ReadableNodeKind;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly name: string;
  readonly opacity: number;
  readonly visible: boolean;
  readonly locked: boolean;
}

/**
 * The self-contained write stream. A `create` op CARRIES its fully-resolved
 * config (defaults ⊕ overrides) so a host can materialize the node from the
 * create op alone — no out-of-band defaults contract. The typed `set-*` ops
 * then re-state exactly the fields the author touched.
 */
export type Operation =
  | {
      kind: 'create';
      ref: NodeId;
      nodeKind: NodeKind;
      config: Record<string, unknown>;
    }
  | { kind: 'place-node'; ref: NodeId; parent: NodeId | null; index?: number }
  | {
      kind: 'group';
      ref: NodeId;
      nodes: readonly NodeId[];
      parent: NodeId | null;
      index?: number;
    }
  | { kind: 'ungroup'; ref: NodeId }
  | {
      kind: 'set-scalar';
      ref: NodeId;
      prop: string;
      value: number | string | boolean;
    }
  | { kind: 'set-fills'; ref: NodeId; value: Paint[] }
  | { kind: 'set-strokes'; ref: NodeId; value: Stroke[] }
  // Replace the WHOLE effect array on a node (the neutral `Effect[]` — every kind:
  // drop/inner shadow + layer/background blur). Field-routed from the `effects`
  // create-config field. ONE field carries all kinds — no runtime classification.
  | { kind: 'set-effects'; ref: NodeId; value: Effect[] }
  | { kind: 'set-text'; ref: NodeId; characters: string }
  | {
      kind: 'set-image-properties';
      ref: NodeId;
      value: ImageNodePropertiesPatch;
    }
  | { kind: 'set-flex-layout'; ref: NodeId; value: FlexLayoutConfig }
  | {
      kind: 'set-flex-child';
      ref: NodeId;
      parent: NodeId;
      value: FlexChildLayoutConfig;
    }
  | { kind: 'create-variable-set'; ref: VariableSetRef; name: string }
  | {
      kind: 'create-variable';
      ref: VariableRef;
      set: VariableSetRef;
      name: string;
      value: NeutralVariableValue;
    }
  | { kind: 'set-private-plugin-data'; ref: NodeId; key: string; value: string }
  | {
      kind: 'set-shared-plugin-data';
      ref: NodeId;
      namespace: string;
      key: string;
      value: string;
    }
  | { kind: 'set-corner'; ref: NodeId; value: CornerRadius }
  // Set BOTH constraint axes on a node at once (the neutral `{ horizontal,
  // vertical }`). Field-routed from the `constraints` create-config field.
  | { kind: 'set-constraints'; ref: NodeId; value: Constraints }
  // Replace the WHOLE layout-grid array on a frame (the neutral `LayoutGrid[]`).
  // Field-routed from the `layoutGrids` create-config field.
  | { kind: 'set-layout-grids'; ref: NodeId; value: LayoutGrid[] }
  // Set ONE component/variant property on an instance node. `defId` is the
  // property's stable host key (a crystal `def.id`, a Figma property name, or a
  // penpot variant-axis name — the façade passes it through verbatim). NOT a
  // create-config field (it has no `configField` row), so it is emitted directly
  // by the façade's `setProperties`/`setVariantProperty`, never via `routeSetOp`.
  | {
      kind: 'set-component-property';
      ref: NodeId;
      defId: string;
      value: string | boolean;
    }
  | { kind: 'remove'; ref: NodeId };

/** Canonical operation-kind union for compile-time-total validators and routers. */
export type OperationKind = Operation['kind'];
