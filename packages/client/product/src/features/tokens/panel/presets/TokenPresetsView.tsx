import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { ChevronLeft } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { STARTER_KITS } from '../../shared/presets/catalog';
import type { StarterKitId } from '../../shared/presets/types';
import { TokenPresetLogo } from './TokenPresetLogo';

/**
 * The preset library replaces the empty-state content inside the Tokens panel.
 * It keeps the empty state's 18px column, and each preset is a white card with
 * the canvas container's contour, like the editor's other surfaces.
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
      className='flex w-full flex-col gap-4 px-[18px] pt-1 pb-3'
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !inserting) {
          event.stopPropagation();
          onBack();
        }
      }}
    >
      <div className='flex flex-col gap-1.5'>
        <div className='flex items-center gap-1'>
          {/* Pulled left by its own padding so the chevron's ink, not its
              hit area, sits on the column. */}
          <Tooltip label='Back to token creation'>
            <ToolIconButton
              autoFocus
              className='-ml-1.5 h-6 w-6 rounded-[7px] disabled:cursor-not-allowed disabled:opacity-40'
              showIndicator={false}
              icon={
                <ChevronLeft aria-hidden='true' size={16} strokeWidth={1.75} />
              }
              aria-label='Back to token creation'
              disabled={inserting}
              onClick={onBack}
            />
          </Tooltip>
          <h2 className='text-title font-medium text-foreground'>
            Token presets
          </h2>
        </div>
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
              className='flex min-h-[148px] min-w-0 cursor-pointer flex-col items-start gap-2 rounded-[12px] bg-[var(--app-surface-bg)] p-3.5 text-left shadow-[var(--app-contour-shadow)] transition-colors hover:bg-app-tile focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground disabled:cursor-not-allowed disabled:opacity-50'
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
              <span className='mt-auto pt-1 text-caption text-app-label-faint'>
                {count} tokens{kit.modes ? ' · Light/Dark' : ''}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
