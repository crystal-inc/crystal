import { z } from 'zod';

export const ColorSchema = z.object({
  r: z.number(),
  g: z.number(),
  b: z.number(),
  a: z.number(),
});
export const RectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

const GradientStopsSchema = z
  .array(z.object({ position: z.number().min(0).max(1), color: ColorSchema }))
  .min(2);
const GradientTransformSchema = z.tuple([
  z.number(),
  z.number(),
  z.number(),
  z.number(),
  z.number(),
  z.number(),
]);

export const FillSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('solid'), color: ColorSchema }),
  z.object({
    type: z.literal('image'),
    assetId: z.string(),
    scaleMode: z.enum(['fill', 'fit', 'crop', 'tile']).optional(),
    cropTransform: GradientTransformSchema.optional(),
  }),
  z.object({
    type: z.literal('linear-gradient'),
    stops: GradientStopsSchema,
    angle: z.number(),
    transform: GradientTransformSchema.optional(),
  }),
  z.object({
    type: z.literal('radial-gradient'),
    stops: GradientStopsSchema,
    center: z.object({ x: z.number(), y: z.number() }),
    radius: z.object({ x: z.number().positive(), y: z.number().positive() }),
  }),
]);

/**
 * A border in one colour. Vendor-neutral: CSS borders and inside-aligned strokes both map here.
 * `position` and `style` came later: a reader that ignores them draws a solid inside stroke.
 */
export const StrokeSchema = z.object({
  color: ColorSchema,
  weight: z.number().nonnegative(),
  /** Omitted for `inside`. */
  position: z.enum(['outside', 'center']).optional(),
  /** Omitted for `solid`. */
  style: z.enum(['dashed', 'dotted']).optional(),
});

/** A drop/inner shadow (CSS `box-shadow`). Blur radius + spread in px; offset in px. */
export const EffectSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.enum(['drop-shadow', 'inner-shadow']),
    color: ColorSchema,
    offset: z.object({ x: z.number(), y: z.number() }),
    blur: z.number().nonnegative().default(0),
    spread: z.number().default(0),
  }),
  z.object({
    type: z.enum(['layer-blur', 'background-blur']),
    blur: z.number().nonnegative(),
  }),
]);

/** Corner radius: a single value, or per-corner `[topLeft, topRight, bottomRight, bottomLeft]`. */
export const CornerRadiusSchema = z.union([
  z.number().nonnegative(),
  z.tuple([
    z.number().nonnegative(),
    z.number().nonnegative(),
    z.number().nonnegative(),
    z.number().nonnegative(),
  ]),
]);

/** A length-or-auto typographic value (line-height / letter-spacing). */
export const TextDimensionSchema = z.object({
  unit: z.enum(['px', 'percent']),
  value: z.number(),
});

const WebSizingSchema = z.enum(['fixed', 'fill', 'hug']);
const WebAlignmentSchema = z.enum(['start', 'center', 'end', 'baseline']);
/** Computed CSS intent, separate from the browser's used pixel rectangles. */
export const WebImportLayoutSchema = z.object({
  display: z.enum(['block', 'flex', 'grid']),
  direction: z.enum(['horizontal', 'vertical']),
  wrap: z.boolean(),
  reverse: z.boolean().optional(),
  alignment: z.object({
    horizontal: WebAlignmentSchema,
    vertical: WebAlignmentSchema,
  }),
  distribution: z.enum(['packed', 'between', 'around', 'evenly']),
  gap: z.number().finite(),
  counterGap: z.number().finite(),
  padding: z.tuple([
    z.number().finite(),
    z.number().finite(),
    z.number().finite(),
    z.number().finite(),
  ]),
  /** CSS auto-fit/auto-fill min track width; absence uses measured track width. */
  gridBasis: z.number().finite().nonnegative().optional(),
});
export type WebImportLayout = z.infer<typeof WebImportLayoutSchema>;
export const WebImportFlowSchema = z.object({
  participation: z.enum(['flow', 'absolute']),
  sizing: z.object({ horizontal: WebSizingSchema, vertical: WebSizingSchema }),
  minWidth: z.number().finite().nonnegative().optional(),
  maxWidth: z.number().finite().nonnegative().optional(),
  minHeight: z.number().finite().nonnegative().optional(),
  maxHeight: z.number().finite().nonnegative().optional(),
  basis: z.number().finite().nonnegative().optional(),
});
export type WebImportFlow = z.infer<typeof WebImportFlowSchema>;

