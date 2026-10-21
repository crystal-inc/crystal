import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { prosemirrorJSONToYXmlFragment, ySyncPlugin } from 'y-prosemirror';
import {
  DEFAULT_TEXT_PRESET,
  editDetachedTextBody,
  textSchema,
  type TextBodyEditor,
} from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createEditingStore } from '@/features/editor/core/stores/editing';
import { captureSelectionSnapshot } from '@/features/editor/core/workspace/captureSelection';
import { createTextEditMode } from '@/features/text-editor/editMode';
import { TextEditingSession } from '@/features/text-editor/TextEditingSession';

function fragmentIn(doc: Y.Doc, name = 'text') {
  const fragment = doc.getXmlFragment(name);
  prosemirrorJSONToYXmlFragment(
    textSchema,
    {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'abc' }] },
      ],
    },
    fragment,
  );
  return fragment;
}

function fixture(existing?: Y.XmlFragment) {
  const doc = new Y.Doc();
  const fragment = existing ?? fragmentIn(doc);
  const views: EditorView[] = [];
  const hosts: HTMLElement[] = [];
  return {
    fragment,
    view() {
      const host = document.createElement('div');
      document.body.appendChild(host);
      hosts.push(host);
      const view = new EditorView(host, {
        state: EditorState.create({
          schema: textSchema,
          plugins: [ySyncPlugin(fragment)],
        }),
        dispatchTransaction(this: EditorView, tr) {
          this.updateState(this.state.apply(tr));
        },
      });
      views.push(view);
      return view;
    },
    destroy() {
      for (const view of views) if (!view.isDestroyed) view.destroy();
      for (const host of hosts) host.remove();
      doc.destroy();
    },
  };
}

function size(view: EditorView, value: number) {
  view.dispatch(
    view.state.tr.setStoredMarks([
      textSchema.marks.fontSize!.create({ value }),
    ]),
  );
}
function readSize(view: EditorView) {
  return view.state.storedMarks?.find((mark) => mark.type.name === 'fontSize')
    ?.attrs.value;
}

async function terminalFixture() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `editing-terminal-${crypto.randomUUID()}`,
  });
  const graph = doc.getPages()[0]!.sceneGraph;
  const source = new Y.Doc();
  graph.addNode({
    id: 'text',
    type: 'text',
    name: 'Text',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      text: {
        autoResize: 'auto-both',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        leadingTrim: 'none',
        hangingPunctuation: false,
        hangingList: false,
        doc: fragmentIn(source),
      },
    },
  });
  const fragment = graph.getNode('text')!.components.text!.doc;
  const captureProperties = vi.fn();
  const store = createEditingStore({
    getGraph: () => graph,
    getDocument: () => doc,
    captureProperties,
    captureSelection: captureSelectionSnapshot,
  });
  store.getState()._setNodeIdFromYjs('text');
  return { doc, graph, fragment, source, store, captureProperties };
}

