/**
 * jsdom reports every element as zero-height, and the layer tree is virtualized
 * — it asks its scroll element for `offsetHeight` to decide which rows exist.
 * Left at zero, a DOM test would render an empty window and every assertion
 * about a row would fail for a reason that has nothing to do with the test.
 *
 * So elements claim a viewport tall enough that a test-sized tree fits inside
 * it whole. Virtualization is then present but inert: every row is in the
 * window, and a test asserts against the same DOM it asserted against before.
 * That is deliberate — these tests are about what a row DOES, and making each
 * of them scroll first would test the virtualizer instead.
 *
 * A test that wants to observe windowing itself should override the tree's own
 * `offsetHeight` locally rather than lower this.
 *
 * Only `offsetHeight`. `offsetWidth` is left at jsdom's zero because two
 * popovers size themselves from their anchor's width, and a nominal value
 * there would be a made-up number those tests could read as real.
 */
const TEST_VIEWPORT_HEIGHT_PX = 50_000;

Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
  configurable: true,
  get(): number {
    return TEST_VIEWPORT_HEIGHT_PX;
  },
});

// jsdom has no scrolling implementation. Real browser tests cover movement;
// DOM tests still mount controls that reveal active tabs and palette rows.
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
  configurable: true,
  value: () => undefined,
});
