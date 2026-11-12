import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { useState } from 'react';
import { Minus } from '@repo/ui-kit/icons';
import type { Paint } from '@repo/paint';
import { ColorSwatch } from '@repo/ui-kit/color';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { useOwnedLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import {
  EditorColorPickerPopover,
  MIXED_PAINT_PICKER,
} from '@/features/editor/ui/values/color/EditorColorPickerPopover';
import { Properties } from '../index';

/**
 * The paint the Mixed picker opens on — a neutral mid-gray. A mixed selection
 * has no single representative color, so the picker seeds from neutral and the
 * FIRST pick collapses the whole selection to that chosen paint.
 */
const SEED_PAINT: Paint = {
  type: 'solid',
  color: { r: 0.5, g: 0.5, b: 0.5, a: 1 },
};

/**
 * The single row the Fill / Stroke section shows when a multi-selection's paint
 * LISTS diverge (different color, count, or paint) — the whole-section "Mixed"
 * state. It signals the divergence (the ui-kit `ColorSwatch`'s `mixed` mode: a
 * brand-gradient "M") beside a "Mixed" label, and offers the two collapse
 * affordances:
 *
 * - Pick a color on the swatch → `onCollapse(paint, opacity)` replaces every
 *   node's whole paint list with that ONE paint (live on every pointermove, one
 *   undo entry — same write model as a uniform-selection edit).
 * - The `−` button → `onClearAll()` removes every paint from every node.
 *
 * Opacity / eye are deliberately absent: a per-paint scalar can't be honestly
 * represented for a list that differs across nodes, and the swatch's picker
 * already carries the opacity of the paint it collapses to.
 */
export function MixedPaintRow({
  onCollapse,
  onClearAll,
  onPickerOpenChange,
}: {
  onCollapse: (paint: Paint, opacity: number) => void;
  onClearAll: () => void;
  /**
   * Fires when the collapse picker opens / closes. The parent keeps this row
   * mounted while the picker is open — the FIRST pick collapses the selection
   * to uniform (`mixed` flips false), and without this the row would unmount
   * and tear the picker down mid-drag.
   */
  onPickerOpenChange?: (open: boolean) => void;
}) {
  const [anchorElement, setAnchorElement] = useState<HTMLElement | null>(null);
  // A collapse drag fires onCollapse every frame; open a batch-on-release
  // session so the whole drag lands as ONE undo entry (onCollapse routes through
  // the fill/stroke `collapseTo` → `edit` → live-scrub `run`).
  const { begin, end, cancel } = useOwnedLiveEditSession();

  const openPicker = (e: React.MouseEvent) => {
    setAnchorElement(e.currentTarget as HTMLElement);
    onPickerOpenChange?.(true);
  };
  const closePicker = () => {
    cancel();
    setAnchorElement(null);
    onPickerOpenChange?.(false);
  };

  return (
    <Properties.Field
      gutter={
        <IconButton
          icon={Minus}
          variant='compact'
          ariaLabel='Remove all paints'
          onClick={onClearAll}
        />
      }
    >
      <InputRow>
        <div className='flex items-center gap-1.5 flex-1 group min-w-0'>
          <ColorSwatch
            mixed
            paint={SEED_PAINT}
            size={18}
            appearance='flat'
            onClick={openPicker}
            ariaLabel='Choose paint for mixed selection'
          />
          {anchorElement && (
            <EditorColorPickerPopover
              anchorElement={anchorElement}
              paint={SEED_PAINT}
              opacity={1}
              capabilities={MIXED_PAINT_PICKER}
              onChange={onCollapse}
              onClose={closePicker}
              onInteractionStart={begin}
              onInteractionEnd={end}
              onInteractionCancel={cancel}
            />
          )}
          <OverflowFadeText className='flex-1 text-control text-foreground-muted'>
            Mixed
          </OverflowFadeText>
        </div>
      </InputRow>
    </Properties.Field>
  );
}
