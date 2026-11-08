import { describe, expect, it } from 'vitest';
import {
  spaceDockCards,
  spaceDockCardScale,
} from '@/features/editor/core/editor-space/panelSpaceDock';

import {
  panelSpaceContentRect,
  panelSpaceRects,
} from '@/features/editor/core/editor-space/panelSpacePanes';

const cardsFor = (width: number, height: number) =>
  spaceDockCards({ x: 0, y: 0, width, height }, null, undefined, 12, 0, 0);

describe('spaceDockCards', () => {
  it('offers taller and wider expanded split targets on a full work area', () => {
    const cards = cardsFor(1400, 900);
    expect(cards).toHaveLength(2);
    for (const { rect } of cards) {
      expect(rect.width).toBe(280);
      expect(rect.height).toBe(208);
    }
  });

  it('keeps growing between the initial pull and full expansion', () => {
    expect(spaceDockCardScale(0, false)).toBeLessThan(
      spaceDockCardScale(0.5, false),
    );
    expect(spaceDockCardScale(0.5, false)).toBeLessThan(
      spaceDockCardScale(1, false),
    );
    expect(spaceDockCardScale(1, false)).toBeLessThan(
      spaceDockCardScale(1, true),
    );
    expect(spaceDockCardScale(1, true)).toBe(1);
  });

  it('keeps expanded cards inside small panes', () => {
    for (const { rect } of cardsFor(400, 250)) {
      expect(rect.width).toBeLessThan(180);
      expect(rect.height).toBeLessThan(180);
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(400);
      expect(rect.y + rect.height).toBeLessThanOrEqual(250);
    }
  });
});

it.each([1, 2, 3])(
  'keeps %i-pane targets separated below their tab bars in a small work area',
  (count) => {
    const area = { x: 20, y: 60, width: 440, height: 320 };
    const panes = Array.from({ length: count }, (_, index) => ({
      id: `space-${index + 1}`,
    }));
    const cards = spaceDockCards(area, panes, undefined, 12, 0, 0);
    for (const { rect } of cards) {
      expect(rect.x).toBeGreaterThanOrEqual(area.x + 12);
      expect(rect.y).toBeGreaterThanOrEqual(area.y + 12 + 36);
      expect(rect.x + rect.width).toBeLessThanOrEqual(area.x + area.width - 12);
      expect(rect.y + rect.height).toBeLessThanOrEqual(
        area.y + area.height - 12,
      );
    }
    for (let i = 0; i < cards.length; i++) {
      for (const other of cards.slice(i + 1)) {
        const rect = cards[i]!.rect;
        expect(
          rect.x + rect.width <= other.rect.x ||
            other.rect.x + other.rect.width <= rect.x ||
            rect.y + rect.height <= other.rect.y ||
            other.rect.y + other.rect.height <= rect.y,
        ).toBe(true);
      }
    }
  },
);

const magneticArea = { x: 0, y: 0, width: 1400, height: 900 };
const restingCard = () =>
  spaceDockCards(magneticArea, null, undefined, 12, 0, 0, true)[0]!.rect;
const magneticCard = (
  dx: number,
  dy = 0,
  reducedMotion = false,
  armed = true,
) => {
  const rect = restingCard();
  return spaceDockCards(
    magneticArea,
    null,
    undefined,
    12,
    rect.x + rect.width / 2 + dx,
    rect.y + rect.height / 2 + dy,
    reducedMotion,
    armed,
  )[0]!.rect;
};

it('pulls split targets more strongly near the pointer and from farther away', () => {
  const resting = restingCard();
  expect(magneticCard(20).x - resting.x).toBeGreaterThan(10);
  expect(magneticCard(250).x - resting.x).toBeGreaterThan(20);
  expect(magneticCard(250).x - resting.x).toBeLessThanOrEqual(24);
  expect(resting.y - magneticCard(0, -250).y).toBeGreaterThan(20);
});

it('keeps magnetic motion stable at the field center and outside its reach', () => {
  const resting = restingCard();
  expect(magneticCard(0)).toEqual(resting);
  expect(magneticCard(300)).toEqual(resting);
  expect(magneticCard(500)).toEqual(resting);
});

it('keeps magnetic motion disabled before handoff and for reduced motion', () => {
  expect(magneticCard(20, 20, true)).toEqual(restingCard());
  expect(magneticCard(20, 20, false, false)).toEqual(restingCard());
});

it.each([1, 2, 3])(
  'bounds stronger attraction inside each small %i-pane content area',
  (count) => {
    const area = { x: 20, y: 60, width: 440, height: 250 };
    const panes = Array.from({ length: count }, (_, index) => ({
      id: `space-${index + 1}`,
    }));
    const content = panelSpaceRects(
      area.width - 24,
      area.height - 24,
      count === 1 ? 2 : 3,
      12,
    ).map((pane) => panelSpaceContentRect(pane, 12));
    for (const x of [20, 120, 240, 360, 460]) {
      for (const y of [20, 80, 160, 240, 330]) {
        const cards = spaceDockCards(area, panes, undefined, 12, x, y);
        for (const [index, { rect }] of cards.entries()) {
          const pane = content[index]!;
          expect(rect.x).toBeGreaterThanOrEqual(area.x + pane.left);
          expect(rect.y).toBeGreaterThanOrEqual(area.y + pane.top);
          expect(rect.x + rect.width).toBeLessThanOrEqual(
            area.x + pane.left + pane.width,
          );
          expect(rect.y + rect.height).toBeLessThanOrEqual(
            area.y + pane.top + pane.height,
          );
        }
      }
    }
  },
);
