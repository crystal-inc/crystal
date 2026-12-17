import type { BaseNode, NodeComponents, NodeType } from '../types';
import type { EditCapability } from '../propertySchema/types';
import type { PageComponentSources } from '../../scene/ComponentIndexReader';
import type {
  CreationPropertyMemoryFor,
  CreationPropertiesFor,
  NodeDefaultsDefinition,
  WrappingDefinition,
} from './creationPropertyTypes';

// ── Per-node-type config ────────────────────────────────────────

export interface HitTestConfig {
  /** Interior is click-through and marquee-transparent: only the outline is
   *  a hit target. Slice is the canonical case. */
  outlineOnly: boolean;
}

export type AccessibleSceneRole = 'group' | 'img';

export interface AccessibilityConfig {
  role: AccessibleSceneRole;
  exposure: 'when-visible';
}

export interface ParentingConfig {
  /** Type accepts children (data model + drop-target detection). */
  acceptsChildren: boolean;
  /** Type must live at the document root. */
  rootOnly: boolean;
  /** If non-null, this node may only be placed under parents whose `type` is in
   *  the list. The page root (no parent) is always allowed regardless.
   *  null = no restriction. */
  allowedParentTypes: NodeType[] | null;
  /** When this container resizes, do its descendants scale with the new bounds?
   *  Frames: true (default). Sections: false. */
  scalesDescendants: boolean;
  /** When this container resizes, do its children reflow per their own
   *  constraints? Frame: true. Group and section: false; a group's children
   *  scale with it (see `resizeScalesContents`), a section's stay where they
   *  are. Read by SceneGeometryProjection and TransformInteraction;
   *  the engine only owns the field + default. Default: true. */
  constrainsChildren: boolean;
  /** Is this container transparent to its parent frame's constraints? Its
   *  children resolve their own constraints against the nearest frame above,
   *  as if they sat in it directly, and the container's bounds follow them.
   *  Group: true. Frame / section: false. Default: false. */
  passesConstraintsThrough: boolean;
  /** Can this container clip its children to its box? Frame / group: true
   *  (designer's choice, the Clip content toggle). Section: false, an
   *  organizing area never hides what sits in it, so the toggle is not offered.
   *  Default: true. */
  clipsContent: boolean;
  /** Does dragging a handle of this container alone SCALE its whole subtree
   *  instead of resizing its box? Group: true, it has no box of its own to
   *  resize. Frame / section: false. Default: false. */
  resizeScalesContents: boolean;
  /** This container has NO paintable box: no fills, strokes, clip, or corner
   *  radius. It may still carry effects / opacity / blend (whole-subtree
   *  treatments). Group: true. Frame / section: false, they own a box the
   *  designer paints. Read via `getParentingConfig(node).boxless` by consumers
   *  (e.g. the .fig importer) that must decide whether to attach box paint.
   *  Distinct from `autoFitsToChildren`: box-less ("no paint box") and
   *  auto-fitting ("bounds hug children") are INDEPENDENT axes; a future
   *  container could auto-fit AND own a paintable box, or vice versa. Don't
   *  collapse them. Default: false. */
  boxless: boolean;
  /** Does this container continuously refit its own bounds to the union of its
   *  children (`true`) or keep an author-set box (`false`)? Group: true (a
   *  group has no independent box; it always hugs its content). Also true for
   *  the componentSet marker (see `ComponentConfig.autoFitsToChildren`), which
   *  generalizes the renderer's former `hasComponent(node,'componentSet')`
   *  hardcode. Resolve with `isAutoFittingContainer(node)` (ORs this type flag
   *  with any auto-fitting component). Default: false. */
  autoFitsToChildren: boolean;
  /** When this type auto-fits its bounds to its children (see
   *  `autoFitsToChildren`), the inset in world-units it leaves around the
   *  children's union. Group: 0 (hugs its content tight). The componentSet
   *  marker carries its own non-zero pad on `ComponentConfig.autoFitPadding`
   *  (it rides on a frame-typed node, so the value can't live on the type).
   *  Resolve with `getAutoFitPadding(node)`, which maxes this type value with
   *  any auto-fitting component's pad: the numeric twin of
   *  `isAutoFittingContainer`. Default: 0. */
  autoFitPadding: number;
  /** When a placement path requests post-place absorption for this node:
   *  programmatic insert, paste, duplicate, canvas drag-end, or layer-panel
   *  reparent: the engine sweeps its new siblings and absorbs any that pass the
   *  `overlapsFrame(siblingBounds, thisBounds, DROP_OVERLAP_THRESHOLD)` check
   *  AND fit inside this node in both width and height (dropping the
   *  container onto a larger element leaves it alone; that's "placed
   *  over/under", not "dropped into").
   *  Direct click creation is discrete and never requests absorption; direct
   *  drag creation uses `creation.interaction.drag.captureContainedSiblings`.
   *  Used by section to capture content on non-direct placement paths. */
  absorbsSiblingsOnPlace: boolean;
  /** Its children stand free, side by side, as the page's roots do: a
   *  container placed in it is laid out among its siblings rather than within
   *  a design. Where Cmd/Ctrl+D puts a copy of a container beside its
   *  original instead of on top of it. True for section. */
  holdsFreeStandingChildren: boolean;
  /** Right-click "Ungroup" / Cmd+Backspace shortcut removes this node and
   *  promotes its children to the grandparent (positions preserved). True
   *  for frames and sections. Can be flipped on for any container type
   *  whose UX should support this gesture. */
  unwrappable: boolean;
  /** Whether descendant hits initially select this container as one unit (groups).
   *  Frame and section body rules remain separate. Selection-aware entry uses
   *  createsSelectionScope and the shared pointing resolver. */
  selectsAsUnit: boolean;
  /** Whether this container adds a level to selection entry.
   *  False for organizational wrappers such as sections. */
  createsSelectionScope: boolean;
  /** This container cannot exist without children, when its last child is
   *  removed or reparented out, the container itself is removed (cascading to
   *  its own parent). Group: true. Frame / section: false, they may be empty.
   *  Read via `getParentingConfig(node).removeWhenEmpty`; the cascade itself
   *  is the `pruneEmptyAncestors` operation. Default: false. */
  removeWhenEmpty: boolean;
  /** Where hover highlight applies on this type.
   *  - 'body': cursor anywhere over the node triggers hover (leaves, instances).
   *  - 'label-only': only the name label triggers hover; body is "see-through" for
   *    hover (no type declares it today; a component marker can force it).
   *  - 'body-when-empty': body when empty; populated frames at the selection-scope
   *    root use labels (Auto Layout frames also offer their body); nested frames
   *    offer their body. Sections always use 'body'.
   *  Variants and instances are resolved separately by `getHoverBehavior` and
   *  always behave as `'body'` regardless of this field. */
  hoverBehavior: 'body' | 'label-only' | 'body-when-empty';
}

