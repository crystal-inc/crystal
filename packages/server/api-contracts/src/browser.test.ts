import { expect, it } from 'vitest';
import { BrowserInputSchema } from './browser';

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
