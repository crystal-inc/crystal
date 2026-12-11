import { expect, it } from 'vitest';
import {
  BROWSER_TOOL,
  BrowserExecutionSchema,
  BrowserInputSchema,
  BrowserWorkspaceInputSchema,
} from '../src/browser';

it('opens an address without a view', () => {
  const open = { action: 'open', url: 'http://localhost:5173/' };
  expect(BrowserInputSchema.parse(open)).toEqual(open);
  for (const input of [
    { ...open, viewId: 'view-1' },
    { ...open, placement: 'right' },
    { action: 'open' },
  ])
    expect(BrowserInputSchema.safeParse(input).success).toBe(false);
});

it('places a page or one element from an address', () => {
  const url = { action: 'place_on_canvas', url: 'https://example.com/' };
  const selector = { ...url, element: { selector: 'section#pricing' } };
  for (const input of [url, selector, { ...selector, pageId: 'page-1' }])
    expect(BrowserInputSchema.parse(input)).toEqual(input);
  for (const input of [
    { action: 'place_on_canvas' },
    { action: 'place_on_canvas', viewId: 'view-1' },
    { ...url, element: { point: { x: 1, y: 1 } } },
    { ...url, element: { selector: '' } },
    { ...url, element: { selector: 'a'.repeat(1025) } },
    { ...url, scope: 'page' },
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
