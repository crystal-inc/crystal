import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import {
  WHITE,
  equalPaint,
  type GradientPaint,
  type ImagePaint,
  type Paint,
  type RGBA,
  type SolidPaint,
} from '@repo/paint';
import { FloatingContainer } from '../containers/FloatingContainer';
import { FloatingPortal, useOverlay } from '../overlays';
import { cn } from '../utils/cn';
import { createColorPickerAnchor } from './createColorPickerAnchor';
import { DocumentColorSwatches } from './DocumentColorSwatches';
import { GradientPanel } from './GradientPanel';
import { ImagePaintEditor } from './ImagePaintEditor';
import {
  PaintCategoryControl,
  paintCategory,
  type PaintCategory,
} from './PaintCategoryControl';
import {
  createPaintTypeSession,
  transitionPaintType,
} from './paintTypeSession';
import { SolidColorEditor } from './SolidColorEditor';
import type { ColorPickerCapabilities, EditablePaintType } from './types';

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

/** A caller-owned tab beside the paint categories (e.g. the editor's Tokens). */
export interface ColorPickerExtraTab {
  readonly title: string;
  readonly icon: ReactNode;
  readonly content: ReactNode;
  /** Open the picker on this tab rather than on the paint editor. */
  readonly initiallyActive?: boolean;
}

export interface ColorPickerPopoverProps {
  anchorElement: HTMLElement;
  sidecarBoundaryElement?: HTMLElement | null;
  paint: Paint;
  opacity: number;
  capabilities: ColorPickerCapabilities;
  documentColors?: readonly RGBA[];
  advanced?: ReactNode;
  /** An extra tab after the paint categories, shown even for a single paint type. */
  extraTab?: ColorPickerExtraTab;
  surface: ColorPickerSurface;
  stacking?: ColorPickerStacking;
  /** @deprecated Use `stacking` for typed surface + nested-overlay ordering. */
  className?: string;
  onChange: (paint: Paint, opacity: number) => void;
  imagePreviewSrc?: string;
  onImagePick?: () => Promise<ImagePaint | null>;
  onClose: () => void;
  onInteractionStart?: () => void;
  onInteractionEnd?: () => void;
  onInteractionCancel?: () => void;
}

interface ColorPickerDraft {
  paint: Paint;
  opacity: number;
  controlledPaint: Paint;
  controlledOpacity: number;
}

function representativeSolid(paint: Paint): SolidPaint {
  if (paint.type === 'solid') return paint;
  if (paint.type === 'image') return { type: 'solid', color: { ...WHITE } };
  return {
    type: 'solid',
    color: paint.stops[0]?.color ?? { ...WHITE },
  };
}