export interface GeometryConfig {
  /** This type offers frame corners as priority snap targets in eligible world geometry. */
  snapFrameCorners: boolean;
  /** Primitive shape representation. `'radial'` is the parametric polygon/star
   *  contour derived from the node's `radialShape` params via the kernel.
   *  `'none'` for marker-only types like slice. */
  primitive: 'rect' | 'ellipse' | 'polyline' | 'path' | 'radial' | 'none';
  /** This type's position/size are ALWAYS snapped to whole pixels on commit,
   *  even when the user's pixel-grid preference is off. Containers (frame,
   *  section) set this so they stay pixel-aligned regardless of the toggle;
   *  leaf shapes leave it false and only snap when the preference is enabled. */
  alwaysPixelSnaps: boolean;
  /**
   * Persistence precision for authored transforms. Most node types retain the
   * editor's whole-world-pixel write policy. Types whose canonical geometry
   * is encoded by a fractional transform opt into exact writes here so every
   * creation and mutation path gets the same behavior automatically.
   */
  transformWritePrecision: 'rounded' | 'exact';
  /** The node owns a rectangular border contour whose four physical stroke
   * sides can be authored independently. */
  supportsPerSideStroke: boolean;
}

export interface ExportConfig {
  /** What selecting this node means at an export boundary. A document region
   * composes the complete scene and uses this node's transformed box only as
   * the final crop; it never selects this node's subtree. */
  framing: 'node-subtree' | 'document-region';
}

export interface AutoLayoutConfig {
  /** Participates in flex-style auto-layout flow when nested in a flow frame. */
  participates: boolean;
  /** This type can host a flex-layout configuration on itself
   *  (i.e. `node.components.children.flexLayout` may be written). Distinct from
   *  `parenting.acceptsChildren`: section accepts children but does not host
   *  auto-layout. Read via `getAutoLayoutConfig(node).hosts`. */
  hosts: boolean;
  /** Node type to convert to before applying Auto Layout, or null when the
   * type should be wrapped instead. The operation reads this policy instead
   * of branching on concrete node kinds. */
  hostConversionTarget: NodeType | null;
}

export interface CreationSize {
  width: number;
  height: number;
}

export type ResponsiveViewportBoxClickSize = {
  readonly kind: 'responsive-max';
  readonly maxSize: CreationSize;
};

export type CreationPropertyViewportBoxClickSize<Type extends NodeType> =
  Type extends NodeType
    ? CreationPropertiesFor<Type> extends CreationSize
      ? { readonly kind: 'creation-properties' }
      : never
    : never;

export type ViewportBoxClickSize<Type extends NodeType = NodeType> =
  ResponsiveViewportBoxClickSize | CreationPropertyViewportBoxClickSize<Type>;

