import { useRef, useState, useSyncExternalStore } from 'react';
import { Grid3X3, Square } from 'lucide-react';
import { rgbaToHex, hexToRgba, type Paint } from '@repo/paint';
import type { CanvasBackground, CanvasBackgroundPattern } from '@repo/workspace';
import { CANVAS_BACKGROUND_DOC_STATE_KEY } from '@repo/renderer';
import { ColorSwatch, ColorPickerPopover } from '@repo/ui-kit/color';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useOwnedDocumentStateLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { Properties } from '../index';

/** Empty-state right-panel section: per-document canvas properties.
 *  Matches the selected-state grammar (Grid of filled-pill cells +
 *  full-width chip rows on `--panel-input-bg`) so the two states feel like
 *  one panel, not two. */
export function PageSection() {
  const doc = useWorkspaceDoc();
  const canvasBg = useSyncExternalStore(
    (cb) => doc.subscribeCanvasBackground(cb),
    () => doc.getCanvasBackground(),
  );
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  // A color-picker DRAG fires onChange every frame; route it through the
  // batch-on-release gesture so the whole drag previews live on the canvas
  // (docState overlay, doc untouched) and lands as ONE undo entry on release.
  // Discrete edits (pattern toggle, one-click swatch / typed hex — no drag)
  // stay a single `doc.atomic` below.
  const { begin, preview, commit, cancel } = useOwnedDocumentStateLiveEditSession();
  const draggingRef = useRef(false);

  const paint: Paint = { type: 'solid', color: hexToRgba(canvasBg.color) };
  const hex = rgbaToHex(paint.color).toUpperCase();

  const setCanvasBackground = (
    partial: Parameters<typeof doc.setCanvasBackground>[0],
  ) => {
    doc
      .atomic('Canvas background', () => doc.setCanvasBackground(partial))
      .catch((e) => console.error('Canvas background failed:', e));
  };

  const handleColorChange = (next: Paint) => {
    if (next.type !== 'solid') return;
    const color = rgbaToHex(next.color);
    if (draggingRef.current) {
      // Mid-drag: preview the pending background on the docState overlay. Carry
      // the current committed pattern so the overlay renders a full background.
      const value: CanvasBackground = { ...canvasBg, color };
      preview({ kind: 'docState', key: CANVAS_BACKGROUND_DOC_STATE_KEY, value });
    } else {
      // Discrete change (no drag in flight) — one atomic, one undo entry.
      setCanvasBackground({ color });
    }
  };

  return (
    <Properties.Section label='Canvas' defaultOpen={false}>
      <Properties.Stack gap='2'>
        <Properties.Field>
          <SegmentedControl<CanvasBackgroundPattern>
            value={canvasBg.pattern}
            onChange={(pattern) => setCanvasBackground({ pattern })}
            options={[
              { value: 'dots', title: 'Dotted', content: <Grid3X3 size={14} /> },
              { value: 'plain', title: 'Plain', content: <Square size={14} /> },
            ]}
          />
        </Properties.Field>

        <Properties.Field>
          <button
            type='button'
            onClick={(e) =>
              setAnchorRect(
                (e.currentTarget as HTMLElement).getBoundingClientRect(),
              )
            }
            className='flex items-center gap-2 h-7 px-2 rounded-md cursor-pointer text-label text-foreground hover:bg-[var(--surface-hover)] transition-colors w-full'
            style={{
              background: 'var(--panel-input-bg)',
            }}
          >
            <ColorSwatch paint={paint} size={14} />
            <span className='tabular-nums truncate flex-1 text-left'>{hex}</span>
          </button>
        </Properties.Field>
        {anchorRect && (
          <ColorPickerPopover
            paint={paint}
            opacity={1}
            onChange={handleColorChange}
            onInteractionStart={() => {
              draggingRef.current = true;
              begin();
            }}
            onInteractionEnd={() => {
              draggingRef.current = false;
              void commit('Canvas background');
            }}
            onClose={() => {
              // Dismiss (Escape / click-away): abandon any not-yet-committed
              // drag so a half-scrubbed background never lingers on the overlay.
              // No-op when no gesture is armed (a plain open/close, or after a
              // completed drag already committed).
              draggingRef.current = false;
              cancel();
              setAnchorRect(null);
            }}
            anchorRect={anchorRect}
          />
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}
