import { useRef, useState } from 'react';
import { rgbaToHex, hexToRgba, type Paint } from '@repo/paint';
import { ColorSwatch } from '@repo/ui-kit/color';
import { usePageCanvasBackground } from '@/features/editor/core/hooks/usePageCanvasBackground';
import { useTheme } from '@/features/editor/core/hooks/useTheme';
import { resolveWorkSurfaceColor } from '@/shared/work-surface';
import { useOwnedCanvasBackgroundLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import {
  CANVAS_COLOR_PICKER,
  EditorColorPickerPopover,
} from './EditorColorPickerPopover';

/** Edits the active page's canvas color, retaining its background pattern. */
export function CanvasColorControl({ className }: { className?: string }) {
  const { background: canvasBg, setBackground } = usePageCanvasBackground();
  const { theme } = useTheme();
  const [anchorElement, setAnchorElement] = useState<HTMLElement | null>(null);
  // A color-picker DRAG fires onChange every frame; route it through the
  // batch-on-release gesture so the whole drag previews live on the canvas
  // while the page itself stays untouched until release — one undo step.
  const { begin, preview, commit, cancel } =
    useOwnedCanvasBackgroundLiveEditSession(setBackground);
  const draggingRef = useRef(false);

  const paint: Paint = {
    type: 'solid',
    color: hexToRgba(resolveWorkSurfaceColor(canvasBg.color, theme)),
  };
  const hex = rgbaToHex(paint.color).toUpperCase();

  const handleColorChange = (next: Paint) => {
    if (next.type !== 'solid') return;
    const color = rgbaToHex(next.color);
    if (draggingRef.current) {
      // Carry the stored pattern so the local overlay renders a full background.
      preview({ ...canvasBg, color });
    } else {
      // Discrete change writes the page immediately.
      setBackground({ color });
    }
  };

  return (
    <>
      <button
        type='button'
        aria-expanded={anchorElement !== null}
        aria-haspopup='dialog'
        onClick={(event) => {
          if (anchorElement) {
            closePicker();
          } else {
            setAnchorElement(event.currentTarget);
          }
        }}
        className={className}
      >
        <span>Canvas color</span>
        <span className='ml-auto tabular-nums opacity-60'>{hex}</span>
        <ColorSwatch paint={paint} size={14} />
      </button>
      {anchorElement && (
        <EditorColorPickerPopover
          anchorElement={anchorElement}
          paint={paint}
          opacity={1}
          capabilities={CANVAS_COLOR_PICKER}
          eyedropper={false}
          onChange={handleColorChange}
          onInteractionStart={() => {
            draggingRef.current = true;
            begin();
          }}
          onInteractionEnd={() => {
            draggingRef.current = false;
            void commit();
          }}
          onClose={closePicker}
        />
      )}
    </>
  );

  function closePicker() {
    draggingRef.current = false;
    cancel();
    setAnchorElement(null);
  }
}