export const WebImportTextRunSchema = z.object({
  characters: z.string(),
  fontSize: z.number(),
  fontFamily: z.string(),
  color: ColorSchema,
  fontWeight: z.number().optional(),
  fontStyle: z.enum(['normal', 'italic']).optional(),
  fontOpticalSizing: z.boolean().optional(),
  fontOpticalSize: z.number().finite().nonnegative().optional(),
  /** `false` when the page forbids a synthesized bold (`font-synthesis-weight: none`). */
  fontSynthesisWeight: z.boolean().optional(),
  fontVariations: z
    .record(z.string().regex(/^[\x20-\x7e]{4}$/), z.number().finite())
    .refine((value) => Object.keys(value).length <= 16)
    .optional(),
  lineHeight: TextDimensionSchema.optional(),
  letterSpacing: TextDimensionSchema.optional(),
  textAlign: z.enum(['left', 'center', 'right', 'justify']).optional(),
  paragraphIndent: z.number().finite().optional(),
  textCase: z
    .enum(['none', 'upper', 'lower', 'title', 'small-caps'])
    .optional(),
  textDecoration: z.enum(['none', 'underline', 'strike']).optional(),
});
export type WebImportTextRun = z.infer<typeof WebImportTextRunSchema>;
const WebImportTextSchema = WebImportTextRunSchema.extend({
  measured: z.boolean().optional(),
  wrapStrategy: z.enum(['wrap', 'balance', 'pretty']).optional(),
  sourceId: z.number().int().nonnegative().optional(),
  runs: z.array(WebImportTextRunSchema).optional(),
});

const WebImportCssStateSchema = z.object({
  hover: z.boolean(),
  active: z.boolean(),
  focusVisible: z.boolean(),
  opacity: z.number().min(0).max(1).optional(),
  backgroundColor: ColorSchema.optional(),
  transform: z
    .tuple([
      z.number().finite(),
      z.number().finite(),
      z.number().finite(),
      z.number().finite(),
      z.number().finite(),
      z.number().finite(),
    ])
    .optional(),
  transformOrigin: z
    .tuple([z.number().finite(), z.number().finite()])
    .optional(),
});

const ComponentControlSchema = z.object({
  sourceKey: z.number().int().nonnegative(),
  action: z.enum(['previous', 'next', 'select', 'exit']),
  index: z.number().int().min(0).max(23).optional(),
});
const ScrollContainerSchema = z
  .object({
    left: z.number().finite(),
    top: z.number().finite().nonnegative(),
    width: z.number().finite().nonnegative(),
    height: z.number().finite().nonnegative(),
    initialIndex: z.number().int().min(0).max(23),
    loop: z.boolean(),
    stops: z
      .array(
        z.object({
          left: z.number().finite(),
          top: z.number().finite().nonnegative(),
        }),
      )
      .min(1)
      .max(24),
    controls: z
      .array(
        ComponentControlSchema.extend({
          action: z.enum(['previous', 'next', 'select']),
        }),
      )
      .max(48),
    selectionStyles: z
      .array(
        z.object({
          sourceKey: z.number().int().nonnegative(),
          states: z
            .array(
              z.object({
                index: z.number().int().min(0).max(23),
                opacity: z.number().min(0).max(1).optional(),
                backgroundColor: ColorSchema.optional(),
              }),
            )
            .max(24),
        }),
      )
      .max(128)
      .optional(),
  })
  .refine(
    (value) =>
      value.initialIndex < value.stops.length &&
      value.controls.every(
        (control) =>
          control.action !== 'select' ||
          (control.index !== undefined && control.index < value.stops.length),
      ) &&
      (value.selectionStyles ?? []).every((style) =>
        style.states.every((state) => state.index < value.stops.length),
      ),
    'Local scroll state reference is out of range',
  );
