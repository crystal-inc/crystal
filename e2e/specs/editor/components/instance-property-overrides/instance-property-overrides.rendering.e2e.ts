import type { Harness } from '../../../../harness/index.ts';
import {
  channelDistance,
  formatPixel,
  type CanvasPixel,
} from '../../../../harness/editor/visual/canvasPixels.ts';
import {
  OVERRIDE_COLLECTIONS,
  runInstancePropertyOverrideCase,
  selectInstance,
  selectMain,
  setEffects,
  setFillItem,
} from './_instancePropertyOverridesTestKit.ts';

/**
 * Canvas-truth contracts.
 *
 * Every other case in this suite reads the inspector, which describes the
 * MODEL. A renderer regression can leave the model, the accessibility mirror,
 * the selection outline and every inspector field perfectly correct while the
 * node's pixels are missing entirely — and the whole suite still passes. These
 * cases are the ones that look at the canvas itself.
 *
 * They compare rendered nodes against EACH OTHER rather than against fixed
 * colours: an inheriting instance must look like its main component, an
 * overridden one must not, and a repainted node must differ from what it was.
 * Relational assertions survive antialiasing, colour management and device
 * pixel ratios, none of which are the contract under test.
 */

const MAIN = 'Default';

/** Two nodes render the same colour (antialiasing tolerance only). */
function expectSameColour(
  actual: CanvasPixel,
  expected: CanvasPixel,
  because: string,
): void {
  if (channelDistance(actual, expected) > 8) {
    throw new Error(
      `${because}: rendered ${formatPixel(actual)}, expected ${formatPixel(expected)}`,
    );
  }
}

/** Two nodes render visibly different colours. */
function expectDifferentColour(
  actual: CanvasPixel,
  other: CanvasPixel,
  because: string,
): void {
  if (channelDistance(actual, other) <= 24) {
    throw new Error(
      `${because}: both rendered ${formatPixel(actual)} and ${formatPixel(other)}`,
    );
  }
}

/**
 * A node is actually drawn — its pixels differ from the bare canvas.
 *
 * Deliberately NOT an alpha check. The canvas is opaque, so empty canvas reads
 * back as a fully opaque light grey: an alpha assertion passes just as happily
 * on a node that vanished completely, which is precisely the regression this
 * case exists to catch. The bare canvas has to be sampled and compared against.
 */
function expectPainted(pixel: CanvasPixel, emptyCanvas: CanvasPixel, name: string): void {
  if (channelDistance(pixel, emptyCanvas) <= 24) {
    throw new Error(
      `${name} rendered nothing: got ${formatPixel(pixel)}, which is the bare canvas ${formatPixel(emptyCanvas)}`,
    );
  }
}

function pixelOf(harness: Harness, name: string): Promise<CanvasPixel> {
  return harness.editor.canvas.nodePixel(name);
}

/**
 * Just outside a node's box, where a drop shadow with a positive offset falls.
 * Captured with padding so the region extends past the box, then sampled near
 * its far corner. Sampling the node's centre could never observe a shadow
 * change, because an opaque fill covers it.
 */
const SHADOW_FALL = { padding: 16, at: { x: 0.97, y: 0.97 } };

/**
 * Empty canvas, sampled from the top-left of the viewport — ahead of every
 * fixture node, which start further down and to the right. A wrong reference
 * here cannot make a case pass silently: every assertion that uses it compares
 * a painted node AGAINST it, so a reference that is not bare fails loudly.
 */
const BARE_CANVAS = { x: 0.01, y: 0.01 };

function bareCanvas(harness: Harness): Promise<CanvasPixel> {
  return harness.editor.canvas.canvasPixel(BARE_CANVAS);
}

