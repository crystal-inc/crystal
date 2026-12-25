import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { setPlainTextOnYFragment } from '@repo/engine/nodes';
import {
  applyPatch,
  diff,
  fromWorkspace,
  withNode,
  withoutNode,
  type CrystalDocument,
  type CrystalNode,
} from '@repo/crystal-format';
import type { SceneGraph } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { analyzeLiveProject } from '@/features/code-link/application/analyzeLiveProject';
import {
  isVariantOf,
  makeLive,
} from '@/features/code-link/application/makeLive';
import { variantIds } from '@/features/code-link/application/variantIds';
import { compareProject } from '@/features/code-link/application/compareProject';
import { readContract } from '@/features/code-link/application/savedLink';
import { fakeProject } from './_fakeProject';

describe('which layer of a variant is which of the page', () => {
  type Card = readonly [id: string, name: string, says?: string];

  /** A page with these cards side by side, each with one text in it. */
  function page(...cards: Card[]): SceneGraph {
    const nodes = new Map<string, unknown>();
    const texts = new Y.Doc();
    for (const [id, name, says] of cards) {
      nodes.set(id, { id, name, type: 'frame', components: {} });
      if (says === undefined) continue;
      const doc = texts.getXmlFragment(id);
      setPlainTextOnYFragment(doc, says);
      const text = { id: `${id}-text`, name: 'Title', type: 'text' };
      nodes.set(text.id, { ...text, components: { text: { doc } } });
    }
    return {
      getNode: (id: string) => nodes.get(id),
      getRootIds: () => cards.map(([id]) => id),
      getChildIds: (id: string) =>
        nodes.has(`${id}-text`) ? [`${id}-text`] : [],
    } as never;
  }
  /** The pairs of cards; the text in a card is paired exactly when the card is. */
  function pairsOf(from: SceneGraph, to: SceneGraph) {
    const pairs = [...variantIds(from, to)];
    const cards = pairs.filter(([id]) => !id.endsWith('-text'));
    const texts = pairs.filter(([id]) => id.endsWith('-text'));
    expect(texts).toEqual(
      cards.map(([id, other]) => [`${id}-text`, `${other}-text`]),
    );
    return Object.fromEntries(cards);
  }

  const PLANS = page(
    ['1', 'Basic', 'Basic'],
    ['2', 'Pro', 'Pro'],
    ['3', 'Team', 'Team'],
  );
  it.each<[string, Card[], Record<string, string>]>([
    [
      'by name in another order',
      [
        ['b', 'Pro', 'Pro'],
        ['c', 'Team', 'Team'],
        ['a', 'Basic', 'Basic'],
      ],
      { 1: 'a', 2: 'b', 3: 'c' },
    ],
    [
      'by place when one was renamed',
      [
        ['a', 'Free', 'Free'],
        ['b', 'Pro', 'Pro'],
        ['c', 'Team', 'Team'],
      ],
      { 1: 'a', 2: 'b', 3: 'c' },
    ],
    [
      'not for one that is gone',
      [
        ['b', 'Pro', 'Pro'],
        ['c', 'Team', 'Team'],
      ],
      { 2: 'b', 3: 'c' },
    ],
    [
      'not for one renamed while another one was deleted',
      [
        ['b', 'Plus', 'Plus'],
        ['c', 'Team', 'Team'],
      ],
      { 3: 'c' },
    ],
    [
      'not for one renamed while another one was added',
      [
        ['x', 'New', 'New'],
        ['a', 'Free', 'Free'],
        ['b', 'Pro', 'Pro'],
        ['c', 'Team', 'Team'],
      ],
      { 2: 'b', 3: 'c' },
    ],
  ])('is found %s', (_, cards, pairs) => {
    expect(pairsOf(PLANS, page(...cards))).toEqual(pairs);
  });

  const CARDS = page(
    ['1', 'Card', 'Basic'],
    ['2', 'Card', 'Pro'],
    ['3', 'Card', 'Team'],
  );
  it.each<[string, Card[], Record<string, string>]>([
    [
      'the first one is deleted',
      [
        ['b', 'Card', 'Pro'],
        ['c', 'Card', 'Team'],
      ],
      { 2: 'b', 3: 'c' },
    ],
    [
      'the middle one is deleted',
      [
        ['a', 'Card', 'Basic'],
        ['c', 'Card', 'Team'],
      ],
      { 1: 'a', 3: 'c' },
    ],
    [
      'the last one is deleted',
      [
        ['a', 'Card', 'Basic'],
        ['b', 'Card', 'Pro'],
      ],
      { 1: 'a', 2: 'b' },
    ],
    [
      'one is deleted and another one says something new',
      [
        ['b', 'Card', 'Plus'],
        ['c', 'Card', 'Team'],
      ],
      { 3: 'c' },
    ],
    [
      'one is added at the front',
      [
        ['x', 'Card', 'Free'],
        ['a', 'Card', 'Basic'],
        ['b', 'Card', 'Pro'],
        ['c', 'Card', 'Team'],
      ],
      { 1: 'a', 2: 'b', 3: 'c' },
    ],
    [
      'one is there twice',
      [
        ['a', 'Card', 'Basic'],
        ['x', 'Card', 'Basic'],
        ['b', 'Card', 'Pro'],
        ['c', 'Card', 'Team'],
      ],
      { 2: 'b', 3: 'c' },
    ],
    [
      'one is renamed',
      [
        ['a', 'Card', 'Basic'],
        ['b', 'Featured', 'Pro'],
        ['c', 'Card', 'Team'],
      ],
      { 1: 'a', 2: 'b', 3: 'c' },
    ],
    [
      'the first one is deleted and a new one comes last',
      [
        ['b', 'Card', 'Pro'],
        ['c', 'Card', 'Team'],
        ['x', 'Featured', 'Free'],
      ],
      { 2: 'b', 3: 'c' },
    ],
    [
      'two are swapped',
      [
        ['b', 'Card', 'Pro'],
        ['a', 'Card', 'Basic'],
        ['c', 'Card', 'Team'],
      ],
      { 1: 'a', 2: 'b', 3: 'c' },
    ],
    [
      'two are swapped and the third says something new',
      [
        ['b', 'Card', 'Pro'],
        ['a', 'Card', 'Basic'],
        ['c', 'Card', 'Company'],
      ],
      { 1: 'a', 2: 'b', 3: 'c' },
    ],
    // nothing else is left to go by than their order
    [
      'all say something new',
      [
        ['a', 'Card', 'Free'],
        ['b', 'Card', 'Plus'],
        ['c', 'Card', 'Company'],
      ],
      { 1: 'a', 2: 'b', 3: 'c' },
    ],
  ])('is found among cards of one name when %s', (_, cards, pairs) => {
    expect(pairsOf(CARDS, page(...cards))).toEqual(pairs);
  });

  it('is not found for cards that say nothing, when one is gone', () => {
    const blank = page(['1', 'Card'], ['2', 'Card'], ['3', 'Card']);
    expect(pairsOf(blank, page(['b', 'Card'], ['c', 'Card']))).toEqual({});
  });

  it('tells instances of one component apart by their own values', () => {
    const instances = (...cards: [id: string, plan: string][]) =>
      ({
        getNode: (id: string) => {
          const plan = cards.find(([card]) => card === id)?.[1];
          const values = { name: plan };
          return {
            id,
            name: 'Card',
            type: 'frame',
            components: { componentProperties: { values } },
          };
        },
        getRootIds: () => cards.map(([id]) => id),
        getChildIds: () => [],
      }) as never;
    expect(
      Object.fromEntries(
        variantIds(
          instances(['1', 'Basic'], ['2', 'Pro']),
          instances(['b', 'Pro']),
        ),
      ),
    ).toEqual({ 2: 'b' });
  });
});

