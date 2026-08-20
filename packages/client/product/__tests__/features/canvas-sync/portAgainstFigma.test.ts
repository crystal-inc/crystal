/**
 * What this port REPORTS, held against what the far side will accept.
 *
 * Every other suite in this folder stops at one side of the boundary. The port's
 * own tests read a real `WorkspaceDoc` and assert the shape that comes out; the
 * chain tests drive a real session against a fake client, which applies whatever
 * it is handed. `@repo/canvas-sync`'s figma harness drives the real adapter, but
 * its Crystal side is a fake document — so it can only report what a test wrote
 * into it, never what this port would have said.
 *
 * The gap between those three is a real one and something real fell through it.
 * An instance drawn in Crystal is a FRAME carrying the `instance` marker
 * (`createInstanceNode`), so a read gated on the engine type reported
 * `flexLayout: null` for one — "can hold an auto layout, has none". That is a
 * VALUE rather than an absence, so it was picked, applied, and turned into
 * `set-flex-layout`; and figma's adapter refuses that operation on an `INSTANCE`
 * before it ever looks at the value. A create and its properties are one
 * operation, so the piecewise retry could not rescue it either: the same piece
 * refused on every pass until the attempt cap latched it abandoned, and an
 * instance drawn in Crystal never reached figma at all. Three suites were green
 * throughout, because by construction none of them could see both ends.
 *
 * So this file joins the two ends that exist: the REAL port reading a REAL
 * document, and the REAL `@crystal/universal-plugin` figma adapter writing into
 * the same fake figma the adapter's own tests use. What is deliberately NOT here
 * is a second harness — the client's own translation of a frame into operations
 * is covered where the client lives. What crosses here is one property bag and
 * the one operation the client makes of the property this is about, so a failure
 * is a failure of the boundary rather than of a reimplementation.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine';
import { nodeId, type Operation } from '@crystal/universal-plugin';
import { createFigmaBackend } from '@crystal/universal-plugin/figma';
import { createFakeFigma } from '@crystal/universal-plugin/testing/figma';
import { createWorkspaceDocumentPort } from '@/features/canvas-sync/workspaceDocumentPort';

let doc: WorkspaceDoc;
let pageId: string;
let port: ReturnType<typeof createWorkspaceDocumentPort>;

beforeEach(async () => {
  doc = await WorkspaceTesting.open({ workspaceId: `against-figma-${Math.random().toString(36).slice(2)}` });
  pageId = doc.getPages()[0]!.id;
  port = createWorkspaceDocumentPort({ doc });
});

afterEach(async () => {
  await doc.destroy();
});

const graph = () => doc.getPage(pageId)!.sceneGraph;

const draw = async (node: BaseNode, parentId: string | null = null): Promise<BaseNode> => {
  await doc.atomic('Draw', () => {
    graph().addNode(node, parentId);
  });
  return node;
};

const frame = (name: string): BaseNode => {
  const node = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 } });
  node.name = name;
  return node;
};

const read = (id: string) => port.read().nodes.find((node) => node.id === id);

/** A set, one variant inside it, and one instance of that variant — as a person builds one. */
const designSystem = async (): Promise<{ set: BaseNode; variant: BaseNode; instance: BaseNode }> => {
  const set = frame('Button');
  set.components.componentSet = { defaultVariantId: '', variantAxes: [] };
  await draw(set);

  const variant = frame('Size=Large');
  variant.components.componentVariant = { coordinates: {} };
  await draw(variant, set.id);

  const instance = frame('Use');
  instance.components.instance = { componentSetId: set.id, variantId: variant.id };
  await draw(instance);

  return { set, variant, instance };
};

/**
 * The operations the client makes of ONE carried property, for the properties
 * that have a dedicated operation AND a rule about their target.
 *
 * This is the client's `applyProperties`, narrowed to the one crossing this file
 * is about, and it is narrow on purpose. Restating the whole applier here would
 * be the second harness the canvas-sync README says not to build — and a
 * reimplementation that drifted would start failing about itself rather than
 * about the boundary. `flexLayout` is the property whose value is `T | null`,
 * whose `null` is therefore carried rather than skipped, and whose target the
 * figma adapter checks before it looks at the value at all.
 */
const operationsFor = (ref: string, properties: Record<string, unknown>): Operation[] =>
  'flexLayout' in properties
    ? [{ kind: 'set-flex-layout', ref: nodeId(ref), value: properties.flexLayout as null }]
    : [];

describe('an instance drawn in Crystal, carried into figma by the real adapter', () => {
  it('arrives, rather than being refused for a layout it does not have', async () => {
    const { instance } = await designSystem();
    const properties = read(instance.id)?.properties ?? {};

    const fake = createFakeFigma();
    const component = fake.makeNode('COMPONENT');
    component.name = 'Button';
    fake.page.appendChild(component);

    // The real adapter, given the real port's reading of a real instance. It is
    // one commit because that is what the client does: a create and everything
    // carried with it are one operation, so a refusal anywhere in it takes the
    // node with it — which is exactly why this defect could not be retried past.
    //
    // A refusal is CAUGHT rather than allowed to fail the test, so that what
    // fails is the assertion below. The defect a designer met was not an
    // exception in a log; it was an element that was not there, and a test
    // whose failure reads "Unavailable: node.autoLayoutFlex" describes the
    // mechanism while leaving the symptom unstated.
    let refusal: unknown = null;
    await createFigmaBackend(fake.figma)
      .commit('Carry', [
        { kind: 'create-instance', ref: nodeId('use'), component: nodeId(component.id), config: {} },
        ...operationsFor('use', properties),
      ])
      .catch((cause: unknown) => {
        refusal = cause;
      });

    // The outcome, not the guard. Asserting that the port omits a property would
    // pass just as happily if the far side had started accepting it, and would
    // say nothing about the thing a designer cares about: the element being
    // there. So this reads figma's own document back.
    const arrived = fake.page.children.filter((child) => child.type === 'INSTANCE');
    expect(arrived, `the instance did not arrive: ${String(refusal)}`).toHaveLength(1);
    expect(arrived[0]?.mainComponent?.id).toBe(component.id);
  });

  it('reports no auto layout of its own, because that layout belongs to its component', async () => {
    const { set, variant, instance } = await designSystem();

    // The three frame-like kinds do not answer alike, and the difference is the
    // fix rather than an accident of it. A set and a variant hold a layout of
    // their own and say so — `null` meaning "can hold one, has none", which is
    // the value that lets a container which STOPPED being an auto-layout
    // container say so. An instance's layout is its main component's, restated
    // on the instance by whatever renders it, so it is not a fact about the
    // instance and figma's own read reports nothing there either.
    expect(read(set.id)?.properties).toHaveProperty('flexLayout', null);
    expect(read(variant.id)?.properties).toHaveProperty('flexLayout', null);
    expect(read(instance.id)?.properties).not.toHaveProperty('flexLayout');

    // The two that an instance DOES still answer, and they are not collateral.
    // Figma puts `clipsContent` and `layoutGrids` on `BaseFrameMixin`, which its
    // `INSTANCE` extends, so it reports both on one — and a property only one
    // side reports is left alone by the reconciler. Dropping them here to make
    // the layout gate simpler would have traded one silent gap for two.
    expect(read(instance.id)?.properties).toHaveProperty('clipContent');
    expect(read(instance.id)?.properties).toHaveProperty('layoutGrids');
  });
});
