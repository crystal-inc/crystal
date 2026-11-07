import { useState } from 'react';
import { Plus } from '@repo/ui-kit/icons';
import {
  WORK_SURFACE_PRIMARY_ACTION_CLASS,
  WORK_SURFACE_SECONDARY_ACTION_CLASS,
} from '@/shared/app-shell/workSurfaceCard';
import { useInsertTokenPreset } from '../../shared/hooks/useInsertTokenPreset';
import type { StarterKitId } from '../../shared/presets/types';
import { TokenPresetsView } from '../presets/TokenPresetsView';

/**
 * The Tokens panel with no Tokens yet (spec §4.6): one sentence on what a
 * Token is and two ways to start, side by side: author one or insert a preset.
 * The buttons take the AI composer's action treatment. File actions live in
 * the header beside the view switch.
 */
export function TokensEmptyState({
  onCreate,
}: {
  readonly onCreate: (anchor: DOMRect, trigger: HTMLButtonElement) => void;
}) {
  const [view, setView] = useState<'intro' | 'presets'>('intro');
  const [focusPresetButton, setFocusPresetButton] = useState(false);
  const { inserting, insert } = useInsertTokenPreset();
  const showIntro = () => {
    setFocusPresetButton(true);
    setView('intro');
  };
  const choosePreset = (presetId: StarterKitId) => {
    void insert(presetId).then((ok) => {
      if (ok) showIntro();
    });
  };

  if (view === 'presets') {
    return (
      <TokenPresetsView
        inserting={inserting}
        onSelect={choosePreset}
        onBack={showIntro}
      />
    );
  }

  return (
    <section
      aria-label='Get started with tokens'
      className='flex flex-col gap-4 px-[18px] pt-1'
    >
      <div className='flex max-w-[340px] flex-col gap-1.5'>
        <h3 className='text-title font-medium text-foreground'>
          No tokens yet
        </h3>
        <p className='text-label leading-5 text-app-label-muted'>
          Tokens are named values — colours, spacing, typography — that you
          reuse across the design and change in one place.
        </p>
      </div>
      <div className='flex flex-wrap items-center gap-2 pt-1'>
        <button
          type='button'
          className={WORK_SURFACE_PRIMARY_ACTION_CLASS}
          onClick={(event) =>
            onCreate(
              event.currentTarget.getBoundingClientRect(),
              event.currentTarget,
            )
          }
        >
          <Plus aria-hidden='true' size={14} strokeWidth={1.75} />
          Create first token
        </button>
        <button
          type='button'
          autoFocus={focusPresetButton}
          disabled={inserting}
          onClick={() => setView('presets')}
          className={WORK_SURFACE_SECONDARY_ACTION_CLASS}
        >
          Add tokens from a preset
        </button>
      </div>
    </section>
  );
}
