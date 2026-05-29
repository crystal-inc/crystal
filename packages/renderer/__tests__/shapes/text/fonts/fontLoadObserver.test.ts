import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as Y from 'yjs';
import { attachFontLoadObserver } from '../../../../src/shapes/text/fonts/fontLoadObserver';
import { clearFontRegistry, registerFont } from '../../../../src/shapes/text/harfbuzzjs/fontRegistry';
import { clearMsdfRegistry, registerMsdfFont } from '../../../../src/shapes/text/msdf';

// HarfBuzz runs in node; we only need to stub the browser FontFace API so
// `registerFont` can populate the registry without a real DOM.

// Stub the DOM FontFace API — registerFont's `addToBrowserFonts` is gated
// on its presence at globalThis.
class StubFontFace {
  constructor(readonly family: string, _source: ArrayBuffer, readonly desc: Record<string, string>) {}
  async load() { return this; }
}
(globalThis as { FontFace?: typeof FontFace }).FontFace = StubFontFace as unknown as typeof FontFace;
(globalThis as { document?: { fonts?: { add?: (f: FontFace) => void } } }).document = {
  fonts: { add: vi.fn() },
};

// Minimal SceneGraph stand-in matching the SceneLike interface the observer
// expects. We push a text node with a given (family, weight, italic) via
// PM-shaped Y.XmlFragment so scanDocFonts walks it correctly.
interface FakeNode {
  id: string;
  type: 'text' | 'rect';
  components: {
    transform: { x: number; y: number; width: number; height: number; rotation: number };
    appearance: { opacity: number; visible: boolean; locked: boolean; blendMode: 'normal' };
    text?: { doc: Y.XmlFragment; autoResize: 'fixed'; verticalAlign: 'top'; textTruncation: 'none'; boxWidth: number; boxHeight: number; maxLines: null };
  };
}

