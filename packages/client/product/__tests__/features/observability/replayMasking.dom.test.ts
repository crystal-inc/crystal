import { expect, it } from 'vitest';
import { REPLAY_MASK_TEXT_SELECTOR } from '@/features/observability/replayMasking';

it('masks private regions and portaled tooltip text', () => {
  document.body.innerHTML = `
    <button>Share</button>
    <nav data-replay-private><span>Landing redesign</span></nav>
    <span role="tooltip"><span>Unreleased project name</span></span>
    <span hidden data-tooltip-description>Private token path</span>`;
  const masked = (text: string) =>
    [...document.querySelectorAll('*')]
      .filter((element) => element.textContent === text)
      .some((element) => element.matches(REPLAY_MASK_TEXT_SELECTOR));
  expect(masked('Share')).toBe(false);
  expect(masked('Landing redesign')).toBe(true);
  expect(masked('Unreleased project name')).toBe(true);
  expect(masked('Private token path')).toBe(true);
});
