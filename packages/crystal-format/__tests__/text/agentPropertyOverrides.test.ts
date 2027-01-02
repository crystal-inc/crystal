/**
 * A property value a person sets in the panel is stored as an override on the instance
 * itself, which wins over the value in `props`. An agent reads and writes one value.
 */
import { fc, it as prop } from '@fast-check/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveInstanceTree } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { diff } from '../../src/diff/diff';
import { withNode } from '../../src/model/document';
import type { CrystalAttrValue, CrystalDocument } from '../../src/model/types';
import { applyPatch } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';

/** `9d4f` has no attribute name: "Help text" holds a space and the id starts with a digit. */
const SET = `<ComponentSet id="btn" name="Button" axes={[]} defaultVariant="btn-v" propDefs={[{"id":"label","name":"Label","type":"text","defaultValue":"Save"},{"id":"icon","name":"Icon","type":"boolean","defaultValue":true},{"id":"9d4f","name":"Help text","type":"text","defaultValue":"None"}]} x={0} y={0} w={120} h={40}>
  <Variant id="btn-v" name="Button" variant={{}} x={0} y={0} w={120} h={40}>
    <Text id="btn-l" name="Caption" layer="caption" propRefs={{"characters":"label"}} x={0} y={0} w={40} h={16}>Save</Text>
    <Text id="btn-n" name="Note" layer="note" x={0} y={20} w={40} h={16}>Note</Text>
  </Variant>
</ComponentSet>`;

const byPerson = (id: string, value: string | boolean) => ({
  layerPath: [],
  property: {
    kind: 'component-field',
    component: 'componentProperties',
    path: ['values', id],
  },
  value: { kind: 'value', value },
});
/** An override that takes the icon's value away, so its default shows. */
const NO_ICON = { ...byPerson('icon', false), value: { kind: 'absent' } };
const note = (value: string) => ({
  layerPath: ['note'],
  property: { kind: 'text-field', field: 'content' },
  value: { kind: 'value', value },
});
const FADED = {
  layerPath: [],
  property: {
    kind: 'component-field',
    component: 'appearance',
    path: ['opacity'],
  },
  value: { kind: 'value', value: 0.5 },
};

function open(
  overrides: readonly unknown[],
  props?: Record<string, string | boolean>,
): CrystalDocument {
  const { doc, diagnostics } = parse(
    `<Crystal version="1"><Page id="p" name="Page">${SET}<Instance id="buy" name="Buy" of="btn-v" ofSet="btn" x={0} y={100} w={120} h={40} /></Page></Crystal>`,
    { mode: 'strict' },
  );
  expect(diagnostics).toEqual([]);
  const buy = doc.nodes.get('buy')!;
  return withNode(doc, {
    ...buy,
    attrs: {
      ...buy.attrs,
      ...(props && { props }),
      ...(overrides.length > 0 && {
        overrides: overrides as CrystalAttrValue[],
      }),
    },
  });
}

const view = (doc: CrystalDocument) =>
  print(doc, { inlineReferences: true, agentSyntax: 'css' });
const tagOf = (doc: CrystalDocument) => /<Instance [^\n]*/.exec(view(doc))![0];
const read = (text: string, source: CrystalDocument) => {
  const { doc, diagnostics } = parse(text, {
    mode: 'strict',
    dialect: 'agent',
    fragment: { pageId: 'p', parentId: null },
    sourceDocuments: [source],
  });
  expect(diagnostics).toEqual([]);
  return doc.nodes.get('buy')!.attrs;
};

