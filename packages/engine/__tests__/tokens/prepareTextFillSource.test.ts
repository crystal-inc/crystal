import { describe, expect, it } from 'vitest';
import { solidFill } from '@repo/paint';
import {
  buildTextDocFragment,
  captureTextRange,
  textFragmentToPmJson,
} from '../../src/nodes';
import { createTestNode } from '../../src/testing';
import {
  preparePropertySource,
  type PreparePropertySourceInput,
} from '../../src/tokens';

const red = { ...solidFill({ r: 1, g: 0, b: 0, a: 1 }), referenceId: 'red' };
function fixture() {
  const node = createTestNode('text');
  node.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        { text: 'red', marks: [{ type: 'fills', attrs: { value: [red] } }] },
        {
          text: 'same',
          marks: [
            {
              type: 'fills',
              attrs: { value: [{ ...red, referenceId: 'local' }] },
            },
          ],
        },
      ],
    },
  ]);
  return node;
}
function input(node = fixture()): PreparePropertySourceInput {
  return {
    sceneTarget: { kind: 'node', nodeId: node.id },
    bindingTarget: {
      kind: 'fill',
      fillKey: 'red',
      itemIndex: 0,
      field: 'paint',
    },
    authoredSource: '{brand.green}',
    tokenSnapshot: {
      values: new Map([['brand.green', { type: 'color', source: '#00ff00' }]]),
      enabledPaths: new Set(['brand.green']),
    },
    environment: { baseFontSize: 16 },
    currentNode: node,
    textFillScope: true,
  };
}

describe('explicit text Fill source preparation', () => {
  it('prepares whole uniform marked text atomically using a single normalized identity set', () => {
    const request = input();
    const before = textFragmentToPmJson(
      request.currentNode!.components.text!.doc,
    );
    const result = preparePropertySource(request);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.intents[0]).toMatchObject({
      kind: 'set-property',
      property: { kind: 'text-field', field: 'fills' },
      value: [red],
    });
    expect(result.value.bindingTarget).toMatchObject({
      kind: 'fill',
      fillKey: 'red',
    });
    expect(
      textFragmentToPmJson(request.currentNode!.components.text!.doc),
    ).toEqual(before);
  });

  it('identifies unkeyed scoped Fill before binding and preserves its selected range', () => {
    const node = fixture();
    node.components.text!.doc = buildTextDocFragment([
      {
        runs: [
          {
            text: 'red',
            marks: [
              {
                type: 'fills',
                attrs: { value: [solidFill({ r: 1, g: 0, b: 0, a: 1 })] },
              },
            ],
          },
        ],
      },
    ]);
    const range = captureTextRange(node.components.text!.doc, {
      from: 1,
      to: 4,
    });
    const result = preparePropertySource({
      ...input(node),
      bindingTarget: {
        kind: 'fill',
        fillKey: 'fill-0',
        itemIndex: 0,
        field: 'paint',
        range,
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.bindingTarget).toMatchObject({ kind: 'fill', range });
    expect(result.value.intents[0]).toMatchObject({
      kind: 'set-property',
      property: { kind: 'text-field', field: 'fills', range },
      value: [{ referenceId: expect.any(String) }],
    });
  });

  it('refuses invalid sources without returning any normalization plan', () => {
    const node = fixture();
    const before = textFragmentToPmJson(node.components.text!.doc);
    expect(
      preparePropertySource({ ...input(node), authoredSource: '{missing}' }),
    ).toMatchObject({ ok: false, error: { code: 'missing-reference' } });
    expect(textFragmentToPmJson(node.components.text!.doc)).toEqual(before);
  });

  it('keeps propagation default-only unless explicit text Fill scope was requested', () => {
    const request = input();
    const result = preparePropertySource({
      ...request,
      textFillScope: undefined,
      bindingTarget: {
        kind: 'fill',
        fillKey: request.currentNode!.components.fills!.fills[0]!.referenceId!,
        field: 'paint',
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    expect(
      result.value.intents.some(
        (intent) =>
          intent.kind === 'set-property' &&
          intent.property.kind === 'text-field',
      ),
    ).toBe(false);
  });
});
