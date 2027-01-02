/**
 * The parts of a file Figma's REST API answers (`GET /v1/files/:key?geometry=paths`) that the
 * import reads. Figma leaves out whatever holds its default, so everything is optional.
 */
import type {
  FigmaColor,
  FigmaExportSettings,
  FigmaLayoutGrid,
  FigmaNodeChange,
} from '../parseFigFile';

export interface ApiVector {
  readonly x: number;
  readonly y: number;
}

/** The top two rows of an affine matrix. */
export type ApiTransform = readonly (readonly number[])[];

export interface ApiPaint {
  readonly type: string;
  readonly visible?: boolean;
  readonly opacity?: number;
  readonly blendMode?: string;
  readonly color?: FigmaColor;
  /** Where the gradient starts and ends, and its width, in the layer's box taken as 0 to 1. */
  readonly gradientHandlePositions?: readonly ApiVector[];
  readonly gradientStops?: readonly {
    readonly position: number;
    readonly color: FigmaColor;
  }[];
  readonly scaleMode?: string;
  readonly imageRef?: string;
  readonly imageTransform?: ApiTransform;
  readonly scalingFactor?: number;
  readonly rotation?: number;
}

export interface ApiEffect {
  readonly type?: string;
  readonly visible?: boolean;
  readonly radius?: number;
  readonly color?: FigmaColor;
  readonly offset?: ApiVector;
  readonly spread?: number;
  readonly blendMode?: string;
}

export interface ApiTextStyle {
  readonly fontFamily?: string;
  readonly fontPostScriptName?: string | null;
  readonly fontStyle?: string;
  readonly italic?: boolean;
  readonly fontWeight?: number;
  readonly fontSize?: number;
  readonly textCase?: string;
  readonly textDecoration?: string;
  readonly textAlignHorizontal?: string;
  readonly textAlignVertical?: string;
  readonly letterSpacing?: number;
  readonly fills?: readonly ApiPaint[];
  readonly hyperlink?: unknown;
  readonly paragraphSpacing?: number;
  readonly paragraphIndent?: number;
  readonly textAutoResize?: string;
  readonly textTruncation?: string;
  readonly maxLines?: number;
  readonly lineHeightPx?: number;
  readonly lineHeightPercent?: number;
  readonly lineHeightPercentFontSize?: number;
  readonly lineHeightUnit?: string;
}

export interface ApiPath {
  readonly path: string;
  readonly windingRule?: string;
  /** Its paint in the layer's `fillOverrideTable`, when it is not the layer's own. */
  readonly overrideID?: number;
}

/** Fields that mean the same, under the same name, in a `.fig` file. */
export const SHARED_FIELDS = [
  'name',
  'visible',
  'locked',
  'opacity',
  'blendMode',
  'strokeWeight',
  'individualStrokeWeights',
  'strokeAlign',
  'strokeCap',
  'cornerRadius',
  'cornerSmoothing',
  'arcData',
  'layoutMode',
  'layoutWrap',
  'itemSpacing',
  'counterAxisSpacing',
  'counterAxisAlignContent',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'primaryAxisAlignItems',
  'counterAxisAlignItems',
  'primaryAxisSizingMode',
  'counterAxisSizingMode',
  'layoutSizingHorizontal',
  'layoutSizingVertical',
  'strokesIncludedInLayout',
  'itemReverseZIndex',
  'layoutPositioning',
  'layoutGrow',
  'layoutAlign',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
] as const satisfies readonly (keyof FigmaNodeChange)[];

export type SharedField = (typeof SHARED_FIELDS)[number];

export interface ApiNode extends Readonly<Pick<FigmaNodeChange, SharedField>> {
  readonly id: string;
  readonly type: string;
  readonly children?: readonly ApiNode[];
  readonly absoluteBoundingBox?:
    (ApiVector & { readonly width: number; readonly height: number }) | null;
  readonly relativeTransform?: ApiTransform;
  readonly size?: ApiVector;
  readonly clipsContent?: boolean;
  readonly isMask?: boolean;
  readonly constraints?: {
    readonly horizontal?: string;
    readonly vertical?: string;
  };
  readonly fills?: readonly ApiPaint[];
  readonly fillOverrideTable?: Readonly<
    Record<string, { readonly fills?: readonly ApiPaint[] } | null>
  >;
  readonly strokes?: readonly ApiPaint[];
  readonly strokeDashes?: readonly number[];
  readonly fillGeometry?: readonly ApiPath[];
  readonly strokeGeometry?: readonly ApiPath[];
  readonly rectangleCornerRadii?: readonly number[];
  readonly effects?: readonly ApiEffect[];
  readonly layoutGrids?: readonly FigmaLayoutGrid[];
  readonly exportSettings?: readonly {
    readonly suffix?: string;
    readonly format?: string;
    readonly constraint?: FigmaExportSettings['constraint'];
  }[];
  readonly characters?: string;
  readonly style?: ApiTextStyle;
  readonly characterStyleOverrides?: readonly number[];
  readonly styleOverrideTable?: Readonly<Record<string, ApiTextStyle>>;
  readonly lineTypes?: readonly string[];
  readonly lineIndentations?: readonly number[];
  readonly componentId?: string;
  readonly componentPropertyReferences?: Readonly<Record<string, string>>;
  readonly componentPropertyDefinitions?: Readonly<
    Record<
      string,
      {
        readonly type: string;
        readonly defaultValue?: unknown;
        readonly preferredValues?: readonly { readonly key: string }[];
      }
    >
  >;
  readonly componentProperties?: Readonly<
    Record<string, { readonly type: string; readonly value?: unknown }>
  >;
}

export interface ApiFile {
  readonly document: ApiNode;
  readonly components?: Readonly<Record<string, { readonly key?: string }>>;
  readonly componentSets?: Readonly<Record<string, { readonly key?: string }>>;
}
