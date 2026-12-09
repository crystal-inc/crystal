import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useKeyDown, useMountEffect } from '@repo/shared/react';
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
import { Pipette } from '../icons';
import { OverlayPortal, useOverlay } from '../overlays';
import { Tooltip } from '../overlays/Tooltip';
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
  readonly content:
    | ReactNode
    | ((context: ColorPickerColorContext) => ReactNode);
  /** Open the picker on this tab rather than on the paint editor. */
  readonly initiallyActive?: boolean;
  /** Controlled navigation keeps one mounted picker when its trigger changes tab. */
  readonly active?: boolean;
  readonly onActiveChange?: (active: boolean) => void;
}

export interface ColorPickerColorContext {
  readonly paint: Paint;
  readonly color: RGBA | null;
  readonly selectedGradientStopId?: string;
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
  /** A caller-owned control at the end of the opacity slider's row (e.g. the
   *  editor's opacity Token binding). Shown wherever that slider is. */
  opacityAccessory?: ReactNode;
  surface: ColorPickerSurface;
  stacking?: ColorPickerStacking;
  /** @deprecated Use `stacking` for typed surface + nested-overlay ordering. */
  className?: string;
  onChange: (paint: Paint, opacity: number) => void;
  imagePreviewSrc?: string;
  onImagePick?: () => Promise<ImagePaint | null>;
  onClose: () => void;
  /** Caller-owned triggers can switch the picker before an outside press closes it. */
  outsidePress?: boolean | ((event: MouseEvent) => boolean);
  onInteractionStart?: () => void;
  onInteractionEnd?: () => void;
  onInteractionCancel?: () => void;
  /** macOS exposes Control+C even while a picker text field owns focus. */
  controlCSampling?: boolean;
  /** Host-owned canvas sampling; cancellation never emits a paint. */
  requestColorSample?: (
    onPick: (color: RGBA) => void,
    onCancel: () => void,
    context: ColorPickerColorContext,
  ) => () => void;
}

interface ColorPickerDraft {
  paint: Paint;
  opacity: number;
  controlledPaint: Paint;
  controlledOpacity: number;
}

