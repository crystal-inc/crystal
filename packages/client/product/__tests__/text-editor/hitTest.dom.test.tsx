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
 * plugin instance, and the real engine layout. Tests supply host geometry
 * because jsdom does not lay out the editor. Pointer events use viewport CSS
 * pixels while the text layout uses unscaled editor coordinates.
 *
 * Geometry-correctness for `screenPosToPMPos` itself is covered in
 * `packages/renderer/__tests__/shapes/text/hitTest.test.ts`. The tests here
 * verify the wiring: pointerdown → engine helper → PM selection.
 */
/** @jest-environment jsdom */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { renderWithDoc } from '../_test-utils';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  textSchema,
} from '@repo/engine/nodes';
import type { EditorView } from 'prosemirror-view';
import { LocalScene } from '@repo/engine/scene';
import { DEFAULT_VIEWPORT } from '@repo/engine/geometry';
import { layoutTextDoc } from '@repo/renderer/shapes/text/layout';
import { setActiveTextLayoutSource } from '@repo/renderer/render-core/readback/activeTextLayoutSource';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useTextEditMode } from '@/features/text-editor/editMode';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';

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

const DOM_WIDTH = 200;
const DOM_HEIGHT = 50;

function stubHostGeometry(host: HTMLElement, dom: HTMLElement, left = 0): void {
  const width = DOM_WIDTH * DEFAULT_VIEWPORT.scale;
  const height = DOM_HEIGHT * DEFAULT_VIEWPORT.scale;
  host.getBoundingClientRect = () =>
    ({
      left,
      top: 0,
      width,
      height,
      right: left + width,
      bottom: height,
      x: left,
      y: 0,
      toJSON() {},
    }) as DOMRect;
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

function firePointerAtLocalPoint(
  host: HTMLElement,
  target: HTMLElement,
  type: string,
  localX: number,
  localY: number,
): Event {
  const { left, top } = host.getBoundingClientRect();
  return firePointer(
    target,
    type,
    left + localX * DEFAULT_VIEWPORT.scale,
    top + localY * DEFAULT_VIEWPORT.scale,
  );
}

beforeEach(() => {
  useViewportStore.getState().resetViewport();
  creationPropertyMemory.reset('text');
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
  vi.restoreAllMocks();
  creationPropertyMemory.reset('text');
  useSceneStore.setState({ graph: null } as never);
  setCurrentLocalScene(null);
  setActiveTextLayoutSource(null);
});

const BOLD_30 = {
  ...DEFAULT_TEXT_CREATION_PROPERTIES,
  fontWeight: 700,
  fontSize: 30,
  lineHeight: { unit: 'px', value: 24 },
  letterSpacing: { unit: 'percent', value: 5 },
  horizontalAlignment: 'right',
  verticalAlignment: 'bottom',
} as const;

async function mountMixedFallbackEditor() {
  const { doc, unmount } = await renderWithDoc(<TextEditorOverlay />);
  const nodeId = await seedTextNode(doc, 'placeholder');
  const text = doc.getPages()[0]!.sceneGraph.getNode(nodeId)!.components.text!;
  const richDoc = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, [
      textSchema.text('ABC', [
        textSchema.marks.fontSize.create({ value: 40, tokenRef: null }),
      ]),
      textSchema.text('DEF', [
        textSchema.marks.fontSize.create({ value: 18, tokenRef: null }),
      ]),
    ]),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, richDoc.toJSON(), text.doc);
  setActiveTextLayoutSource({ getLayoutSnapshot: () => null });
  creationPropertyMemory.capture('text', BOLD_30);
  useEditingStore.getState().enterEditing(nodeId);
  await findProseMirror();
  const view = useTextEditMode.getState().mountedEditor!.view;
  const host = view.dom.parentElement!;
  stubHostGeometry(host, view.dom);
  view.focus();

  const textNodes: Text[] = [];
  const walker = document.createTreeWalker(view.dom, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text) textNodes.push(node);
  }
  const big = textNodes.find((node) => node.data === 'ABC')!;
  const small = textNodes.find((node) => node.data === 'DEF')!;
  expect(big).toBeInstanceOf(Text);
  expect(small).toBeInstanceOf(Text);
  // jsdom lacks the browser's caret-from-point geometry. The native fallback
  // still runs real ProseMirror mouse handlers and reads the real DOM Selection.
  const caret = document.createRange();
  caret.setStart(small, 2);
  caret.collapse(true);
  vi.spyOn(document, 'elementFromPoint').mockImplementation(
    () => small.parentElement,
  );
  const previousCaret = Object.getOwnPropertyDescriptor(
    document,
    'caretRangeFromPoint',
  );
  Object.defineProperty(document, 'caretRangeFromPoint', {
    configurable: true,
    value: () => caret,
  });
  return {
    view,
    host,
    big,
    small,
    unmount,
    cleanup() {
      if (previousCaret)
        Object.defineProperty(document, 'caretRangeFromPoint', previousCaret);
      else Reflect.deleteProperty(document, 'caretRangeFromPoint');
    },
  };
}

