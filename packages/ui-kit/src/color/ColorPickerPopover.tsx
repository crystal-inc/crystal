import { useCallback, useRef, useEffect, type ReactNode } from 'react';
import { cn } from '../utils/cn';
import { Portal } from '../overlays/Portal';
import { rgbaToHsva, hsvaToRgba, type Paint, type RGBA, type HSVA, type GradientPaint, type ColorStop } from '@repo/paint';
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
}

function paintToDefaultGradient(
  paint: Paint,
  type: GradientPaint['type'],
): GradientPaint {
  const baseColor = representativeColor(paint);
  const stops: ColorStop[] = [
    { position: 0, color: baseColor },
    { position: 1, color: { r: 0, g: 0, b: 0, a: 1 } },
  ];
  switch (type) {
    case 'linear-gradient':
      return { type, stops, angle: 0 };
    case 'radial-gradient':
      return {
        type,
        stops,
        center: { x: 0.5, y: 0.5 },
        radius: { x: 0.5, y: 0.5 },
      };
    case 'angular-gradient':
      return { type, stops, center: { x: 0.5, y: 0.5 }, angle: 0 };
    case 'diamond-gradient':
      return {
        type,
        stops,
        center: { x: 0.5, y: 0.5 },
        radius: { x: 0.5, y: 0.5 },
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
}: ColorPickerPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Delay adding the outside-click handler to avoid the opening click closing it immediately
    let frameId = requestAnimationFrame(() => {
      frameId = 0;
      document.addEventListener('pointerdown', handleClick);
    });
    function handleClick(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node))
        onClose();
    }
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleEscape);
    return () => {
      if (frameId) cancelAnimationFrame(frameId);
      document.removeEventListener('pointerdown', handleClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [onClose]);

  const handleTabChange = useCallback(
    (tab: PaintTab) => {
      if (tab === 'solid') {
        onChange({ type: 'solid', color: representativeColor(paint) }, opacity);
      } else {
        const gradientPaint =
          paint.type !== 'solid' && paint.type !== 'image' && paint.type === tab
            ? paint
            : paintToDefaultGradient(paint, tab);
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

  const popoverWidth = 288;
  const popoverHeight = 420;
  const left = Math.max(
    8,
    Math.min(
      anchorRect.left - popoverWidth - 40,
      window.innerWidth - popoverWidth - 8,
    ),
  );
  const top = Math.max(
    8,
    Math.min(anchorRect.top, window.innerHeight - popoverHeight - 8),
  );

  return (
    <Portal>
      <div
        ref={popoverRef}
        className={cn(
          'fixed w-72 rounded-2xl p-3 flex flex-col gap-2',
          // Default stacking; a caller passes a higher z to clear another overlay.
          className ?? 'z-50',
        )}
        style={
          {
            left,
            top,
            background: 'var(--panel-bg)',
            backdropFilter: 'blur(12px) saturate(150%)',
            WebkitBackdropFilter: 'blur(12px) saturate(150%)',
            border: '1px solid var(--panel-border)',
            boxShadow: 'var(--panel-shadow)',
          } as React.CSSProperties
        }
        onPointerDown={(e) => e.stopPropagation()}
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
            />
            <HueSlider hsva={solidHsva} onChange={handleSolidChange} />
            <AlphaSlider hsva={solidHsva} onChange={handleSolidChange} />
            <ColorInputs hsva={solidHsva} onChange={handleSolidChange} />
          </div>
        ) : (
          <GradientPanel paint={paint} onChange={handleGradientChange} />
        )}

        {extraTabs}

        {advanced && (
          <div className="border-t border-[var(--panel-border)] pt-2">
            {advanced}
          </div>
        )}
      </div>
    </Portal>
  );
}
