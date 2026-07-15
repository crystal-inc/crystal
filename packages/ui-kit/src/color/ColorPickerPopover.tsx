import { useCallback, type ReactNode } from 'react';
import { cn } from '../utils/cn';
import { FloatingPortal, useOverlay } from '../overlays';
import { createColorStop, rgbaToHsva, hsvaToRgba, type Paint, type RGBA, type HSVA, type GradientPaint, type ColorStop } from '@repo/paint';
import { SegmentedControl } from '../inputs/SegmentedControl';
import { SaturationBrightnessArea } from './SaturationBrightnessArea';
import { HueSlider } from './HueSlider';
import { AlphaSlider } from './AlphaSlider';
import { ColorInputs } from './ColorInputs';
import { GradientPanel } from './GradientPanel';

// Image paints aren't editable here; they're routed through the solid editor as
// a non-destructive fallback (the live image renders on canvas, not in this UI).
type PaintTab = Exclude<Paint['type'], 'image'>;

const WHITE: RGBA = { r: 1, g: 1, b: 1, a: 1 };

/**
 * Extract a representative color from any paint for the solid editor: a solid's
 * color, a gradient's first stop, else white (image paints have no editable
 * color in this picker).
 */
function representativeColor(paint: Paint): RGBA {
  if (paint.type === 'solid') return paint.color;
  if (paint.type === 'image') return WHITE;
  return paint.stops[0]?.color ?? WHITE;
}

const TABS: { value: PaintTab; label: string }[] = [
  { value: 'solid', label: 'Solid' },
  { value: 'linear-gradient', label: 'Linear' },
  { value: 'radial-gradient', label: 'Radial' },
  { value: 'angular-gradient', label: 'Angular' },
  { value: 'diamond-gradient', label: 'Diamond' },
];

interface ColorPickerPopoverProps {
  paint: Paint;
  opacity: number;
  onChange: (paint: Paint, opacity: number) => void;
  onClose: () => void;
  anchorRect: DOMRect;
  solidOnly?: boolean;
  extraTabs?: ReactNode;
  /**
   * Optional "Advanced" disclosure rendered at the very bottom of the popover,
   * visually separated by a thin top border (only when present). Purely a
   * presentational slot — the picker renders whatever the consumer hands it and
   * holds no advanced-section logic itself.
   */
  advanced?: ReactNode;
  /**
   * Extra classes for the popover container. Defaults to `z-50`; pass a higher
   * z-index (e.g. `z-[1001]`) when the popover opens above another stacked
   * overlay (the variable-picker's z-999 outside-click catcher would otherwise
   * occlude it). Purely presentational.
   */
  className?: string;
  /**
   * Fired when a drag on ANY of the picker's drag surfaces (SB area / hue /
   * alpha / gradient stop bar) begins — before the first `onChange`. One pair
   * covers every surface. A consumer routing `onChange` to a scene write opens a
   * batch-on-release write session here so the whole drag lands as ONE undo
   * entry. Purely a callback out; the picker holds no session state.
   */
  onInteractionStart?: () => void;
  /** Fired when the drag commits on pointer up on any surface. */
  onInteractionEnd?: () => void;
  /** Fired for pointercancel, lost capture, Escape, or surface unmount. */
  onInteractionCancel?: () => void;
}

/**
 * Build a gradient of `type` from the current paint. Switching BETWEEN gradient
 * kinds preserves the user's existing stops and only swaps the per-kind geometry
 * fields (angle / center / radius); default stops are synthesized only when
 * coming FROM a solid/image paint. This is what lets the popover's single
 * SegmentedControl be the sole type selector without discarding edited stops.
 *
 * The kind-agnostic `transform` (the affine that carries a gradient's rotation —
 * a radial/diamond's ONLY rotate control, see GradientPanel) is preserved across
 * a switch INTO the transform-driven kinds (radial ⇄ diamond), so rotating a
 * radial then switching to diamond keeps the rotation. It is deliberately NOT
 * carried onto the angle-driven kinds (linear / angular): those represent rotation
 * via their own `angle` field and expose no Rotate control, so a carried transform
 * would apply an invisible, uneditable rotation there.
 */
