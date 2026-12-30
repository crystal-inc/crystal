import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  erasingDelay,
  GREETING_PHRASES,
  GREETING_TIMING,
  typingDelay,
} from './typingGreetingRhythm';

const LETTER_ENTRANCE: Keyframe[] = [
  { opacity: 0, filter: 'blur(3px)', transform: 'translateY(0.12em)' },
  { opacity: 1, filter: 'blur(0)', transform: 'none' },
];
const LETTER_ENTRANCE_OPTIONS: KeyframeAnimationOptions = {
  duration: 280,
  easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)',
};

/**
 * Plays a typed letter's entrance once, when its span mounts. Module-level so its identity is
 * stable: React calls it on mount and unmount only, never on a re-render.
 */
function enterLetter(element: HTMLSpanElement | null) {
  element?.animate?.(LETTER_ENTRANCE, LETTER_ENTRANCE_OPTIONS);
}

const PHRASE_BOX = {
  transition: 'width 360ms cubic-bezier(0.2, 0.7, 0.2, 1)',
} as const;

/**
 * Keeps the heading centred while the phrase grows and shrinks: the phrase's box follows the
 * text's width with a transition, so the line glides to its new centre instead of jumping half a
 * letter on every keystroke. Module-level so React attaches it once per mount.
 */
function followPhraseWidth(phrase: HTMLSpanElement | null) {
  const box = phrase?.parentElement;
  if (!phrase || !box || typeof ResizeObserver === 'undefined') return;
  const fit = () => {
    box.style.width = `${phrase.offsetWidth}px`;
  };
  fit();
  const observer = new ResizeObserver(fit);
  observer.observe(phrase);
  return () => observer.disconnect();
}

type GreetingText = {
  readonly text: string;
  /** Which phrase is showing; a fresh one gives its letters fresh keys. */
  readonly cycle: number;
  /** Whether the letters were typed on screen (and so enter one by one). */
  readonly typed: boolean;
};

/**
 * A greeting whose second half rests, erases itself like a held backspace and types the next
 * phrase letter by letter, each letter easing in. The heading's accessible name is the first
 * phrase and never changes, so a screen reader hears one sentence rather than every keystroke.
 * With reduced motion the first phrase simply stays, and so does the one that shows while the
 * window is not in front.
 *
 * The heading stays centred: the phrase's box eases to the text's width as it changes.
 */
export function TypingGreeting({
  lead,
  className,
}: {
  /** The fixed start, e.g. `Hi Maya,` or `Hi,`. */
  readonly lead: string;
  readonly className?: string;
}) {
  const first = GREETING_PHRASES[0];
  const [greeting, setGreeting] = useState<GreetingText>({
    text: first,
    cycle: 0,
    typed: false,
  });

  useMountEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let timer: ReturnType<typeof setTimeout>;
    let cycle = 0;
    let typed = false;
    let length: number = first.length;
    let erased = 0;

    // Behind another window a phrase stays: nobody reads it, and a change costs energy.
    const rest = () => {
      timer = setTimeout(() => {
        if (document.hasFocus()) erase();
        else window.addEventListener('focus', rest, { once: true });
      }, GREETING_TIMING.holdMs);
    };

    const erase = () => {
      length -= 1;
      erased += 1;
      const phrase = GREETING_PHRASES[cycle % GREETING_PHRASES.length]!;
      setGreeting({ text: phrase.slice(0, length), cycle, typed });
      if (length > 0) {
        timer = setTimeout(erase, erasingDelay(erased));
        return;
      }
      cycle += 1;
      typed = true;
      erased = 0;
      timer = setTimeout(type, GREETING_TIMING.gapMs);
    };

    const type = () => {
      const phrase = GREETING_PHRASES[cycle % GREETING_PHRASES.length]!;
      length += 1;
      setGreeting({ text: phrase.slice(0, length), cycle, typed });
      if (length < phrase.length)
        timer = setTimeout(type, typingDelay(phrase, length));
      else rest();
    };

    rest();
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', rest);
    };
  });

  return (
    <h1 className={className} aria-label={`${lead} ${first}`}>
      <span aria-hidden='true'>
        {lead}{' '}
        <span
          className='inline-block text-left align-bottom'
          style={PHRASE_BOX}
        >
          <span
            ref={followPhraseWidth}
            className='inline-block whitespace-nowrap'
            data-greeting-phrase=''
          >
            {greeting.typed
              ? Array.from(greeting.text, (letter, index) => (
                  <span
                    key={`${greeting.cycle}-${index}`}
                    ref={enterLetter}
                    className='inline-block'
                  >
                    {/* An inline-block drops a lone space, so keep it as a non-breaking one. */}
                    {letter === ' ' ? '\u00A0' : letter}
                  </span>
                ))
              : greeting.text}
          </span>
        </span>
      </span>
    </h1>
  );
}
