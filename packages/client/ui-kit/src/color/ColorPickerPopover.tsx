import { useCallback, useMemo, useState, type ReactNode } from 'react';
import type { GradientPaint, Paint, RGBA, SolidPaint } from '@repo/paint';
import { FloatingContainer } from '../containers/FloatingContainer';
import { FloatingPortal, useOverlay } from '../overlays';
import { cn } from '../utils/cn';
import { createColorPickerAnchor } from './createColorPickerAnchor';
import { DocumentColorSwatches } from './DocumentColorSwatches';
import { GradientPanel } from './GradientPanel';
import { PaintTypeSelect } from './PaintTypeSelect';
import {
  createPaintTypeSession,
  transitionPaintType,
} from './paintTypeSession';
import { SolidColorEditor } from './SolidColorEditor';
import type { ColorPickerCapabilities, EditablePaintType } from './types';

const WHITE: RGBA = { r: 1, g: 1, b: 1, a: 1 };

export interface ColorPickerSurface {
  width: number;
  radius: number;
  gap: number;
  viewportPadding: number;
}

export interface ColorPickerStacking {
  surfaceZIndex: number;
  nestedOverlayZIndex: number;
}

export interface ColorPickerPopoverProps {
  anchorElement: HTMLElement;
  sidecarBoundaryElement?: HTMLElement | null;
  paint: Paint;
  opacity: number;
  capabilities: ColorPickerCapabilities;
  documentColors?: readonly RGBA[];
  advanced?: ReactNode;
  surface: ColorPickerSurface;
  stacking?: ColorPickerStacking;
  /** @deprecated Use `stacking` for typed surface + nested-overlay ordering. */
  className?: string;
  onChange: (paint: Paint, opacity: number) => void;
  onClose: () => void;
  onInteractionStart?: () => void;
  onInteractionEnd?: () => void;
  onInteractionCancel?: () => void;
}

function representativeSolid(paint: Paint): SolidPaint {
  if (paint.type === 'solid') return paint;
  if (paint.type === 'image') return { type: 'solid', color: WHITE };
  return { type: 'solid', color: paint.stops[0]?.color ?? WHITE };
}

export function ColorPickerPopover({
  anchorElement,
  sidecarBoundaryElement,
  paint,
  opacity,
  capabilities,
  documentColors = [],
  advanced,
  surface,
  stacking,
  className,
  onChange,
  onClose,
  onInteractionStart,
  onInteractionEnd,
  onInteractionCancel,
}: ColorPickerPopoverProps) {
  const [paintTypeSession, setPaintTypeSession] = useState(() =>
    createPaintTypeSession(paint),
  );
  const [selectedGradientStopId, setSelectedGradientStopId] = useState<
    string | undefined
  >(() =>
    paint.type === 'solid' || paint.type === 'image'
      ? undefined
      : paint.stops[0]?.id,
  );
  const anchor = useMemo(
    () =>
      capabilities.placement === 'inspector-sidecar'
        ? createColorPickerAnchor(
            anchorElement,
            sidecarBoundaryElement ?? null,
          )
        : anchorElement,
    [anchorElement, capabilities.placement, sidecarBoundaryElement],
  );

  const { setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open: true,
    onOpenChange: (open) => {
      if (!open) onClose();
    },
    anchor,
    placement: 'left-start',
    gap: surface.gap,
    viewportPadding: surface.viewportPadding,
    role: 'dialog',
  });

  const handlePaintTypeChange = useCallback(
    (nextType: EditablePaintType) => {
      const transition = transitionPaintType({
        session: paintTypeSession,
        current: paint,
        nextType,
        selectedStopId: selectedGradientStopId,
      });
      setPaintTypeSession(transition.session);
      onChange(transition.paint, opacity);
    },
    [onChange, opacity, paint, paintTypeSession, selectedGradientStopId],
  );

  const handleSolidChange = useCallback(
    (nextPaint: SolidPaint, nextOpacity: number) => {
      setPaintTypeSession((session) => ({
        ...session,
        lastSolid: nextPaint,
      }));
      onChange(nextPaint, nextOpacity);
    },
    [onChange],
  );

  const handleGradientChange = useCallback(
    (nextPaint: GradientPaint) => {
      setPaintTypeSession((session) => ({
        ...session,
        lastGradient: nextPaint,
      }));
      onChange(nextPaint, opacity);
    },
    [onChange, opacity],
  );

  const handleDocumentColorSelect = useCallback(
    (color: RGBA) => {
      handleSolidChange({ type: 'solid', color }, opacity);
    },
    [handleSolidChange, opacity],
  );
  const editsSolidColor = paint.type === 'solid' || paint.type === 'image';

  return (
    <FloatingPortal>
      <FloatingContainer
        {...getFloatingProps({
          'aria-label': 'Color picker',
          onPointerDown: (event) => event.stopPropagation(),
        })}
        elementRef={setFloating}
        radius={surface.radius}
        className={cn(
          'flex flex-col gap-2 overflow-y-auto overscroll-contain p-3',
          className ?? 'z-50',
        )}
        style={{
          ...floatingStyles,
          width: surface.width,
          zIndex: stacking?.surfaceZIndex,
        }}
      >
        {capabilities.paintTypes.length > 1 && (
          <PaintTypeSelect
            paint={paint}
            capabilities={capabilities}
            menuZIndex={stacking?.nestedOverlayZIndex}
            onChange={handlePaintTypeChange}
          />
        )}

        {editsSolidColor ? (
          <SolidColorEditor
            paint={representativeSolid(paint)}
            opacity={opacity}
            opacityMode={capabilities.solidOpacity}
            onChange={handleSolidChange}
            onInteractionStart={onInteractionStart}
            onInteractionEnd={onInteractionEnd}
            onInteractionCancel={onInteractionCancel}
          />
        ) : (
          <GradientPanel
            paint={paint}
            documentColors={
              capabilities.documentColors ? documentColors : undefined
            }
            onChange={handleGradientChange}
            onSelectedStopChange={setSelectedGradientStopId}
            onInteractionStart={onInteractionStart}
            onInteractionEnd={onInteractionEnd}
            onInteractionCancel={onInteractionCancel}
          />
        )}

        {editsSolidColor &&
          capabilities.documentColors &&
          documentColors.length > 0 && (
            <div className='border-t border-[var(--panel-separator)] pt-2'>
              <DocumentColorSwatches
                colors={documentColors}
                onSelect={handleDocumentColorSelect}
              />
            </div>
          )}

        {editsSolidColor && capabilities.advanced && advanced && (
          <div className='border-t border-[var(--panel-separator)] pt-1.5'>
            {advanced}
          </div>
        )}
      </FloatingContainer>
    </FloatingPortal>
  );
}
