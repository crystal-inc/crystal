import { expect, it } from 'vitest';
import { REPLAY_MASK_TEXT_SELECTOR } from '@/features/observability/replayMasking';

it('masks text only inside regions marked private', () => {
  document.body.innerHTML = `
    <button>Share</button>
    <nav data-replay-private><span>Landing redesign</span></nav>`;
  const masked = (text: string) =>
    [...document.querySelectorAll('*')]
      .filter((element) => element.textContent === text)
      .some((element) => element.matches(REPLAY_MASK_TEXT_SELECTOR));
  expect(masked('Share')).toBe(false);
  expect(masked('Landing redesign')).toBe(true);
});
