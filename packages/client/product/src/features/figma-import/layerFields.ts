/** The `.fig` fields of a layer, grouped by what they decide. */
import type { FigmaNodeChange } from './parseFigFile';

type FieldList = readonly (keyof FigmaNodeChange)[];

export const PAINT_FIELDS = ['fillPaints', 'backgroundPaints'] as const;

export const STROKE_FIELDS = [
  'strokePaints',
  'strokeWeight',
  'strokeAlign',
  'strokeCap',
  'dashPattern',
  'strokeTopWeight',
  'strokeRightWeight',
  'strokeBottomWeight',
  'strokeLeftWeight',
  'borderStrokeWeightsIndependent',
  'borderTopWeight',
  'borderRightWeight',
  'borderBottomWeight',
  'borderLeftWeight',
  'individualStrokeWeights',
] as const satisfies FieldList;

export const CORNER_FIELDS = [
  'cornerRadius',
  'rectangleCornerRadiiIndependent',
  'rectangleTopLeftCornerRadius',
  'rectangleTopRightCornerRadius',
  'rectangleBottomRightCornerRadius',
  'rectangleBottomLeftCornerRadius',
] as const satisfies FieldList;

/** How an auto layout container places its children. */
export const CONTAINER_LAYOUT_FIELDS = [
  'stackMode',
  'layoutMode',
  'stackSpacing',
  'itemSpacing',
  'stackWrap',
  'layoutWrap',
  'stackCounterSpacing',
  'counterAxisSpacing',
  'stackCounterAlignContent',
  'counterAxisAlignContent',
  'stackPadding',
  'stackHorizontalPadding',
  'stackVerticalPadding',
  'stackPaddingTop',
  'stackPaddingRight',
  'stackPaddingBottom',
  'stackPaddingLeft',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'horizontalPadding',
  'verticalPadding',
  'stackHorizontalGap',
  'stackVerticalGap',
  'stackPrimaryAlignItems',
  'stackCounterAlignItems',
  'stackCounterAlign',
  'stackAlign',
  'stackJustify',
  'primaryAxisAlignItems',
  'counterAxisAlignItems',
  'stackWidth',
  'stackHeight',
  'stackPrimarySizing',
  'stackCounterSizing',
  'primaryAxisSizingMode',
  'counterAxisSizingMode',
  'layoutSizingHorizontal',
  'layoutSizingVertical',
  'strokesIncludedInLayout',
  'bordersTakeSpace',
  'stackReverseZIndex',
  'itemReverseZIndex',
] as const satisfies FieldList;

/** How a layer takes part in the auto layout around it. */
export const ITEM_LAYOUT_FIELDS = [
  'stackPositioning',
  'layoutPositioning',
  'stackChildPrimaryGrow',
  'layoutGrow',
  'stackChildAlignSelf',
  'layoutAlign',
  'layoutSizingHorizontal',
  'layoutSizingVertical',
  'minSize',
  'maxSize',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
] as const satisfies FieldList;

/** What an instance takes from the root of its component. */
export const COMPONENT_LOOK_FIELDS = [
  'opacity',
  'blendMode',
  'size',
  ...PAINT_FIELDS,
  ...STROKE_FIELDS,
  'effects',
  ...CORNER_FIELDS,
  'cornerSmoothing',
  'frameMaskDisabled',
  ...CONTAINER_LAYOUT_FIELDS,
] as const satisfies FieldList;