function beginObservedNativeGesture(view: EditorView) {
  const owners: EventTarget[] = [window, document, view.dom];
  const resources = owners.map((owner) => ({
    add: vi.spyOn(owner, 'addEventListener'),
    remove: vi.spyOn(owner, 'removeEventListener'),
  }));
  firePointer(view.dom, 'pointerdown', 105, 32);
  const leases = resources.flatMap(({ add, remove }) =>
    add.mock.calls.map((args) => ({ args, remove })),
  );
  expect(leases.length).toBeGreaterThan(0);
  return () => {
    for (const { args, remove } of leases) {
      expect(remove.mock.calls).toContainEqual(args);
    }
  };
}

async function browserSelect(
  view: EditorView,
  anchor: Text,
  anchorOffset: number,
  head: Text,
  headOffset: number,
  expected: readonly [number, number],
) {
  document
    .getSelection()!
    .setBaseAndExtent(anchor, anchorOffset, head, headOffset);
  document.dispatchEvent(new Event('selectionchange'));
  await waitFor(() => {
    expect([view.state.selection.anchor, view.state.selection.head]).toEqual(
      expected,
    );
  });
}

describe('text editor pointer hit-testing', () => {
  it.each([1, 2, 3])(
    'preserves the seeded snapshot through a native fallback drag ending in a mixed range (click count: %s)',
    async (detail) => {
      const editor = await mountMixedFallbackEditor();
      const { view, small, big } = editor;
      try {
        expect(creationPropertyMemory.get('text')).toEqual(BOLD_30);
        expect(
          firePointer(view.dom, 'pointerdown', 105, 32, { detail })
            .defaultPrevented,
        ).toBe(false);
        view.dom.dispatchEvent(
          new MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            button: 0,
            buttons: 1,
            clientX: 105,
            clientY: 32,
          }),
        );
        await browserSelect(view, small, 2, small, 2, [6, 6]);
        expect(creationPropertyMemory.get('text')).toEqual(BOLD_30);
        await browserSelect(view, small, 2, small, 0, [6, 4]);
        expect(creationPropertyMemory.get('text')).toEqual(BOLD_30);
        firePointer(view.dom, 'pointerup', 0, 32);
        expect(creationPropertyMemory.get('text')).toEqual(BOLD_30);
        document.getSelection()!.setBaseAndExtent(small, 2, big, 0);
        view.dom.dispatchEvent(
          new MouseEvent('mouseup', {
            bubbles: true,
            cancelable: true,
            button: 0,
            clientX: 0,
            clientY: 32,
          }),
        );
        // WebKit may deliver this final selectionchange after both release events.
        await browserSelect(view, small, 2, big, 0, [6, 1]);
        expect(creationPropertyMemory.get('text')).toEqual(BOLD_30);
        view.dom.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Escape',
            keyCode: 27,
            bubbles: true,
            cancelable: true,
          }),
        );
        expect(creationPropertyMemory.get('text')).toEqual(BOLD_30);
      } finally {
        editor.cleanup();
      }
    },
  );

  it.each([false, true])(
    'captures a completed native fallback selection (expanded: %s) and later keyboard movement',
    async (expanded) => {
      const editor = await mountMixedFallbackEditor();
      const { view, small } = editor;
      try {
        firePointer(view.dom, 'pointerdown', 105, 32);
        view.dom.dispatchEvent(
          new MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            button: 0,
            buttons: 1,
            clientX: 105,
            clientY: 32,
          }),
        );
        await browserSelect(view, small, 2, small, expanded ? 0 : 2, [
          6,
          expanded ? 4 : 6,
        ]);
        expect(creationPropertyMemory.get('text')).toEqual(BOLD_30);
        firePointer(view.dom, 'pointerup', 105, 32);
        expect(creationPropertyMemory.get('text')).toEqual(BOLD_30);
        view.dom.dispatchEvent(
          new MouseEvent('mouseup', {
            bubbles: true,
            cancelable: true,
            button: 0,
            clientX: 105,
            clientY: 32,
          }),
        );
        const expected = { ...DEFAULT_TEXT_CREATION_PROPERTIES, fontSize: 18 };
        await waitFor(() =>
          expect(creationPropertyMemory.get('text')).toEqual(expected),
        );
        creationPropertyMemory.capture('text', BOLD_30);
        view.dom.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'End',
            keyCode: 35,
            bubbles: true,
            cancelable: true,
          }),
        );
        // jsdom has no native keyboard default; supply its actual DOM selection,
        // then let the real PM observer deliver the keyboard transition.
        await browserSelect(view, small, 3, small, 3, [7, 7]);
        expect(creationPropertyMemory.get('text')).toEqual(expected);
      } finally {
        editor.cleanup();
      }
    },
  );

  it('cancels a native fallback drag without leaking its capture gate into keyboard selection', async () => {
    const editor = await mountMixedFallbackEditor();
    const { view, small } = editor;
    try {
      const assertReleased = beginObservedNativeGesture(view);
      view.dom.dispatchEvent(
        new MouseEvent('mousedown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 1,
          clientX: 105,
          clientY: 32,
        }),
      );
      await browserSelect(view, small, 2, small, 2, [6, 6]);
      firePointer(view.dom, 'pointercancel', 105, 32);
      assertReleased();
      expect(creationPropertyMemory.get('text')).toEqual(BOLD_30);
      view.dom.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'End',
          keyCode: 35,
          bubbles: true,
          cancelable: true,
        }),
      );
      await browserSelect(view, small, 3, small, 3, [7, 7]);
      await waitFor(() => {
        expect(view.state.selection.from).toBe(7);
        expect(creationPropertyMemory.get('text')).toEqual({
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontSize: 18,
        });
      });
    } finally {
      editor.cleanup();
    }
  });

  it('retires a released native gesture with no DOM selection and lets a later keyboard transition capture', async () => {
    const editor = await mountMixedFallbackEditor();
    const { view, small } = editor;
    try {
      const assertReleased = beginObservedNativeGesture(view);
      await browserSelect(view, small, 2, small, 2, [6, 6]);
      firePointer(view.dom, 'pointerup', 105, 32);
      document.getSelection()!.removeAllRanges();
      view.dom.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, button: 0 }),
      );
      expect(creationPropertyMemory.get('text')).toEqual(BOLD_30);
      assertReleased();
      view.dom.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'End',
          keyCode: 35,
          bubbles: true,
          cancelable: true,
        }),
      );
      await browserSelect(view, small, 3, small, 3, [7, 7]);
      expect(creationPropertyMemory.get('text')).toEqual({
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontSize: 18,
      });
    } finally {
      editor.cleanup();
    }
  });

  it('keeps an abandoned native gesture scoped to its destroyed editor', async () => {
    const first = await mountMixedFallbackEditor();
    try {
      const assertReleased = beginObservedNativeGesture(first.view);
      await browserSelect(first.view, first.small, 2, first.small, 2, [6, 6]);
      expect(creationPropertyMemory.get('text')).toEqual(BOLD_30);
      first.unmount();
      expect(first.view.isDestroyed).toBe(true);
      assertReleased();
    } finally {
      first.cleanup();
    }
    useEditingStore.setState({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    });
    const next = await mountMixedFallbackEditor();
    try {
      // Late release/selection events from the old editor cannot complete a
      // gesture against this newly mounted owner or suppress its keyboard capture.
      window.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));
      document.dispatchEvent(new Event('selectionchange'));
      expect(creationPropertyMemory.get('text')).toEqual(BOLD_30);
      next.view.dom.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'End',
          keyCode: 35,
          bubbles: true,
          cancelable: true,
        }),
      );
      await browserSelect(next.view, next.small, 3, next.small, 3, [7, 7]);
      expect(creationPropertyMemory.get('text')).toEqual({
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontSize: 18,
      });
    } finally {
      next.cleanup();
    }
  });

  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ] as const)(
    'retires a native gesture when focus moves to another control (released first: %s, retained DOM range: %s)',
    async (releasedFirst, retainDOMRange) => {
      const editor = await mountMixedFallbackEditor();
      const { view, small } = editor;
      const control = document.createElement('input');
      document.body.appendChild(control);
      try {
        const assertReleased = beginObservedNativeGesture(view);
        await browserSelect(view, small, 2, small, 2, [6, 6]);
        firePointer(view.dom, 'pointerup', 105, 32);
        if (releasedFirst) {
          document.getSelection()!.setBaseAndExtent(small, 2, editor.big, 0);
          view.dom.dispatchEvent(
            new MouseEvent('mouseup', { bubbles: true, button: 0 }),
          );
        }
        const selection = document.getSelection()!;
        const retained = {
          anchor: selection.anchorNode!,
          anchorOffset: selection.anchorOffset,
          head: selection.focusNode!,
          headOffset: selection.focusOffset,
        };
        if (retainDOMRange) {
          const browserFocus = control.focus.bind(control);
          // jsdom focus forcibly collapses DocumentSelection into the input.
          // Preserve the browser's retained text range at this I/O boundary only.
          vi.spyOn(control, 'focus').mockImplementation((options) => {
            browserFocus(options);
            selection.setBaseAndExtent(
              retained.anchor,
              retained.anchorOffset,
              retained.head,
              retained.headOffset,
            );
          });
        }
        control.focus();
        expect(document.activeElement).toBe(control);
        if (retainDOMRange) {
          expect([
            selection.anchorNode,
            selection.anchorOffset,
            selection.focusNode,
            selection.focusOffset,
          ]).toEqual([
            retained.anchor,
            retained.anchorOffset,
            retained.head,
            retained.headOffset,
          ]);
        }
        if (!releasedFirst)
          control.dispatchEvent(
            new MouseEvent('mouseup', { bubbles: true, button: 0 }),
          );
        expect(creationPropertyMemory.get('text')).toEqual(BOLD_30);
        await waitFor(assertReleased);
        view.focus();
        await browserSelect(view, small, 3, small, 3, [7, 7]);
        expect(creationPropertyMemory.get('text')).toEqual({
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontSize: 18,
        });
      } finally {
        control.remove();
        editor.cleanup();
      }
    },
  );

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
    const pointerDown = firePointerAtLocalPoint(
      host,
      view.dom,
      'pointerdown',
      1,
      5,
    );
    expect(pointerDown.defaultPrevented).toBe(true);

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
    stubHostGeometry(host, view.dom, shellOffset);

    firePointerAtLocalPoint(host, view.dom, 'pointerdown', 1, 5);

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
    firePointerAtLocalPoint(host, view.dom, 'pointerdown', 1, 5);
    const anchor = view.state.selection.anchor;
    expect(anchor).toBe(1);

    // pointermove towards the right edge on the host → head advances.
    firePointerAtLocalPoint(host, host, 'pointermove', 150, 5);

    const { from, to, anchor: liveAnchor, head } = view.state.selection;
    // The selection MUST now be a range (from !== to) with head > anchor.
    expect(from).not.toBe(to);
    expect(head).toBeGreaterThan(liveAnchor);
    expect(liveAnchor).toBe(anchor);
    firePointerAtLocalPoint(host, host, 'pointerup', 150, 5);
  });

  it('pointerup releases capture and stops further pointermove from updating selection', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello world');
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const host = view.dom.parentElement as HTMLElement;
    stubHostGeometry(host, view.dom as HTMLElement);

    const setPointerCapture = vi.fn();
    const releasePointerCapture = vi.fn();
    host.setPointerCapture = setPointerCapture;
    host.releasePointerCapture = releasePointerCapture;

    firePointerAtLocalPoint(host, view.dom, 'pointerdown', 1, 5);
    expect(setPointerCapture).toHaveBeenCalledExactlyOnceWith(1);
    firePointerAtLocalPoint(host, host, 'pointermove', 50, 5);
    const { from: beforeFrom, to: beforeTo } = view.state.selection;
    expect(beforeFrom).toBe(1);
    expect(beforeTo).toBeGreaterThan(beforeFrom);

    firePointerAtLocalPoint(host, host, 'pointerup', 50, 5);
    expect(releasePointerCapture).toHaveBeenCalledExactlyOnceWith(1);

    // The released drag must ignore moves to either edge, even if the second
    // move would collapse the range to its starting caret.
    for (const localX of [180, 1]) {
      firePointerAtLocalPoint(host, host, 'pointermove', localX, 5);
      expect(view.state.selection.from).toBe(beforeFrom);
      expect(view.state.selection.to).toBe(beforeTo);
    }
  });

  it('a real drag owns pointer selection and suppresses the compatibility mouse sequence', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello world');
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const host = view.dom.parentElement as HTMLElement;
    stubHostGeometry(host, view.dom as HTMLElement);

    const pointerDown = firePointerAtLocalPoint(
      host,
      view.dom,
      'pointerdown',
      1,
      5,
    );
    firePointerAtLocalPoint(host, host, 'pointermove', 150, 5);
    const expectedAnchor = view.state.selection.anchor;
    const expectedHead = view.state.selection.head;
    expect(expectedAnchor).toBe(1);
    expect(expectedHead).toBeGreaterThan(expectedAnchor);

    firePointerAtLocalPoint(host, host, 'pointerup', 150, 5);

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

    const pointerDown = firePointer(
      view.dom,
      'pointerdown',
      20 * DEFAULT_VIEWPORT.scale,
      5 * DEFAULT_VIEWPORT.scale,
      { detail: 2 },
    );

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
    // Project local (1, 0) through the current default zoom and 90° rotation.
    // It must recover the first line's start regardless of the app's default zoom.
    const scale = DEFAULT_VIEWPORT.scale;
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
        left: 50 * scale,
        top: 100 * scale,
        width: 50 * scale,
        height: 200 * scale,
        right: 100 * scale,
        bottom: 300 * scale,
        x: 50 * scale,
        y: 100 * scale,
        toJSON() {},
      }) as DOMRect;
    Object.defineProperty(view.dom, 'offsetWidth', {
      configurable: true,
      value: DOM_WIDTH,
    });

    // Screen point → local (1, 0) → line 0 start (pmPos 1).
    firePointer(view.dom, 'pointerdown', 100 * scale, 101 * scale);

    const { from, to } = view.state.selection;
    expect(from).toBe(to);
    expect(from).toBe(1);
  });
});
