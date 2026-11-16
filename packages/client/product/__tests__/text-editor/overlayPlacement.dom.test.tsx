/**
 * The text editor overlay sits where the canvas DRAWS the node: the effective
 * scene, auto layout settled privately included — not where the document
 * last stored the node.
 */
import { afterEach, expect, it } from 'vitest';
import { act, waitFor } from '@testing-library/react';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { renderWithDoc } from '../_test-utils';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useTextEditMode } from '@/features/text-editor/editMode';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';

function fragment(text: string): Y.XmlFragment {
  const target = new Y.Doc().get('src', Y.XmlFragment);
  prosemirrorJSONToYXmlFragment(
    textSchema,
    textSchema.nodes
      .doc!.create(null, [
        textSchema.nodes.paragraph!.create(null, textSchema.text(text)),
      ])
      .toJSON(),
    target,
  );
  return target;
}

afterEach(() => {
  useEditingStore.setState({ nodeId: null });
  useSceneStore.setState({ graph: null } as never);
  setCurrentLocalScene(null);
});

it('places the editor where auto layout draws the text, and follows it', async () => {
  const { doc } = await renderWithDoc(<TextEditorOverlay />);
  const page = doc.getPages()[0]!;
  useSceneStore.setState({ graph: page.sceneGraph } as never);
  useViewportStore.setState({ x: 0, y: 0, scale: 1 });
  const nodeId = 'headline';
  page.sceneGraph.addNode({
    id: nodeId,
    type: 'text',
    name: 'Headline',
    parentId: null,
    components: {
      // Where the document last stored it…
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
        doc: fragment('Learning that looks back at you.'),
      },
    },
  });
  // …and where its layout, settled privately, draws it.
  const scene = new LocalScene(page.sceneGraph);
  const layout = scene.forOwner('scene-geometry', {
    role: 'derived-background',
  });
  layout.overrideNode(nodeId, { transform: { x: 120, y: 80, width: 260 } });
  setCurrentLocalScene(scene);

  act(() => useEditingStore.getState().enterEditing(nodeId));
  await waitFor(() =>
    expect(useTextEditMode.getState().mountedEditor).toBeTruthy(),
  );
  const host = () =>
    useTextEditMode.getState().mountedEditor!.view.dom.parentElement!;
  expect(host().style.left).toBe('120px');
  expect(host().style.top).toBe('80px');
  expect(host().style.width).toBe('260px');

  act(() => layout.overrideNode(nodeId, { transform: { x: 160 } }));
  await waitFor(() => expect(host().style.left).toBe('160px'));
});
