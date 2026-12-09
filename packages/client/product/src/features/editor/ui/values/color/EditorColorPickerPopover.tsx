import { useLayoutEffect, type ReactNode } from 'react';
import type { RGBA } from '@repo/paint';
import {
  ColorPickerPopover,
  type ColorPickerCapabilities,
  type ColorPickerPopoverProps,
  type ColorPickerColorContext,
} from '@repo/ui-kit/color';
import {
  PROPERTIES_PANEL_DEFAULT_WIDTH,
  RIGHT_PANEL_MODULE_RADIUS,
  RIGHT_PANEL_OFFSET,
} from '@/shared/app-shell/metrics';
import { useDocumentColors } from '@/features/editor/ui/properties/color/useDocumentColors';
import { stageImagePaint } from '@/features/editor/core/images/stageImagePaint';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useImagePaintPreviewSrc } from '@/features/editor/core/hooks/useImagePaintPreviewSrc';
import {
  sampledColorSource,
  type SampledColorSource,
} from '@/features/editor/core/eyedropper/sampledColorSource';
import { startColorSampling } from '@/features/editor/core/eyedropper/startColorSampling';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import { ImageConversionError } from '@/shared/images/convertImage';
import { notifyFailure } from '@/shared/notifyFailure';
import { registerColorSamplingShortcutScope } from '@/features/editor/core/eyedropper/colorSamplingShortcutScope';
import { isApplePlatform } from '@/shared/utils/keyboard';
import { imagePickerFilter } from '@/shared/images/imageFileExtensions';

export const EDITOR_COLOR_PICKER_SURFACE = {
  width: PROPERTIES_PANEL_DEFAULT_WIDTH,
  radius: RIGHT_PANEL_MODULE_RADIUS,
  gap: RIGHT_PANEL_OFFSET,
  viewportPadding: RIGHT_PANEL_OFFSET,
} as const;

export const FULL_PAINT_PICKER: ColorPickerCapabilities = {
  paintTypes: [
    'solid',
    'linear-gradient',
    'radial-gradient',
    'angular-gradient',
    'diamond-gradient',
    'image',
  ],
  solidOpacity: 'paint-opacity',
  documentColors: true,
  advanced: true,
  placement: 'inspector-sidecar',
};

export const MIXED_PAINT_PICKER: ColorPickerCapabilities = {
  ...FULL_PAINT_PICKER,
  advanced: false,
};

export const CANVAS_COLOR_PICKER = {
  paintTypes: ['solid'],
  solidOpacity: 'none',
  documentColors: false,
  advanced: false,
  placement: 'anchor',
} satisfies ColorPickerCapabilities;

export const RGBA_COLOR_PICKER = {
  ...CANVAS_COLOR_PICKER,
  solidOpacity: 'color-alpha',
} satisfies ColorPickerCapabilities;

interface EditorColorPickerPopoverProps extends Omit<
  ColorPickerPopoverProps,
  | 'advanced'
  | 'documentColors'
  | 'imagePreviewSrc'
  | 'onImagePick'
  | 'requestColorSample'
  | 'sidecarBoundaryElement'
  | 'surface'
> {
  advanced?: ReactNode;
  eyedropper?: boolean;
  /** Shift sampling offers the existing canvas source before raw RGB. */
  onSampleSource?: (
    source: SampledColorSource,
    context: ColorPickerColorContext,
  ) => boolean | void;
  /** Opens a caller-owned create editor without applying a temporary raw color. */
  onCreateSampledSource?: (
    color: RGBA,
    context: ColorPickerColorContext,
  ) => boolean | void;
}

export function EditorColorPickerPopover({
  anchorElement,
  paint,
  capabilities,
  advanced,
  eyedropper = true,
  onSampleSource,
  onCreateSampledSource,
  ...props
}: EditorColorPickerPopoverProps) {
  const doc = useWorkspaceDoc();
  useLayoutEffect(
    () => (eyedropper ? registerColorSamplingShortcutScope() : undefined),
    [eyedropper],
  );
  const documentColors = useDocumentColors();
  const imagePreviewSrc = useImagePaintPreviewSrc(doc, paint);
  const sidecarBoundaryElement =
    capabilities.placement === 'inspector-sidecar'
      ? anchorElement.closest<HTMLElement>(
          '[data-app-shell-right-panel-surface]',
        )
      : null;

  return (
    <ColorPickerPopover
      {...props}
      controlCSampling={isApplePlatform}
      requestColorSample={
        eyedropper
          ? (onPick, onCancel, context) =>
              startColorSampling((color, sample) => {
                if (
                  sample?.createToken &&
                  onCreateSampledSource &&
                  onCreateSampledSource(color, context) !== false
                ) {
                  onCancel();
                  return;
                }
                const source =
                  sample?.shiftKey && !sample.createToken
                    ? sampledColorSource(sample)
                    : null;
                if (
                  source &&
                  onSampleSource &&
                  onSampleSource(source, context) !== false
                ) {
                  onCancel();
                  return;
                }
                onPick(color);
              }, onCancel)
          : undefined
      }
      anchorElement={anchorElement}
      sidecarBoundaryElement={sidecarBoundaryElement}
      paint={paint}
      imagePreviewSrc={imagePreviewSrc}
      capabilities={capabilities}
      onImagePick={async () => {
        const files = await pickFilesWithFeedback({
          selection: 'single',
          filters: [
            imagePickerFilter(),
          ],
        });
        if (!files) return null;
        try {
          return await stageImagePaint(doc, await files[0].toFile());
        } catch (error) {
          if (!(error instanceof ImageConversionError)) throw error;
          notifyFailure(error, 'Could not add this image.');
          return null;
        }
      }}
      documentColors={capabilities.documentColors ? documentColors : []}
      advanced={
        paint.type === 'solid' && capabilities.advanced ? advanced : undefined
      }
      surface={EDITOR_COLOR_PICKER_SURFACE}
    />
  );
}
