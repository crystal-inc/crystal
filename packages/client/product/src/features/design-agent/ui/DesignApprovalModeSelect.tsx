import { Shield } from '@repo/ui-kit/icons';
import { Select } from '@repo/ui-kit/inputs/Select';
import { useDesignApprovalMode } from './designApprovalMode';

export function DesignApprovalModeSelect({
  disabled = false,
}: Readonly<{ disabled?: boolean }>) {
  const mode = useDesignApprovalMode((state) => state.preferred);
  const choose = useDesignApprovalMode((state) => state.choose);
  return (
    <div
      className='flex shrink-0 items-center gap-0.5 text-foreground-secondary'
      title={
        mode === 'full'
          ? 'Next design run: save changes to canvas as they are created'
          : 'Next design run: review on canvas before adding to layers'
      }
    >
      <Select
        aria-label='Design approval mode'
        value={mode}
        onChange={(next) => {
          if (next === 'accept' || next === 'full') choose(next);
        }}
        options={[
          { value: 'accept', label: 'Accept' },
          { value: 'full', label: 'Full' },
        ]}
        disabled={disabled}
        appearance='plain'
        menuSurface='floating'
        menuMinWidth={180}
        className='focus-visible:outline-foreground'
        leadingIcon={<Shield aria-hidden='true' size={16} strokeWidth={1.6} />}
      />
    </div>
  );
}