describe('a property value a person set in the panel, for an agent', () => {
  it('reads as the attribute, in place of the value it wins over', () => {
    const tag = tagOf(
      open([byPerson('label', 'By a person')], { label: 'Before' }),
    );

    expect(tag).toContain("Label='By a person'");
    expect(tag).not.toMatch(/Before|overrides/);
  });

  it('reads in `props` when the property has no attribute name', () => {
    const tag = tagOf(open([byPerson('9d4f', 'By a person')]));

    expect(tag).toContain('props={{"9d4f":"By a person"}}');
    expect(tag).not.toContain('overrides');
  });

  it('stays an override when the agent changes it, among the others', () => {
    const before = open([FADED, byPerson('label', 'By a person'), note('Hi')], {
      icon: false,
    });

    expect(
      read(tagOf(before).replace('By a person', 'By an agent'), before),
    ).toEqual({
      ...before.nodes.get('buy')!.attrs,
      overrides: [FADED, byPerson('label', 'By an agent'), note('Hi')],
    });
  });

  it('changes where the text states the override itself', () => {
    const before = open([byPerson('label', 'By a person')]);

    expect(
      read(
        `<Instance id="buy" of="btn-v" overrides={${JSON.stringify([byPerson('label', 'By a person')])}} Label="By an agent" x={0} y={100} w={120} h={40} />`,
        before,
      ),
    ).toMatchObject({ overrides: [byPerson('label', 'By an agent')] });
  });

  it('goes when the agent leaves it out', () => {
    const before = open([byPerson('label', 'By a person'), FADED]);

    expect(
      read(tagOf(before).replace("Label='By a person'", ''), before),
    ).toMatchObject({ overrides: [FADED] });
  });

  it('is a plain value on a copy the agent makes', () => {
    const before = open([byPerson('label', 'By a person')]);
    const { doc } = parse(tagOf(before).replace("'buy'", "'buy-2'"), {
      mode: 'strict',
      dialect: 'agent',
      fragment: { pageId: 'p', parentId: null },
      sourceDocuments: [before],
    });

    const { props, overrides } = doc.nodes.get('buy-2')!.attrs;
    expect({ props, overrides }).toEqual({ props: { label: 'By a person' } });
  });

  it('takes the place of an override that only takes a value away', () => {
    const before = open([NO_ICON, note('Hi')], { icon: false });
    expect(tagOf(before)).not.toContain('Icon=');

    expect(
      read(tagOf(before).replace(' />', ' Icon={true} />'), before),
    ).toMatchObject({
      overrides: [byPerson('icon', true), note('Hi')],
      props: { icon: false },
    });
  });

  it('takes the place of such an override when written in `props`', () => {
    const noHelp = { ...byPerson('9d4f', ''), value: { kind: 'absent' } };
    const before = open([noHelp], { label: 'Buy', '9d4f': 'Hidden' });

    expect(
      read(tagOf(before).replace(' />', ' props={{"9d4f":"New"}} />'), before),
    ).toMatchObject({
      overrides: [byPerson('9d4f', 'New')],
      props: { label: 'Buy', '9d4f': 'Hidden' },
    });
  });

  it('takes its place with the value it hides, which nobody saw', () => {
    const before = open([NO_ICON], { icon: false });

    expect(
      read(tagOf(before).replace(' />', ' props={{"icon":false}} />'), before),
    ).toMatchObject({
      overrides: [byPerson('icon', false)],
      props: { icon: false },
    });
  });

  prop.prop([
    fc
      .constantFrom(byPerson('icon', false), NO_ICON)
      .chain((icon) =>
        fc.shuffledSubarray([
          icon,
          byPerson('label', 'By a person'),
          byPerson('9d4f', 'Free delivery'),
          byPerson('gone', 'Property removed since'),
          note('Hi'),
          FADED,
        ]),
      ),
    fc.record(
      { label: fc.string(), icon: fc.boolean(), '9d4f': fc.string() },
      { requiredKeys: [] },
    ),
  ])('reads back unchanged', (overrides, props) => {
    const doc = open(
      overrides,
      Object.keys(props).length > 0 ? props : undefined,
    );

    expect(read(tagOf(doc), doc)).toEqual(doc.nodes.get('buy')!.attrs);
  });
});

describe('an agent writes a property a person set in the panel', () => {
  let doc: WorkspaceDoc | undefined;
  afterEach(async () => {
    await doc?.destroy();
    doc = undefined;
  });

  it.each(['yjs', 'compact'] as const)(
    'and the copy draws it (%s)',
    async (backend) => {
      doc = await WorkspaceTesting.open({
        workspaceId: `agent-property-overrides-${backend}`,
        backend,
      });
      const workspace = doc;
      const write = async (next: CrystalDocument) =>
        expect(
          await applyPatch(workspace, diff(fromWorkspace(workspace), next), {
            label: 'Write',
          }),
        ).toMatchObject({ rejected: [] });
      const drawn = () =>
        resolveInstanceTree({
          pageId: 'p',
          graph: workspace.getPage('p')!.sceneGraph,
          components: workspace.componentIndex,
          instanceId: 'buy',
        })!;
      await write(open([byPerson('label', 'By a person')]));
      expect(JSON.stringify(drawn())).toContain('By a person');

      const before = fromWorkspace(workspace);
      await write(
        withNode(before, {
          ...before.nodes.get('buy')!,
          attrs: read(
            // As a `set` is read: the element's own attributes, then the written one.
            /<Instance [^\n]*/
              .exec(print(before))![0]
              .replace(' />', ' Label="By an agent" />'),
            before,
          ),
        }),
      );

      expect(JSON.stringify(drawn())).toContain('By an agent');
      expect(JSON.stringify(drawn())).not.toContain('By a person');
    },
  );
});
