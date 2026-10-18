import type { ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { RGBA } from '@repo/paint';
import {
  ColorPickerPopover,
  type ColorPickerCapabilities,
  type ColorPickerPopoverProps,
  type ColorPickerSampleContext,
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
import { registerColorSamplingShortcutScope } from '@/features/editor/core/eyedropper/colorSamplingShortcutScope';
import { isApplePlatform } from '@/shared/utils/keyboard';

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

/** Text runs take one solid colour plus a separate opacity, never a gradient
 *  or an image — the `color` / `colorOpacity` marks. */
export const TEXT_COLOR_PICKER: ColorPickerCapabilities = {
  paintTypes: ['solid'],
  solidOpacity: 'paint-opacity',
  documentColors: true,
  advanced: false,
  placement: 'inspector-sidecar',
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
  | 'sidecarBoundaryElement'
  | 'surface'
> {
  advanced?: ReactNode;
  /** Shift sampling offers the existing canvas source before raw RGB. */
  onSampleSource?: (
    source: SampledColorSource,
    context: ColorPickerSampleContext,
  ) => boolean | void;
  /** Opens a caller-owned create editor without applying a temporary raw color. */
  onCreateSampledSource?: (
    color: RGBA,
    context: ColorPickerSampleContext,
  ) => boolean | void;
}

export function EditorColorPickerPopover({
  anchorElement,
  paint,
  capabilities,
  advanced,
  onSampleSource,
  onCreateSampledSource,
  ...props
}: EditorColorPickerPopoverProps) {
  const doc = useWorkspaceDoc();
  useMountEffect(registerColorSamplingShortcutScope);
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
      requestColorSample={(onPick, onCancel, context) =>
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
            {
              label: 'Images',
              extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif'],
              mediaTypes: ['image/*'],
            },
          ],
        });
        if (!files) return null;
        return stageImagePaint(doc, await files[0].toFile());
      }}
      documentColors={capabilities.documentColors ? documentColors : []}
      advanced={
        paint.type === 'solid' && capabilities.advanced ? advanced : undefined
      }
      surface={EDITOR_COLOR_PICKER_SURFACE}
    />
  );
}
