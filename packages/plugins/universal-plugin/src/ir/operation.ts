import type { Paint } from '../paint';
import type { Stroke } from '../stroke';
import type { Effect } from '../effect';
import type { Constraints } from '../constraints';
import type { LayoutGrid } from '../layoutGrid';
import type { ImageNodePropertiesPatch } from '../image';
import type { FlexChildLayoutConfig, FlexLayoutConfig } from '../flexLayout';
import type { NeutralVariableValue, VariableRef, VariableSetRef } from '../variable';

export type NodeId = string & { readonly __node: unique symbol };
export const nodeId = (s: string): NodeId => s as NodeId;

/** The createable node kinds (the operation/config surface is deliberately narrow). */
export type NodeKind = 'rect' | 'ellipse' | 'frame' | 'text' | 'line';

/**
 * The component-system kinds.
 *
 * Separate from {@link NodeKind} because they are not shapes: nothing here is
 * made by picking a primitive and giving it a size. A component is made from
 * `createComponent`, a set is made BY COMBINING components that already exist,
 * and an instance is made from the component it instantiates — three different
 * calls with three different inputs, on every host that has them at all.
 *
 * They are their own union rather than three more `NodeKind` members for exactly
 * that reason: `createNode(kind)` takes a kind and nothing else, and an instance
 * cannot be created without naming what it is an instance OF.
 */
export type ComponentNodeKind = 'component' | 'componentSet' | 'instance';

/**
 * Every node kind the neutral read model can carry. This is intentionally wider
 * than {@link NodeKind}: reading an existing host document must not pretend every
 * node is creatable. Additions fail the facade type maps exhaustively.
 */
export type ReadableNodeKind =
  | NodeKind
  | ComponentNodeKind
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
  | { kind: 'create'; ref: NodeId; nodeKind: NodeKind; config: Record<string, unknown>;
    }
  | { kind: 'place-node'; ref: NodeId; parent: NodeId | null; index?: number }
  /**
   * A main component — the thing instances are made from. Carries a resolved
   * create-config like {@link Operation} `create` does, and for the same reason:
   * the host can materialize it from this op alone.
   */
  | { kind: 'create-component'; ref: NodeId; config: Record<string, unknown> }
  /**
   * A component SET, made by combining components that already exist.
   *
   * Shaped like `group` rather than like `create`, because that is what it is on
   * every host that has one: there is no "empty component set" to create and
   * then fill. `variants` must name at least one component, and each of them
   * must be a component — a host that is handed anything else refuses, loudly.
   */
  | { kind: 'create-component-set'; ref: NodeId; variants: readonly NodeId[]; parent: NodeId | null; index?: number;
    }
  /**
   * An instance OF a component. `component` names the main component (on a host
   * with variants, the specific variant), which is not optional: an instance
   * without it is not an instance, it is a detached copy.
   */
  | { kind: 'create-instance'; ref: NodeId; component: NodeId; config: Record<string, unknown>;
    }
  | { kind: 'group'; ref: NodeId; nodes: readonly NodeId[]; parent: NodeId | null; index?: number;
    }
  | { kind: 'ungroup'; ref: NodeId }
  | { kind: 'set-scalar'; ref: NodeId; prop: string; value: number | string | boolean;
    }
  | { kind: 'set-fills'; ref: NodeId; value: Paint[] }
  | { kind: 'set-strokes'; ref: NodeId; value: Stroke[] }
  // Replace the WHOLE effect array on a node (the neutral `Effect[]` — every kind:
  // drop/inner shadow + layer/background blur). Field-routed from the `effects`
  // create-config field. ONE field carries all kinds — no runtime classification.
  | { kind: 'set-effects'; ref: NodeId; value: Effect[] }
  | { kind: 'set-text'; ref: NodeId; characters: string }
  | { kind: 'set-image-properties'; ref: NodeId; value: ImageNodePropertiesPatch;
    }
  /**
   * The container's auto layout, or `null` to take it away.
   *
   * `null` is not a convenience: without it a container that STOPS being an
   * auto-layout container has no operation to say so, and a tool reading one
   * document into another would leave the layout standing for ever. Every host
   * this SDK targets can remove a layout — it is the inverse of an operation
   * they already have — so refusing to model it would be the SDK, not the host,
   * making the loss.
   */
  | { kind: 'set-flex-layout'; ref: NodeId; value: FlexLayoutConfig | null }
  | { kind: 'set-flex-child'; ref: NodeId; parent: NodeId; value: FlexChildLayoutConfig;
    }
  | { kind: 'create-variable-set'; ref: VariableSetRef; name: string }
  | { kind: 'create-variable'; ref: VariableRef; set: VariableSetRef; name: string; value: NeutralVariableValue;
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
  | { kind: 'set-component-property'; ref: NodeId; defId: string; value: string | boolean;
    }
  | { kind: 'remove'; ref: NodeId };

/** Canonical operation-kind union for compile-time-total validators and routers. */
export type OperationKind = Operation['kind'];
