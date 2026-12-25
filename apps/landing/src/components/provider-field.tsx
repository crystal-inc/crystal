'use client';

import { useCallback, type JSX } from 'react';
import {
  OTHER_AGENT_MARKS,
  POPULAR_AGENT_MARKS,
  type AgentMark,
} from './agent-marks';
import { connectPointerDepth } from './pointer-depth';
import { ProviderMark } from './provider-marks';

/** Keys in the agents' field: a fixed grid, so the raised marks sit on its
 * middle row (toolkit.css). */
const COLUMNS = 8;
const ROWS = 5;

const [opencode, gemini, vibe, muse] = POPULAR_AGENT_MARKS;
const RAISED: readonly (AgentMark | 'claude' | 'codex')[] = [
  opencode!,
  gemini!,
  'claude',
  'codex',
  vibe!,
  muse!,
];

const FIRST_RAISED =
  Math.floor(ROWS / 2) * COLUMNS + (COLUMNS - RAISED.length) / 2;
const FIELD: readonly (AgentMark | null)[] = (() => {
  const others = [...OTHER_AGENT_MARKS];
  return Array.from({ length: COLUMNS * ROWS }, (_, index) =>
    index >= FIRST_RAISED && index < FIRST_RAISED + RAISED.length
      ? null
      : (others.shift() ?? null),
  );
})();

/**
 * The agents, as the card's ground: a field of the editor's keys, each with
 * an agent's mark, fading into the card, and on its middle row the popular
 * agents' marks, raised. Still until pointed at; then the field and the
 * marks lean with the pointer at their two depths, as if the card were
 * looked into (toolkit.css), and settle back when it leaves.
 */
export function ProviderField(): JSX.Element {
  // The whole card is what the pointer moves over.
  const connect = useCallback((field: HTMLSpanElement | null) => {
    const card = field?.closest<HTMLElement>('.toolkit-card');
    if (!card) return;
    return connectPointerDepth(card);
  }, []);

  return (
    <span aria-hidden='true' className='toolkit-providers' ref={connect}>
      <span className='toolkit-providers-field'>
        {FIELD.map((mark, index) => (
          <span key={index}>
            {mark ? <Mark mark={mark} size={22} /> : null}
          </span>
        ))}
      </span>
      <span className='toolkit-providers-marks'>
        {RAISED.map((mark) => (
          <span
            className='toolkit-provider'
            key={typeof mark === 'string' ? mark : mark.id}
          >
            {mark === 'claude' ? (
              <ProviderMark name='claude' size={26} />
            ) : mark === 'codex' ? (
              <ProviderMark name='chatgpt' size={26} />
            ) : (
              <Mark mark={mark} size={26} />
            )}
          </span>
        ))}
      </span>
    </span>
  );
}

function Mark({ mark, size }: { mark: AgentMark; size: number }): JSX.Element {
  return (
    <svg
      aria-label={mark.title}
      dangerouslySetInnerHTML={{ __html: mark.body }}
      focusable='false'
      height={size}
      role='img'
      viewBox={mark.viewBox}
      width={size}
    />
  );
}
