import { useState } from 'react';
import { Check, Copy } from '@repo/ui-kit/icons';

/**
 * A terminal command in a chip with a copy button. It reads `--command-chip-*`, which each
 * surface that shows it maps onto its own colours (`index.css`).
 */
export function CommandChip({ command }: { readonly command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className='inline-flex items-center gap-2 rounded-[6px] bg-[var(--command-chip-bg)] px-2 py-0.5 align-baseline font-mono text-label leading-4 font-[375] whitespace-nowrap text-[var(--command-chip-text)]'>
      <span>{command}</span>
      <button
        type='button'
        aria-label='Copy command'
        data-copied={copied}
        onClick={() =>
          void navigator.clipboard
            ?.writeText(command)
            .then(() => setCopied(true))
            .catch(() => undefined)
        }
        className={`inline-flex items-center rounded-[4px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--command-chip-focus)]/30 ${
          copied
            ? 'text-[var(--success)]'
            : 'text-[var(--command-chip-icon)] hover:text-[var(--command-chip-text)]'
        }`}
      >
        {copied ? (
          <Check aria-hidden='true' className='size-3' />
        ) : (
          <Copy aria-hidden='true' className='size-3' />
        )}
      </button>
    </span>
  );
}
