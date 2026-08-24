/// <reference types="@figma/plugin-typings" />

/**
 * A whole subtree crossing in ONE frame, in both directions.
 *
 * Every operation in a frame names the sibling it should sit after rather than a
 * number, because the two files do not hold the same content. A subtree is the
 * case where that anchor names something that does not exist yet: the container
 * and every one of its children arrive together, so each child's anchor names a
 * sibling the same frame is about to create. The figma client settles every seat
 * in a frame BEFORE it applies any of it — `edit` takes a synchronous closure
 * and reading a parent's children is asynchronous — so answering from the
 * document as it is at that moment resolved each anchor to nothing, seated every
 * child first, and delivered a container's children in the reverse of the order
 * they were drawn in.
 *
 * These cases are through the real figma client, the real SDK adapter and the
 * real session — the harness CRY-171 established — because that is the only
 * place the far side's actual content can be looked at. A suite that stops at a
 * fake client can prove Crystal ASKED for the right order and never that
 * anything arrived in it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FakeNode } from '@crystal/universal-plugin/testing/figma';
import { pairFigma, type PairedFigma } from './_pairedFigma';
import { documentNode } from '../session/_fakeDocument';

/** Names of a figma node's children, top level first. */
const childNames = (node: { readonly children?: readonly { readonly name: string }[] } | undefined): readonly string[] =>
  (node?.children ?? []).map((child) => child.name);

/**
 * Nothing is left to say, in EITHER direction.
 *
 * "Both documents match" is a weaker claim and this bug produced it: an
 * oscillation converges over and over. So the assertion is that another settle
 * carries no frame at all, that Crystal holds no outstanding operation, and that
 * it has cut nothing — a pairing re-deriving the same work every pass fails the
 * first of those however well the two files agree.
 */
async function expectQuiet(paired: PairedFigma): Promise<void> {
  const fromCrystal = paired.sent.length;
  const fromClient = paired.clientKinds.length;
  await paired.settle();
  expect(paired.sent.length, 'Crystal is still sending').toBe(fromCrystal);
  expect(paired.clientKinds.length, 'the client is still sending').toBe(fromClient);
  expect(paired.pairing()?.pendingClientOperations).toEqual([]);
  expect(paired.pairing()?.rejected).toEqual([]);
}

