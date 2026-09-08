/**
 * Integration tests for pointer-driven hit-testing in the live editor.
 *
 * The selection-decoration plugin attaches a `pointerdown` handler that
 * intercepts clicks on the editor and routes the screen coordinate through
 * the engine helper `screenPosToPMPos`. Drag-select then continues via
 * `pointermove` on the host with pointer capture, and commits the selection
 * range through `view.dispatch(... TextSelection.create(...))`.
 *
 * These tests exercise the full integration: a real `EditorView`, the real
 * plugin instance, and the real engine layout. They mock `host.getBoundingClientRect`
 * and `view.dom.offsetWidth` (jsdom defaults both to zero, which would make
 * scale-correction divide by zero).
 *
 * Geometry-correctness for `screenPosToPMPos` itself is covered in
 * `packages/renderer/__tests__/shapes/text/hitTest.test.ts`. The tests here
 * verify the wiring: pointerdown → engine helper → PM selection.
 */
/** @jest-environment jsdom */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { renderWithDoc } from '../_test-utils';
import { textSchema } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { layoutTextDoc } from '@repo/renderer/shapes/text/layout';
import { setActiveTextLayoutSource } from '@repo/renderer/render-core/readback/activeTextLayoutSource';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useTextEditMode } from '@/features/text-editor/editMode';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';

function makeFragmentWithText(text: string): Y.XmlFragment {
  const tempDoc = new Y.Doc();
  const fragment = tempDoc.get('src', Y.XmlFragment);
  const pmJson = textSchema.nodes
    .doc!.create(null, [
      textSchema.nodes.paragraph!.create(null, textSchema.text(text)),
    ])
    .toJSON();
  prosemirrorJSONToYXmlFragment(textSchema, pmJson, fragment);
  return fragment;
}

async function seedTextNode(
  doc: Awaited<ReturnType<typeof renderWithDoc>>['doc'],
  text: string,
) {
  const page = doc.getPages()[0]!;
  useSceneStore.setState({ graph: page.sceneGraph } as never);
  const nodeId = `text-${crypto.randomUUID()}`;
  page.sceneGraph.addNode({
    id: nodeId,
    type: 'text',
    name: 'Text',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 200, height: 50, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      text: {
        autoResize: 'fixed',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        leadingTrim: 'none',
        hangingPunctuation: false,
        hangingList: false,
        doc: makeFragmentWithText(text),
      },
    },
  });
  setCurrentLocalScene(new LocalScene(page.sceneGraph));
  return nodeId;
}

async function findProseMirror(): Promise<HTMLElement> {
  for (let i = 0; i < 50; i++) {
    const el = document.querySelector<HTMLElement>(
      '.ProseMirror[contenteditable="true"]',
    );
    if (el) return el;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('ProseMirror editable did not mount');
}

/**
 * jsdom returns zero rects + zero offsetWidth for everything. Stub the
 * minimal surface the pointerdown handler reads:
 *  - `host.getBoundingClientRect()` (computes scale + localizes screen coords)
 *  - `view.dom.offsetWidth` (denominator of the scale factor)
 *
 * `HOST_RECT.width === DOM_WIDTH` ⇒ scale === 1, so we can pass raw
 * `clientX`/`clientY` and the handler treats them as already-local.
 */
const HOST_RECT = {
  left: 0,
  top: 0,
  width: 200,
  height: 50,
  right: 200,
  bottom: 50,
  x: 0,
  y: 0,
  toJSON() {},
};
const DOM_WIDTH = 200;

function stubHostGeometry(host: HTMLElement, dom: HTMLElement): void {
  host.getBoundingClientRect = () => ({ ...HOST_RECT }) as DOMRect;
  Object.defineProperty(dom, 'offsetWidth', {
    configurable: true,
    value: DOM_WIDTH,
  });
}

function firePointer(
  target: HTMLElement,
  type: string,
  x: number,
  y: number,
  opts: PointerEventInit = {},
): Event {
  // jsdom has no native PointerEvent constructor in some configurations —
  // fall back to a plain Event with the relevant fields tacked on.
  const PE = (globalThis as { PointerEvent?: typeof PointerEvent })
    .PointerEvent;
  let event: Event;
  if (PE) {
    event = new PE(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
      ...opts,
    });
  } else {
    event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, {
      clientX: x,
      clientY: y,
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
      ...opts,
    });
  }
  target.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  useEditingStore.setState({
    nodeId: null,
    cursorPos: 0,
    selectionStart: null,
    selectionEnd: null,
  });
  useSceneStore.setState({ graph: null } as never);
  setActiveTextLayoutSource({
    getLayoutSnapshot: (nodeId) => {
      const node = useSceneStore.getState().graph?.getNode(nodeId);
      if (!node?.components.text) return null;
      const { text, transform } = node.components;
      return layoutTextDoc(text.doc, {
        boxWidth: transform.width,
        boxHeight: transform.height,
        autoResize: text.autoResize,
        verticalAlign: text.verticalAlign,
        textTruncation: text.textTruncation,
        maxLines: text.maxLines,
      });
    },
  });
  if (!('elementFromPoint' in document)) {
    (document as Document & { elementFromPoint: () => null }).elementFromPoint =
      () => null;
  }
});