function representativeSolid(paint: Paint): SolidPaint {
  if (paint.type === 'solid') return paint;
  if (paint.type === 'image' || paint.type === 'program')
    return { type: 'solid', color: { ...WHITE } };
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
  opacityAccessory,
  surface,
  stacking,
  className,
  onChange,
  imagePreviewSrc,
  onImagePick,
  onClose,
  outsidePress = true,
  onInteractionStart,
  onInteractionEnd,
  onInteractionCancel,
  requestColorSample,
  controlCSampling = false,
}: ColorPickerPopoverProps) {
  const [sampling, setSampling] = useState(false);
  const cancelSampling = useRef<(() => void) | null>(null);
  useMountEffect(() => () => cancelSampling.current?.());
  const [draft, setDraft] = useState<ColorPickerDraft | null>(null);
  const [interactionActive, setInteractionActive] = useState(false);
  const [pendingImage, setPendingImage] = useState(false);
  const [localExtraActive, setLocalExtraActive] = useState(
    extraTab?.initiallyActive ?? false,
  );
  const extraActive = extraTab?.active ?? localExtraActive;
  const setExtraActive = (active: boolean) => {
    setLocalExtraActive(active);
    extraTab?.onActiveChange?.(active);
  };
  const [paintTypeSession, setPaintTypeSession] = useState(() =>
    createPaintTypeSession(paint),
  );
  const [selectedGradientStopId, setSelectedGradientStopId] = useState<
    string | undefined
  >(() =>
    paint.type === 'solid' || paint.type === 'image' || paint.type === 'program'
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

  const { nodeId, setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open: true,
    onOpenChange: (open) => {
      if (!open) onClose();
    },
    anchor,
    placement: 'left-start',
    gap: surface.gap,
    viewportPadding: surface.viewportPadding,
    role: 'dialog',
    dismiss: {
      escapeKey: !sampling,
      outsidePress: sampling ? false : outsidePress,
      ...(sampling ? { canvasPress: false } : {}),
    },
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
  const selectedGradientStop =
    displayPaint.type === 'solid' ||
    displayPaint.type === 'image' ||
    displayPaint.type === 'program'
      ? undefined
      : (displayPaint.stops.find(
          (stop) => stop.id === selectedGradientStopId,
        ) ?? displayPaint.stops[0]);
  const colorContext: ColorPickerColorContext = {
    paint: displayPaint,
    color:
      displayPaint.type === 'solid'
        ? displayPaint.color
        : (selectedGradientStop?.color ?? null),
    selectedGradientStopId: selectedGradientStop?.id,
  };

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
              type !== 'solid' && type !== 'image' && type !== 'program',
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
  const startSampling = (request = requestColorSample) => {
    if (
      sampling ||
      !request ||
      displayPaint.type === 'image' ||
      displayPaint.type === 'program'
    )
      return;
    cancelSampling.current?.();
    setSampling(true);
    let active = true;
    const complete = () => {
      if (!active) return false;
      active = false;
      cancelSampling.current = null;
      setSampling(false);
      return true;
    };
    const cancel = request(
      (color) => {
        if (!complete()) return;
        if (displayPaint.type === 'solid') {
          handleSolidChange(
            { ...displayPaint, color: { ...color, a: displayPaint.color.a } },
            displayOpacity,
          );
        } else {
          const currentStop = selectedGradientStop;
          if (!currentStop) return;
          handleGradientChange({
            ...displayPaint,
            stops: displayPaint.stops.map((stop) =>
              stop.id === currentStop.id
                ? { ...stop, color: { ...color, a: stop.color.a } }
                : stop,
            ),
          });
        }
      },
      complete,
      colorContext,
    );
    if (active)
      cancelSampling.current = () => {
        cancel();
        complete();
      };
  };
  const toggleSampling = () => {
    if (sampling) cancelSampling.current?.();
    else startSampling();
  };
  useKeyDown(
    (event) => {
      if (event.key === 'Escape' && cancelSampling.current) {
        event.preventDefault();
        event.stopImmediatePropagation();
        cancelSampling.current();
        return;
      }
      const target = event.target;
      const controlC =
        controlCSampling &&
        event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'c';
      if (
        event.defaultPrevented ||
        event.repeat ||
        (event.ctrlKey && !controlC) ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        (!controlC && event.key.toLowerCase() !== 'i')
      )
        return;
      if (
        !controlC &&
        target instanceof HTMLElement &&
        (target.closest('input,textarea,select') || target.isContentEditable)
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      startSampling();
    },
    requestColorSample !== undefined,
    true,
  );
  const activeCategory = pendingImage ? 'image' : paintCategory(displayPaint);
  const editsSolidColor = activeCategory === 'solid';
  const showExtra = extraActive && extraTab !== undefined;

  return (
    <OverlayPortal nodeId={nodeId}>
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
        <div className='flex items-center gap-1 empty:hidden'>
          <PaintCategoryControl
            className='min-w-0 flex-1'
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
          {requestColorSample && activeCategory !== 'image' && (
            <Tooltip label='Eyedropper' shortcut='I'>
              <button
                type='button'
                aria-pressed={sampling}
                className={cn(
                  'ml-auto flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md',
                  sampling
                    ? 'bg-black text-white'
                    : 'text-foreground-secondary hover:bg-surface-hover',
                )}
                onClick={() => toggleSampling()}
              >
                <Pipette size={16} aria-hidden='true' />
              </button>
            </Tooltip>
          )}
        </div>
        {showExtra ? (
          typeof extraTab.content === 'function' ? (
            extraTab.content(colorContext)
          ) : (
            extraTab.content
          )
        ) : (
          <>
            {activeCategory === 'solid' ? (
              <SolidColorEditor
                paint={representativeSolid(displayPaint)}
                opacity={displayOpacity}
                opacityMode={capabilities.solidOpacity}
                opacityAccessory={opacityAccessory}
                onChange={handleSolidChange}
                onInteractionStart={handleInteractionStart}
                onInteractionEnd={handleInteractionEnd}
                onInteractionCancel={handleInteractionCancel}
              />
            ) : activeCategory === 'gradient' &&
              displayPaint.type !== 'solid' &&
              displayPaint.type !== 'image' &&
              displayPaint.type !== 'program' ? (
              <GradientPanel
                paint={displayPaint}
                selectedStopId={selectedGradientStopId}
                deletionDisabled={interactionActive || sampling}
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
    </OverlayPortal>
  );
}
