import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as Y from 'yjs';
import { scanDocFontUsages } from '@repo/engine/nodes';
import { attachFontLoadObserver } from '../../../../src/shapes/text/fonts/fontLoadObserver';
import {
  clearFontRegistry,
  registerFont,
} from '../../../../src/shapes/text/harfbuzzjs/fontRegistry';

// HarfBuzz runs in node; we only need to stub the browser FontFace API so
// `registerFont` can populate the registry without a real DOM.

// Stub the DOM FontFace API — registerFont's `addToBrowserFonts` is gated
// on its presence at globalThis.
class StubFontFace {
  constructor(
    readonly family: string,
    _source: ArrayBuffer,
    readonly desc: Record<string, string>,
  ) {}
  async load() {
    return this;
  }
}
(globalThis as { FontFace?: typeof FontFace }).FontFace =
  StubFontFace as unknown as typeof FontFace;
(
  globalThis as { document?: { fonts?: { add?: (f: FontFace) => void } } }
).document = {
  fonts: { add: vi.fn() },
};

// Minimal SceneGraph stand-in matching the SceneLike interface the observer
// expects. We push a text node with a given (family, weight, italic) via
// PM-shaped Y.XmlFragment so scanDocFonts walks it correctly.
interface FakeNode {
  id: string;
  type: 'text' | 'rect';
  components: {
    transform: {
      x: number;
      y: number;
      width: number;
      height: number;
      rotation: number;
    };
    appearance: {
      opacity: number;
      visible: boolean;
      locked: boolean;
      blendMode: 'normal';
    };
    text?: {
      doc: Y.XmlFragment;
      autoResize: 'fixed';
      verticalAlign: 'top';
      textTruncation: 'none';
      boxWidth: number;
      boxHeight: number;
      maxLines: null;
    };
  };
}

function makeTextNode(
  id: string,
  family: string,
  weight: number,
  italic: boolean,
  value = 'Hello',
): FakeNode {
  const doc = new Y.Doc();
  const fragment = doc.get('t', Y.XmlFragment);
  // Inject a PM-shaped element with run-level marks.
  const para = new Y.XmlElement('paragraph');
  para.setAttribute('textAlign', 'left');
  para.setAttribute('paragraphSpacing', 0 as unknown as string);
  para.setAttribute('paragraphIndent', 0 as unknown as string);
  const text = new Y.XmlText(value);
  text.format(0, value.length, {
    fontFamily: { value: family },
    fontWeight: { value: weight },
    fontStyle: { value: italic ? 'italic' : 'normal' },
  });
  para.push([text]);
  fragment.push([para]);
  return {
    id,
    type: 'text',
    components: {
      transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      text: {
        doc: fragment,
        autoResize: 'fixed',
        verticalAlign: 'top',
        textTruncation: 'none',
        boxWidth: 100,
        boxHeight: 20,
        maxLines: null,
      },
    },
  };
}

