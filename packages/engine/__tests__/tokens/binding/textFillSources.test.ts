import { describe, expect, it } from 'vitest';
import { solidFill, type Fill } from '@repo/paint';
import { createTestNode } from '../../../src/testing';
import { buildTextDocFragment, captureTextRange } from '../../../src/nodes';
import { bindingTargetKey } from '../../../src/tokens/binding/targets';
import { readTextFillSource } from '../../../src/tokens/binding/textFillSources';

const red = { ...solidFill({ r: 1, g: 0, b: 0, a: 1 }), referenceId: 'paint' };
const token = { source: '{brand.red}' };

function fixture(marked = true) {
  const node = createTestNode('text', { fills: { fills: [red] } });
  node.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        {
          text: 'red',
          marks: marked ? [{ type: 'fills', attrs: { value: [red] } }] : [],
        },
        { text: 'plain', marks: [] },
      ],
    },
  ]);
  node.components.valueSources = { sources: {} };
  return node;
}

const target = {
  kind: 'fill',
  fillKey: 'paint',
  field: 'paint',
  itemIndex: 0,
} as const;

describe('readTextFillSource', () => {
  it('resolves a recaptured range independently of its persisted opaque identity', () => {
    const node = fixture();
    const doc = node.components.text!.doc;
    const range = captureTextRange(doc, { from: 1, to: 4 });
    node.components.valueSources!.sources[
      bindingTargetKey({ ...target, range: { ...range, id: 'saved-range' } })
    ] = token;
    expect(readTextFillSource(node, { ...target, range }, doc)).toEqual(token);
  });

  it('reports no common source for partial ownership or different sources', () => {
    const node = fixture();
    const doc = node.components.text!.doc;
    node.components.valueSources!.sources[
      bindingTargetKey({
        ...target,
        range: captureTextRange(doc, { from: 1, to: 4 }),
      })
    ] = token;
    expect(
      readTextFillSource(node, { ...target, range: { from: 1, to: 9 } }),
    ).toBeUndefined();
    node.components.valueSources!.sources[bindingTargetKey(target)] = {
      source: '{brand.other}',
    };
    expect(readTextFillSource(node, target)).toBeUndefined();
    node.components.valueSources!.sources[bindingTargetKey(target)] = token;
    expect(readTextFillSource(node, target)).toEqual(token);
  });

  it('inherits a default source only for runs without an explicit Fill mark', () => {
    const node = fixture();
    node.components.valueSources!.sources[bindingTargetKey(target)] = token;
    expect(
      readTextFillSource(node, { ...target, range: { from: 4, to: 9 } }),
    ).toEqual(token);
    expect(
      readTextFillSource(node, { ...target, range: { from: 1, to: 4 } }),
    ).toBeUndefined();
  });

  it('uses each effective run item identity when reading a uniform positional UI field', () => {
    const node = fixture();
    const doc = node.components.text!.doc;
    node.components.text!.doc = buildTextDocFragment([
      {
        runs: [
          {
            text: 'red',
            marks: [
              {
                type: 'fills',
                attrs: { value: [{ ...red, referenceId: 'local' }] },
              },
            ],
          },
          { text: 'plain', marks: [] },
        ],
      },
    ]);
    node.components.valueSources!.sources[
      bindingTargetKey({
        ...target,
        fillKey: 'local',
        range: { from: 1, to: 4 },
      })
    ] = token;
    node.components.valueSources!.sources[bindingTargetKey(target)] = token;
    expect(readTextFillSource(node, target, doc)).toEqual(token);
  });

  it('resolves the same gradient-stop source across local Fill and stop identities', () => {
    const gradient = (prefix: string): Fill => ({
      ...red,
      referenceId: `${prefix}-fill`,
      paint: {
        type: 'linear-gradient',
        angle: 0,
        stops: [
          {
            id: `${prefix}-start`,
            position: 0,
            color: { r: 1, g: 0, b: 0, a: 1 },
          },
          {
            id: `${prefix}-end`,
            position: 1,
            color: { r: 0, g: 0, b: 1, a: 1 },
          },
        ],
      },
    });
    const node = fixture();
    node.components.fills = { fills: [gradient('default')] };
    node.components.text!.doc = buildTextDocFragment([
      {
        runs: [
          {
            text: 'red',
            marks: [{ type: 'fills', attrs: { value: [gradient('local')] } }],
          },
          { text: 'plain', marks: [] },
        ],
      },
    ]);
    const stopTarget = {
      ...target,
      fillKey: 'local-fill',
      stopId: 'local-start',
    };
    node.components.valueSources!.sources[
      bindingTargetKey({ ...stopTarget, range: { from: 1, to: 4 } })
    ] = token;
    node.components.valueSources!.sources[
      bindingTargetKey({
        ...target,
        fillKey: 'default-fill',
        stopId: 'default-start',
      })
    ] = token;
    expect(readTextFillSource(node, stopTarget)).toEqual(token);
    expect(
      readTextFillSource(node, { ...stopTarget, stopId: 'local-end' }),
    ).toBeUndefined();
  });

  it('includes inherited empty paragraphs in source ownership', () => {
    const node = fixture();
    node.components.text!.doc = buildTextDocFragment([
      {
        runs: [
          { text: 'red', marks: [{ type: 'fills', attrs: { value: [red] } }] },
        ],
      },
      { runs: [] },
    ]);
    node.components.valueSources!.sources[
      bindingTargetKey({ ...target, range: { from: 1, to: 4 } })
    ] = token;
    expect(readTextFillSource(node, target)).toBeUndefined();
  });
});
