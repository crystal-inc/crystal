import { useRef, useEffect, useCallback } from 'react';
import { hsvaToRgba, rgbaToCss, type HSVA } from '@repo/paint';

interface SaturationBrightnessAreaProps {
  hsva: HSVA;
  onChange: (hsva: HSVA) => void;
  /** Fired when a drag/click begins (before the first `onChange`) — lets a
   *  consumer open a batch-on-release write session so the whole gesture is one
   *  undo entry. Purely a callback out; this component holds no session state. */
  onInteractionStart?: () => void;
  /** Fired when the drag/click ends (pointer up / cancel). */
  onInteractionEnd?: () => void;
}

export function SaturationBrightnessArea({
  hsva,
  onChange,
  onInteractionStart,
  onInteractionEnd,
}: SaturationBrightnessAreaProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragging = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;

    const hueColor = hsvaToRgba({ h: hsva.h, s: 1, v: 1, a: 1 });
    ctx.fillStyle = rgbaToCss(hueColor);
    ctx.fillRect(0, 0, w, h);

    const satGrad = ctx.createLinearGradient(0, 0, w, 0);
    satGrad.addColorStop(0, 'rgba(255,255,255,1)');
    satGrad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = satGrad;
    ctx.fillRect(0, 0, w, h);

    const valGrad = ctx.createLinearGradient(0, 0, 0, h);
    valGrad.addColorStop(0, 'rgba(0,0,0,0)');
    valGrad.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = valGrad;
    ctx.fillRect(0, 0, w, h);
  }, [hsva.h]);

  const handlePointer = useCallback(
    (e: React.PointerEvent | PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const s = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const v = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
      onChange({ ...hsva, s, v });
    },
    [hsva, onChange],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      onInteractionStart?.();
      dragging.current = true;
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      handlePointer(e);
    },
    [handlePointer, onInteractionStart],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => { if (dragging.current) handlePointer(e); },
    [handlePointer],
  );

  const onPointerUp = useCallback(() => {
    if (!dragging.current) return;
    dragging.current = false;
    onInteractionEnd?.();
  }, [onInteractionEnd]);

  return (
    <div className="relative w-full aspect-square" role="application" aria-label="Color saturation and brightness">
      <canvas
        ref={canvasRef} width={256} height={256}
        className="w-full h-full rounded-sm cursor-crosshair"
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
      />
      <div
        className="absolute w-3 h-3 -translate-x-1/2 -translate-y-1/2 border-2 border-foreground rounded-full shadow-sm pointer-events-none"
        style={{ left: `${hsva.s * 100}%`, top: `${(1 - hsva.v) * 100}%` }}
      />
    </div>
  );
}