const ScrollSceneSchema = z
  .object({
    start: z.number().finite().nonnegative(),
    end: z.number().finite().nonnegative(),
    activeEnd: z.number().finite().nonnegative(),
    top: z.number().finite(),
    initialIndex: z.number().int().min(0).max(23),
    states: z
      .array(
        z.object({
          sourceKey: z.number().int().nonnegative(),
          from: z.number().finite().nonnegative(),
        }),
      )
      .min(1)
      .max(24),
    controls: z.array(ComponentControlSchema).max(128),
  })
  .refine(
    (value) =>
      value.start <= value.activeEnd &&
      value.activeEnd < value.end &&
      value.initialIndex < value.states.length &&
      value.controls.every(
        (control) =>
          control.action !== 'select' ||
          (control.index !== undefined && control.index < value.states.length),
      ),
    'Local scene state reference is out of range',
  );

const BaseNode = z.object({
  name: z.string(),
  /** Declarative source facts only; captured page scripts are never imported. */
  interaction: z
    .object({
      sourceKey: z.number().int().nonnegative().optional(),
      /** Original session identity when a local scene receives its own transport key space. */
      originSourceKey: z.number().int().nonnegative().optional(),
      scrollContainer: ScrollContainerSchema.optional(),
      scrollScene: ScrollSceneSchema.optional(),
      domId: z.string().min(1).max(1024).optional(),
      /** Browser-resolved URL, including the document's <base> policy. */
      href: z.string().max(8192).optional(),
      documentUrl: z.string().max(8192).optional(),
      /** An observed control/inline handler conflicts with plain anchor activation. */
      opaqueControl: z.boolean().optional(),
      focusable: z.boolean().optional(),
      /** Native cascade endpoints for the seven non-default own-layer state combinations. */
      states: z.array(WebImportCssStateSchema).max(7).optional(),
      /** Only document-scroll top headers whose containing geometry was captured. */
      position: z
        .object({
          kind: z.enum(['fixed', 'sticky']),
          top: z.number().finite().nonnegative(),
          bottom: z.number().finite().nonnegative().optional(),
          containerSourceKey: z.number().int().nonnegative().optional(),
          containerBottom: z.number().finite().optional(),
        })
        .optional(),
      unsupported: z.array(z.string().min(1).max(256)).max(8).optional(),
    })
    .optional(),
  layout: WebImportLayoutSchema.optional(),
  flow: WebImportFlowSchema.optional(),
  textFlow: z
    .object({
      characters: z.string(),
      segments: z
        .array(
          z.object({
            characters: z.string(),
            sourceId: z.number().int().nonnegative().optional(),
          }),
        )
        .optional(),
      wrap: z.boolean(),
      wrapStrategy: z.enum(['wrap', 'balance', 'pretty']).optional(),
      textAlign: z.enum(['left', 'center', 'right', 'justify']),
      paragraphIndent: z.number().finite().optional(),
    })
    .optional(),
  rotation: z.number().optional(),
  blendMode: z
    .enum([
      'normal',
      'multiply',
      'screen',
      'overlay',
      'darken',
      'lighten',
      'color-dodge',
      'color-burn',
      'hard-light',
      'soft-light',
      'difference',
      'exclusion',
      'hue',
      'saturation',
      'color',
      'luminosity',
    ])
    .optional(),
  rect: RectSchema,
  opacity: z.number().min(0).max(1).default(1),
  fills: z.array(FillSchema).default([]),
  // Additive, default-empty: optional so hand-built nodes (and pre-stroke
  // payloads) stay valid without spelling them out.
  strokes: z.array(StrokeSchema).optional(),
  effects: z.array(EffectSchema).optional(),
  cornerRadius: CornerRadiusSchema.default(0),
  // Whether a container masks its children to its bounds (derived by the
  // extractor from the element's CSS `overflow` ≠ visible).
  // Meaningful only on frames; the converter reads it to set `clipContent`.
  clipsContent: z.boolean().optional(),
});