function paintToGradient(
  paint: Paint,
  type: GradientPaint['type'],
): GradientPaint {
  const fromGradient = paint.type !== 'solid' && paint.type !== 'image';
  const stops: ColorStop[] = fromGradient
    ? paint.stops
    : [
        createColorStop({ position: 0, color: representativeColor(paint) }),
        createColorStop({ position: 1, color: { r: 0, g: 0, b: 0, a: 1 } }),
      ];
  const transform = fromGradient ? paint.transform : undefined;
  switch (type) {
    case 'linear-gradient':
      return { type, stops, angle: 0 };
    case 'radial-gradient':
      return {
        type,
        stops,
        center: { x: 0.5, y: 0.5 },
        radius: { x: 0.5, y: 0.5 },
        ...(transform && { transform }),
      };
    case 'angular-gradient':
      return { type, stops, center: { x: 0.5, y: 0.5 }, angle: 0 };
    case 'diamond-gradient':
      return {
        type,
        stops,
        center: { x: 0.5, y: 0.5 },
        radius: { x: 0.5, y: 0.5 },
        ...(transform && { transform }),
      };
  }
}

export function ColorPickerPopover({
  paint,
  opacity,
  onChange,
  onClose,
  anchorRect,
  solidOnly,
  extraTabs,
  advanced,
  className,
  onInteractionStart,
  onInteractionEnd,
  onInteractionCancel,
}: ColorPickerPopoverProps) {
  const { setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open: true,
    onOpenChange: (o) => {
      if (!o) onClose();
    },
    anchor: anchorRect,
    placement: 'left-start',
    role: 'dialog',
  });

  const handleTabChange = useCallback(
    (tab: PaintTab) => {
      if (tab === 'solid') {
        onChange({ type: 'solid', color: representativeColor(paint) }, opacity);
      } else {
        const gradientPaint =
          paint.type !== 'solid' && paint.type !== 'image' && paint.type === tab
            ? paint
            : paintToGradient(paint, tab);
        onChange(gradientPaint, opacity);
      }
    },
    [paint, opacity, onChange],
  );

  const solidHsva: HSVA = rgbaToHsva(
    paint.type === 'solid' ? paint.color : WHITE,
  );

  const handleSolidChange = useCallback(
    (hsva: HSVA) => {
      onChange({ type: 'solid', color: hsvaToRgba(hsva) }, opacity);
    },
    [opacity, onChange],
  );

  const handleGradientChange = useCallback(
    (gradPaint: GradientPaint) => {
      onChange(gradPaint, opacity);
    },
    [opacity, onChange],
  );

  return (
    <FloatingPortal>
      <div
        ref={setFloating}
        className={cn(
          'w-72 rounded-2xl p-3 flex flex-col gap-2 overflow-y-auto',
          // Default stacking; a caller passes a higher z to clear another overlay.
          className ?? 'z-50',
        )}
        style={
          {
            ...floatingStyles,
            background: 'var(--panel-bg)',
            backdropFilter: 'blur(12px) saturate(150%)',
            WebkitBackdropFilter: 'blur(12px) saturate(150%)',
            border: '1px solid var(--panel-border)',
            boxShadow: 'var(--panel-shadow)',
          } as React.CSSProperties
        }
        onPointerDown={(e) => e.stopPropagation()}
        {...getFloatingProps()}
      >
        {!solidOnly && (
          <SegmentedControl<PaintTab>
            value={paint.type === 'image' ? 'solid' : paint.type}
            onChange={handleTabChange}
            options={TABS.map(({ value, label }) => ({
              value,
              content: label,
            }))}
          />
        )}

        {solidOnly || paint.type === 'solid' || paint.type === 'image' ? (
          <div className='flex flex-col gap-2'>
            <SaturationBrightnessArea
              hsva={solidHsva}
              onChange={handleSolidChange}
              onInteractionStart={onInteractionStart}
              onInteractionEnd={onInteractionEnd}
              onInteractionCancel={onInteractionCancel}
            />
            <HueSlider
              hsva={solidHsva}
              onChange={handleSolidChange}
              onInteractionStart={onInteractionStart}
              onInteractionEnd={onInteractionEnd}
              onInteractionCancel={onInteractionCancel}
            />
            <AlphaSlider
              hsva={solidHsva}
              onChange={handleSolidChange}
              onInteractionStart={onInteractionStart}
              onInteractionEnd={onInteractionEnd}
              onInteractionCancel={onInteractionCancel}
            />
            <ColorInputs hsva={solidHsva} onChange={handleSolidChange} />
          </div>
        ) : (
          <GradientPanel
            paint={paint}
            onChange={handleGradientChange}
            onInteractionStart={onInteractionStart}
            onInteractionEnd={onInteractionEnd}
            onInteractionCancel={onInteractionCancel}
          />
        )}

        {extraTabs}

        {advanced && (
          <div className="border-t border-[var(--panel-border)] pt-2">
            {advanced}
          </div>
        )}
      </div>
    </FloatingPortal>
  );
}
