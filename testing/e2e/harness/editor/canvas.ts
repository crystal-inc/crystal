import { browser } from '@wdio/globals';

import type { ExecutionContext } from '../../config/executionProfile.ts';
import {
  elementBounds,
  findAllByAccessibleName,
  findAllElements,
  findUniqueByAccessibleName,
  isRetryableElementLookupError,
  readAccessibleName,
  waitForUniqueByAccessibleName,
} from '../core/accessibility/element.ts';
import {
  findCanvasRoot as findCoreCanvasRoot,
  waitForCanvasRoot,
} from '../core/accessibility/canvasRoot.ts';
import { readSerializedValue } from '../core/accessibility/serializedValue.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../core/wait.ts';
import {
  getActiveHeldDragBounds,
  type PointerInput,
  type Rect,
} from '../core/input/input.ts';
import type { E2ETarget } from '../core/runtime/target.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import { accessibilityAdapterKey } from '../core/runtime/adapters.ts';
import { requireNativeRuntimeCommand } from '../../services/nativeRuntime/runtimeCommands.ts';
import {
  createPointerTarget,
  type PointerTargetActions,
} from './pointerTarget.ts';
import { createCanvasViewport, type CanvasViewport } from './viewport.ts';
import {
  channelDistance,
  formatPixel,
  readCanvasPixel,
  readDominantCanvasPixel,
  type CanvasPixel,
  type CanvasSamplePoint,
} from './visual/canvasPixels.ts';
import { cropPngToRect } from './visual/cropPng.ts';
import { matchCanvasVisual } from './visual/matchCanvasVisual.ts';
import { captureCanvasEvidence } from './visual/captureCanvasEvidence.ts';

const CANVAS_VISIBLE_RECT_NAME = 'E2E canvas visible rect';
const CENTER_SAMPLE_POINT = Object.freeze({ x: 0.5, y: 0.5 });
/**
 * Screen px below which a held creation's reported box is treated as the
 * not-yet-projected threshold box rather than real geometry — see
 * {@link effectiveHeldCreationBounds}. Small enough that any deliberate drag
 * clears it immediately, and it bounds the origin drift too.
 */
const HELD_CREATION_MIRROR_MAX_EDGE = 4;

/**
 * How far a sampled colour may sit from the expected one and still BE it.
 *
 * Six is the value this suite converged on independently in three spec files,
 * each documenting it identically — "per-channel slack absorbing the renderer's
 * own rounding, nothing more". It is deliberately the STRICT end of the range
 * in use (5 … 12): a default must never quietly loosen a caller's standard, so
 * a caller sampling across an antialiased edge, which wants 12, says so.
 */
const DEFAULT_PIXEL_TOLERANCE = 6;

function samplePoint(value: CanvasSamplePoint | undefined): CanvasSamplePoint {
  const point = value ?? CENTER_SAMPLE_POINT;
  if (
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y) ||
    point.x < 0 ||
    point.x > 1 ||
    point.y < 0 ||
    point.y > 1
  ) {
    throw new Error('Canvas sample point must be inside the 0..1 range');
  }
  return point;
}

/**
 * A rectangle a colour can be read out of.
 *
 * Both sampling paths divide by the rect — the screenshot crop and the native
 * renderer's `origin + size * at` — so a degenerate one is not a near miss, it
 * is a read with no place to read from. Caught here, where the caller's own
 * arithmetic is still recognizable, rather than as a crop error two layers down.
 */
function assertSampleableRect(rect: Rect): void {
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    throw new Error(
      `Canvas sample rect must be finite with a positive size, got ${JSON.stringify(rect)}`,
    );
  }
}

async function sampleNativeRendererPixel(
  rootBounds: Rect,
  sampleBounds: Rect,
  at?: CanvasSamplePoint,
): Promise<CanvasPixel> {
  const point = samplePoint(at);
  const dpr = await browser.execute(() => window.devicePixelRatio || 1);
  if (typeof dpr !== 'number' || !Number.isFinite(dpr) || dpr <= 0) {
    throw new Error('Native renderer pixel read requires a positive DPR');
  }
  const x = Math.round(
    (sampleBounds.x - rootBounds.x + sampleBounds.width * point.x) * dpr,
  );
  const y = Math.round(
    (sampleBounds.y - rootBounds.y + sampleBounds.height * point.y) * dpr,
  );
  requireNativeRuntimeCommand(browser, 'crystalSampleRendererPixel');
  return await browser.crystalSampleRendererPixel(x, y);
}

