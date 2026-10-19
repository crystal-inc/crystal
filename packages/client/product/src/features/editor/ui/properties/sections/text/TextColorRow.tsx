import { useState } from 'react';
import { BLACK, cssToRgba, type Paint, type RGBA } from '@repo/paint';
import {
  ColorSwatch,
  effectiveSolidOpacity,
  normalizeSolidOpacity,
} from '@repo/ui-kit/color';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import type { BindingTarget } from '@repo/engine/tokens';
import { isMixed } from '@/features/editor/core/utils/mixed';
import { useOwnedLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import {
  EditorColorPickerPopover,
  TEXT_COLOR_PICKER,
} from '@/features/editor/ui/values/color/EditorColorPickerPopover';
import type { TextFieldValue } from '../../hooks/useText';
import { ColorInput, PropertyInput } from '../../inputs';

/** What one edit of the row changes; an absent half is left as it is. */
export interface TextColorChange {
  readonly color?: RGBA;
  readonly opacity?: number;
}

/** The colour the Mixed picker opens on — no run's colour represents them all. */
const MIXED_SEED_PAINT: Paint = {
  type: 'solid',
  color: { r: 0.5, g: 0.5, b: 0.5, a: 1 },
};

/**
 * The text colour row: the run colour (`color` mark) and its opacity
 * (`colorOpacity` mark), drawn as a Fill row is — a colour pill and an opacity
 * pill side by side — but solid only and with no list-item gutter, since a
 * text's colour is a property rather than a removable paint.
 *
 * Each half reads MIXED on its own: runs that disagree on colour show the
 * Mixed swatch, whose first pick collapses every run to one colour; runs that
 * disagree on opacity show a Mixed opacity field. A picker edit never writes
 * an opacity the user did not touch, so recolouring keeps per-run opacities.
 */
export function TextColorRow({
  color,
  opacity,
  onChange,
  nodeId,
  colorTarget,
  opacityTarget,
}: {
  color: TextFieldValue<string>;
  opacity: TextFieldValue<number>;
  onChange: (change: TextColorChange) => void;
  /** Present when the colour can be bound to a Token (whole-text scope). */
  nodeId?: string;
  colorTarget?: BindingTarget;
  opacityTarget?: BindingTarget;
}) {
  const colorMixed = isMixed(color);
  const opacityMixed = isMixed(opacity);
  const rgba = colorMixed ? null : (cssToRgba(color) ?? BLACK);
  const baseOpacity = opacityMixed ? 1 : opacity;
  const displayedOpacity = rgba
    ? effectiveSolidOpacity(rgba, baseOpacity)
    : baseOpacity;
  // The Mixed picker stays mounted after its first pick collapses the runs to
  // one colour, so the drag that did it is not torn down mid-gesture.
  const [mixedPickerOpen, setMixedPickerOpen] = useState(false);

  const handlePaintChange = (paint: Paint, nextOpacity: number) => {
    if (paint.type !== 'solid') return;
    onChange({
      color: paint.color,
      ...(opacityMixed && nextOpacity === baseOpacity
        ? {}
        : { opacity: nextOpacity }),
    });
  };

  const handleOpacityChange = (percent: number) => {
    const next = percent / 100;
    if (!rgba || rgba.a === 1) {
      onChange({ opacity: next });
      return;
    }
    // A colour carrying its own alpha folds it into the opacity, as a Fill does.
    const normalized = normalizeSolidOpacity(rgba, next);
    onChange({ color: normalized.color, opacity: normalized.opacity });
  };

  return (
    <div className='flex min-w-0 gap-1'>
      <InputRow className='min-w-0 flex-1 gap-0'>
        {rgba && !mixedPickerOpen ? (
          <ColorInput
            paint={{ type: 'solid', color: rgba }}
            opacity={baseOpacity}
            onPaintChange={handlePaintChange}
            nodeId={nodeId}
            target={colorTarget}
            capabilities={TEXT_COLOR_PICKER}
            swatchSize={18}
            swatchAppearance='flat'
            // The hex sits beside the swatch, not at the far end of the pill.
            valueAlign='left'
            ariaLabel='Text color'
            opacityBinding={
              opacityTarget
                ? {
                    target: opacityTarget,
                    label: 'Text color opacity',
                    percent: Math.round(displayedOpacity * 100),
                  }
                : undefined
            }
          />
        ) : (
          <MixedTextColor
            opacity={baseOpacity}
            onChange={handlePaintChange}
            onOpenChange={setMixedPickerOpen}
          />
        )}
      </InputRow>
      <PropertyInput
        value={Math.round(displayedOpacity * 100)}
        onChange={handleOpacityChange}
        mixed={opacityMixed}
        nodeId={nodeId}
        target={opacityTarget}
        ariaLabel='Text color opacity'
        suffix='%'
        min={0}
        max={100}
        // As on a Fill row: the opacity Token is bound from the colour picker.
        showUnboundTokenPicker={false}
        className='w-[52px] shrink-0 !gap-0.5 !px-2 [&_.min-w-8]:!min-w-0'
      />
    </div>
  );
}

function MixedTextColor({
  opacity,
  onChange,
  onOpenChange,
}: {
  opacity: number;
  onChange: (paint: Paint, opacity: number) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  // A picker drag writes every frame; the session lands it as one undo entry.
  const { begin, end, cancel } = useOwnedLiveEditSession();
  const close = () => {
    cancel();
    setAnchor(null);
    onOpenChange(false);
  };

  return (
    <div className='group flex min-w-0 flex-1 items-center gap-1.5'>
      <ColorSwatch
        mixed
        paint={MIXED_SEED_PAINT}
        size={18}
        appearance='flat'
        ariaLabel='Text color'
        value='mixed'
        onClick={(event) => {
          setAnchor(event.currentTarget as HTMLElement);
          onOpenChange(true);
        }}
      />
      {anchor && (
        <EditorColorPickerPopover
          anchorElement={anchor}
          paint={MIXED_SEED_PAINT}
          opacity={opacity}
          capabilities={TEXT_COLOR_PICKER}
          onChange={onChange}
          onClose={close}
          onInteractionStart={begin}
          onInteractionEnd={end}
          onInteractionCancel={cancel}
        />
      )}
      <span className='flex-1 truncate text-control text-foreground-muted'>
        Mixed
      </span>
    </div>
  );
}
