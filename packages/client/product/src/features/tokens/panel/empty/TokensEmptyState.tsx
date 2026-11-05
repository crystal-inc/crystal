import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { SelectPoint3d } from '@repo/ui-kit/icons';
import { useInsertTokenPreset } from '../../shared/hooks/useInsertTokenPreset';
import type { StarterKitId } from '../../shared/presets/types';
import { TokenPresetsView } from '../presets/TokenPresetsView';

/**
 * The Tokens panel with no Tokens yet (spec §4.6): one sentence on what a
 * Token is and two ways to start: author one or insert a preset. File actions
 * live in the header beside the view switch.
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
    <div className='flex flex-col items-center gap-3 px-6 py-8 text-center'>
      <SelectPoint3d
        aria-hidden='true'
        size={20}
        strokeWidth={1.5}
        className='text-app-label-muted'
      />
      <p className='text-label text-app-label-muted'>
        Tokens are named values — colours, spacing, typography — that you reuse
        across the design and change in one place.
      </p>
      <div className='flex w-full max-w-60 flex-col gap-1.5'>
        <Button
          variant='primary'
          onClick={(event) =>
            onCreate(
              event.currentTarget.getBoundingClientRect(),
              event.currentTarget,
            )
          }
        >
          Create first token
        </Button>
        <Button
          autoFocus={focusPresetButton}
          disabled={inserting}
          onClick={() => setView('presets')}
        >
          Add tokens from a preset
        </Button>
      </div>
    </div>
  );
}