function makeTextNode(id: string, family: string, weight: number, italic: boolean): FakeNode {
  const doc = new Y.Doc();
  const fragment = doc.get('t', Y.XmlFragment);
  // Inject a PM-shaped element with run-level marks.
  const para = new Y.XmlElement('paragraph');
  para.setAttribute('textAlign', 'left');
  para.setAttribute('paragraphSpacing', 0 as unknown as string);
  para.setAttribute('paragraphIndent', 0 as unknown as string);
  const text = new Y.XmlText('Hello');
  text.format(0, 5, {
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
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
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

describe('attachFontLoadObserver', () => {
  beforeEach(() => {
    clearFontRegistry();
    clearMsdfRegistry();
  });

  it('fires ensureFontLoaded for a tuple that arrives post-bootstrap (multiplayer peer scenario)', async () => {
    const scene = makeScene();
    // Bootstrap state: scene has no text yet.
    const loader = { ensureFontLoaded: vi.fn().mockResolvedValue(undefined) };
    const unsub = attachFontLoadObserver({
      scene: scene as unknown as Parameters<typeof attachFontLoadObserver>[0]['scene'],
      loader,
    });
    expect(loader.ensureFontLoaded).not.toHaveBeenCalled();

    // Multiplayer peer adds a Pacifico text node.
    scene.addNode(makeTextNode('t1', 'Pacifico', 400, false));
    scene.fire(['t1']);

    expect(loader.ensureFontLoaded).toHaveBeenCalledTimes(1);
    expect(loader.ensureFontLoaded).toHaveBeenCalledWith('Pacifico', 400, false);
    unsub();
  });

  it('initial probe at attach time covers fonts already in the doc', () => {
    const scene = makeScene();
    scene.addNode(makeTextNode('t1', 'Roboto', 700, true));
    const loader = { ensureFontLoaded: vi.fn().mockResolvedValue(undefined) };
    attachFontLoadObserver({
      scene: scene as unknown as Parameters<typeof attachFontLoadObserver>[0]['scene'],
      loader,
    });
    // Probe fires synchronously on attach.
    expect(loader.ensureFontLoaded).toHaveBeenCalledWith('Roboto', 700, true);
  });

  it('coalesces — typing burst into a new family fires ensureFontLoaded exactly once', () => {
    const scene = makeScene();
    const loader = { ensureFontLoaded: vi.fn().mockResolvedValue(undefined) };
    attachFontLoadObserver({
      scene: scene as unknown as Parameters<typeof attachFontLoadObserver>[0]['scene'],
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
    await registerFont('Roboto', new ArrayBuffer(8), { weight: 400, italic: false });
    const loader = { ensureFontLoaded: vi.fn().mockResolvedValue(undefined) };
    attachFontLoadObserver({
      scene: scene as unknown as Parameters<typeof attachFontLoadObserver>[0]['scene'],
      loader,
    });
    scene.addNode(makeTextNode('t1', 'Roboto', 400, false));
    scene.fire(['t1']);
    expect(loader.ensureFontLoaded).not.toHaveBeenCalled();
  });

  it('skips MSDF-registered families (Inter has been baked, no fetch needed)', () => {
    const scene = makeScene();
    registerMsdfFont({
      family: 'Inter',
      weight: 400,
      italic: false,
      bitmapFontFamily: 'Inter-Regular',
    });
    const loader = { ensureFontLoaded: vi.fn().mockResolvedValue(undefined) };
    attachFontLoadObserver({
      scene: scene as unknown as Parameters<typeof attachFontLoadObserver>[0]['scene'],
      loader,
    });
    scene.addNode(makeTextNode('t1', 'Inter', 400, false));
    scene.fire(['t1']);
    expect(loader.ensureFontLoaded).not.toHaveBeenCalled();
  });

  it('handles two different new tuples in one batch', () => {
    const scene = makeScene();
    const loader = { ensureFontLoaded: vi.fn().mockResolvedValue(undefined) };
    attachFontLoadObserver({
      scene: scene as unknown as Parameters<typeof attachFontLoadObserver>[0]['scene'],
      loader,
    });
    scene.addNode(makeTextNode('a', 'Pacifico', 400, false));
    scene.addNode(makeTextNode('b', 'Lobster', 400, false));
    scene.fire(['a', 'b']);
    expect(loader.ensureFontLoaded).toHaveBeenCalledTimes(2);
    expect(loader.ensureFontLoaded).toHaveBeenCalledWith('Pacifico', 400, false);
    expect(loader.ensureFontLoaded).toHaveBeenCalledWith('Lobster', 400, false);
  });

  it('does not retry-storm after a failed fetch (dedup persists across batches)', async () => {
    const scene = makeScene();
    const loader = { ensureFontLoaded: vi.fn().mockRejectedValue(new Error('nope')) };
    attachFontLoadObserver({
      scene: scene as unknown as Parameters<typeof attachFontLoadObserver>[0]['scene'],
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
    const loader = { ensureFontLoaded: vi.fn().mockResolvedValue(undefined) };
    attachFontLoadObserver({
      scene: scene as unknown as Parameters<typeof attachFontLoadObserver>[0]['scene'],
      loader,
    });
    scene.addNode(makeTextNode('t1', 'Pacifico', 400, false));
    // 1) Not registered/baked → fetch fires once + attempt recorded.
    scene.fire(['t1']);
    expect(loader.ensureFontLoaded).toHaveBeenCalledTimes(1);
    // 2) Load completes → font registers. Probe sees it registered and clears
    //    the attempt dedup (so a future eviction can re-trigger).
    await registerFont('Pacifico', new ArrayBuffer(8), { weight: 400, italic: false });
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
    const loader = { ensureFontLoaded: vi.fn().mockResolvedValue(undefined) };
    const unsub = attachFontLoadObserver({
      scene: scene as unknown as Parameters<typeof attachFontLoadObserver>[0]['scene'],
      loader,
    });
    unsub();
    scene.addNode(makeTextNode('t1', 'Pacifico', 400, false));
    scene.fire(['t1']);
    expect(loader.ensureFontLoaded).not.toHaveBeenCalled();
  });
});
