import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as Y from 'yjs';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode, scanDocFontUsages } from '@repo/engine/nodes';
import fc from 'fast-check';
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

function sceneTextNode(id: string, family: string, value = 'Hello') {
  const node = createNode('text', {
    text: {
      ...makeTextNode(id, family, 400, false, value).components.text!,
      leadingTrim: 'none',
      hangingPunctuation: false,
      hangingList: false,
    },
  });
  return { ...node, id };
}

function makeScene() {
  const nodes = new Map<string, FakeNode>();
  type Listener = (dirtyIds: ReadonlySet<string>) => void;
  const listeners = new Set<Listener>();
  return {
    nodes,
    fire(dirtyIds: Iterable<string>) {
      const ids = new Set(dirtyIds);
      for (const cb of listeners) cb(ids);
    },
    addNode(node: FakeNode) {
      nodes.set(node.id, node);
    },
    // SceneLike contract:
    getAllNodes(): ReadonlyMap<string, FakeNode> {
      return nodes;
    },
    subscribeAll(cb: Listener): () => void {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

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

  it('uses only live font/codepoint demand after in-place formatting and deletion during a cold load', async () => {
    const scene = createStandaloneSceneGraph();
    scene.addNode(sceneTextNode('edited', 'Roboto', 'AΩ😀'));
    const completions = new Map<string, () => void>();
    const loader = makeLoader(
      vi.fn(
        (family: string) =>
          new Promise<void>((resolve) => completions.set(family, resolve)),
      ),
    );
    const stop = attachFontLoadObserver({ scene, loader });
    try {
      const doc = scene.getNode('edited')!.components.text!.doc;
      const paragraph = doc.get(0);
      if (!(paragraph instanceof Y.XmlElement))
        throw new Error('missing paragraph');
      const text = paragraph.get(0);
      if (!(text instanceof Y.XmlText)) throw new Error('missing text');
      doc.doc!.transact(() => {
        text.format(0, 1, { fontFamily: { value: 'Pacifico' } });
        text.delete(1, text.length - 1);
      });
      expect(scanDocFontUsages(scene)).toEqual([
        { family: 'Pacifico', weight: 400, italic: false, codepoints: [65] },
      ]);
      completions.get('Roboto')!();
      completions.get('Pacifico')!();
      await Promise.resolve();
      expect(loader.ensureSubsetForCodepoint.mock.calls).toEqual([
        ['Pacifico', 400, false, 65],
      ]);
    } finally {
      stop();
      scene.destroy();
    }
  });

  it('loads fonts for added text without reparsing unchanged text documents', () => {
    const scene = createStandaloneSceneGraph();
    const old = sceneTextNode('old', 'Roboto', 'Already loaded content');
    scene.addNode(old);
    const loader = makeLoader();
    const stop = attachFontLoadObserver({ scene, loader });
    const oldDocReads = vi.spyOn(
      scene.getNode(old.id)!.components.text!.doc,
      'toArray',
    );
    try {
      scene.addNode(sceneTextNode('new', 'Pacifico', 'New content'));
      expect(loader.ensureFontLoaded).toHaveBeenCalledWith(
        'Pacifico',
        400,
        false,
      );
      expect(oldDocReads).not.toHaveBeenCalled();
    } finally {
      oldDocReads.mockRestore();
      stop();
      scene.destroy();
    }
  });

  it('keeps live font/codepoint demand equal to a full scan across replacements and removals', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            id: fc.integer({ min: 0, max: 7 }),
            kind: fc.constantFrom('text', 'rect', 'remove'),
            family: fc.constantFrom('Observer A', 'Observer B'),
            value: fc.constantFrom('αβ', 'αγ', 'ββ', '漢😀'),
          }),
          { minLength: 1, maxLength: 30 },
        ),
        async (operations) => {
          const scene = createStandaloneSceneGraph();
          const pending: (() => void)[] = [];
          const loader = makeLoader(
            vi.fn(() => new Promise<void>((resolve) => pending.push(resolve))),
          );
          const stop = attachFontLoadObserver({ scene, loader });
          try {
            for (const operation of operations) {
              const id = `node-${operation.id}`;
              if (scene.getNode(id)) scene.removeNode(id);
              if (operation.kind === 'remove') continue;
              const node =
                operation.kind === 'text'
                  ? sceneTextNode(id, operation.family, operation.value)
                  : createNode('rect');
              scene.addNode({ ...node, id });
            }
            const expected = scanDocFontUsages(scene)
              .flatMap((font) =>
                font.codepoints.map(
                  (codepoint) =>
                    `${font.family}|${font.weight}|${font.italic}|${codepoint}`,
                ),
              )
              .sort();
            for (const resolve of pending) resolve();
            await Promise.resolve();
            const actual = loader.ensureSubsetForCodepoint.mock.calls
              .map(
                ([family, weight, italic, codepoint]) =>
                  `${family}|${weight}|${italic}|${codepoint}`,
              )
              .sort();
            expect(actual).toEqual(expected);
          } finally {
            stop();
            scene.destroy();
          }
        },
      ),
      { numRuns: 100, seed: 20261016 },
    );
  });

  it('reconciles unchanged fonts after eviction when another text changes', async () => {
    const scene = createStandaloneSceneGraph();
    const stable = sceneTextNode('stable', 'Roboto');
    const edited = sceneTextNode('edited', 'Pacifico');
    scene.addNode(stable);
    scene.addNode(edited);
    await registerFont('Roboto', new ArrayBuffer(8), {
      weight: 400,
      italic: false,
    });
    const loader = makeLoader();
    const stop = attachFontLoadObserver({ scene, loader });
    try {
      expect(loader.ensureFontLoaded).not.toHaveBeenCalledWith(
        'Roboto',
        400,
        false,
      );
      clearFontRegistry();
      const paragraph = scene.getNode(edited.id)!.components.text!.doc.get(0);
      if (!(paragraph instanceof Y.XmlElement))
        throw new Error('Expected paragraph');
      const text = paragraph.get(0);
      if (!(text instanceof Y.XmlText)) throw new Error('Expected text run');
      text.insert(0, 'More ');
      expect(loader.ensureFontLoaded).toHaveBeenCalledWith(
        'Roboto',
        400,
        false,
      );
    } finally {
      stop();
      scene.destroy();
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

  it('coalesces — typing burst into a new family fires ensureFontLoaded exactly once', () => {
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
    await new Promise<void>((resolve) => queueMicrotask(resolve));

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

  it('handles two different new tuples in one batch', () => {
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
    // Wait a tick for the rejection to settle.
    await new Promise<void>((r) => queueMicrotask(r));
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
    expect(loader.ensureFontLoaded).toHaveBeenCalledTimes(1);
    // 2) Load completes → font registers. Probe sees it registered and clears
    //    the attempt dedup (so a future eviction can re-trigger).
    await registerFont('Pacifico', new ArrayBuffer(8), {
      weight: 400,
      italic: false,
    });
    scene.fire(['t1']);
    expect(loader.ensureFontLoaded).toHaveBeenCalledTimes(1);
    // 3) LRU eviction drops the registry slot while the text is still on
    //    screen. The probe MUST re-fetch — before the fix the stale `attempted`
    //    entry left it stuck on fallback / blank forever.
    clearFontRegistry();
    scene.fire(['t1']);
    expect(loader.ensureFontLoaded).toHaveBeenCalledTimes(2);
  });

  it('unsubscribe stops the observer from firing on subsequent batches', () => {
    const scene = makeScene();
    const loader = makeLoader();
    const unsub = attachFontLoadObserver({
      scene: scene as unknown as Parameters<
        typeof attachFontLoadObserver
      >[0]['scene'],
      loader,
    });
    unsub();
    scene.addNode(makeTextNode('t1', 'Pacifico', 400, false));
    scene.fire(['t1']);
    expect(loader.ensureFontLoaded).not.toHaveBeenCalled();
  });
});
