import type { FlexItemLayout } from '../layout/types';
import type {
  AppearanceComponent,
  EndpointComponent,
  ChildrenComponent,
  ComponentLayerComponent,
  ComponentPropertiesComponent,
  ComponentPropertyDefsComponent,
  ComponentPropertyRefsComponent,
  ComponentSetComponent,
  ComponentVariantComponent,
  ConstraintsComponent,
  CornerRadiusComponent,
  CornerSmoothingComponent,
  EffectsComponent,
  ExportSettingsComponent,
  FillComponent,
  ImageComponent,
  InstanceComponent,
  LayoutGridComponent,
  NodeType,
  PathComponent,
  PointsComponent,
  StrokeComponent,
  TextComponent,
  TransformComponent,
  ValueSourcesComponent,
} from '../nodes/types';
import type { InstanceOverridesComponent } from '../scene/componentIdentity';
import type { RadialShapeComponent } from '../nodes/radialShape';
import type { BehaviorComponent } from '../nodes/behavior';
import type { PrototypeComponent } from '../nodes/prototype';
import type { TextDocJson } from '../nodes/text/textDocFragment';

const MAX_SNAPSHOT_NODES = 10_000;

export const NATIVE_SCENE_SNAPSHOT_LIMITS = Object.freeze({
  maxNodes: MAX_SNAPSHOT_NODES,
  maxRoots: 256,
  // The longest parent chain in an admitted forest uses every node.
  maxDepth: MAX_SNAPSHOT_NODES - 1,
  maxStringLength: 16_384,
  maxCanonicalJsonBytes: 64 * 1024 * 1024,
  maxComponentItems: 2_048,
  maxPathVertices: 100_000,
});

/**
 * How long a scene document may be once it is SERIALIZED and carried as one
 * string: a checkpoint artifact's `serializedDocument`, a draft branch's
 * stored document.
 *
 * It is derived rather than chosen. `maxCanonicalJsonBytes` is already this
 * package's answer to "how big may a whole snapshot be", in UTF-8 bytes. Every
 * UTF-16 code unit of a JSON text costs at least one UTF-8 byte, so a snapshot
 * inside that byte budget can never serialize to more code units than the
 * budget itself, which makes the same number a sound ceiling on the string,
 * in the unit `String.length` actually reports.
 *
 * The derivation only runs this way. Reading a code-unit count as a byte count
 * would be a THREEFOLD under-estimate on non-ASCII text and must not be
 * written.
 */
export const NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH =
  NATIVE_SCENE_SNAPSHOT_LIMITS.maxCanonicalJsonBytes;

/** Recursive readonly projection used by the public wire DTOs. */
export type NativeSceneReadonly<T> = T extends
  string | number | boolean | null | undefined
  ? T
  : T extends (...args: never[]) => unknown
    ? never
    : T extends readonly (infer Item)[]
      ? readonly NativeSceneReadonly<Item>[]
      : T extends object
        ? { readonly [Key in keyof T]: NativeSceneReadonly<T[Key]> }
        : T;

/**
 * `TextComponent` minus its one non-portable field. `doc` is a live
 * `Y.XmlFragment` that cannot cross a serialization boundary, so it is swapped
 * for the PM-JSON projection, but every OTHER field is DERIVED, so a field
 * added to `TextComponent` lands here automatically instead of drifting.
 */
export type NativeTextComponentSnapshot = NativeSceneReadonly<
  Omit<TextComponent, 'doc'>
> & {
  readonly doc: NativeSceneReadonly<TextDocJson>;
};

/** Canonical persistence name for runtime Token Theme selections on a node subtree. */
export interface NativeTokenThemeOverridesSnapshot {
  readonly overrides: Readonly<Record<string, string>>;
}

/** Closed pure-data counterpart of NodeComponents. No field owns live runtime state. */
export interface NativeSceneNodeComponentsSnapshot {
  readonly transform: NativeSceneReadonly<TransformComponent>;
  readonly appearance: NativeSceneReadonly<AppearanceComponent>;
  readonly fills?: NativeSceneReadonly<FillComponent>;
  readonly strokes?: NativeSceneReadonly<StrokeComponent>;
  readonly effects?: NativeSceneReadonly<EffectsComponent>;
  readonly cornerRadius?: NativeSceneReadonly<CornerRadiusComponent>;
  readonly cornerSmoothing?: NativeSceneReadonly<CornerSmoothingComponent>;
  readonly radialShape?: NativeSceneReadonly<RadialShapeComponent>;
  readonly children?: NativeSceneReadonly<ChildrenComponent>;
  readonly layoutChild?: NativeSceneReadonly<FlexItemLayout>;
  readonly constraints?: NativeSceneReadonly<ConstraintsComponent>;
  readonly layoutGrids?: NativeSceneReadonly<LayoutGridComponent>;
  readonly text?: NativeTextComponentSnapshot;
  readonly points?: NativeSceneReadonly<PointsComponent>;
  readonly endpoints?: NativeSceneReadonly<EndpointComponent>;
  readonly image?: NativeSceneReadonly<ImageComponent>;
  readonly path?: NativeSceneReadonly<PathComponent>;
  readonly exportSettings?: NativeSceneReadonly<ExportSettingsComponent>;
  readonly behavior?: NativeSceneReadonly<BehaviorComponent>;
  readonly prototype?: NativeSceneReadonly<PrototypeComponent>;
  readonly componentSet?: NativeSceneReadonly<ComponentSetComponent>;
  readonly componentVariant?: NativeSceneReadonly<ComponentVariantComponent>;
  readonly componentLayer?: NativeSceneReadonly<ComponentLayerComponent>;
  readonly instance?: NativeSceneReadonly<InstanceComponent>;
  readonly instanceOverrides?: NativeSceneReadonly<InstanceOverridesComponent>;
  readonly componentPropertyDefs?: NativeSceneReadonly<ComponentPropertyDefsComponent>;
  readonly componentPropertyRefs?: NativeSceneReadonly<ComponentPropertyRefsComponent>;
  readonly componentProperties?: NativeSceneReadonly<ComponentPropertiesComponent>;
  readonly valueSources?: NativeSceneReadonly<ValueSourcesComponent>;
  readonly themeOverrides?: NativeSceneReadonly<NativeTokenThemeOverridesSnapshot>;
}

export interface NativeSceneNodeSnapshot {
  readonly id: string;
  readonly type: NodeType;
  readonly name: string;
  /**
   * Null for detached roots. A selected component-set variant retains the set
   * parent when that set is included as a dependency, preserving membership.
   */
  readonly parentId: string | null;
  readonly components: NativeSceneNodeComponentsSnapshot;
}

export interface NativeSceneSnapshotV4 {
  readonly schemaVersion: 4;
  readonly nodes: readonly NativeSceneNodeSnapshot[];
  /** The roots to render. Detached dependency roots are intentionally omitted. */
  readonly rootIds: readonly string[];
}

export type NativeSceneSnapshot = NativeSceneSnapshotV4;
