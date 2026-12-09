import { expect, it } from 'vitest';
import {
  BROWSER_TOOL,
  BrowserExecutionSchema,
  BrowserInputSchema,
  BrowserWorkspaceInputSchema,
} from '../src/browser';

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
  for (const placement of ['new-space', 'left', 'right', 'right-bottom']) {
    expect(BrowserInputSchema.parse({ ...open, placement })).toEqual({
      ...open,
      placement,
    });
  }
  expect(
    BrowserInputSchema.safeParse({ ...open, placement: 'right-top' }).success,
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

it('places a page or one element from exactly one of a tab or an address', () => {
  const tab = { action: 'place_on_canvas', viewId: 'view-1' };
  const url = { action: 'place_on_canvas', url: 'https://example.com/' };
  const selector = { ...url, element: { selector: 'section#pricing' } };
  const point = { ...tab, element: { point: { x: 120, y: 340 } } };
  for (const input of [
    tab,
    url,
    selector,
    point,
    { ...tab, element: { selector: 'footer' } },
  ])
    expect(BrowserInputSchema.parse(input)).toEqual(input);
  for (const input of [
    { ...tab, url: url.url },
    { action: 'place_on_canvas' },
    { ...url, element: { point: { x: 1, y: 1 } } },
    { ...tab, element: { selector: '' } },
    { ...tab, element: { selector: 'a'.repeat(1025) } },
    { ...tab, element: { point: { x: -1, y: 0 } } },
    { ...tab, element: { selector: 'a', point: { x: 0, y: 0 } } },
    { ...tab, scope: 'page' },
    { ...tab, placement: 'right' },
  ])
    expect(BrowserInputSchema.safeParse(input).success).toBe(false);
  expect(BrowserWorkspaceInputSchema.parse(url)).toEqual(url);
});

it('returns a placement strictly, with at least one root and no image', () => {
  const placed = {
    url: 'https://example.com/',
    name: 'Example',
    pageId: 'page-1',
    rootIds: ['root-1'],
  };
  expect(BrowserExecutionSchema.parse({ result: { placed } })).toEqual({
    result: { placed },
  });
  for (const result of [
    { placed: { ...placed, rootIds: [] } },
    { placed: { ...placed, extra: true } },
    { placed, viewId: 'view-1' },
  ])
    expect(BrowserExecutionSchema.safeParse({ result }).success).toBe(false);
});

it('describes place_on_canvas in the agent tool schema', () => {
  expect(JSON.stringify(BROWSER_TOOL.inputJsonSchema)).toContain(
    'place_on_canvas',
  );
  expect(BROWSER_TOOL.description).toContain('place_on_canvas');
});
