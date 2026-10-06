import { Button } from '@repo/ui-kit/buttons/Button';
import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { ChevronLeft } from '@repo/ui-kit/icons';
import { STARTER_KITS } from '../../shared/presets/catalog';
import type { StarterKitId } from '../../shared/presets/types';
import { TokenPresetLogo } from './TokenPresetLogo';

/** The preset library replaces the empty-state content inside the Tokens panel. */
export function TokenPresetsView({
  inserting,
  onSelect,
  onBack,
}: {
  readonly inserting: boolean;
  readonly onSelect: (presetId: StarterKitId) => void;
  readonly onBack: () => void;
}) {
  return (
    <section
      aria-label='Token presets'
      aria-busy={inserting}
      className='flex w-full flex-col gap-3 p-3'
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !inserting) {
          event.stopPropagation();
          onBack();
        }
      }}
    >
      <div className='flex items-center gap-2'>
        <ToolIconButton
          autoFocus
          className='h-7 w-7 rounded-md disabled:cursor-not-allowed disabled:opacity-40'
          showIndicator={false}
          icon={<ChevronLeft aria-hidden='true' size={16} strokeWidth={1.75} />}
          aria-label='Back to token creation'
          title='Back to token creation'
          disabled={inserting}
          onClick={onBack}
        />
        <h2 className='text-title font-medium'>Token presets</h2>
      </div>
      <p className='text-label text-app-label-muted'>
        Choose a preset to add its tokens to this document.
      </p>
      <div className='grid grid-cols-2 gap-2'>
        {Object.values(STARTER_KITS).map((kit) => {
          const count =
            kit.core.length +
            (kit.modes ? kit.modes.light.length + kit.modes.dark.length : 0);
          return (
            <Button
              key={kit.id}
              className='h-auto! min-h-[168px] min-w-0 flex-col items-start justify-start gap-2 rounded-lg! bg-app-tile! px-3 py-3 text-left hover:bg-app-control-hover! focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground'
              aria-label={`Add ${kit.name} tokens`}
              disabled={inserting}
              onClick={() => onSelect(kit.id)}
            >
              <TokenPresetLogo presetId={kit.id} />
              <span className='text-label font-medium'>{kit.name}</span>
              <span className='text-caption font-normal text-app-label-muted'>
                {kit.description}
              </span>
              <span className='mt-auto pt-1 text-caption font-normal text-app-label-muted'>
                {count} tokens{kit.modes ? ' · Light/Dark' : ''}
              </span>
            </Button>
          );
        })}
      </div>
    </section>
  );
}
