/**
 * Scene-mutation operation specs: the typed RPC-style surface that plugins
 * (and the client product's own ops barrel) program against.
 *
 * Engine ships low-level primitives with positional args; this layer wraps
 * the protocol shape: typed `*Input` per kind, `Operation` discriminated
 * union for dispatch, and `OperationResult<T>` envelope for return values.
 *
 * Engine has no dependency on these types: product integrations are the
 * consumers. The interpreter that walks an `Operation` and applies it to a
 * `LocalScene` overlay lives here too (see `./applyOpToLocalScene`).
 */
import type {
  BaseNode,
  ComponentPropertyType,
  ListKind,
  NodeComponents,
  NodeId,
  TransformComponent,
  InsertPointTransformGeometry,
} from '@repo/engine/nodes';
import type { FlexLayout } from '@repo/engine/layout';
import type {
  AlignAxis,
  AlignAnchor,
  AlignTarget,
} from '@repo/engine/operations';
import type { CollectionItem, CollectionKey } from '@repo/engine/scene';
import type {
  BindingTarget,
  Token,
  TokenId,
  TokenSet,
  TokenTheme,
  TokenThemeGroup,
} from '@repo/engine/tokens';

/**
 * Standard envelope returned from every operation invocation. Pairs the
 * boolean outcome with an optional data payload or a structured error.
 */
export interface OperationResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string; cause?: unknown };
}

// ── Per-kind input shapes ──────────────────────────────────────
export type InsertNodeComponents = Partial<
  Omit<NodeComponents, 'transform'>
> & {
  transform: TransformComponent;
};

export type InsertNodeAtPointGeometry = InsertPointTransformGeometry;

type InsertNodeSpec<Components> = Omit<
  Partial<BaseNode>,
  'components' | 'type'
> & {
  type: BaseNode['type'];
  components: Components;
};

export interface InsertNodeInput {
  parentId: string | null;
  node: InsertNodeSpec<InsertNodeComponents>;
  index?: number;
}

export interface InsertNodeAtPointInput {
  worldX: number;
  worldY: number;
  node: InsertNodeSpec<
    Partial<Omit<NodeComponents, 'transform'>> & {
      transform: InsertNodeAtPointGeometry;
    }
  >;
}

export interface CreatePresetFrameInput {
  preset: { name: string; width: number; height: number };
  position: { x: number; y: number };
}

export interface MoveNodeInput {
  nodeId: NodeId;
  newParentId: string | null;
  index?: number;
}

export interface WrapInContainerInput {
  nodeIds: readonly NodeId[];
  // 'group' is the Cmd+G wrap path. The engine's `wrapInContainer` accepts all
  // three container types, and the LocalScene preview interpreter
  // (`applyOpToLocalScene`) builds the ghost with explicit bbox geometry, so a
  // group wrap previews generically. This is a TS-only Operation shape. It
  // never crosses the delta wire to render-core, so widening it has no Rust
  // impact.
  type?: 'frame' | 'section' | 'group';
}

export interface UnwrapContainerInput {
  readonly nodeIds: readonly NodeId[];
}

export interface ConvertNodeTypeInput {
  readonly nodeIds: readonly NodeId[];
  readonly targetType: BaseNode['type'];
}

export interface RemoveNodeInput {
  readonly nodeIds: readonly NodeId[];
}

export interface ReorderChildrenInput {
  parentId: NodeId | null;
  orderedChildIds: readonly NodeId[];
}

export interface UpdateComponentInput {
  nodeId: NodeId;
  key: keyof BaseNode['components'];
  patch: Record<string, unknown>;
}

export interface UpdateNodeInput {
  nodeId: NodeId;
  patch: Partial<Pick<BaseNode, 'name'>>;
}

/**
 * Collection items (fills / strokes / effects) are addressed by their stable
 * `referenceId`, never by position: a position names a different item once a
 * concurrent edit inserts or removes a sibling. An inserted item without an id
 * (or with one a sibling already uses) is minted one.
 */
export interface InsertCollectionItemInput {
  nodeId: NodeId;
  collection: CollectionKey;
  item: Record<string, unknown>;
  /** Sort-order position to insert at; appended when omitted. */
  index?: number;
}

export interface UpdateCollectionItemInput {
  nodeId: NodeId;
  collection: CollectionKey;
  /** The item's `referenceId`. */
  itemId: string;
  patch: Record<string, unknown>;
}

export interface RemoveCollectionItemInput {
  nodeId: NodeId;
  collection: CollectionKey;
  /** The item's `referenceId`. */
  itemId: string;
}

export type ReplaceCollectionItemsInput = {
  [K in CollectionKey]: {
    nodeId: NodeId;
    collection: K;
    items: readonly CollectionItem<K>[];
  };
}[CollectionKey];

export interface SetTextContentInput {
  nodeId: NodeId;
  /** Replacement plain text: becomes a single paragraph; marks/lists dropped. */
  text: string;
}

