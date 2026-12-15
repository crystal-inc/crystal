'use client';

import { useCallback, type JSX } from 'react';
import { connectPointerDepth } from './pointer-depth';
import { ProviderMark, type ProviderMarkName } from './provider-marks';

/** Keys in the providers' field: a fixed grid, so the marks sit on two of
 * them, at its centre (toolkit.css). */
const FIELD_KEYS = 8 * 5;

/**
 * The providers, as the card's ground: a field of the editor's blank keys
 * fading into the card, and on the middle two of them the providers' marks,
 * raised. Still until pointed at; then the field and the marks lean with
 * the pointer at their two depths, as if the card were looked into
 * (toolkit.css), and settle back when it leaves.
 */
export function ProviderField({
  marks,
}: {
  marks: readonly ProviderMarkName[];
}): JSX.Element {
  // The whole card is what the pointer moves over.
  const connect = useCallback((field: HTMLSpanElement | null) => {
    const card = field?.closest<HTMLElement>('.toolkit-card');
    if (!card) return;
    return connectPointerDepth(card);
  }, []);

  return (
    <span aria-hidden='true' className='toolkit-providers' ref={connect}>
      <span className='toolkit-providers-field'>
        {Array.from({ length: FIELD_KEYS }, (_, index) => (
          <span key={index} />
        ))}
      </span>
      <span className='toolkit-providers-marks'>
        {marks.map((name) => (
          <span className='toolkit-provider' key={name}>
            <ProviderMark name={name} size={26} />
          </span>
        ))}
      </span>
    </span>
  );
}
