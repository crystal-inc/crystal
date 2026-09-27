import { Select } from '@repo/ui-kit/inputs/Select';
import { useDesignAuthoringMode } from './designAuthoringMode';

export function DesignAuthoringModeSelect({
  disabled = false,
}: Readonly<{ disabled?: boolean }>) {
  const mode = useDesignAuthoringMode((state) => state.preferred);
  const choose = useDesignAuthoringMode((state) => state.choose);
  return (
    <div
      title={
        mode === 'SINGLE'
          ? 'A separate design run uses one author; the conversation agent still hands off canvas work'
          : 'Crystal chooses one author or independent regions in a separate design run'
      }
    >
      <Select
        aria-label='Design authoring mode'
        value={mode}
        onChange={(next) => {
          if (next === 'AUTO' || next === 'SINGLE') choose(next);
        }}
        options={[
          { value: 'AUTO', label: 'Auto authors' },
          { value: 'SINGLE', label: 'One design author' },
        ]}
        disabled={disabled}
        appearance='plain'
        menuSurface='floating'
        menuMinWidth={190}
        className='focus-visible:outline-foreground'
      />
    </div>
  );
}