describe('a subtree created in Crystal', () => {
  let paired: PairedFigma | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    paired?.dispose();
    paired = undefined;
    vi.useRealTimers();
  });

  it('builds the container ONCE, with its children in the order Crystal holds them', async () => {
    paired = await pairFigma();
    paired.draw(documentNode('doc-card', { kind: 'frame', properties: { name: 'Card' } }));
    paired.draw(documentNode('doc-a', { parentId: 'doc-card', index: 0, properties: { name: 'Title' } }));
    paired.draw(documentNode('doc-b', { parentId: 'doc-card', index: 1, properties: { name: 'Body' } }));
    paired.draw(documentNode('doc-c', { parentId: 'doc-card', index: 2, properties: { name: 'Footer' } }));
    await paired.settle();

    // ONE of it. A second copy is the half of this defect a designer sees first.
    expect(paired.nodes().map((node) => node.name)).toEqual(['Card']);
    // And in the order it was drawn in. Reading the anchors against a document
    // where none of the frame had happened yet seated every child first, so this
    // read back `Footer, Body, Title`.
    expect(childNames(paired.named('Card'))).toEqual(['Title', 'Body', 'Footer']);

    await expectQuiet(paired);
  });

  it('carries a container inside a container, all the way down', async () => {
    paired = await pairFigma();
    paired.draw(documentNode('doc-outer', { kind: 'frame', properties: { name: 'Outer' } }));
    paired.draw(documentNode('doc-first', { parentId: 'doc-outer', index: 0, properties: { name: 'First' } }));
    paired.draw(documentNode('doc-inner', { kind: 'frame', parentId: 'doc-outer', index: 1, properties: { name: 'Inner' } }));
    paired.draw(documentNode('doc-leaf-a', { parentId: 'doc-inner', index: 0, properties: { name: 'Leaf A' } }));
    paired.draw(documentNode('doc-leaf-b', { parentId: 'doc-inner', index: 1, properties: { name: 'Leaf B' } }));
    await paired.settle();

    expect(paired.nodes().map((node) => node.name)).toEqual(['Outer']);
    // Depth is where the reversal compounded: the inner container was seated
    // before its own sibling AND its children arrived backwards inside it.
    expect(childNames(paired.named('Outer'))).toEqual(['First', 'Inner']);
    expect(childNames(paired.named('Inner'))).toEqual(['Leaf A', 'Leaf B']);

    await expectQuiet(paired);
  });

  it('puts a whole page of top-level elements in order, and makes the page once', async () => {
    // The top level of a page is the same question asked of a different list,
    // and it is answered on a different path — a node with no parent is placed
    // on its page AFTER the edit, because the staged stream cannot name a page.
    // Making the page in the same frame is what proves the two agree.
    paired = await pairFigma();
    paired.document.addPage('doc-explorations', 'Explorations');
    paired.document.add(documentNode('doc-one', { pageId: 'doc-explorations', index: 0, properties: { name: 'One' } }));
    paired.document.add(documentNode('doc-two', { pageId: 'doc-explorations', index: 1, properties: { name: 'Two' } }));
    paired.document.add(documentNode('doc-three', { pageId: 'doc-explorations', index: 2, properties: { name: 'Three' } }));
    await paired.settle();

    const made = paired.pages().filter((page) => page.name === 'Explorations');
    expect(made).toHaveLength(1);
    expect(made[0]!.children.map((child) => child.name)).toEqual(['One', 'Two', 'Three']);

    await expectQuiet(paired);
  });

  it('lands a node moved FORWARD past a sibling where Crystal put it', async () => {
    // The other half of the same arithmetic, and the one that survives after the
    // subtree has landed: figma takes a node out of its position before putting
    // it back, so an index counted while the node is still in the list is one
    // seat too far right — visible only when the node currently sits BEFORE its
    // anchor.
    // Drawn one at a time, so that the state this case MOVES from is right
    // whatever the subtree cases above are doing. A setup that shared their
    // frame would fail here for their reason and say nothing about the move.
    paired = await pairFigma();
    paired.draw(documentNode('doc-card', { kind: 'frame', properties: { name: 'Card' } }));
    await paired.settle();
    for (const [id, name, index] of [
      ['doc-a', 'A', 0],
      ['doc-b', 'B', 1],
      ['doc-c', 'C', 2],
    ] as const) {
      paired.draw(documentNode(id, { parentId: 'doc-card', index, properties: { name } }));
      await paired.settle();
    }
    expect(childNames(paired.named('Card'))).toEqual(['A', 'B', 'C']);

    // A → immediately after B, which is [A,B,C] → [B,A,C].
    await paired.document.port.applyOperations(
      'Reorder',
      [],
      [
        {
          kind: 'place',
          nodeId: 'doc-a',
          pageId: paired.document.pages()[0]!.id,
          parentId: 'doc-card',
          after: 'doc-b',
        },
      ],
      'settle',
    );
    await paired.settle();

    expect(childNames(paired.named('Card'))).toEqual(['B', 'A', 'C']);
    await expectQuiet(paired);
  });

  it('lands a node moved PAST TWO siblings, with something still behind it', async () => {
    // A reorder reaches the client as a run of placements, so this is the same
    // rule asked of a longer one — and with a sibling still behind the moved
    // node, so a seat one too far right lands it somewhere a shorter list would
    // have clamped harmlessly.
    paired = await pairFigma();
    paired.draw(documentNode('doc-card', { kind: 'frame', properties: { name: 'Card' } }));
    await paired.settle();
    for (const [id, name, index] of [
      ['doc-a', 'A', 0],
      ['doc-b', 'B', 1],
      ['doc-c', 'C', 2],
      ['doc-d', 'D', 3],
    ] as const) {
      paired.draw(documentNode(id, { parentId: 'doc-card', index, properties: { name } }));
      await paired.settle();
    }
    expect(childNames(paired.named('Card'))).toEqual(['A', 'B', 'C', 'D']);

    // A → immediately after C, which is [A,B,C,D] → [B,C,A,D].
    await paired.document.port.applyOperations(
      'Reorder',
      [],
      [
        {
          kind: 'place',
          nodeId: 'doc-a',
          pageId: paired.document.pages()[0]!.id,
          parentId: 'doc-card',
          after: 'doc-c',
        },
      ],
      'settle',
    );
    await paired.settle();

    expect(childNames(paired.named('Card'))).toEqual(['B', 'C', 'A', 'D']);
    await expectQuiet(paired);
  });
});

describe('a subtree created in figma', () => {
  let paired: PairedFigma | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    paired?.dispose();
    paired = undefined;
    vi.useRealTimers();
  });

  it('arrives in Crystal once, in order, and both sides then go quiet', async () => {
    paired = await pairFigma();
    const drawn: FakeNode[] = [];
    /**
     * One node, made and parented the way a designer's hand makes it.
     *
     * `appendChild` is OPTIONAL on the fake's node — a rectangle genuinely has
     * none — so a container that cannot take children is a mistake in the test
     * rather than something to work around silently.
     */
    const make = (type: string, name: string, parent: { appendChild?: (node: FakeNode) => void }): FakeNode => {
      const node = paired!.figma.makeNode(type);
      node.name = name;
      if (parent.appendChild === undefined) throw new Error(`${name} was given a parent that holds no children`);
      parent.appendChild(node);
      drawn.push(node);
      return node;
    };

    const card = make('FRAME', 'Card', paired.figma.page);
    make('RECTANGLE', 'Title', card);
    make('RECTANGLE', 'Body', card);
    const inner = make('FRAME', 'Inner', card);
    make('RECTANGLE', 'Leaf', inner);

    // figma announces a creation per node, which is how a designer pasting a
    // subtree reaches this code.
    paired.announce(
      drawn.map((node) => ({ type: 'CREATE', id: node.id, node, origin: 'LOCAL' }) as unknown as DocumentChange),
    );
    await paired.settle();

    const byName = new Map(
      paired.document.nodes().map((node) => [String(node.properties.name), node] as const),
    );
    const childrenOf = (name: string | null): readonly string[] => {
      const parentId = name === null ? null : byName.get(name)?.id ?? null;
      return paired!.document
        .nodes()
        .filter((node) => (node.parentId ?? null) === parentId)
        .sort((left, right) => left.index - right.index)
        .map((node) => String(node.properties.name));
    };

    // Once each, nested as figma nests them, in figma's order.
    expect(childrenOf(null)).toEqual(['Card']);
    expect(childrenOf('Card')).toEqual(['Title', 'Body', 'Inner']);
    expect(childrenOf('Inner')).toEqual(['Leaf']);

    await expectQuiet(paired);
  });
});
