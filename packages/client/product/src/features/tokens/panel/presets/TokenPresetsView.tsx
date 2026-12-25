import { STARTER_KITS } from '../../shared/presets/catalog';
import type { StarterKitId } from '../../shared/presets/types';
import { BackHeading } from '../header/BackHeading';
import { TokenPresetLogo } from './TokenPresetLogo';

/**
 * The preset library replaces the empty-state content inside the Tokens panel.
 * Each preset is a white card with the edge every control has.
 */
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
      className='flex w-full flex-col gap-3'
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !inserting) {
          event.stopPropagation();
          onBack();
        }
      }}
    >
      <div className='flex flex-col gap-1.5'>
        <BackHeading
          title='Token presets'
          backLabel='Back to token creation'
          autoFocus
          disabled={inserting}
          onBack={onBack}
        />
        <p className='text-label leading-5 text-app-label-muted'>
          Choose a preset to add its tokens to this document.
        </p>
      </div>
      <div className='grid grid-cols-2 gap-2'>
        {Object.values(STARTER_KITS).map((kit) => {
          const count =
            kit.core.length +
            (kit.modes ? kit.modes.light.length + kit.modes.dark.length : 0);
          return (
            <button
              type='button'
              key={kit.id}
              className='flex min-h-[148px] min-w-0 cursor-pointer flex-col items-start gap-2 rounded-[10px] bg-[var(--panel-raised-bg)] p-3 text-left shadow-[var(--app-control-shadow)] transition-colors hover:bg-[var(--editor-list-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground disabled:cursor-not-allowed disabled:opacity-50'
              aria-label={`Add ${kit.name} tokens`}
              disabled={inserting}
              onClick={() => onSelect(kit.id)}
            >
              <TokenPresetLogo presetId={kit.id} />
              <span className='flex flex-col gap-1 pt-1'>
                <span className='text-label font-medium text-foreground'>
                  {kit.name}
                </span>
                <span className='text-caption leading-4 text-app-label-muted'>
                  {kit.description}
                </span>
              </span>
              <span className='mt-auto pt-1 text-caption text-app-label-muted'>
                {count} tokens{kit.modes ? ' · Light/Dark' : ''}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