afterEach(() => {
  useSceneStore.setState({ graph: null } as never);
  setCurrentLocalScene(null);
  setActiveTextLayoutSource(null);
});

describe('text editor pointer hit-testing', () => {
  it('leaves the native/ProseMirror pointer sequence untouched on a canonical miss', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello');
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const host = view.dom.parentElement as HTMLElement;
    stubHostGeometry(host, view.dom as HTMLElement);
    setActiveTextLayoutSource({ getLayoutSnapshot: () => null });

    const pointerDown = firePointer(view.dom, 'pointerdown', 1, 5);
    expect(pointerDown.defaultPrevented).toBe(false);
  });

  it('pointerdown at the host left edge sets caret at line start', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello');
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const host = view.dom.parentElement as HTMLElement;
    stubHostGeometry(host, view.dom as HTMLElement);

    // Click at the host's left edge → caret at pmStart of the first line.
    // Use clientX=1 so localX > 0 but still well left of every glyph.
    firePointer(view.dom, 'pointerdown', 1, 5);

    // After pointerdown, selection should be collapsed and < the doc end.
    const { from, to } = view.state.selection;
    expect(from).toBe(to);
    // pmPos 1 is the start of paragraph 1's text content.
    expect(from).toBe(1);
  });

  it('pointer hit-testing includes the editor shell offset around the canvas', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello');
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const host = view.dom.parentElement as HTMLElement;
    const shellOffset = 280;
    host.getBoundingClientRect = () =>
      ({
        ...HOST_RECT,
        left: shellOffset,
        right: shellOffset + HOST_RECT.width,
        x: shellOffset,
      }) as DOMRect;
    Object.defineProperty(view.dom, 'offsetWidth', {
      configurable: true,
      value: DOM_WIDTH,
    });

    firePointer(view.dom, 'pointerdown', shellOffset + 1, 5);

    expect(view.state.selection.from).toBe(1);
    expect(view.state.selection.to).toBe(1);
  });

  it('pointerdown then pointermove extends selection', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello world');
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const host = view.dom.parentElement as HTMLElement;
    stubHostGeometry(host, view.dom as HTMLElement);

    // pointerdown at far-left → anchor at line start.
    firePointer(view.dom, 'pointerdown', 1, 5);
    const anchor = view.state.selection.anchor;

    // pointermove towards the right edge on the host → head advances.
    firePointer(host, 'pointermove', 150, 5);

    const { from, to, anchor: liveAnchor, head } = view.state.selection;
    // The selection MUST now be a range (from !== to) with head > anchor.
    expect(from).not.toBe(to);
    expect(head).toBeGreaterThan(liveAnchor);
    expect(liveAnchor).toBe(anchor);
  });

  it('pointerup releases capture and stops further pointermove from updating selection', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello world');
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const host = view.dom.parentElement as HTMLElement;
    stubHostGeometry(host, view.dom as HTMLElement);

    firePointer(view.dom, 'pointerdown', 1, 5);
    firePointer(host, 'pointermove', 50, 5);
    const beforeFrom = view.state.selection.from;
    const beforeTo = view.state.selection.to;
    firePointer(host, 'pointerup', 50, 5);

    // After release, a subsequent pointermove on the host must NOT mutate the
    // selection (listeners detached on cleanup).
    firePointer(host, 'pointermove', 180, 5);
    expect(view.state.selection.from).toBe(beforeFrom);
    expect(view.state.selection.to).toBe(beforeTo);
  });

  it('a real drag owns pointer selection and suppresses the compatibility mouse sequence', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello world');
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const host = view.dom.parentElement as HTMLElement;
    stubHostGeometry(host, view.dom as HTMLElement);

    const pointerDown = firePointer(view.dom, 'pointerdown', 1, 5);
    firePointer(host, 'pointermove', 150, 5);
    const expectedAnchor = view.state.selection.anchor;
    const expectedHead = view.state.selection.head;
    expect(expectedAnchor).not.toBe(expectedHead);

    firePointer(host, 'pointerup', 150, 5);

    expect(pointerDown.defaultPrevented).toBe(true);
    expect(view.state.selection.anchor).toBe(expectedAnchor);
    expect(view.state.selection.head).toBe(expectedHead);
  });

  it('double pointerdown uses the engine word expansion without ProseMirror private click state', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello world');
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const host = view.dom.parentElement as HTMLElement;
    stubHostGeometry(host, view.dom as HTMLElement);

    const pointerDown = firePointer(view.dom, 'pointerdown', 20, 5, {
      detail: 2,
    });

    expect(pointerDown.defaultPrevented).toBe(true);
    expect(view.state.selection.empty).toBe(false);
    expect(
      view.state.doc.textBetween(
        view.state.selection.from,
        view.state.selection.to,
      ),
    ).toMatch(/hello|world/);
  });

  it('rotated text node: pointerdown at the rotated local origin sets caret at line start', async () => {
    // Seed a 90° CW rotated text node at world (100, 100). The
    // selectionDecoration's screenToLocal callback recovers the transform
    // origin from the host AABB and analytically inverts scale + rotation.
    //
    // Default viewport: { x: 0, y: 0, scale: 1.25 } (see DEFAULT_VIEWPORT).
    // Forward projection for a 90° CW rotation around screen origin
    // (worldX * scale + viewportX, worldY * scale + viewportY):
    //   screen = (originX + scale * (cos(90°)*lx - sin(90°)*ly),
    //             originY + scale * (sin(90°)*lx + cos(90°)*ly))
    // For local (1, 0) with origin (125, 125) and scale 1.25:
    //   screen = (125 + 1.25 * (0 - 0), 125 + 1.25 * (1 + 0))
    //          = (125, 126.25)
    // A click at that screen position should map back to local (1, 0)
    // which lands at line 0 start (pmPos 1).
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const nodeId = `text-${crypto.randomUUID()}`;
    page.sceneGraph.addNode({
      id: nodeId,
      type: 'text',
      name: 'Rotated',
      parentId: null,
      components: {
        transform: { x: 100, y: 100, width: 200, height: 50, rotation: 90 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        text: {
          autoResize: 'fixed',
          verticalAlign: 'top',
          textTruncation: 'none',
          maxLines: null,
          leadingTrim: 'none',
          hangingPunctuation: false,
          hangingList: false,
          doc: makeFragmentWithText('hello'),
        },
      },
    });
    setCurrentLocalScene(new LocalScene(page.sceneGraph));
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const host = view.dom.parentElement as HTMLElement;
    host.getBoundingClientRect = () =>
      ({
        left: 62.5,
        top: 125,
        width: 62.5,
        height: 250,
        right: 125,
        bottom: 375,
        x: 62.5,
        y: 125,
        toJSON() {},
      }) as DOMRect;
    Object.defineProperty(view.dom, 'offsetWidth', {
      configurable: true,
      value: DOM_WIDTH,
    });

    // Click at screen (125, 126.25) → local (1, 0) → line 0 start (pmPos 1).
    firePointer(view.dom, 'pointerdown', 125, 126.25);

    const { from, to } = view.state.selection;
    expect(from).toBe(to);
    expect(from).toBe(1);
  });
});
