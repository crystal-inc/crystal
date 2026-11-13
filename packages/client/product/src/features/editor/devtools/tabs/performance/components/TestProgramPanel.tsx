import { useState } from 'react';
import { attachTestProgramToSelection } from '../attachTestProgram';

/** DEV-ONLY: attach the bench's live program fill to the selection, for manual measurement. */
export function TestProgramPanel() {
  const [status, setStatus] = useState<string | null>(null);
  const attach = async () => {
    const result = await attachTestProgramToSelection();
    setStatus(
      result.ok
        ? `Attached to ${result.attached} layer${result.attached === 1 ? '' : 's'}.`
        : result.message,
    );
  };
  return (
    <section aria-label='Test program' className='mb-3'>
      <div className='flex items-center justify-between gap-2'>
        <span className='font-semibold'>live programs</span>
        <button
          type='button'
          className='rounded bg-black/30 px-2 py-0.5 hover:bg-black/50'
          onClick={() => void attach()}
        >
          Attach test program to selection
        </button>
      </div>
      {status && (
        <p role='status' className='text-foreground-muted'>
          {status}
        </p>
      )}
    </section>
  );
}
