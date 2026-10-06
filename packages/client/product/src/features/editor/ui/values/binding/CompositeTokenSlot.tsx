import { ChevronDown } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { BoundTokenPill } from './BoundTokenPill';
import { FieldTokenOverlays } from './FieldTokenOverlays';
import type { CompositeTokenBinding } from './useCompositeTokenBinding';

interface CompositeTokenSlotProps {
  readonly binding: CompositeTokenBinding;
  /** `Text style` / `Shadow style` / `Stroke style` — the readout is `Token binding: <name>`. */
  readonly name: string;
}

/**
 * A section header's "Style ▾" slot (spec §5.3): unbound, a quiet `Style ▾`;
 * bound, the style's pill (glyph + leaf) whose ✕ detaches the whole style.
 */
export function CompositeTokenSlot({ binding, name }: CompositeTokenSlotProps) {
  const path = binding.boundPath;
  const readout = `Token binding: ${name}`;
  return (
    <>
      {path === null ? (
        <button
          type='button'
          aria-label={readout}
          value='unbound'
          title='Bind a style token'
          onClick={(event) =>
            binding.openPicker(event.currentTarget.getBoundingClientRect())
          }
          className={cn(
            'flex h-5 items-center gap-0.5 rounded-md px-1.5 text-caption text-app-label-muted hover:bg-[var(--panel-input-bg)] hover:text-foreground',
            'outline-none focus-visible:ring-2 focus-visible:ring-foreground/30',
          )}
        >
          Style
          <ChevronDown aria-hidden='true' size={10} strokeWidth={1.5} />
        </button>
      ) : (
        <BoundTokenPill
          path={path}
          openLabel={readout}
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
        accepts={{ kind: 'composite', property: binding.property }}
      />
    </>
  );
}
