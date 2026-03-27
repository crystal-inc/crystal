import { useCallback, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { rgbaToHsva, hsvaToRgba } from '@repo/engine';
import type { Paint, HSVA, GradientPaint, ColorStop } from '@repo/engine';
import { SaturationBrightnessArea } from './SaturationBrightnessArea';
import { HueSlider } from './HueSlider';
import { AlphaSlider } from './AlphaSlider';
import { ColorInputs } from './ColorInputs';
import { GradientPanel } from './GradientPanel';
import { DocumentColors } from './DocumentColors';
import { ColorStylesPanel } from './ColorStylesPanel';

type PaintTab = Paint['type'];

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
  onChange: (paint: Paint, opacity: number, styleId?: string) => void;
  onClose: () => void;
  anchorRect: DOMRect;
  solidOnly?: boolean;
}

function paintToDefaultGradient(paint: Paint, type: GradientPaint['type']): GradientPaint {
  const baseColor = paint.type === 'solid' ? paint.color : paint.stops[0]?.color ?? { r: 1, g: 1, b: 1, a: 1 };
  const stops: ColorStop[] = [
    { position: 0, color: baseColor },
    { position: 1, color: { r: 0, g: 0, b: 0, a: 1 } },
  ];
  switch (type) {
    case 'linear-gradient': return { type, stops, angle: 0 };
    case 'radial-gradient': return { type, stops, center: { x: 0.5, y: 0.5 }, radius: { x: 0.5, y: 0.5 } };
    case 'angular-gradient': return { type, stops, center: { x: 0.5, y: 0.5 }, angle: 0 };
    case 'diamond-gradient': return { type, stops, center: { x: 0.5, y: 0.5 }, radius: { x: 0.5, y: 0.5 } };
  }
}

export function ColorPickerPopover({ paint, opacity, onChange, onClose, anchorRect, solidOnly }: ColorPickerPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Delay adding the outside-click handler to avoid the opening click closing it immediately
    let frameId = requestAnimationFrame(() => {
      frameId = 0;
      document.addEventListener('pointerdown', handleClick);
    });
    function handleClick(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) onClose();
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
        const color = paint.type === 'solid' ? paint.color : paint.stops[0]?.color ?? { r: 1, g: 1, b: 1, a: 1 };
        onChange({ type: 'solid', color }, opacity);
      } else {
        const gradientPaint = paint.type !== 'solid' && paint.type === tab ? paint : paintToDefaultGradient(paint, tab);
        onChange(gradientPaint, opacity);
      }
    },
    [paint, opacity, onChange],
  );

  const solidHsva: HSVA = paint.type === 'solid'
    ? rgbaToHsva(paint.color)
    : rgbaToHsva({ r: 1, g: 1, b: 1, a: 1 });

  const handleSolidChange = useCallback(
    (hsva: HSVA) => { onChange({ type: 'solid', color: hsvaToRgba(hsva) }, opacity); },
    [opacity, onChange],
  );

  const handleGradientChange = useCallback(
    (gradPaint: GradientPaint) => { onChange(gradPaint, opacity); },
    [opacity, onChange],
  );

  const popoverWidth = 240;
  const popoverHeight = 420;
  const left = Math.max(8, Math.min(anchorRect.left - popoverWidth - 20, window.innerWidth - popoverWidth - 8));
  const top = Math.max(8, Math.min(anchorRect.top, window.innerHeight - popoverHeight - 8));

  return createPortal(
    <div
      ref={popoverRef}
      className="fixed z-50 w-60 bg-surface border border-border rounded-lg shadow-xl p-3 flex flex-col gap-2"
      style={{ left, top }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {!solidOnly && (
        <div className="flex gap-0.5 overflow-x-auto">
          {TABS.map(({ value, label }) => (
            <button
              key={value} type="button"
              onClick={() => handleTabChange(value)}
              className={`text-[10px] px-1.5 py-0.5 rounded whitespace-nowrap ${
                paint.type === value ? 'bg-surface-tertiary text-foreground' : 'text-foreground-muted hover:text-foreground'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {(solidOnly || paint.type === 'solid') ? (
        <div className="flex flex-col gap-2">
          <SaturationBrightnessArea hsva={solidHsva} onChange={handleSolidChange} />
          <HueSlider hsva={solidHsva} onChange={handleSolidChange} />
          <AlphaSlider hsva={solidHsva} onChange={handleSolidChange} />
          <ColorInputs hsva={solidHsva} onChange={handleSolidChange} />
        </div>
      ) : (
        <GradientPanel paint={paint} onChange={handleGradientChange} />
      )}

      <div className="border-t border-border pt-2 mt-1">
        <DocumentColors onSelect={(color) => onChange({ type: 'solid', color }, opacity)} />
      </div>
      {!solidOnly && (
        <div className="border-t border-border pt-2 mt-1">
          <ColorStylesPanel currentPaint={paint} onApplyStyle={(stylePaint, styleId) => onChange(stylePaint, opacity, styleId)} />
        </div>
      )}
    </div>,
    document.body,
  );
}
