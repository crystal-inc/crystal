/**
 * The engine properties behind a layer's Figma fields, group by group.
 *
 * An instance override names fields; the engine stores whole values (a stroke
 * list needs the paints, the weight and the alignment together). So a change is
 * found by converting a group twice, as the layer was and as the instance shows
 * it, and comparing the results.
 */
import type { PropertyTarget } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine/nodes';
import { convertBlendMode } from './convertBlendMode';
import { convertEffects } from './convertEffects';
import { resolveLayerImage, type ImageSources } from './convertImage';
import {
  alongLine,
  convertCornerRadius,
  convertLayerFills,
  convertLayerStrokes,
  layerPaints,
} from './convertLayerStyle';
import { hasImageFill } from './convertPaint';
import type { VectorGeometrySource } from './convertPath';
import {
  convertTextBox,
  convertTextContent,
  convertTextStyle,
} from './convertText';
import type { PushWarning } from './importWarnings';
import { CORNER_FIELDS, PAINT_FIELDS, STROKE_FIELDS } from './layerFields';
import type { FigmaNodeChange as NodeChange } from './parseFigFile';
import { uniformValue } from '@repo/shared';

export interface ChangedLayer {
  readonly node: BaseNode;
  readonly figmaType: string;
  /** What a path was made of, which decides how it is painted. */
  readonly geometrySource?: VectorGeometrySource;
}

export interface GroupContext {
  readonly images: ImageSources;
  readonly push: PushWarning;
}

/** `undefined` stands for an optional value the layer does not have. */
export type PropertyReading = readonly [PropertyTarget, unknown];

export interface ChangeGroup {
  readonly fields: ReadonlySet<string>;
  /** Always the same properties in the same order for one layer. */
  read(
    fields: NodeChange,
    layer: ChangedLayer,
    context: GroupContext,
  ): readonly PropertyReading[];
}

/** An engine property by the component it is in and the way to it there. The
 *  override validation of the engine is what holds it to the schema. */
export function componentField(
  component: string,
  ...path: string[]
): PropertyTarget {
  return {
    kind: 'component-field',
    component,
    path,
  } as unknown as PropertyTarget;
}
const text = (field: string): PropertyTarget =>
  ({ kind: 'text-field', field }) as PropertyTarget;

const NO_READINGS: readonly PropertyReading[] = [];
const isBoxless = ({ node }: ChangedLayer) => node.type === 'group';

const group = (
  fields: readonly string[],
  read: ChangeGroup['read'],
): ChangeGroup => ({ fields: new Set(fields), read });

/** Everything but the name, the visibility, the box and the layout. */
export const STYLE_GROUPS: readonly ChangeGroup[] = [
  group(['opacity'], ({ opacity }) => [
    [componentField('appearance', 'opacity'), opacity ?? 1],
  ]),
  group(['blendMode'], ({ blendMode }, _layer, { push }) => [
    [
      componentField('appearance', 'blendMode'),
      convertBlendMode(blendMode, push),
    ],
  ]),
  group([...PAINT_FIELDS, 'strokePaints'], (fields, layer, context) => {
    const { node, geometrySource } = layer;
    if (isBoxless(layer) || node.type === 'line' || geometrySource === 'line')
      return NO_READINGS;
    if (node.type === 'image') return readImage(fields, context);
    const paints =
      geometrySource === 'outline'
        ? fields.strokePaints
        : layerPaints(fields, node.type);
    const fills = convertLayerFills(paints, context.images, context.push);
    return [
      [
        node.type === 'text' ? text('fills') : componentField('fills', 'fills'),
        fills,
      ],
    ];
  }),
  group(STROKE_FIELDS, (fields, layer, { push }) => {
    const { geometrySource } = layer;
    if (isBoxless(layer) || geometrySource === 'outline') return NO_READINGS;
    const strokes = convertLayerStrokes(fields, push);
    const hasLine =
      geometrySource === 'line' || geometrySource === 'fill-and-line';
    return [
      [
        componentField('strokes', 'strokes'),
        hasLine ? alongLine(strokes) : strokes,
      ],
    ];
  }),
  group(['effects'], ({ effects }, _layer, { push }) => [
    [componentField('effects', 'effects'), convertEffects(effects, push)],
  ]),
  group(['size', ...CORNER_FIELDS], (fields, { node, figmaType }) => {
    if (!node.components.cornerRadius) return NO_READINGS;
    // A picture in an ellipse is an image rounded to its shorter side.
    const radius =
      node.type === 'image' && figmaType === 'ELLIPSE'
        ? uniformValue(Math.min(fields.size?.x ?? 0, fields.size?.y ?? 0) / 2)
        : convertCornerRadius(fields);
    return [[componentField('cornerRadius', 'cornerRadius'), radius]];
  }),
  group(['cornerSmoothing'], ({ cornerSmoothing }, { node }) =>
    node.components.cornerSmoothing
      ? [
          [
            componentField('cornerSmoothing', 'cornerSmoothing'),
            cornerSmoothing ?? 0,
          ],
        ]
      : NO_READINGS,
  ),
  group(['frameMaskDisabled'], ({ frameMaskDisabled }, layer) =>
    layer.node.components.children && !isBoxless(layer)
      ? [
          [
            componentField('children', 'clipContent'),
            frameMaskDisabled !== true,
          ],
        ]
      : NO_READINGS,
  ),
  group(
    [
      'textAutoResize',
      'textAlignVertical',
      'textTruncation',
      'maxLines',
      'leadingTrim',
    ],
    (fields, { node }) =>
      node.type === 'text'
        ? Object.entries(convertTextBox(fields)).map(([field, value]) => [
            componentField('text', field),
            value,
          ])
        : NO_READINGS,
  ),
];

export const TEXT_STYLE_GROUP = group(
  [
    'fontName',
    'fontSize',
    'lineHeight',
    'letterSpacing',
    'textCase',
    'textDecoration',
    'textAlignHorizontal',
    'paragraphSpacing',
    'paragraphIndent',
  ],
  (fields, { node }, { push }) =>
    node.type === 'text'
      ? Object.entries(convertTextStyle(fields, push)).map(([field, value]) => [
          text(field),
          value,
        ])
      : NO_READINGS,
);

export const TEXT_CONTENT_GROUP = group(['textData'], (fields, { node }) =>
  node.type === 'text'
    ? [[text('content'), convertTextContent(fields)]]
    : NO_READINGS,
);

function readImage(
  fields: NodeChange,
  { images, push }: GroupContext,
): readonly PropertyReading[] {
  if (
    !hasImageFill(fields.fillPaints) &&
    !hasImageFill(fields.backgroundPaints)
  ) {
    push(
      'Image',
      'A plain color in place of a picture was dropped in a component instance',
    );
    return NO_READINGS;
  }
  const image = resolveLayerImage(fields, images, push);
  if (!image) return NO_READINGS;
  return [
    [componentField('image', 'src'), image.src],
    [componentField('image', 'fit'), image.fit],
    [componentField('image', 'cropTransform'), image.cropTransform],
    [componentField('image', 'tileScale'), image.tileScale],
  ];
}