export function ColorPickerPopover({
  anchorElement,
  sidecarBoundaryElement,
  paint,
  opacity,
  capabilities,
  documentColors = [],
  advanced,
  extraTab,
  surface,
  stacking,
  className,
  onChange,
  imagePreviewSrc,
  onImagePick,
  onClose,
  onInteractionStart,
  onInteractionEnd,
  onInteractionCancel,
}: ColorPickerPopoverProps) {
  const [draft, setDraft] = useState<ColorPickerDraft | null>(null);
  const [interactionActive, setInteractionActive] = useState(false);
  const [pendingImage, setPendingImage] = useState(false);
  const [extraActive, setExtraActive] = useState(
    extraTab?.initiallyActive ?? false,
  );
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
        ? createColorPickerAnchor(anchorElement, sidecarBoundaryElement ?? null)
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
  const controlledMatchesDraftBase =
    draft !== null &&
    equalPaint(paint, draft.controlledPaint) &&
    opacity === draft.controlledOpacity;
  const controlledCaughtUp =
    draft !== null && !interactionActive && !controlledMatchesDraftBase;
  if (controlledCaughtUp) {
    // The controlled owner accepted (or replaced) this interaction. Retire the
    // draft so a later undo to its original base cannot resurrect stale UI.
    setDraft(null);
  }
  const showDraft =
    draft !== null &&
    !controlledCaughtUp &&
    (interactionActive || controlledMatchesDraftBase);
  const displayPaint = showDraft ? draft.paint : paint;
  const displayOpacity = showDraft ? draft.opacity : opacity;

  const emitChange = useCallback(
    (nextPaint: Paint, nextOpacity: number) => {
      // Keep the small picker UI at input priority. The scene preview that
      // follows may perform renderer/IPC work, but the handle is already
      // committed to the DOM for this pointer movement.
      flushSync(() => {
        setDraft((current) => {
          const keepCurrentBase =
            current !== null &&
            equalPaint(paint, current.controlledPaint) &&
            opacity === current.controlledOpacity;
          return {
            paint: nextPaint,
            opacity: nextOpacity,
            controlledPaint: keepCurrentBase ? current.controlledPaint : paint,
            controlledOpacity: keepCurrentBase
              ? current.controlledOpacity
              : opacity,
          };
        });
      });
      onChange(nextPaint, nextOpacity);
    },
    [onChange, opacity, paint],
  );

  const handleInteractionStart = useCallback(() => {
    setInteractionActive(true);
    onInteractionStart?.();
  }, [onInteractionStart]);

  const handleInteractionEnd = useCallback(() => {
    setInteractionActive(false);
    onInteractionEnd?.();
  }, [onInteractionEnd]);

  const handleInteractionCancel = useCallback(() => {
    // This callback is also reached from pointer-owner unmount cleanup, where
    // React forbids flushSync. Cancellation is not the hot preview path.
    setInteractionActive(false);
    setDraft(null);
    onInteractionCancel?.();
  }, [onInteractionCancel]);

  const handlePaintTypeChange = useCallback(
    (nextType: EditablePaintType) => {
      const transition = transitionPaintType({
        session: paintTypeSession,
        current: displayPaint,
        nextType,
        selectedStopId: selectedGradientStopId,
      });
      setPaintTypeSession(transition.session);
      emitChange(transition.paint, displayOpacity);
    },
    [
      displayOpacity,
      displayPaint,
      emitChange,
      paintTypeSession,
      selectedGradientStopId,
    ],
  );

  const handlePaintCategoryChange = useCallback(
    (category: PaintCategory) => {
      if (category === 'solid') {
        setPendingImage(false);
        handlePaintTypeChange('solid');
        return;
      }
      if (category === 'gradient') {
        setPendingImage(false);
        const nextType =
          paintTypeSession.lastGradient?.type ??
          capabilities.paintTypes.find(
            (type): type is GradientPaint['type'] =>
              type !== 'solid' && type !== 'image',
          );
        if (nextType) handlePaintTypeChange(nextType);
        return;
      }
      if (paintTypeSession.lastImage) {
        setPendingImage(false);
        emitChange(paintTypeSession.lastImage, displayOpacity);
      } else {
        setPendingImage(true);
      }
    },
    [
      capabilities.paintTypes,
      displayOpacity,
      emitChange,
      handlePaintTypeChange,
      paintTypeSession.lastGradient,
      paintTypeSession.lastImage,
    ],
  );

  const handleSolidChange = useCallback(
    (nextPaint: SolidPaint, nextOpacity: number) => {
      setPaintTypeSession((session) => ({
        ...session,
        lastSolid: nextPaint,
      }));
      emitChange(nextPaint, nextOpacity);
    },
    [emitChange],
  );

  const handleGradientChange = useCallback(
    (nextPaint: GradientPaint) => {
      setPaintTypeSession((session) => ({
        ...session,
        lastGradient: nextPaint,
      }));
      emitChange(nextPaint, displayOpacity);
    },
    [displayOpacity, emitChange],
  );

  const handleImageChange = useCallback(
    (nextPaint: ImagePaint) => {
      setPendingImage(false);
      setPaintTypeSession((session) => ({
        ...session,
        lastImage: nextPaint,
      }));
      emitChange(nextPaint, displayOpacity);
    },
    [displayOpacity, emitChange],
  );

  const handleDocumentColorSelect = useCallback(
    (color: RGBA) => {
      handleSolidChange({ type: 'solid', color }, displayOpacity);
    },
    [displayOpacity, handleSolidChange],
  );
  const activeCategory = pendingImage ? 'image' : paintCategory(displayPaint);
  const editsSolidColor = activeCategory === 'solid';
  const showExtra = extraActive && extraTab !== undefined;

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
        <PaintCategoryControl
          value={showExtra ? 'extra' : activeCategory}
          capabilities={capabilities}
          extra={
            extraTab
              ? { title: extraTab.title, icon: extraTab.icon }
              : undefined
          }
          onChange={(next) => {
            if (next === 'extra') {
              setExtraActive(true);
              return;
            }
            setExtraActive(false);
            // Leaving the extra tab for the category already shown changes
            // nothing — emitting would rewrite (and unbind) an unchanged paint.
            if (next !== activeCategory) handlePaintCategoryChange(next);
          }}
        />

        {showExtra ? (
          extraTab.content
        ) : (
          <>
            {activeCategory === 'solid' ? (
              <SolidColorEditor
                paint={representativeSolid(displayPaint)}
                opacity={displayOpacity}
                opacityMode={capabilities.solidOpacity}
                onChange={handleSolidChange}
                onInteractionStart={handleInteractionStart}
                onInteractionEnd={handleInteractionEnd}
                onInteractionCancel={handleInteractionCancel}
              />
            ) : activeCategory === 'gradient' &&
              displayPaint.type !== 'solid' &&
              displayPaint.type !== 'image' ? (
              <GradientPanel
                paint={displayPaint}
                capabilities={capabilities}
                menuZIndex={stacking?.nestedOverlayZIndex}
                onTypeChange={handlePaintTypeChange}
                documentColors={
                  capabilities.documentColors ? documentColors : undefined
                }
                onChange={handleGradientChange}
                onSelectedStopChange={setSelectedGradientStopId}
                onInteractionStart={handleInteractionStart}
                onInteractionEnd={handleInteractionEnd}
                onInteractionCancel={handleInteractionCancel}
              />
            ) : (
              <ImagePaintEditor
                hasImage={displayPaint.type === 'image'}
                imagePreviewSrc={imagePreviewSrc}
                onPick={onImagePick}
                onChange={handleImageChange}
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
          </>
        )}
      </FloatingContainer>
    </FloatingPortal>
  );
}
