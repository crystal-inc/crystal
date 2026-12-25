import { useRef, useState } from 'react';
import { rgbaToHex, hexToRgba, type Paint } from '@repo/paint';
import { ColorSwatch } from '@repo/ui-kit/color';
import { FIELD_BUTTON_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { usePageCanvasBackground } from '@/features/editor/core/hooks/usePageCanvasBackground';
import { useOwnedCanvasBackgroundLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import {
  CANVAS_COLOR_PICKER,
  EditorColorPickerPopover,
} from './EditorColorPickerPopover';

/** Edits the active page's canvas color, retaining its background pattern. */
export function CanvasColorControl() {
  const { background: canvasBg, setColor } = usePageCanvasBackground();
  const [anchorElement, setAnchorElement] = useState<HTMLElement | null>(null);
  // A color-picker DRAG fires onChange every frame; route it through the
  // batch-on-release gesture so the whole drag previews live on the canvas
  // while the page itself stays untouched until release: one undo step.
  const { begin, preview, commit, cancel } =
    useOwnedCanvasBackgroundLiveEditSession(({ color }) => setColor(color));
  const draggingRef = useRef(false);

  const paint: Paint = {
    type: 'solid',
    color: hexToRgba(canvasBg.color),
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
      setColor(color);
    }
  };

  return (
    <>
      <Tooltip label='Canvas color'>
        <button
          type='button'
          aria-label={`Canvas color ${hex}`}
          aria-expanded={anchorElement !== null}
          aria-haspopup='dialog'
          onClick={(event) => {
            if (anchorElement) {
              closePicker();
            } else {
              setAnchorElement(event.currentTarget);
            }
          }}
          className={cn(FIELD_BUTTON_CLASS, 'gap-1.5 pr-2 pl-1')}
        >
          <ColorSwatch paint={paint} size={16} appearance='flat' />
          <span className='tabular-nums'>{hex.slice(1)}</span>
        </button>
      </Tooltip>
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