/**
 * Node kinds. Two distinct image concepts (both resolve their asset id against `assets`):
 *  - `kind: 'image'` = an image ELEMENT/region (e.g. an `<img>`) → maps to the engine `image`
 *    node; for an image node, `fills` is normally empty.
 *  - a `type: 'image'` FILL on any node = a BACKGROUND image (CSS background-image) → maps to an
 *    engine image fill. The normalizer chooses which, based on the source element.
 *
 * MAINTENANCE: this union type is hand-mirrored with `WebImportLayerNodeSchema` below (zod's
 * recursive discriminated-union limitation: the explicit `z.ZodType<…>` annotation makes
 * `z.infer` tautological, so it cannot catch drift). The schema is the runtime source of truth;
 * keep the two in sync and rely on the per-kind tests to catch schema drift.
 */
export type WebImportLayerNode =
  | (z.infer<typeof BaseNode> & {
      kind: 'frame';
      children: WebImportLayerNode[];
    })
  | (z.infer<typeof BaseNode> & { kind: 'rect' })
  | (z.infer<typeof BaseNode> & { kind: 'ellipse' })
  | (z.infer<typeof BaseNode> & {
      kind: 'image';
      assetId: string;
      imageFit?: 'fill' | 'contain' | 'cover';
    })
  | (z.infer<typeof BaseNode> & { kind: 'svg'; svg: string })
  | (z.infer<typeof BaseNode> & {
      kind: 'text';
      text: z.infer<typeof WebImportTextSchema>;
    });

export const WebImportLayerNodeSchema: z.ZodType<WebImportLayerNode, unknown> =
  z.lazy(() =>
    z.discriminatedUnion('kind', [
      BaseNode.extend({
        kind: z.literal('frame'),
        children: z.array(WebImportLayerNodeSchema).default([]),
      }),
      BaseNode.extend({ kind: z.literal('rect') }),
      BaseNode.extend({ kind: z.literal('ellipse') }),
      BaseNode.extend({
        kind: z.literal('image'),
        assetId: z.string(),
        imageFit: z.enum(['fill', 'contain', 'cover']).optional(),
      }),
      BaseNode.extend({ kind: z.literal('svg'), svg: z.string() }),
      BaseNode.extend({
        kind: z.literal('text'),
        text: WebImportTextSchema,
      }),
    ]),
  );

export const WebImportAssetSchema = z.object({
  id: z.string(),
  dataUrl: z.string().startsWith('data:'),
});

export const WebImportFontAssetSchema = z.object({
  family: z.string().min(1).max(256),
  weight: z.number().int().min(1).max(1000),
  italic: z.boolean(),
  dataUrl: z.string().startsWith('data:'),
});
export type WebImportFontAsset = z.infer<typeof WebImportFontAssetSchema>;

export const MAX_WEB_IMPORT_FONT_RECORDS = 256;
/** Maximum binary size of one renderer-ready font admitted by web import. */
export const MAX_WEB_IMPORT_FONT_BYTES = 5_000_000;

export const WebImportLayerTreeSchema = z.object({
  root: WebImportLayerNodeSchema,
  assets: z.array(WebImportAssetSchema).default([]),
  fonts: z
    .array(WebImportFontAssetSchema)
    .max(MAX_WEB_IMPORT_FONT_RECORDS)
    .optional(),
});

export type WebImportLayerTree = z.infer<typeof WebImportLayerTreeSchema>;
export type WebImportAsset = z.infer<typeof WebImportAssetSchema>;