function makeScene() {
  const nodes = new Map<string, FakeNode>();
  type Listener = (
    dirtyIds: ReadonlySet<string>,
    batch?: { readonly transformOnly: boolean },
  ) => void;
  const listeners = new Set<Listener>();
  return {
    nodes,
    fire(
      dirtyIds: Iterable<string>,
      batch?: { readonly transformOnly: boolean },
    ) {
      const ids = new Set(dirtyIds);
      for (const cb of listeners) cb(ids, batch);
    },
    addNode(node: FakeNode) {
      nodes.set(node.id, node);
    },
    // SceneLike contract:
    getAllNodes(): ReadonlyMap<string, FakeNode> {
      return nodes;
    },
    getNode(id: string): FakeNode | undefined {
      return nodes.get(id);
    },
    subscribeAll(cb: Listener): () => void {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

const yieldToFontProbe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function makeLoader(ensureFontLoaded = vi.fn().mockResolvedValue(undefined)) {
  return {
    ensureFontLoaded,
    ensureSubsetForCodepoint: vi.fn().mockResolvedValue(undefined),
  };
}

describe('attachFontLoadObserver', () => {
  beforeEach(() => {
    clearFontRegistry();
  });

  it('probes dirty text without asking for a page-wide node snapshot', async () => {
    const scene = makeScene();
    const snapshot = vi.spyOn(scene, 'getAllNodes');
    const loader = makeLoader();
    const detach = attachFontLoadObserver({
      scene: scene as unknown as Parameters<typeof attachFontLoadObserver>[0]['scene'],
      loader,
      initialUsages: [],
    });
    try {
      scene.addNode(makeTextNode('pasted', 'Test face', 400, false));
      scene.fire(['pasted', 'deleted']);
      expect(loader.ensureFontLoaded).not.toHaveBeenCalled();
      await yieldToFontProbe();
      expect(loader.ensureFontLoaded).toHaveBeenCalledWith('Test face', 400, false);
      expect(snapshot).not.toHaveBeenCalled();
    } finally {
      detach();
    }
  });

  it('fires ensureFontLoaded for a tuple that arrives post-bootstrap (multiplayer peer scenario)', async () => {
    const scene = makeScene();
    // Bootstrap state: scene has no text yet.
    const loader = makeLoader();
    const unsub = attachFontLoadObserver({
      scene: scene as unknown as Parameters<
        typeof attachFontLoadObserver
      >[0]['scene'],
      loader,
    });
    expect(loader.ensureFontLoaded).not.toHaveBeenCalled();

    // Multiplayer peer adds a Pacifico text node.
    scene.addNode(makeTextNode('t1', 'Pacifico', 400, false));
    scene.fire(['t1']);
    await yieldToFontProbe();

    expect(loader.ensureFontLoaded).toHaveBeenCalledTimes(1);
    expect(loader.ensureFontLoaded).toHaveBeenCalledWith(
      'Pacifico',
      400,
      false,
    );
    unsub();
  });

  it('initial probe at attach time covers fonts already in the doc', () => {
    const scene = makeScene();
    scene.addNode(makeTextNode('t1', 'Roboto', 700, true));
    const loader = makeLoader();
    attachFontLoadObserver({
      scene: scene as unknown as Parameters<
        typeof attachFontLoadObserver
      >[0]['scene'],
      loader,
    });
    // Probe fires synchronously on attach.
    expect(loader.ensureFontLoaded).toHaveBeenCalledWith('Roboto', 700, true);
  });

  it("takes the caller's scan of the page instead of reading every text again", async () => {
    // Opening a page scans its text once for the warm-up; the observer's
    // attach-time probe asks the same question of the same scene. Handed that
    // scan, it reads no text document at attach — on modern-100k each full
    // read was ~0.2-0.5 s of the open.
    const scene = makeScene();
    const node = makeTextNode('t1', 'Roboto', 700, true, 'Hé');
    scene.addNode(node);
    const initialUsages = scanDocFontUsages(scene as never);
    const fragment = node.components.text!.doc;
    const reads = vi.spyOn(fragment, 'toArray');
    const loader = makeLoader();
    attachFontLoadObserver({
      scene: scene as unknown as Parameters<
        typeof attachFontLoadObserver
      >[0]['scene'],
      loader,
      initialUsages,
    });
    expect(reads).not.toHaveBeenCalled();
    expect(loader.ensureFontLoaded).toHaveBeenCalledTimes(1);
    expect(loader.ensureFontLoaded).toHaveBeenCalledWith('Roboto', 700, true);

    // Later batches are still probed, from the changed node itself.
    scene.addNode(makeTextNode('t2', 'Pacifico', 400, false));
    scene.fire(['t2']);
    await yieldToFontProbe();
    expect(loader.ensureFontLoaded).toHaveBeenCalledWith(
      'Pacifico',
      400,
      false,
    );
    expect(reads).not.toHaveBeenCalled();
  });

  it('coalesces — typing burst into a new family fires ensureFontLoaded exactly once', async () => {
    const scene = makeScene();
    const loader = makeLoader();
    attachFontLoadObserver({
      scene: scene as unknown as Parameters<
        typeof attachFontLoadObserver
      >[0]['scene'],
      loader,
    });
    scene.addNode(makeTextNode('t1', 'Pacifico', 400, false));
    scene.fire(['t1']);
    scene.fire(['t1']);
    scene.fire(['t1']);
    await yieldToFontProbe();
    expect(loader.ensureFontLoaded).toHaveBeenCalledTimes(1);
  });

  it('skips families already registered in fontRegistry (no redundant fetch)', async () => {
    const scene = makeScene();
    // Pretend bootstrap already registered Roboto.
    await registerFont('Roboto', new ArrayBuffer(8), {
      weight: 400,
      italic: false,
    });
    const loader = makeLoader();
    attachFontLoadObserver({
      scene: scene as unknown as Parameters<
        typeof attachFontLoadObserver
      >[0]['scene'],
      loader,
    });
    scene.addNode(makeTextNode('t1', 'Roboto', 400, false));
    scene.fire(['t1']);
    await yieldToFontProbe();
    expect(loader.ensureFontLoaded).not.toHaveBeenCalled();
  });

  it('requests a deferred unicode subset when registered font bytes do not cover the text', async () => {
    const scene = makeScene();
    await registerFont('Roboto', new ArrayBuffer(8), {
      weight: 400,
      italic: false,
      subsetTag: 'latin',
      unicodeRange: 'U+0000-00FF',
    });
    scene.addNode(makeTextNode('t1', 'Roboto', 400, false, 'ا'));
    const loader = makeLoader();

    attachFontLoadObserver({
      scene: scene as unknown as Parameters<
        typeof attachFontLoadObserver
      >[0]['scene'],
      loader,
    });

    expect(loader.ensureFontLoaded).not.toHaveBeenCalled();
    expect(loader.ensureSubsetForCodepoint).toHaveBeenCalledOnce();
    expect(loader.ensureSubsetForCodepoint).toHaveBeenCalledWith(
      'Roboto',
      400,
      false,
      0x0627,
    );
  });

  it('retries a failed subset load on a later text mutation', async () => {
    const scene = makeScene();
    await registerFont('Roboto', new ArrayBuffer(8), {
      weight: 400,
      italic: false,
      subsetTag: 'latin',
      unicodeRange: 'U+0000-00FF',
    });
    scene.addNode(makeTextNode('t1', 'Roboto', 400, false, 'ا'));
    const loader = makeLoader();
    loader.ensureSubsetForCodepoint.mockRejectedValue(new Error('offline'));

    attachFontLoadObserver({
      scene: scene as unknown as Parameters<
        typeof attachFontLoadObserver
      >[0]['scene'],
      loader,
    });
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    scene.fire(['t1']);
    await yieldToFontProbe();

    expect(loader.ensureSubsetForCodepoint).toHaveBeenCalledTimes(2);
  });

  it('requests the needed subset after a cold canonical load completes', async () => {
    const scene = makeScene();
    scene.addNode(makeTextNode('t1', 'Roboto', 400, false, 'ا'));
    const loader = makeLoader();

    attachFontLoadObserver({
      scene: scene as unknown as Parameters<
        typeof attachFontLoadObserver
      >[0]['scene'],
      loader,
    });

    await vi.waitFor(() => {
      expect(loader.ensureFontLoaded).toHaveBeenCalledWith(
        'Roboto',
        400,
        false,
      );
      expect(loader.ensureSubsetForCodepoint).toHaveBeenCalledWith(
        'Roboto',
        400,
        false,
        0x0627,
      );
    });
  });

  it('keeps the glyph requests of different edited text nodes while their font is loading', async () => {
    const scene = makeScene();
    let finishLoad!: () => void;
    const load = new Promise<void>((resolve) => { finishLoad = resolve; });
    const loader = makeLoader(vi.fn(() => load));
    const detach = attachFontLoadObserver({
      scene: scene as unknown as Parameters<typeof attachFontLoadObserver>[0]['scene'],
      loader,
    });
    try {
      scene.addNode(makeTextNode('arabic', 'Test face', 400, false, 'ا'));
      scene.addNode(makeTextNode('cyrillic', 'Test face', 400, false, 'я'));
      scene.fire(['arabic']);
      await yieldToFontProbe();
      scene.fire(['cyrillic']);
      await yieldToFontProbe();
      expect(loader.ensureFontLoaded).toHaveBeenCalledOnce();
      finishLoad();
      await load;
      expect(loader.ensureSubsetForCodepoint).toHaveBeenCalledWith(
        'Test face', 400, false, 0x0627,
      );
      expect(loader.ensureSubsetForCodepoint).toHaveBeenCalledWith(
        'Test face', 400, false, 0x044f,
      );
    } finally {
      detach();
      finishLoad();
    }
  });

  it('does not request subsets after the observer is unsubscribed', async () => {
    let finishCanonicalLoad!: () => void;
    const canonicalLoad = new Promise<void>((resolve) => {
      finishCanonicalLoad = resolve;
    });
    const scene = makeScene();
    scene.addNode(makeTextNode('t1', 'Roboto', 400, false, 'ا'));
    const loader = makeLoader(vi.fn(() => canonicalLoad));

    const unsubscribe = attachFontLoadObserver({
      scene: scene as unknown as Parameters<
        typeof attachFontLoadObserver
      >[0]['scene'],
      loader,
    });
    unsubscribe();
    finishCanonicalLoad();
    await canonicalLoad;
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    expect(loader.ensureSubsetForCodepoint).not.toHaveBeenCalled();
  });

  it('handles two different new tuples in one batch', async () => {
    const scene = makeScene();
    const loader = makeLoader();
    attachFontLoadObserver({
      scene: scene as unknown as Parameters<
        typeof attachFontLoadObserver
      >[0]['scene'],
      loader,
    });
    scene.addNode(makeTextNode('a', 'Pacifico', 400, false));
    scene.addNode(makeTextNode('b', 'Lobster', 400, false));
    scene.fire(['a', 'b']);
    await yieldToFontProbe();
    expect(loader.ensureFontLoaded).toHaveBeenCalledTimes(2);
    expect(loader.ensureFontLoaded).toHaveBeenCalledWith(
      'Pacifico',
      400,
      false,
    );
    expect(loader.ensureFontLoaded).toHaveBeenCalledWith('Lobster', 400, false);
  });

  it('does not retry-storm after a failed fetch (dedup persists across batches)', async () => {
    const scene = makeScene();
    const loader = makeLoader(vi.fn().mockRejectedValue(new Error('nope')));
    attachFontLoadObserver({
      scene: scene as unknown as Parameters<
        typeof attachFontLoadObserver
      >[0]['scene'],
      loader,
    });
    scene.addNode(makeTextNode('t1', 'Pacifico', 400, false));
    scene.fire(['t1']);
    scene.fire(['t1']);
    scene.fire(['t1']);
    await yieldToFontProbe();
    expect(loader.ensureFontLoaded).toHaveBeenCalledTimes(1);
  });

  it('re-fetches a font that was loaded then LRU-evicted (attempt dedup clears on success)', async () => {
    const scene = makeScene();
    const loader = makeLoader();
    attachFontLoadObserver({
      scene: scene as unknown as Parameters<
        typeof attachFontLoadObserver
      >[0]['scene'],
      loader,
    });
    scene.addNode(makeTextNode('t1', 'Pacifico', 400, false));
    // 1) Not registered/baked → fetch fires once + attempt recorded.
    scene.fire(['t1']);
    await yieldToFontProbe();
    expect(loader.ensureFontLoaded).toHaveBeenCalledTimes(1);
    // 2) Load completes → font registers. Probe sees it registered and clears
    //    the attempt dedup (so a future eviction can re-trigger).
    await registerFont('Pacifico', new ArrayBuffer(8), {
      weight: 400,
      italic: false,
    });
    scene.fire(['t1']);
    await yieldToFontProbe();
    expect(loader.ensureFontLoaded).toHaveBeenCalledTimes(1);
    // 3) LRU eviction drops the registry slot while the text is still on
    //    screen. The probe MUST re-fetch — before the fix the stale `attempted`
    //    entry left it stuck on fallback / blank forever.
    clearFontRegistry();
    scene.fire(['t1']);
    await yieldToFontProbe();
    expect(loader.ensureFontLoaded).toHaveBeenCalledTimes(2);
  });

  it('reads only the text a batch changed, and none for a batch that only moved nodes', async () => {
    const scene = makeScene();
    const reads = new Map<string, number>();
    for (const id of ['t1', 't2', 't3']) {
      const node = makeTextNode(id, 'Pacifico', 400, false);
      const text = node.components.text!;
      const doc = text.doc;
      Object.defineProperty(text, 'doc', {
        get: () => {
          reads.set(id, (reads.get(id) ?? 0) + 1);
          return doc;
        },
      });
      scene.addNode(node);
    }
    attachFontLoadObserver({
      scene: scene as unknown as Parameters<
        typeof attachFontLoadObserver
      >[0]['scene'],
      loader: makeLoader(),
    });
    expect([...reads.keys()].sort()).toEqual(['t1', 't2', 't3']);
    reads.clear();

    // Dropping a dragged selection: every node is dirty, nothing but transforms changed.
    scene.fire(['t1', 't2', 't3'], { transformOnly: true });
    await yieldToFontProbe();
    expect(reads.size).toBe(0);

    // An edit to one text reads that text alone, not the whole document.
    scene.fire(['t2'], { transformOnly: false });
    await yieldToFontProbe();
    expect([...reads.keys()]).toEqual(['t2']);
  });

  it('unsubscribe stops the observer from firing on subsequent batches', async () => {
    const scene = makeScene();
    const loader = makeLoader();
    const unsub = attachFontLoadObserver({
      scene: scene as unknown as Parameters<
        typeof attachFontLoadObserver
      >[0]['scene'],
      loader,
    });
    scene.addNode(makeTextNode('t1', 'Pacifico', 400, false));
    scene.fire(['t1']);
    unsub();
    scene.fire(['t1']);
    await yieldToFontProbe();
    expect(loader.ensureFontLoaded).not.toHaveBeenCalled();
  });
});