describe('editor component instance property overrides — rendering', () => {
  it('CMP-OVR-R01 — an inheriting instance renders what the main component renders', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      const empty = await bareCanvas(harness);
      const main = await pixelOf(harness, MAIN);
      const instance = await pixelOf(harness, 'Instance A');
      expectPainted(main, empty, MAIN);
      expectPainted(instance, empty, 'Instance A');
      expectSameColour(
        instance,
        main,
        'an instance with no override renders its main component',
      );

      await selectInstance(harness, 'Instance A');
      await setFillItem(harness, 1, { color: '#0000ff' });

      const overridden = await pixelOf(harness, 'Instance A');
      const mainAfter = await pixelOf(harness, MAIN);
      expectPainted(overridden, empty, 'Instance A');
      expectDifferentColour(
        overridden,
        mainAfter,
        'an overridden instance stops rendering the main appearance',
      );
      expectSameColour(mainAfter, main, 'editing an instance never repaints the main component');
    });
  });

  it('CMP-OVR-R02 — the main component repaints when its own appearance changes', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      const empty = await bareCanvas(harness);
      const before = await pixelOf(harness, MAIN);
      expectPainted(before, empty, MAIN);

      await selectMain(harness);
      await setFillItem(harness, 1, { color: '#00ff00' });

      const after = await pixelOf(harness, MAIN);
      expectPainted(after, empty, MAIN);
      expectDifferentColour(
        after,
        before,
        'the main component shows its own new fill',
      );
      // The inheriting instances must land on the SAME new appearance — the
      // failure this guards against is one of the two repainting and not the
      // other, which reads as "instances update but the component does not".
      expectSameColour(
        await pixelOf(harness, 'Instance A'),
        after,
        'an inheriting instance repaints together with its main component',
      );
    });
  });

  it('CMP-OVR-R03 — an instance keeps rendering under a background-blur override', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      const empty = await bareCanvas(harness);
      const inherited = await pixelOf(harness, 'Instance A');
      expectPainted(inherited, empty, 'Instance A');

      await selectInstance(harness, 'Instance A');
      // customEffectsA is the collection that carries a Background Blur. Its
      // body is what a backdrop filter must draw OVER the frosted region; a
      // renderer that treats the effect as a separate screen-space pass loses
      // that body and leaves a transparent hole where the instance was.
      await setEffects(harness, OVERRIDE_COLLECTIONS.customEffectsA);

      const frosted = await pixelOf(harness, 'Instance A');
      expectPainted(frosted, empty, 'Instance A');
      // Compared against the SAME node before the override, not against a
      // sibling: only Instance A and the main component are guaranteed to sit
      // inside the fixture's visible viewport, so a sibling is not a sound
      // reference. An effects override changes effects — the body it renders
      // must survive untouched.
      expectSameColour(
        frosted,
        inherited,
        'an effects override leaves the instance body rendering unchanged',
      );
    });
  });

  it('CMP-OVR-R05 — a main-component effect change reaches the canvas', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      const before = await harness.editor.canvas.nodePixel(MAIN, SHADOW_FALL);

      await selectMain(harness);
      // mainEffectsC widens the drop shadow and pushes it further down-right
      // (offset 3/6, radius 10, spread 3) than the fixture's baseline, so the
      // area just outside the box must visibly darken. This is the observation
      // that a body kept out of the ordinary tile invalidation cannot satisfy:
      // its rendering stops tracking its own effects.
      await setEffects(harness, OVERRIDE_COLLECTIONS.mainEffectsC);

      const after = await harness.editor.canvas.nodePixel(MAIN, SHADOW_FALL);
      expectDifferentColour(
        after,
        before,
        'the main component repaints its own shadow',
      );
    });
  });

  it('CMP-OVR-R06 — an inheriting instance renders the component effects that fall outside its box', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      // Sampled outside each node's own box, where the inherited drop shadow
      // lands. Every other rendering case samples a node's CENTRE, which an
      // opaque fill covers — so an instance that renders its fills and nothing
      // else passes all of them while showing no effects at all on screen.
      const instanceBefore = await harness.editor.canvas.nodePixel('Instance A', SHADOW_FALL);
      const mainBefore = await harness.editor.canvas.nodePixel(MAIN, SHADOW_FALL);

      await selectMain(harness);
      // A wide shadow and NOTHING else. The collection matters: an effect that
      // reads the backdrop takes the variant off the shared-snapshot path, so a
      // case carrying one would pass without ever exercising how the snapshot
      // handles an effect that reaches outside the box — which is the whole
      // subject here, and where three instances of one component land.
      await setEffects(harness, OVERRIDE_COLLECTIONS.mainWideShadowOnly);

      expectDifferentColour(
        await harness.editor.canvas.nodePixel('Instance A', SHADOW_FALL),
        instanceBefore,
        'an inheriting instance casts the shadow its main component defines',
      );
      // Each node is compared against ITS OWN earlier pixel. The component sits
      // on its set's backing and the instances on bare canvas, so the two never
      // read the same colour even when both render correctly.
      expectDifferentColour(
        await harness.editor.canvas.nodePixel(MAIN, SHADOW_FALL),
        mainBefore,
        'the main component casts it too',
      );
    });
  });

  it('CMP-OVR-R04 — the main component keeps rendering when its effects include a background blur', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      const empty = await bareCanvas(harness);
      const before = await pixelOf(harness, MAIN);
      expectPainted(before, empty, MAIN);

      await selectMain(harness);
      // mainEffectsC carries a Background Blur. A renderer that paints such a
      // node outside the tiles takes its body out of the ordinary invalidation
      // cycle, and the main component then stops repainting while its instances
      // — painted as ordinary tile content — keep updating.
      await setEffects(harness, OVERRIDE_COLLECTIONS.mainEffectsC);

      const after = await pixelOf(harness, MAIN);
      expectPainted(after, empty, MAIN);
      expectSameColour(
        after,
        before,
        'the main component still renders its own body under a background blur',
      );
      expectSameColour(
        await pixelOf(harness, 'Instance A'),
        after,
        'an inheriting instance renders the same body as its main component',
      );
    });
  });
});
