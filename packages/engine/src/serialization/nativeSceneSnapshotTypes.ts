import type { LayoutChildConfig } from '../layout/types';
import type {
  AppearanceComponent,
  ArrowheadComponent,
  ChildrenComponent,
  ComponentComponent,
  ComponentPropertiesComponent,
  ComponentPropertyDefsComponent,
  ComponentPropertyRefsComponent,
  ConstraintsComponent,
  CornerRadiusComponent,
  CornerSmoothingComponent,
  EffectsComponent,
  ExportSettingsComponent,
  FillComponent,
  ImageComponent,
  LayoutGridComponent,
  NodeType,
  PathComponent,
  PointsComponent,
  StrokeComponent,
  TransformComponent,
  ValueSourcesComponent,
  VariableModeOverridesComponent,
} from '../nodes/types';
import type { RadialShapeComponent } from '../nodes/components/RadialShape';
import type { TextDocJson } from '../nodes/text/textDocFragment';

export const NATIVE_SCENE_SNAPSHOT_LIMITS = Object.freeze({
  maxNodes: 10_000,
  maxRoots: 256,
  maxDepth: 256,
  maxStringLength: 16_384,
  maxCanonicalJsonBytes: 64 * 1024 * 1024,
  maxComponentItems: 2_048,
  maxPathVertices: 100_000,
});

/** Recursive readonly projection used by the public wire DTOs. */
export type NativeSceneReadonly<T> = T extends (...args: never[]) => unknown
  ? never
  : T extends readonly (infer Item)[]
    ? readonly NativeSceneReadonly<Item>[]
    : T extends object
      ? { readonly [Key in keyof T]: NativeSceneReadonly<T[Key]> }
      : T;

export interface NativeTextComponentSnapshot {
  readonly autoResize: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
  readonly verticalAlign: 'top' | 'middle' | 'bottom';
  readonly textTruncation: 'none' | 'ending';
  readonly maxLines: number | null;
  readonly leadingTrim: 'none' | 'cap-height';
  readonly hangingPunctuation: boolean;
  readonly hangingList: boolean;
  readonly doc: NativeSceneReadonly<TextDocJson>;
}

interface ComponentSetComponent {
  readonly defaultVariantId: string;
}

interface InstanceComponent {
  readonly mainComponentId: string;
  readonly activeVariantId: string;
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
  readonly layoutChild?: NativeSceneReadonly<LayoutChildConfig>;
  readonly constraints?: NativeSceneReadonly<ConstraintsComponent>;
  readonly layoutGrids?: NativeSceneReadonly<LayoutGridComponent>;
  readonly text?: NativeTextComponentSnapshot;
  readonly points?: NativeSceneReadonly<PointsComponent>;
  readonly arrowheads?: NativeSceneReadonly<ArrowheadComponent>;
  readonly image?: NativeSceneReadonly<ImageComponent>;
  readonly path?: NativeSceneReadonly<PathComponent>;
  readonly exportSettings?: NativeSceneReadonly<ExportSettingsComponent>;
  readonly component?: NativeSceneReadonly<ComponentComponent>;
  readonly componentSet?: ComponentSetComponent;
  readonly instance?: InstanceComponent;
  readonly componentPropertyDefs?: NativeSceneReadonly<ComponentPropertyDefsComponent>;
  readonly componentPropertyRefs?: NativeSceneReadonly<ComponentPropertyRefsComponent>;
  readonly componentProperties?: NativeSceneReadonly<ComponentPropertiesComponent>;
  readonly valueSources?: NativeSceneReadonly<ValueSourcesComponent>;
  readonly variableModeOverrides?: NativeSceneReadonly<VariableModeOverridesComponent>;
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

export interface NativeSceneSnapshotV1 {
  readonly schemaVersion: 1;
  readonly nodes: readonly NativeSceneNodeSnapshot[];
  /** The roots to render. Detached dependency roots are intentionally omitted. */
  readonly rootIds: readonly string[];
}
