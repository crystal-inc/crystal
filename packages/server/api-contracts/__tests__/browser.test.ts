import { expect, it } from 'vitest';
import { BrowserInputSchema } from '../src/browser';

it.each(['screenshot', 'reload'])(
  'requires an explicit viewId for %s',
  (action) => {
    expect(BrowserInputSchema.safeParse({ action }).success).toBe(false);
    expect(BrowserInputSchema.parse({ action, viewId: 'view-1' })).toEqual({
      action,
      viewId: 'view-1',
    });
  },
);
it('keeps open viewId optional and list independent of a view', () => {
  expect(
    BrowserInputSchema.parse({ action: 'open', url: 'http://localhost:5173/' }),
  ).toEqual({ action: 'open', url: 'http://localhost:5173/' });
  expect(
    BrowserInputSchema.parse({
      action: 'open',
      url: 'http://localhost:5173/',
      viewId: 'view-1',
    }),
  ).toHaveProperty('viewId', 'view-1');
  expect(BrowserInputSchema.parse({ action: 'list' })).toEqual({
    action: 'list',
  });
  expect(
    BrowserInputSchema.safeParse({ action: 'list', viewId: 'view-1' }).success,
  ).toBe(false);
});

it('accepts placement only when opening a browser', () => {
  const open = { action: 'open', url: 'http://localhost:5173/' };
  for (const placement of [
    'new-space',
    'left',
    'right',
    'right-top',
    'right-bottom',
  ]) {
    expect(BrowserInputSchema.parse({ ...open, placement })).toEqual({
      ...open,
      placement,
    });
  }
  expect(
    BrowserInputSchema.safeParse({ ...open, placement: 'left-bottom' }).success,
  ).toBe(false);
  expect(
    BrowserInputSchema.safeParse({
      action: 'reload',
      viewId: 'view-1',
      placement: 'right',
    }).success,
  ).toBe(false);
});

it('accepts screenshot viewport and target options without relaxing other actions', () => {
  for (const viewport of ['user', { width: 390, height: 844 }]) {
    for (const target of [
      'viewport',
      'page',
      { selector: 'main > section.hero' },
    ]) {
      const input = {
        action: 'screenshot',
        viewId: 'view-1',
        viewport,
        target,
      };
      expect(BrowserInputSchema.parse(input)).toEqual(input);
      expect(
        BrowserInputSchema.safeParse({ ...input, action: 'reload' }).success,
      ).toBe(false);
    }
  }
  for (const viewport of [
    { width: 0, height: 900 },
    { width: 1440.5, height: 900 },
    { width: 1440, height: -1 },
  ]) {
    expect(
      BrowserInputSchema.safeParse({
        action: 'screenshot',
        viewId: 'view-1',
        viewport,
      }).success,
    ).toBe(false);
  }
  expect(
    BrowserInputSchema.safeParse({
      action: 'screenshot',
      viewId: 'view-1',
      target: { selector: '' },
    }).success,
  ).toBe(false);
});