/**
 * Where to sample a node that is being CREATED under a held pointer.
 *
 * While the drag is held the node's live geometry travels through presence, not
 * the document, so the accessibility mirror can still describe the node at the
 * threshold box it was authored at — a few pixels. Sampling that box reads a
 * sliver instead of the shape the user is dragging out, so when the reported
 * box is still that small AND still sitting at the pointer's origin, the
 * pointer's own rect is used instead.
 *
 * THE COST, stated plainly: a real regression that left an authored node pinned
 * at threshold size looks exactly like the condition this substitutes for, so
 * this path would sample the drag rect and find the right pixels anyway. Pixel
 * assertions taken through a held creation cannot catch that; a spec that wants
 * to is asserting the node's BOUNDS, not its colour.
 */
function effectiveHeldCreationBounds(authored: Rect, held: Rect | null): Rect {
  if (held === null) return authored;
  const startsAtHeldOrigin =
    Math.abs(authored.x - held.x) <= HELD_CREATION_MIRROR_MAX_EDGE &&
    Math.abs(authored.y - held.y) <= HELD_CREATION_MIRROR_MAX_EDGE;
  const remainsAtThresholdSize =
    authored.width <= HELD_CREATION_MIRROR_MAX_EDGE &&
    authored.height <= HELD_CREATION_MIRROR_MAX_EDGE;
  return startsAtHeldOrigin && remainsAtThresholdSize ? held : authored;
}

export function parseCanvasVisibleRect(serialized: string): Rect {
  const parsed: unknown = JSON.parse(serialized);
  if (parsed === null || typeof parsed !== 'object') {
    throw new Error('E2E canvas visible rect must be an object');
  }
  const candidate = parsed as Readonly<Record<string, unknown>>;
  const { x, y, width, height } = candidate;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    x < 0 ||
    y < 0 ||
    width <= 0 ||
    height <= 0
  ) {
    throw new Error(
      'E2E canvas visible rect must be a positive finite rectangle',
    );
  }
  return Object.freeze({ x, y, width, height });
}

