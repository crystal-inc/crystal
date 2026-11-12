import { Tooltip } from '@repo/ui-kit/overlays';
import { SelectPoint3d } from '@repo/ui-kit/icons';
import { SECTION_HEADER_ACTION_CLASS } from '@repo/ui-kit/buttons/SectionAddButton';
import { cn } from '@repo/ui-kit/utils/cn';
import { BoundTokenPill } from './BoundTokenPill';
import { FieldTokenOverlays } from './FieldTokenOverlays';
import type { CompositeTokenBinding } from './useCompositeTokenBinding';

interface CompositeTokenSlotProps {
  readonly binding: CompositeTokenBinding;
  /** `Text style` / `Effect` / `Stroke style` — the readout is `Token binding: <name>`. */
  readonly name: string;
}

/**
 * A section header's style-token slot (spec §5.3): unbound, the Token glyph as
 * a header action beside the others; bound, the style's pill (glyph + leaf)
 * whose ✕ detaches the whole style.
 */
export function CompositeTokenSlot({ binding, name }: CompositeTokenSlotProps) {
  const { triggerRef } = binding;
  const path = binding.boundPath;
  const readout = `Token binding: ${name}`;
  return (
    <>
      {path === null ? (
        <Tooltip label={`Bind a ${name.toLowerCase()} token`}>
          <button
            ref={triggerRef}
            type='button'
            aria-label={readout}
            value='unbound'
            onClick={(event) =>
              binding.openPicker(event.currentTarget.getBoundingClientRect())
            }
            className={cn(
              SECTION_HEADER_ACTION_CLASS,
              'outline-none focus-visible:ring-2 focus-visible:ring-foreground/30',
            )}
          >
            <SelectPoint3d aria-hidden='true' size={14} />
          </button>
        </Tooltip>
      ) : (
        <BoundTokenPill
          path={path}
          openLabel={readout}
          openRef={triggerRef}
          openValue={path}
          detachLabel={`Detach ${name}`}
          onOpen={binding.openPicker}
          onDetach={binding.detach}
          surface='panel'
          maxWidth={120}
        />
      )}
      <FieldTokenOverlays
        binding={binding}
        sceneTarget={binding.sceneTarget}
        accepts={binding.sourceTarget}
      />
    </>
  );
}