export type DirectCreationInteraction<Type extends NodeType = NodeType> =
  | {
      kind: 'viewport-box';
      click: {
        size: ViewportBoxClickSize<Type>;
        anchor: 'center';
      };
      drag: {
        geometry: 'bounds';
        /** Capture eligible direct siblings fully contained by the drawn box. */
        captureContainedSiblings: boolean;
      };
    }
  | {
      kind: 'linear-segment';
      click: {
        size: CreationSize;
        direction: 'horizontal';
        anchor: 'center';
      };
      drag: {
        geometry: 'endpoints';
        captureContainedSiblings: boolean;
      };
    }
  | {
      kind: 'text-box';
      click: {
        layout: 'content-driven';
        autoResize: 'auto-both';
      };
      drag: {
        geometry: 'bounds';
        autoResize: 'fixed';
        captureContainedSiblings: boolean;
      };
    }
  | {
      kind: 'asset-placement';
    }
  | null;

export interface CreationDefinition<Type extends NodeType> {
  interaction: DirectCreationInteraction<Type>;
  propertyMemory: CreationPropertyMemoryFor<Type>;
}

export interface EditingConfig {
  textEditable: boolean;
}

export interface ComponentSystemConfig {
  /** Can this type be turned into a component via `createComponent`? Sections
   *  are excluded because the engine wraps the component node inside a
   *  componentSet frame, and section's `allowedParentTypes: ['section']`
   *  rejects frame parents, making a section component would fail at the
   *  parenting layer anyway. Surfacing this as an explicit flag lets the
   *  surface op gate upfront with a clear error rather than failing inside
   *  `wrapInContainer`. */
  componentable: boolean;
}

/** Runtime state passed to `SelectionConfig.capabilityVisibility`. */
export interface SelectionVisualState {
  /** The node being evaluated. */
  node: BaseNode;
  /** This node is the only one in the current selection set. */
  isSelected: boolean;
  /** This node is the current hover target. */
  isHovered: boolean;
  /** This node is currently in inline edit mode. */
  isEditing: boolean;
}

export type SelectionCapabilityVisibility = Partial<
  Readonly<Record<EditCapability, boolean>>
>;

export interface SelectionConfig {
  /**
   * A whole selected container makes other intersected, accessible containers
   * with this capability select as a whole during marquee selection.
   */
  prefersWholeMarqueeSelection: boolean;
  /**
   * Presentation-only visibility overrides keyed by domain capability. The
   * renderer maps controls to capabilities and intersects this profile with
   * domain editability; this callback never grants or revokes an operation.
   *
   * Missing capabilities keep their default presentation. Text currently hides
   * resize while editing because the caret and DOM editor own that surface.
   */
  capabilityVisibility?: (
    state: SelectionVisualState,
  ) => SelectionCapabilityVisibility;
}

export interface CleanupConfig {
  /**
   * Optional per-type source of truth that replaces the universal
   * `width <= 0 || height <= 0` cleanup rule. Use when geometry is derived
   * asynchronously and another value is authoritative (text uses document
   * content so a non-empty zero-size node survives until measurement lands).
   */
  shouldRemove?: (node: BaseNode) => boolean;
}

export interface DisplayConfig {
  /** Screen-pixel font size used by the renderer's container-label plugin. */
  containerLabelFontSizePx: number;
  /**
   * How the container name is drawn: `'text'`; plain glyphs (frames);
   * `'pill'`: the name in a bordered tag (sections, as in Figma), so an
   * organizing area reads differently from a frame. Default: `'text'`.
   */
  containerLabelStyle: 'text' | 'pill';
  /**
   * When true, this type's children skip the screen-space container label
   * even if they'd otherwise be eligible. Standard nesting convention:
   * frames nested inside other frames don't get their own label because the
   * parent frame's bounds already convey the container. Sections do NOT set
   * this: section is organizational, so its children get their labels.
   */
  hidesChildContainerLabels: boolean;
  /**
   * When true, this type shows a screen-space container name label above its
   * bounding box (frame / section / componentSet). Box-less containers set
   * this false: a group has no persistent box for the label to anchor to, so
   * (like Figma groups) it shows none. Distinct from `parenting.acceptsChildren`
   * and `parenting.constrainsChildren`: the label is a pure DISPLAY concern,
   * decoupled from whether the node holds or scales children. Read via
   * `getDisplayConfig(node).showsContainerLabel`. Default: true.
   */
  showsContainerLabel: boolean;
}

