import { useState, useSyncExternalStore } from 'react';
import { Grid3X3, Square } from 'lucide-react';
import { rgbaToHex, hexToRgba, type Paint } from '@repo/paint';
import type { CanvasBackgroundPattern } from '@repo/workspace';
import { ColorSwatch, ColorPickerPopover } from '@repo/ui-kit/color';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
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

  const paint: Paint = { type: 'solid', color: hexToRgba(canvasBg.color) };
  const hex = rgbaToHex(paint.color).toUpperCase();

  const setCanvasBackground = (
    partial: Parameters<typeof doc.setCanvasBackground>[0],
  ) => {
    doc
      .atomic('Canvas background', () => doc.setCanvasBackground(partial))
      .catch((e) => console.error('Canvas background failed:', e));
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
            onChange={(next) => {
              if (next.type === 'solid') {
                setCanvasBackground({ color: rgbaToHex(next.color) });
              }
            }}
            onClose={() => setAnchorRect(null)}
            anchorRect={anchorRect}
          />
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}
