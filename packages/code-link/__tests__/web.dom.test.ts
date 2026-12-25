// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureFrameInPage } from '../src/web';

afterEach(() => vi.restoreAllMocks());

/** What a page shows of a box of this size with these corners. */
async function radiusOf(corners: string[], w: number, h: number) {
  const [tl, tr = tl, br = tl, bl = tr] = corners;
  document.body.innerHTML = '';
  Object.assign(document, { getAnimations: () => [] });
  vi.spyOn(document.body, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, w, h),
  );
  vi.spyOn(globalThis, 'getComputedStyle').mockReturnValue({
    display: 'block',
    visibility: 'visible',
    backgroundColor: 'rgb(1, 2, 3)',
    opacity: '1',
    borderTopWidth: '0px',
    borderTopLeftRadius: tl,
    borderTopRightRadius: tr,
    borderBottomRightRadius: br,
    borderBottomLeftRadius: bl,
  } as CSSStyleDeclaration);
  const { nodes } = await captureFrameInPage({ still: 1, attempts: 3 });
  return nodes[0]!.paint.radius;
}

describe('the corners of a box, as they are drawn', () => {
  it.each([
    ['one size', ['12px'], 200, 100, 12],
    ['none', ['0px'], 200, 100, undefined],
    ['a share of a square', ['50%'], 120, 120, 60],
    [
      'a share of a longer box',
      ['50%'],
      200,
      100,
      '100/50 100/50 100/50 100/50',
    ],
    [
      'two of four corners',
      ['12px', '12px', '0px', '0px'],
      200,
      100,
      '12 12 0 0',
    ],
    ['more than fits', ['999px'], 200, 40, 20],
    [
      'two that overlap',
      ['30px', '10px', '10px', '30px'],
      200,
      30,
      '15 5 5 15',
    ],
    [
      'one computed by the page',
      ['calc(50% - 2px)'],
      40,
      40,
      expect.any(String),
    ],
  ])('%s', async (_, corners, w, h, expected) => {
    expect(await radiusOf(corners as string[], w, h)).toEqual(expected);
  });
});

describe('what a page states about its boxes', () => {
  const read = async (html: string) => {
    document.body.innerHTML = html;
    Object.assign(document, { getAnimations: () => [] });
    const { nodes } = await captureFrameInPage({ still: 1, attempts: 3 });
    return nodes.at(-1)!;
  };

  it('is the sizes it gives them, not the ones that come of the content', async () => {
    const given: Record<string, string> = {
      height: '16px',
      width: 'auto',
      'min-width': 'auto',
      'max-width': 'none',
      'padding-top': '24px',
      'padding-left': '0px',
      'margin-left': 'auto',
      'row-gap': 'normal',
      'column-gap': '8px',
      left: '50%',
    };
    Object.assign(Element.prototype, {
      computedStyleMap: () => ({ get: (prop: string) => given[prop] }),
    });
    try {
      expect((await read('<div></div>')).stated).toEqual({
        'css.height': '16px',
        'css.padding-top': '24px',
        'css.column-gap': '8px',
        'css.left': '50%',
      });
    } finally {
      delete (Element.prototype as { computedStyleMap?: unknown })
        .computedStyleMap;
    }
  });

  it('is its paddings where the engine says no more', async () => {
    expect(
      (await read('<div style="padding: 12px; height: 40px"></div>')).stated,
    ).toMatchObject({ 'css.padding-top': '12px', 'css.padding-left': '12px' });
  });

  it('is the names other things know them by', async () => {
    const node = await read(
      '<a class="btn primary" id="buy" href="/buy/studio" data-plan="Studio" aria-label="Buy Studio" title="x">Studio</a>',
    );
    expect(node.stated).toEqual({
      '@id': 'buy',
      '@href': '/buy/studio',
      '@data-plan': 'Studio',
      '@aria-label': 'Buy Studio',
    });
    expect(node.classes).toEqual(['btn', 'primary']);
  });
});
