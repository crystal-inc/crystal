import { useMainTokensEligibility } from '../../core/hooks/useMainTokensEligibility';
export function MainTokensUnavailable() {
  const { restore } = useMainTokensEligibility();
  return (
    <div role='status' className='p-3 text-label text-foreground-secondary'>
      <p>Tokens belong to Main. Restore the split to edit tokens.</p>
      <button
        type='button'
        onClick={restore}
        className='mt-2 rounded px-2 py-1 text-foreground'
      >
        Restore split for Main Tokens
      </button>
    </div>
  );
}