describe('logical text editing lifetime', () => {
  it('aborting the current canvas retires suspended intent and releases its record synchronously', async () => {
    const f = await terminalFixture();
    const first = new AbortController();
    const second = new AbortController();
    const remove = vi.spyOn(first.signal, 'removeEventListener');
    const off = vi.spyOn(f.doc.ydoc, 'off');
    const current = {
      signal: first.signal,
      isCurrent: () => !first.signal.aborted,
    };
    const session = f.store
      .getState()
      .getTextEditingSession('text', f.fragment, current)!;
    const retire = vi.spyOn(session, 'retire');
    const viewFixture = fixture(f.fragment);
    const version = f.graph.getVersion();
    try {
      const view = viewFixture.view();
      const lease = session.mount(view);
      size(view, 14);
      lease.release(view);
      first.abort();
      expect(retire).toHaveBeenCalledTimes(1);
      expect(remove.mock.calls.some(([event]) => event === 'abort')).toBe(true);
      expect(off.mock.calls.some(([event]) => event === 'destroy')).toBe(true);
      expect(f.store.getState().nodeId).toBe('text');
      expect(f.store.getState().lastEntrySource).toBe('yjs');
      expect(f.captureProperties).not.toHaveBeenCalled();
      expect(f.graph.getVersion()).toBe(version);
      expect(f.doc.getLocalEditingNodeId()).toBeNull();
      const replacement = f.store
        .getState()
        .getTextEditingSession('text', f.fragment, {
          signal: second.signal,
          isCurrent: () => true,
        })!;
      expect(replacement).not.toBe(session);
      expect(retire).toHaveBeenCalledTimes(1);
      expect(replacement.mount(viewFixture.view()).resumed).toBe(false);
      f.store.getState().exitEditingSilently();
      expect(retire).toHaveBeenCalledTimes(1);
    } finally {
      f.store.getState().exitEditingSilently();
      vi.restoreAllMocks();
      viewFixture.destroy();
      f.source.destroy();
      await f.doc.destroy();
    }
  });

  it('replacing an owner detaches its terminal listeners and a stale abort cannot retire the new intent', async () => {
    const f = await terminalFixture();
    const first = new AbortController();
    const second = new AbortController();
    const remove = vi.spyOn(first.signal, 'removeEventListener');
    const firstSession = f.store
      .getState()
      .getTextEditingSession('text', f.fragment, {
        signal: first.signal,
        isCurrent: () => true,
      })!;
    const retireFirst = vi.spyOn(firstSession, 'retire');
    try {
      const currentOwner = { signal: second.signal, isCurrent: () => true };
      const secondSession = f.store
        .getState()
        .getTextEditingSession('text', f.fragment, currentOwner)!;
      const retireSecond = vi.spyOn(secondSession, 'retire');
      expect(retireFirst).toHaveBeenCalledTimes(1);
      expect(remove.mock.calls.some(([event]) => event === 'abort')).toBe(true);
      first.abort();
      expect(retireSecond).not.toHaveBeenCalled();
      expect(
        f.store
          .getState()
          .getTextEditingSession('text', f.fragment, currentOwner),
      ).toBe(secondSession);
      second.abort();
      expect(retireSecond).toHaveBeenCalledTimes(1);
      f.store.getState().exitEditingSilently();
      expect(retireSecond).toHaveBeenCalledTimes(1);
    } finally {
      f.store.getState().exitEditingSilently();
      vi.restoreAllMocks();
      f.source.destroy();
      await f.doc.destroy();
    }
  });

  it('declines an owner aborted synchronously during its initial source check', async () => {
    const f = await terminalFixture();
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, 'removeEventListener');
    try {
      expect(
        f.store.getState().getTextEditingSession('text', f.fragment, {
          signal: controller.signal,
          isCurrent() {
            controller.abort();
            return true;
          },
        }),
      ).toBeNull();
      expect(remove.mock.calls.some(([event]) => event === 'abort')).toBe(true);
    } finally {
      f.store.getState().exitEditingSilently();
      vi.restoreAllMocks();
      f.source.destroy();
      await f.doc.destroy();
    }
  });

  it('destroying an ownerless document eagerly retires intent and releases the outer record', async () => {
    const f = await terminalFixture();
    const session = f.store
      .getState()
      .getTextEditingSession('text', f.fragment)!;
    const retire = vi.spyOn(session, 'retire');
    try {
      await f.doc.destroy();
      expect(retire).toHaveBeenCalledTimes(1);
      expect(
        f.store.getState().getTextEditingSession('text', f.fragment),
      ).toBeNull();
      f.store.getState().exitEditingSilently();
      expect(retire).toHaveBeenCalledTimes(1);
      expect(f.captureProperties).not.toHaveBeenCalled();
    } finally {
      f.store.getState().exitEditingSilently();
      vi.restoreAllMocks();
      f.source.destroy();
      await f.doc.destroy();
    }
  });

  it('a late physical release cannot overwrite the replacement presentation', () => {
    const f = fixture();
    const session = new TextEditingSession(f.fragment, () => true);
    try {
      const first = f.view();
      const old = session.mount(first);
      size(first, 14);
      old.release(first);
      const second = f.view();
      const current = session.mount(second);
      expect(current.resumed).toBe(true);
      expect(readSize(second)).toBe(14);
      size(second, 30);
      current.release(second);
      size(first, 44);
      old.release(first);
      const third = f.view();
      expect(session.mount(third).resumed).toBe(true);
      expect(readSize(third)).toBe(30);
    } finally {
      session.retire();
      f.destroy();
    }
  });

  it('a retired logical owner cannot be revived by a later physical cleanup', () => {
    const f = fixture();
    let current = true;
    const session = new TextEditingSession(f.fragment, () => current);
    try {
      const first = f.view();
      const old = session.mount(first);
      size(first, 14);
      old.release(first);
      current = false;
      expect(session.mount(f.view()).resumed).toBe(false);
      current = true;
      old.release(first);
      const next = f.view();
      expect(session.mount(next).resumed).toBe(false);
      expect(next.state.storedMarks).toBeNull();
    } finally {
      session.retire();
      f.destroy();
    }
  });

  it('missing relative anchors retain fresh current-content selection without replaying entry selection', () => {
    const f = fixture();
    const session = new TextEditingSession(f.fragment, () => true);
    try {
      const first = f.view();
      const lease = session.mount(first);
      size(first, 14);
      lease.release(first);
      first.destroy();
      f.fragment.delete(0, f.fragment.length);
      prosemirrorJSONToYXmlFragment(
        textSchema,
        {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'received' }],
            },
          ],
        },
        f.fragment,
      );
      const next = f.view();
      expect(session.mount(next).resumed).toBe(true);
      expect(next.state.doc.textContent).toBe('received');
      expect(next.state.selection.empty).toBe(true);
      expect(readSize(next)).toBe(14);
    } finally {
      session.retire();
      f.destroy();
    }
  });

  it.each([
    'entry',
    'exit',
    'yjs-target',
    'document',
    'page',
    'fragment',
    'owner',
    'abort',
  ] as const)(
    'a %s boundary retires the previous editing intent',
    async (boundary) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `editing-${crypto.randomUUID()}`,
      });
      const other = await WorkspaceTesting.open({
        workspaceId: `other-${crypto.randomUUID()}`,
      });
      let currentDoc = doc;
      let graph = doc.getPages()[0]!.sceneGraph;
      const source = new Y.Doc();
      const fragment = fragmentIn(source);
      graph.addNode({
        id: 'text',
        type: 'text',
        name: 'Text',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          text: {
            autoResize: 'auto-both',
            verticalAlign: 'top',
            textTruncation: 'none',
            maxLines: null,
            leadingTrim: 'none',
            hangingPunctuation: false,
            hangingList: false,
            doc: fragment,
          },
        },
      });
      const canonical = graph.getNode('text')!.components.text!.doc;
      const controller = new AbortController();
      const owner = { signal: controller.signal, isCurrent: () => true };
      const store = createEditingStore({
        getGraph: () => graph,
        getDocument: () => currentDoc,
        captureProperties() {},
        captureSelection: captureSelectionSnapshot,
      });
      store.getState()._setNodeIdFromYjs('text');
      const session = store
        .getState()
        .getTextEditingSession('text', canonical, owner);
      const f = fixture(canonical);
      try {
        if (!session) throw new Error('Fixture has no current editing owner');
        expect(
          store.getState().getTextEditingSession('text', canonical, owner),
        ).toBe(session);
        const view = f.view();
        const lease = session.mount(view);
        size(view, 14);
        lease.release(view);
        const before = f.view();
        const beforeLease = session.mount(before);
        expect(beforeLease.resumed).toBe(true);
        expect(readSize(before)).toBe(14);
        beforeLease.release(before);
        const stale = new AbortController();
        stale.abort();
        expect(
          store.getState().getTextEditingSession('text', canonical, {
            signal: stale.signal,
            isCurrent: () => false,
          }),
        ).toBeNull();
        expect(
          store.getState().getTextEditingSession('text', canonical, owner),
        ).toBe(session);
        if (boundary === 'entry') store.getState().enterEditing('text');
        if (boundary === 'exit') store.getState().exitEditingSilently();
        if (boundary === 'yjs-target')
          store.getState()._setNodeIdFromYjs('other');
        if (boundary === 'document') currentDoc = other;
        if (boundary === 'page')
          graph = doc.getPage(doc.addPage('Second'))!.sceneGraph;
        if (boundary === 'fragment') {
          const text = graph.getNode('text')!.components.text!;
          // A replacement with identical content rebuilds the same body
          // document (its carrier is deterministic), so the new body differs.
          const replacement = fragmentIn(source, 'new');
          replacement.insert(replacement.length, [
            new Y.XmlElement('paragraph'),
          ]);
          graph.removeComponent('text', 'text');
          graph.updateComponent('text', 'text', {
            ...text,
            doc: replacement,
          });
          expect(graph.getNode('text')!.components.text!.doc).not.toBe(
            canonical,
          );
        }
        if (boundary === 'owner')
          store
            .getState()
            .getTextEditingSession('text', canonical, { ...owner });
        if (boundary === 'abort') controller.abort();
        expect(session.mount(f.view()).resumed).toBe(false);
      } finally {
        store.getState().exitEditingSilently();
        session?.retire();
        f.destroy();
        source.destroy();
        await doc.destroy();
        await other.destroy();
      }
    },
  );

  it('an old mount release leaves the current mode editor and focus work alive', () => {
    const f = fixture();
    const mode = createTextEditMode(() => {});
    const hosts = [
      document.createElement('div'),
      document.createElement('div'),
    ];
    document.body.append(...hosts);
    const options = {
      nodeId: 'text',
      fragment: f.fragment,
      editTextBody: (edit: Parameters<TextBodyEditor>[0]) => {
        editDetachedTextBody(f.fragment, edit);
        return true;
      },
      preset: DEFAULT_TEXT_PRESET,
      autoResize: 'auto-both' as const,
      onExit() {},
      onUndo() {},
      onRedo() {},
      undoManager: null,
      entrySource: 'user' as const,
    };
    try {
      const oldRelease = mode
        .getState()
        .mount({ ...options, hostElement: hosts[0]! });
      const oldView = mode.getState().mountedEditor!.view;
      const release = mode
        .getState()
        .mount({ ...options, hostElement: hosts[1]! });
      const current = mode.getState().mountedEditor!.view;
      expect(oldView.isDestroyed).toBe(true);
      oldRelease();
      expect(mode.getState().mountedEditor?.view).toBe(current);
      expect(current.isDestroyed).toBe(false);
      release();
      expect(current.isDestroyed).toBe(true);
      expect(mode.getState().pendingFocusRaf).toBeNull();
    } finally {
      mode.getState().unmount();
      hosts.forEach((host) => host.remove());
      f.destroy();
    }
  });
});