export interface NodeTypeDefinition<Type extends NodeType> {
  defaults: NodeDefaultsDefinition<Type>;
  wrapping: WrappingDefinition;
  accessibility: AccessibilityConfig;
  hitTest: HitTestConfig;
  parenting: ParentingConfig;
  geometry: GeometryConfig;
  exporting: ExportConfig;
  autoLayout: AutoLayoutConfig;
  creation: CreationDefinition<Type>;
  editing: EditingConfig;
  componentSystem: ComponentSystemConfig;
  selection: SelectionConfig;
  cleanup: CleanupConfig;
  display: DisplayConfig;
}

export type NodeTypeDefinitionMap = {
  readonly [Type in NodeType]: NodeTypeDefinition<Type>;
};

export interface CreationPropertyFieldDefinition<
  Value extends object,
  Key extends keyof Value,
> {
  readonly key: Key;
  parse(value: unknown): Value[Key] | null;
  equals(left: Value[Key], right: Value[Key]): boolean;
}

export type CreationPropertyFieldDefinitions<Value extends object> = {
  readonly [Key in keyof Value]-?: CreationPropertyFieldDefinition<Value, Key>;
};

// ── Per-component config ────────────────────────────────────────

export interface ValidatorContext<
  Key extends keyof NodeComponents = keyof NodeComponents,
> {
  component: Key;
  parent: BaseNode;
  child: BaseNode;
  hasChildNodes?: () => boolean;
  getAncestors?: () => BaseNode[];
  getDescendants?: (id: string) => BaseNode[];
  getComponentSources?: () => PageComponentSources | null;
}

export type ValidatorFn<Key extends keyof NodeComponents> = (
  ctx: ValidatorContext<Key>,
) => boolean;

export interface ComponentConfig<
  Key extends keyof NodeComponents = keyof NodeComponents,
> {
  /** When this component is on a node, the node is "inert": skipped by snap
   *  targeting, hit-testing bubbles through, drop-target detection excludes it. */
  inertContainer: boolean;
  /** When this component is on a node, the node continuously refits its bounds
   *  to the union of its children: the component-anchored twin of
   *  `ParentingConfig.autoFitsToChildren`. Set on `componentSet` (a frame-typed
   *  node carrying the marker), which is why the flag can't live on the node
   *  type alone. `isAutoFittingContainer(node)` ORs the two surfaces so the
   *  renderer fan-out reads one predicate instead of the old
   *  `hasComponent(node,'componentSet')` hardcode. */
  autoFitsToChildren: boolean;
  /** The inset in world-units this component-anchored auto-fitting container
   *  leaves around its children's union: the component twin of
   *  `ParentingConfig.autoFitPadding`. Set on `componentSet` (a set insets its
   *  variants), replacing the renderer's former
   *  `hasComponent(node,'componentSet') ? COMPONENT_SET_PADDING : 0` hardcode.
   *  `getAutoFitPadding(node)` maxes this with the type value. Default: 0. */
  autoFitPadding: number;
  /** This marker's children do not respond to container resize constraints. */
  constrainsChildren: boolean;
  /** A node carrying this marker must retain its current parent when moved. */
  reparentable: boolean;
  /** Coarse policy for children when this component is on the parent:
   *  - 'any':  no blanket restriction (specific rules may still apply via validate)
   *  - 'none': read-only, no children accepted at all */
  acceptsChildren: 'any' | 'none';
  /** Custom validator for canAcceptChild rules this component imposes.
   *  Return true to block insertion. */
  validate: ValidatorFn<Key> | null;
  /** If non-null, only nodes of these types may CARRY this component. The
   *  component-anchored twin of `ParentingConfig.allowedParentTypes`: it
   *  answers "does a node of type T support this component at all?", which is
   *  otherwise only implied by `getNodeDefaults(type)` and therefore
   *  unavailable to any caller validating a component bag it did not build.
   *  `null` = every type may carry it (transform / appearance / effects /
   *  export / token bindings).
   *  Read via `canNodeTypeCarryComponent(type, key)`. */
  allowedNodeTypes: NodeType[] | null;
  /** When this component is on a node, force the effective `hoverBehavior` to
   *  the given value regardless of the node-type config. Used to make
   *  variants (`component`) and instances (`instance`) behave as leaves for
   *  hover, even though their underlying type is `frame` with
   *  `'body-when-empty'`. `null` means no override. Only the resolved leaf
   *  values are valid here: `'body-when-empty'` is a type-config-level rule
   *  that already routes to one of these. */
  hoverBehaviorOverride: 'body' | 'label-only' | null;
  /** When this component is on a node, suppress any `hoverBehaviorOverride`
   *  that sibling components on the same node would otherwise apply: the
   *  node-type config wins instead. Used so a componentSet root (which
   *  carries both `component` and `componentSet`) doesn't inherit the
   *  variant force-body override; its body still routes through frame's
   *  `'body-when-empty'`. */
  suppressesHoverOverride: boolean;
}

export type ComponentConfigMap = {
  readonly [Key in keyof NodeComponents]-?: ComponentConfig<Key>;
};