export interface ApplyAutoLayoutInput {
  nodeIds: readonly NodeId[];
  config?: Partial<FlexLayout>;
  /** Nest a single already-laid-out host in a new Auto Layout frame. */
  wrapExistingAutoLayout?: boolean;
}

export interface RemoveAutoLayoutInput {
  nodeIds: readonly NodeId[];
}

export interface ToggleAutoLayoutInput {
  nodeIds: readonly NodeId[];
  config?: Partial<FlexLayout>;
}

export interface CreateComponentInput {
  nodeIds: readonly NodeId[];
}

export interface CreateInstanceInput {
  componentSetId: NodeId;
  position: { x: number; y: number };
  variantId?: NodeId;
}

export interface ApplyTokenInput {
  nodeId: NodeId;
  tokenPath: string;
  tokenSetId: string;
  target?:
    | Extract<BindingTarget, { kind: 'fill' }>
    | {
        kind: 'transform' | 'fill' | 'stroke' | 'cornerRadius' | string;
        field?: string;
      };
}

export interface ClearBindingInput {
  nodeId: NodeId;
  target: { kind: string; field?: string };
}

/** Shared by `setEscapeLock` / `setEnterLock`: the locked node and the frame
 *  parent that holds the lock. */
export interface NodeLockInput {
  nodeId: NodeId;
  parentId: NodeId;
}

// ── Anchored multi-selection ops ───────────────────────────────
export interface MoveSelectionInput {
  nodeIds: readonly NodeId[];
  /**
   * The grabbed row: the user's intended landing anchor. Items before it in
   * DFS order land in front of it under the same parent; items after land
   * behind. The chunk lands as a contiguous run starting at `dropIndex`.
   */
  anchorId: NodeId;
  targetParentId: NodeId | null;
  dropIndex: number;
}

export interface RenameSelectionInput {
  nodeIds: readonly NodeId[];
  /**
   * Pattern applied to each selected node in DFS order:
   *  - `"Card %n of 3"` → `%n` replaced with the 1-based DFS index
   *  - `"Card"` (no `%n`) → auto-suffixed: `"Card 1"`, `"Card 2"`, …
   */
  pattern: string;
}

export interface AlignSelectionInput {
  nodeIds: readonly NodeId[];
  axis: AlignAxis;
  anchor: AlignAnchor;
  target?: AlignTarget;
}

export interface DistributeSelectionInput {
  nodeIds: readonly NodeId[];
  axis: AlignAxis;
}

export interface DuplicateNodesInput {
  nodeIds: readonly NodeId[];
}

// ── Text ops (write into a text node's Y.XmlFragment) ──────────
export interface ApplyTextMarkInput {
  readonly nodeIds: readonly NodeId[];
  readonly markName: string;
  readonly value: unknown;
  readonly tokenRef?: string | null;
  readonly range?: { from: number; to: number };
}

export interface ApplyParagraphAttrInput {
  readonly nodeIds: readonly NodeId[];
  readonly attrName: string;
  readonly value: unknown;
  readonly range?: { from: number; to: number };
}

export interface ApplyListKindInput {
  readonly nodeIds: readonly NodeId[];
  readonly kind: ListKind;
  readonly range?: { from: number; to: number };
}

// ── Component system ───────────────────────────────────────────
export interface WrapVariantInComponentSetInput {
  variantId: NodeId;
}

/**
 * Set a single component property value on an instance. `defId` is either a
 * stable `VariantAxis.id` or a typed `ComponentPropertyDef.id`. Axis writes
 * resolve the explicit coordinates to a variant; typed writes update the
 * instance's component-property values.
 */
export interface SetInstancePropertyInput {
  instanceId: NodeId;
  defId: string;
  value: string | boolean;
}

/**
 * Author a NEW typed component property on a component set. `type` is a typed
 * kind (`'boolean'` today; `'text'`/`'instanceSwap'` ride CP-D/E). Variant axes
 * use `componentSet.variantAxes` and are not authored through this operation. The op mints a
 * stable generated `def.id` (NOT a name suffix), so a later rename never re-keys
 * the refs that point at it.
 */
export interface AddComponentPropertyInput {
  setId: NodeId;
  name: string;
  type: ComponentPropertyType;
  /** variant→string | boolean→boolean | text→string | instanceSwap→componentSetId */
  defaultValue: string | boolean;
  /** `'instanceSwap'` only: candidate componentSet ids, shown first in the picker. */
  preferredValues?: string[];
}

/** Edit a typed property def in place (name / default). */
export interface EditComponentPropertyInput {
  setId: NodeId;
  defId: string;
  patch: { name?: string; defaultValue?: string | boolean };
}

/**
 * Delete a typed property def. CASCADES: strips the ref from every child that
 * points at it and the value from every instance that carried it, never leaves
 * a dangling ref/value.
 */
export interface DeleteComponentPropertyInput {
  setId: NodeId;
  defId: string;
}

/** The three fields a child's `componentPropertyRefs` can bind. */
export type ComponentPropertyRefField =
  'visible' | 'characters' | 'mainComponent';