async function resolveCanvasVisibleBounds(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<Rect> {
  const surface = await elementBounds(
    await resolveCanvasRoot(target, automationProfile),
  );
  const reported = await readSerializedValue(
    await waitForUniqueByAccessibleName(
      target,
      automationProfile,
      CANVAS_VISIBLE_RECT_NAME,
    ),
    parseCanvasVisibleRect,
  );
  return Object.freeze({
    x: surface.x + reported.x,
    y: surface.y + reported.y,
    width: reported.width,
    height: reported.height,
  });
}

/**
 * One immediate Canvas lookup for callers that already own an observable wait.
 */
export async function findCanvasRoot(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<WebdriverIO.Element> {
  return findCoreCanvasRoot(target, automationProfile);
}

/**
 * Resolve the Canvas as a stable action prerequisite, tolerating a transient
 * empty accessibility snapshot after an editor transition.
 */
export async function resolveCanvasRoot(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<WebdriverIO.Element> {
  return waitForCanvasRoot(target, automationProfile);
}

/**
 * Resolve the single contextual control with accessible `name` inside the
 * canvas root.
 */
export async function resolveCanvasNamed(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<WebdriverIO.Element> {
  const root = await resolveCanvasRoot(target, automationProfile);
  return findUniqueByAccessibleName(target, automationProfile, name, root);
}

/**
 * The scene node with this accessible name, waiting for the mirror to publish it.
 *
 * The mirror is rebuilt from the document, so a query issued while an edit is
 * still propagating can see the tree without the node in it. That is not the
 * node being absent — it is the observation being early — so this waits the way
 * every other harness observation does instead of failing on the first miss.
 * A name that never appears still fails, with the count it kept seeing.
 */
export async function resolveCanvasNode(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<WebdriverIO.Element> {
  const result = await waitUntilValue(
    async () =>
      observedValue(await queryCanvasNode(target, automationProfile, name)),
    (observed) => observed.kind === 'found',
    { description: `canvas node named ${JSON.stringify(name)}` },
  );
  if (result.kind !== 'found') {
    throw new Error(`Expected one accessible name ${JSON.stringify(name)}`);
  }
  return result.element;
}

/**
 * EVERY scene node answering to this accessible name, as the mirror publishes
 * them right now.
 *
 * A name is deliberately NOT assumed unique here. Duplication gives a copy its
 * source's name, so "how many carry this name" is a real question about the
 * document — {@link waitForCanvasNodeCount} asks it — and the uniqueness rule
 * belongs to the single-node lookup above it, not to the query.
 */
async function queryCanvasNodes(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<readonly WebdriverIO.Element[]> {
  const adapter = accessibilityAdapterKey(target, automationProfile);
  if (adapter !== 'web-aria') {
    return findAllByAccessibleName(
      target,
      automationProfile,
      name,
      await resolveCanvasRoot(target, automationProfile),
    );
  }

  // WebKit can return a fresh element reference for the same ARIA root and then
  // inconsistently resolve its descendant query as empty. One document-scoped
  // CSS query expresses the same Canvas → scene-tree relationship atomically.
  const treeItems = await findAllElements<WebdriverIO.Element>(
    browser,
    '[role="main"][aria-label="Canvas"] [role="treeitem"]',
  );
  const names = await Promise.all(
    treeItems.map((element) =>
      readAccessibleName(target, automationProfile, element),
    ),
  );
  return treeItems.filter((_, index) => names[index] === name);
}

/**
 * Wait until exactly `expected` scene nodes answer to `name`.
 *
 * The count is an OBSERVATION, not a command: it says nothing about how the
 * document reached that shape, which is what lets a spec assert "one gesture
 * produced a second copy, and one Undo took it away" without the harness ever
 * learning the word duplicate.
 *
 * It polls for the same reason every other harness observation does — the
 * mirror is rebuilt from the document a frame after the write lands, so asking
 * once is asking early.
 */
export async function waitForCanvasNodeCount(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  expected: number,
): Promise<void> {
  if (!Number.isInteger(expected) || expected < 0) {
    throw new Error('Canvas node count must be a non-negative integer');
  }
  await waitUntilValue(
    async () => {
      try {
        return observedValue(
          (await queryCanvasNodes(target, automationProfile, name)).length,
        );
      } catch (error: unknown) {
        // A reference can go stale between the tree query and its name read
        // while the mirror is being rebuilt — that is the wait working.
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    (count) => count === expected,
    { description: `${expected} canvas nodes named ${JSON.stringify(name)}` },
  );
}

async function queryCanvasNode(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<
  | { readonly kind: 'found'; readonly element: WebdriverIO.Element }
  | { readonly kind: 'missing' }
> {
  const matches = await queryCanvasNodes(target, automationProfile, name);

  // AMBIGUOUS is fatal and NOT-YET is not. Two nodes answering to one name is a
  // scene the test cannot mean, and no amount of waiting resolves it; zero is
  // the ordinary case of asking while the mirror is still catching up.
  if (matches.length > 1) {
    throw new Error(
      `Expected one accessible name ${JSON.stringify(name)}, found ${matches.length}`,
    );
  }
  const match = matches[0];
  if (match === undefined) {
    return { kind: 'missing' } as const;
  }
  return { kind: 'found', element: match } as const;
}

export interface CanvasHarness extends CanvasViewport, PointerTargetActions {
  /**
   * Wait until exactly `expected` scene nodes carry this accessible name.
   *
   * The one observation that survives a name being shared. Every other node
   * lookup here insists a name identifies ONE node, which is right for reaching
   * a node and useless for the question "is there a second one now" — a copy
   * keeps its source's name, so counting is the only way to ask it.
   */
  waitForNodeCount(name: string, expected: number): Promise<void>;
  matchVisual(tag: string): Promise<void>;
  /** Save non-baseline visual evidence under this execution's artifact root. */
  captureEvidence(tag: string): Promise<void>;
  capturePng(): Promise<Buffer>;
  /** Capture one fixed screen-space rectangle across live and committed frames. */
  captureRectPng(screenRect: Rect): Promise<Buffer>;
  captureNodePng(name: string, padding?: number): Promise<Buffer>;
  /**
   * The colour the renderer actually produced inside the named canvas node —
   * `captureNodePng` sampled at one point. Unlike every other observation the
   * harness offers, this one fails when the model is right and the pixels are
   * missing.
   */
  nodePixel(
    name: string,
    options?: { at?: CanvasSamplePoint; padding?: number },
  ): Promise<CanvasPixel>;
  /**
   * The colour the renderer settles on inside the named node — `nodePixel`
   * sampled until it agrees, then returned.
   *
   * A panel readout and a painted frame are not the same event. Every other
   * observation in the harness reads the MODEL, so it is true the moment the
   * document changes; the canvas is repainted a frame or two later. Sampling
   * once, straight after the panel settles, therefore catches the compositor
   * mid-transition — measured, a fill crossing from `(92, 133, 255)` to
   * `(255, 51, 255)` was read at `(235, 72, 247)`, about 88% of the way there.
   * That is not a wrong colour, it is an early one, and the difference is a
   * wait.
   *
   * The wait sits ABOVE the per-profile split inside `nodePixel` — a screenshot
   * on web, a native renderer sample on `macos-embedded` — so both profiles
   * settle by the same rule.
   *
   * `tolerance` is the per-channel slack (see the module's default). A colour
   * that is genuinely wrong still fails as a wrong colour: the timeout names
   * the node, what was expected, and the last pixel actually observed.
   */
  waitForNodePixel(
    name: string,
    expected: CanvasPixel,
    options?: {
      at?: CanvasSamplePoint;
      padding?: number;
      tolerance?: number;
    },
  ): Promise<CanvasPixel>;
  /**
   * The rendered background colour of the visible canvas.
   *
   * HOW IT ARRIVES AT THAT COLOUR DIFFERS BY PROFILE, and a caller has to know
   * which it is getting. Where the harness reads a SCREENSHOT it takes the
   * DOMINANT colour of the visible rect and ignores `at` — the canvas paints a
   * dot grid, so a single-pixel read is one dot away from the wrong answer.
   * Where it samples the native renderer directly it reads the one point `at`
   * names (centre by default), because that path has no screenshot to take a
   * majority over.
   *
   * The two agree for the thing this is FOR — an empty stretch of canvas, whose
   * dominant colour is its background — and stop agreeing the moment a caller
   * points it at content. For a colour at a specific place, use `nodePixel`,
   * which honours `at` on every profile.
   */
  canvasPixel(at?: CanvasSamplePoint): Promise<CanvasPixel>;
  /**
   * The colour the renderer produced inside one SCREEN-SPACE rectangle.
   *
   * `nodePixel`'s sibling for a place that has no node to name. The accessibility
   * mirror describes the DOCUMENT, so anything a gesture is currently only
   * PREVIEWING — an Option-drag's copy, which lives as a `LocalScene` ghost until
   * the pointer lifts — has no entry to look up and cannot be sampled by name.
   * A copy also inherits its source's name, so even once it commits the name
   * identifies two nodes and every by-name lookup is ambiguous.
   *
   * The caller therefore says WHERE, in the same screen coordinates the pointer
   * gestures use, and the profile split is `nodePixel`'s exactly: a screenshot
   * crop on web, a native renderer sample on `macos-embedded`. `at` is honoured
   * on both.
   */
  rectPixel(screenRect: Rect, at?: CanvasSamplePoint): Promise<CanvasPixel>;
  /**
   * The colour the renderer SETTLES on inside one screen-space rectangle —
   * {@link rectPixel} sampled until it agrees, then returned.
   *
   * The same wait, and for the same reason, as `waitForNodePixel`: a model that
   * has changed and a frame that has been painted are two events, and sampling
   * once catches the compositor mid-transition. It matters more here, not less,
   * because a preview's every frame is mid-gesture by definition.
   */
  waitForRectPixel(
    screenRect: Rect,
    expected: CanvasPixel,
    options?: { at?: CanvasSamplePoint; tolerance?: number },
  ): Promise<CanvasPixel>;
}

export function createEditorCanvas(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
  execution: ExecutionContext,
): CanvasHarness {
  const viewport = createCanvasViewport(
    () => resolveCanvasRoot(target, automationProfile),
    () => resolveCanvasVisibleBounds(target, automationProfile),
  );
  /**
   * The Canvas and the node inside it, resolved ONE AT A TIME.
   *
   * WebKit's WebDriver crosses concurrent element lookups: asking for the
   * Canvas root and for a scene node in the same tick can hand back the node's
   * reference for BOTH. Measured on the embedded macOS profile with a single
   * rectangle on the canvas, the "root" answered to `aria-label="Rectangle"`
   * and reported the rectangle's own box, so every pixel sample was taken
   * relative to the node instead of the Canvas — which put the sample back at
   * the canvas origin and read the empty background there. The same file
   * already documents WebKit returning a fresh root reference whose descendant
   * query then resolves empty; this is that defect's other face.
   *
   * Sequential is also what the protocol asks for, so this is CONFORMANCE
   * rather than a workaround: a WebDriver session owns a request queue and, in
   * the words of the specification's own note, "in a session that is only a
   * HTTP session only one command can run at a time" (W3C WebDriver §8, §15.6).
   * WebKit's remote end has an open bug admitting it does not enforce that
   * queue — https://bugs.webkit.org/show_bug.cgi?id=323444 — whose sibling
   * 323447 describes pending callbacks being "silently replaced on the
   * HashMap", which is exactly how one request comes back wearing another's
   * answer. WebdriverIO neither serializes nor warns, so the client is the only
   * place the rule can be kept.
   *
   * Two sequential round-trips cost a few milliseconds per sample and are the
   * only thing that makes the pair trustworthy, so the wait is not conditional
   * on the profile: one ordering rule beats two that have to be kept in step.
   */
  const resolveNodeCaptureBounds = async (
    name: string,
    padding = 0,
  ): Promise<
    Readonly<{ root: WebdriverIO.Element; rootBounds: Rect; nodeBounds: Rect }>
  > => {
    const root = await resolveCanvasRoot(target, automationProfile);
    const node = await resolveCanvasNode(target, automationProfile, name);
    const rootBounds = await elementBounds(root);
    const authoredNodeBounds = await elementBounds(node);
    const heldDragBounds = getActiveHeldDragBounds(input);
    const effectiveBounds = effectiveHeldCreationBounds(
      authoredNodeBounds,
      heldDragBounds,
    );
    return Object.freeze({
      root,
      rootBounds,
      nodeBounds: Object.freeze({
        x: effectiveBounds.x - padding,
        y: effectiveBounds.y - padding,
        width: effectiveBounds.width + padding * 2,
        height: effectiveBounds.height + padding * 2,
      }),
    });
  };
  return Object.freeze({
    ...viewport,
    ...createPointerTarget(viewport.bounds, input),
    waitForNodeCount: (name: string, expected: number) =>
      waitForCanvasNodeCount(target, automationProfile, name, expected),
    async matchVisual(tag: string): Promise<void> {
      await matchCanvasVisual(
        target,
        automationProfile,
        execution,
        await resolveCanvasRoot(target, automationProfile),
        tag,
      );
    },
    async captureEvidence(tag: string): Promise<void> {
      await captureCanvasEvidence(
        execution,
        await resolveCanvasRoot(target, automationProfile),
        tag,
      );
    },
    async capturePng(): Promise<Buffer> {
      return Buffer.from(
        await browser.takeElementScreenshot(
          (await resolveCanvasRoot(target, automationProfile)).elementId,
        ),
        'base64',
      );
    },
    async captureRectPng(screenRect: Rect): Promise<Buffer> {
      const root = await resolveCanvasRoot(target, automationProfile);
      const [rootBounds, screenshot] = await Promise.all([
        elementBounds(root),
        browser.takeElementScreenshot(root.elementId),
      ]);
      return cropPngToRect(
        Buffer.from(screenshot, 'base64'),
        rootBounds,
        screenRect,
      );
    },
    async captureNodePng(name: string, padding = 0): Promise<Buffer> {
      const { root, rootBounds, nodeBounds } =
        await resolveNodeCaptureBounds(name);
      const screenshot = await browser.takeElementScreenshot(root.elementId);
      return cropPngToRect(
        Buffer.from(screenshot, 'base64'),
        rootBounds,
        nodeBounds,
        padding,
      );
    },
    async nodePixel(
      name: string,
      options: { at?: CanvasSamplePoint; padding?: number } = {},
    ): Promise<CanvasPixel> {
      if (automationProfile.id === 'macos-embedded') {
        const { rootBounds, nodeBounds } = await resolveNodeCaptureBounds(
          name,
          options.padding,
        );
        return await sampleNativeRendererPixel(
          rootBounds,
          nodeBounds,
          options.at,
        );
      }
      return readCanvasPixel(
        await this.captureNodePng(name, options.padding),
        options.at,
      );
    },
    async waitForNodePixel(
      name: string,
      expected: CanvasPixel,
      options: {
        at?: CanvasSamplePoint;
        padding?: number;
        tolerance?: number;
      } = {},
    ): Promise<CanvasPixel> {
      const tolerance = options.tolerance ?? DEFAULT_PIXEL_TOLERANCE;
      if (!Number.isFinite(tolerance) || tolerance < 0) {
        throw new Error(
          'Canvas pixel tolerance must be finite and non-negative',
        );
      }
      const sample = { at: options.at, padding: options.padding };
      return waitUntilValue(
        async () => {
          try {
            return observedValue(await this.nodePixel(name, sample));
          } catch (error: unknown) {
            // The mirror can hand back a node reference that goes stale while
            // the scene is repainting; that is the wait working, not a failure.
            if (isRetryableElementLookupError(error)) {
              return retryableObservation(error);
            }
            throw error;
          }
        },
        (pixel) => channelDistance(pixel, expected) <= tolerance,
        {
          description: `node ${JSON.stringify(name)} to render ${formatPixel(expected)} within ${tolerance} per channel`,
        },
      );
    },
    async canvasPixel(at?: CanvasSamplePoint): Promise<CanvasPixel> {
      // Read from the VISIBLE canvas rect, not the full-window canvas element.
      // Floating editor surfaces can cover any requested point, so the modal
      // rendered colour provides the stable bare-canvas reference.
      const root = await resolveCanvasRoot(target, automationProfile);
      if (automationProfile.id === 'macos-embedded') {
        const [rootBounds, visible] = await Promise.all([
          elementBounds(root),
          viewport.bounds(),
        ]);
        return await sampleNativeRendererPixel(rootBounds, visible, at);
      }
      const [rootBounds, visible, screenshot] = await Promise.all([
        elementBounds(root),
        viewport.bounds(),
        browser.takeElementScreenshot(root.elementId),
      ]);
      return readDominantCanvasPixel(
        cropPngToRect(Buffer.from(screenshot, 'base64'), rootBounds, visible),
      );
    },
    async rectPixel(
      screenRect: Rect,
      at?: CanvasSamplePoint,
    ): Promise<CanvasPixel> {
      assertSampleableRect(screenRect);
      if (automationProfile.id === 'macos-embedded') {
        const rootBounds = await elementBounds(
          await resolveCanvasRoot(target, automationProfile),
        );
        return await sampleNativeRendererPixel(rootBounds, screenRect, at);
      }
      return readCanvasPixel(await this.captureRectPng(screenRect), at);
    },
    async waitForRectPixel(
      screenRect: Rect,
      expected: CanvasPixel,
      options: { at?: CanvasSamplePoint; tolerance?: number } = {},
    ): Promise<CanvasPixel> {
      const tolerance = options.tolerance ?? DEFAULT_PIXEL_TOLERANCE;
      if (!Number.isFinite(tolerance) || tolerance < 0) {
        throw new Error(
          'Canvas pixel tolerance must be finite and non-negative',
        );
      }
      return waitUntilValue(
        async () => observedValue(await this.rectPixel(screenRect, options.at)),
        (pixel) => channelDistance(pixel, expected) <= tolerance,
        {
          description: `screen rect ${JSON.stringify(screenRect)} to render ${formatPixel(expected)} within ${tolerance} per channel`,
        },
      );
    },
  });
}
