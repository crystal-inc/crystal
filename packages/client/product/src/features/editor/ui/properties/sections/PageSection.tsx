import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { useRef, useState } from 'react';
import { Grid3X3, Square } from '@repo/ui-kit/icons';
import { rgbaToHex, hexToRgba, type Paint } from '@repo/paint';
import { ColorSwatch } from '@repo/ui-kit/color';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import type { CanvasBackgroundPattern } from '@/features/editor/core/hooks/useCanvasPreferences';
import { usePageCanvasBackground } from '@/features/editor/core/hooks/usePageCanvasBackground';
import { useTheme } from '@/features/editor/core/hooks/useTheme';
import { resolveWorkSurfaceColor } from '@/shared/work-surface';
import { useOwnedCanvasBackgroundLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import {
  CANVAS_COLOR_PICKER,
  EditorColorPickerPopover,
} from '@/features/editor/ui/values/color/EditorColorPickerPopover';
import { Properties } from '../index';

/** Empty-state right-panel section: the ACTIVE PAGE's canvas properties.
 *  Matches the selected-state grammar (Grid of filled-pill cells +
 *  full-width chip rows on `--panel-input-bg`) so the two states feel like
 *  one panel, not two. */
export function PageSection() {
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
    <Properties.Section label='Canvas properties' defaultOpen={false}>
      <Properties.Stack gap='2'>
        <Properties.Field>
          <SegmentedControl<CanvasBackgroundPattern>
            value={canvasBg.pattern}
            onChange={(pattern) => setBackground({ pattern })}
            options={[
              {
                value: 'dots',
                tooltip: 'Dotted',
                content: <Grid3X3 size={14} />,
              },
              {
                value: 'plain',
                tooltip: 'Plain',
                content: <Square size={14} />,
              },
            ]}
          />
        </Properties.Field>

        <Properties.Field>
          <button
            type='button'
            onClick={(event) => setAnchorElement(event.currentTarget)}
            className='flex items-center gap-2 h-7 px-2 rounded-md cursor-pointer text-label text-foreground hover:bg-[var(--surface-hover)] transition-colors w-full'
            style={{
              background: 'var(--panel-input-bg)',
            }}
          >
            <ColorSwatch paint={paint} size={14} />
            <OverflowFadeText className='tabular-nums flex-1 text-left'>
              {hex}
            </OverflowFadeText>
          </button>
        </Properties.Field>
        {anchorElement && (
          <EditorColorPickerPopover
            anchorElement={anchorElement}
            paint={paint}
            opacity={1}
            capabilities={CANVAS_COLOR_PICKER}
            onChange={handleColorChange}
            onInteractionStart={() => {
              draggingRef.current = true;
              begin();
            }}
            onInteractionEnd={() => {
              draggingRef.current = false;
              void commit();
            }}
            onClose={() => {
              // Dismiss (Escape / click-away): abandon any not-yet-committed
              // drag so a half-scrubbed background never lingers on the overlay.
              // No-op when no gesture is armed (a plain open/close, or after a
              // completed drag already committed).
              draggingRef.current = false;
              cancel();
              setAnchorElement(null);
            }}
          />
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}