describe('variants and Make live', () => {
  it.each([
    ['the component’s own card', 'Starter'],
    ['a card that is only an instance of it', 'Studio'],
  ])(
    'turns a variant of the linked page into the code, and the linked page follows it: %s',
    async (_, plan) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `code-link-${crypto.randomUUID()}`,
      });
      const project = fakeProject();
      const opened = await analyzeLiveProject({
        doc,
        projectId: 'p1',
        name: 'Pricing',
        link: project,
      });
      const linked = doc.getPage(opened.pageId)!.sceneGraph;

      // the designer works on a copy of the page
      const variantId = doc.duplicatePage(
        opened.pageId,
        'Pricing — renamed plan',
      );
      const variant = doc.getPage(variantId)!.sceneGraph;
      expect(isVariantOf(doc, opened.pageId, variantId)).toBe(true);
      const pairs = variantIds(linked, variant);
      // a plan card is an instance; its name is the instance's own property
      const before = fromWorkspace(doc);
      const card = [...before.nodes.values()].find(
        (n) =>
          n.pageId === opened.pageId &&
          (n.attrs.props as { name?: string } | undefined)?.name === plan,
      )!;
      expect(pairs.has(card.id)).toBe(true);
      const node = before.nodes.get(pairs.get(card.id)!)!;
      const after = withNode(before, {
        ...node,
        attrs: { ...node.attrs, props: { name: 'Solo' } },
      });
      await applyPatch(doc, diff(before, after), {
        label: 'Rename plan',
        authority: { kind: 'user' },
      });

      const outcome = await makeLive(
        doc,
        project,
        (await readContract(project))!,
        variantId,
      );
      expect(outcome.plan.conflicts).toEqual([]);
      // the code is the variant now
      expect(project.files.get('src/app.js')).toContain("'Solo'");
      // the linked page followed, the variant stays, and everything agrees
      expect(fromWorkspace(doc).nodes.get(card.id)?.attrs.props).toEqual({
        name: 'Solo',
      });
      expect(doc.getPage(variantId)).toBeDefined();
      const saved = await readContract(project);
      expect(saved?.link?.pageId).toBe(opened.pageId);
      expect(
        (await compareProject(doc, project, saved!)).report.violations,
      ).toEqual([]);
    },
  );

  it.each<
    [
      string,
      (d: CrystalDocument, cards: CrystalNode[]) => CrystalDocument,
      string[],
    ]
  >([
    [
      'that was deleted',
      (d, [first]) => withoutNode(d, first!.id),
      ['it could not be matched to a layer of the linked page'],
    ],
    [
      'that it was swapped with',
      (d, [first]) => withNode(d, first!),
      ['its layers are in another order'],
    ],
  ])(
    'writes nothing of a card into the place of another one %s',
    async (_, edit, left) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `code-link-${crypto.randomUUID()}`,
      });
      const project = fakeProject();
      const opened = await analyzeLiveProject({
        doc,
        projectId: 'p1',
        name: 'Pricing',
        link: project,
      });
      const cardsOn = (design: CrystalDocument, pageId: string) =>
        [...design.nodes.values()].filter(
          (n) => n.pageId === pageId && n.attrs.props,
        );
      const change = async (
        edit: (design: CrystalDocument) => CrystalDocument,
      ) => {
        const before = fromWorkspace(doc);
        await applyPatch(doc, diff(before, edit(before)), {
          label: 'Edit',
          authority: { kind: 'user' },
        });
      };
      // both cards have one name, as copies of a card do
      await change((design) =>
        cardsOn(design, opened.pageId).reduce(
          (d, n) => withNode(d, { ...n, attrs: { ...n.attrs, name: 'Card' } }),
          design,
        ),
      );
      const variantId = doc.duplicatePage(opened.pageId, 'Pricing, one plan');
      await change((design) => edit(design, cardsOn(design, variantId)));
      const code = project.files.get('src/app.js');

      const outcome = await makeLive(
        doc,
        project,
        (await readContract(project))!,
        variantId,
      );
      expect(project.files.get('src/app.js')).toBe(code);
      expect(outcome.plan).toEqual({ edits: [], agent: [], conflicts: [] });
      expect(outcome.notCarried.map((n) => n.what)).toEqual(left);
    },
  );

  it('writes nothing while the code changed the same value as the variant', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `code-link-${crypto.randomUUID()}`,
    });
    const project = fakeProject();
    const opened = await analyzeLiveProject({
      doc,
      projectId: 'p1',
      name: 'Pricing',
      link: project,
    });
    const variantId = doc.duplicatePage(opened.pageId, 'Pricing, renamed');
    const before = fromWorkspace(doc);
    const cards = [...before.nodes.values()].filter(
      (n) =>
        n.pageId === variantId &&
        ['Starter', 'Studio'].includes(
          (n.attrs.props as { name?: string } | undefined)?.name ?? '',
        ),
    );
    expect(cards).toHaveLength(2);
    const after = cards.reduce(
      (d, card, i) =>
        withNode(d, {
          ...card,
          attrs: { ...card.attrs, props: { name: ['Solo', 'Team'][i] } },
        }),
      before,
    );
    await applyPatch(doc, diff(before, after), {
      label: 'Rename plans',
      authority: { kind: 'user' },
    });
    project.files.set(
      'src/app.js',
      project.files.get('src/app.js')!.replace("'Starter'", "'Basic'"),
    );
    const code = project.files.get('src/app.js');

    const outcome = await makeLive(
      doc,
      project,
      (await readContract(project))!,
      variantId,
    );
    expect(outcome.plan.conflicts).toHaveLength(1);
    expect(project.files.get('src/app.js')).toBe(code);
  });

  it('leaves the project linked to its page when it stops after the code was written', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `code-link-${crypto.randomUUID()}`,
    });
    const project = fakeProject();
    const opened = await analyzeLiveProject({
      doc,
      projectId: 'p1',
      name: 'Pricing',
      link: project,
    });
    const variantId = doc.duplicatePage(opened.pageId, 'Pricing, renamed');
    const before = fromWorkspace(doc);
    const card = [...before.nodes.values()].find(
      (n) =>
        n.pageId === variantId &&
        (n.attrs.props as { name?: string } | undefined)?.name === 'Studio',
    )!;
    await applyPatch(
      doc,
      diff(
        before,
        withNode(before, {
          ...card,
          attrs: { ...card.attrs, props: { name: 'Solo' } },
        }),
      ),
      { label: 'Rename plan', authority: { kind: 'user' } },
    );
    const contract = (await readContract(project))!;
    const patches = vi
      .spyOn(doc, 'atomic')
      .mockRejectedValue(new Error('The file was left.'));

    // the canvas follows only after the code was written
    await expect(makeLive(doc, project, contract, variantId)).rejects.toThrow(
      'The file was left.',
    );
    patches.mockRestore();
    expect(project.files.get('src/app.js')).toContain("'Solo'");
    const saved = (await readContract(project))!;
    expect(saved.link?.pageId).toBe(opened.pageId);
    // and what is left to do reads as the code being ahead
    const { report } = await compareProject(doc, project, saved);
    expect(report.violations.map((v) => v.verdict)).toEqual(['code-ahead']);
  });
});