/**
 * Bind (or unbind) a child node's visibility / text / nested-instance target to
 * a component property. `defId: null` unbinds that field, preserving any other
 * ref fields on the node.
 */
export interface SetComponentPropertyRefInput {
  nodeId: NodeId;
  field: ComponentPropertyRefField;
  defId: string | null;
}

// ── Token authoring inputs (mutate the TokenStore, not the scene) ──
export interface CreateTokenSetInput {
  set: TokenSet;
}

export interface SetTokenInput {
  setId: string;
  tokenId: TokenId;
  path: string;
  token: Token;
}

export interface RemoveTokenInput {
  tokenId: TokenId;
}

export interface RenameTokenInput {
  tokenId: TokenId;
  oldPath: string;
  newPath: string;
}

export interface CreateTokenThemeGroupInput {
  themeGroup: TokenThemeGroup;
}

export interface AddTokenThemeInput {
  theme: TokenTheme;
}

export interface SetActiveTokenThemeInput {
  themeGroupId: string;
  themeId: string;
}

// ── Generic op envelope (for dispatch / agent mode) ────────────
export type Operation =
  | { kind: 'insertNode'; input: InsertNodeInput }
  | { kind: 'insertNodeAtPoint'; input: InsertNodeAtPointInput }
  | { kind: 'createPresetFrame'; input: CreatePresetFrameInput }
  | { kind: 'moveNode'; input: MoveNodeInput }
  | { kind: 'wrapInContainer'; input: WrapInContainerInput }
  | { kind: 'unwrapContainer'; input: UnwrapContainerInput }
  | { kind: 'applyAutoLayout'; input: ApplyAutoLayoutInput }
  | { kind: 'removeAutoLayout'; input: RemoveAutoLayoutInput }
  | { kind: 'toggleAutoLayout'; input: ToggleAutoLayoutInput }
  | { kind: 'setEscapeLock'; input: NodeLockInput }
  | { kind: 'setEnterLock'; input: NodeLockInput }
  | { kind: 'clearLocks'; input: { nodeId: NodeId } }
  | { kind: 'createComponent'; input: CreateComponentInput }
  | { kind: 'addVariant'; input: { setId: NodeId } }
  | { kind: 'createInstance'; input: CreateInstanceInput }
  | { kind: 'detachInstance'; input: { instanceId: NodeId } }
  | { kind: 'applyToken'; input: ApplyTokenInput }
  | { kind: 'clearTokenBinding'; input: ClearBindingInput }
  | { kind: 'convertNodeType'; input: ConvertNodeTypeInput }
  | { kind: 'removeNode'; input: RemoveNodeInput }
  | { kind: 'reorderChildren'; input: ReorderChildrenInput }
  | { kind: 'updateComponent'; input: UpdateComponentInput }
  | { kind: 'updateNode'; input: UpdateNodeInput }
  | { kind: 'insertCollectionItem'; input: InsertCollectionItemInput }
  | { kind: 'updateCollectionItem'; input: UpdateCollectionItemInput }
  | { kind: 'removeCollectionItem'; input: RemoveCollectionItemInput }
  | { kind: 'replaceCollectionItems'; input: ReplaceCollectionItemsInput }
  | { kind: 'setTextContent'; input: SetTextContentInput }
  | { kind: 'moveSelection'; input: MoveSelectionInput }
  | { kind: 'renameSelection'; input: RenameSelectionInput }
  | { kind: 'alignSelection'; input: AlignSelectionInput }
  | { kind: 'distributeSelection'; input: DistributeSelectionInput }
  | { kind: 'duplicateNodes'; input: DuplicateNodesInput }
  | { kind: 'applyTextMark'; input: ApplyTextMarkInput }
  | { kind: 'applyParagraphAttr'; input: ApplyParagraphAttrInput }
  | { kind: 'applyListKind'; input: ApplyListKindInput }
  | { kind: 'wrapVariantInComponentSet'; input: WrapVariantInComponentSetInput }
  | { kind: 'setInstanceProperty'; input: SetInstancePropertyInput }
  | { kind: 'addComponentProperty'; input: AddComponentPropertyInput }
  | { kind: 'editComponentProperty'; input: EditComponentPropertyInput }
  | { kind: 'deleteComponentProperty'; input: DeleteComponentPropertyInput }
  | { kind: 'setComponentPropertyRef'; input: SetComponentPropertyRefInput }
  | { kind: 'createTokenSet'; input: CreateTokenSetInput }
  | { kind: 'setToken'; input: SetTokenInput }
  | { kind: 'removeToken'; input: RemoveTokenInput }
  | { kind: 'renameToken'; input: RenameTokenInput }
  | { kind: 'createThemeGroup'; input: CreateTokenThemeGroupInput }
  | { kind: 'addTheme'; input: AddTokenThemeInput }
  | { kind: 'setActiveTheme'; input: SetActiveTokenThemeInput };
