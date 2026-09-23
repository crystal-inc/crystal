import { describe, expect, it } from 'vitest';
import { EditorState, TextSelection } from 'prosemirror-state';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  buildTextDocFragment,
  textFragmentToPmJson,
  textSchema,
  type BaseNode,
  type TextCreationProperties,
  type TextDocParagraph,
} from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import {
  resolveTextCreationProperties,
  type ResolveTextCreationPropertiesInput,
  type TextCreationPropertiesResolution,
} from '@/features/editor/core/text-creation-properties/resolveTextCreationProperties';

interface TextNodeOptions {
  readonly verticalAlignment?: 'top' | 'middle' | 'bottom';
}

function textNode(
  id: string,
  paragraphs: readonly TextDocParagraph[],
  options: TextNodeOptions = {},
): BaseNode {
  const node = createTestNode('text');
  const text = node.components.text;
  if (!text) throw new Error('text component missing');

  return {
    ...node,
    id,
    components: {
      ...node.components,
      text: {
        ...text,
        verticalAlign: options.verticalAlignment ?? text.verticalAlign,
        doc: buildTextDocFragment(paragraphs),
      },
    },
  };
}

function mark(type: string, value: unknown, tokenRef: string | null = null) {
  return {
    type,
    attrs: { value, tokenRef },
  };
}

function styledRun(
  text: string,
  overrides: {
    readonly fontFamily?: unknown;
    readonly fontWeight?: unknown;
    readonly fontSize?: unknown;
    readonly lineHeight?: unknown;
    readonly letterSpacing?: unknown;
  } = {},
  bindings: Partial<Record<keyof typeof overrides, string>> = {},
) {
  const values = {
    fontFamily: 'Inter',
    fontWeight: 400,
    fontSize: 16,
    lineHeight: { unit: 'auto' },
    letterSpacing: { unit: 'percent', value: 0 },
    ...overrides,
  };
  return {
    text,
    marks: Object.entries(values).map(([type, value]) =>
      mark(type, value, bindings[type as keyof typeof overrides] ?? null),
    ),
  };
}

function editorState(
  node: BaseNode,
  anchor: number,
  head = anchor,
  storedMarks:
    | readonly ReturnType<typeof textSchema.marks.fontSize.create>[]
    | null = null,
): EditorState {
  const text = node.components.text;
  if (!text) throw new Error('text component missing');
  const doc = textSchema.nodeFromJSON(textFragmentToPmJson(text.doc));
  let state = EditorState.create({
    schema: textSchema,
    doc,
    selection: TextSelection.create(doc, anchor, head),
  });
  if (storedMarks) {
    state = state.apply(state.tr.setStoredMarks([...storedMarks]));
  }
  return state;
}

function resolve(
  input: Omit<ResolveTextCreationPropertiesInput, 'isTokenResolvable'> & {
    readonly resolvableTokens?: readonly string[];
  },
): TextCreationPropertiesResolution {
  const resolvable = new Set(input.resolvableTokens ?? []);
  return resolveTextCreationProperties({
    nodes: input.nodes,
    activeEditor: input.activeEditor,
    isTokenResolvable: (reference) => resolvable.has(reference),
  });
}

function expectResolved(
  result: TextCreationPropertiesResolution,
): TextCreationProperties {
  expect(result.status).toBe('resolved');
  if (result.status !== 'resolved') throw new Error('resolution failed');
  return result.value;
}

describe('resolveTextCreationProperties — active editor', () => {
  it('resolves an exact backward range without reading adjacent runs', () => {
    const node = textNode('text', [
      {
        attrs: { textAlign: 'center' },
        runs: [
          styledRun('first', { fontSize: 30 }),
          styledRun('second', { fontSize: 12 }),
        ],
      },
    ]);

    const result = resolve({
      nodes: [node],
      activeEditor: {
        nodeId: node.id,
        state: editorState(node, 6, 1),
      },
    });

    expect(expectResolved(result)).toMatchObject({
      fontSize: 30,
      horizontalAlignment: 'center',
    });
  });

  it('rejects an active range spanning differently styled adjacent runs', () => {
    const node = textNode('text', [
      {
        runs: [
          styledRun('ABC', { fontSize: 40 }),
          styledRun('DEF', { fontSize: 18 }),
        ],
      },
    ]);

    expect(
      resolve({
        nodes: [node],
        activeEditor: {
          nodeId: node.id,
          state: editorState(node, 7, 1),
        },
      }),
    ).toEqual({ status: 'mixed' });
  });

  it('uses the character immediately to the left of a collapsed cursor', () => {
    const node = textNode('text', [
      {
        runs: [
          styledRun('left', { fontSize: 30 }),
          styledRun('right', { fontSize: 12 }),
        ],
      },
    ]);

    const result = resolve({
      nodes: [node],
      activeEditor: {
        nodeId: node.id,
        state: editorState(node, 5),
      },
    });

    expect(expectResolved(result).fontSize).toBe(30);
  });

  it('uses explicit stored typing marks before the neighbouring character', () => {
    const node = textNode('text', [
      {
        runs: [styledRun('existing', { fontSize: 16 })],
      },
    ]);
    const explicitTypingSize = textSchema.marks.fontSize.create({
      value: 30,
      tokenRef: null,
    });

    const result = resolve({
      nodes: [node],
      activeEditor: {
        nodeId: node.id,
        state: editorState(node, 5, 5, [explicitTypingSize]),
      },
    });

    expect(expectResolved(result).fontSize).toBe(30);
  });

  it('uses the first character to the right at the first valid text position', () => {
    const node = textNode('text', [
      {
        runs: [styledRun('first', { fontSize: 30 })],
      },
    ]);

    const result = resolve({
      nodes: [node],
      activeEditor: {
        nodeId: node.id,
        state: editorState(node, 1),
      },
    });

    expect(expectResolved(result).fontSize).toBe(30);
  });

  it('uses the first character of a later logical block instead of the previous block', () => {
    const node = textNode('text', [
      { runs: [styledRun('a', { fontSize: 40 })] },
      { runs: [styledRun('b', { fontSize: 18 })] },
    ]);

    const result = resolve({
      nodes: [node],
      activeEditor: {
        nodeId: node.id,
        state: editorState(node, 4),
      },
    });

    expect(expectResolved(result).fontSize).toBe(18);
  });

  it('uses stored marks plus current paragraph/container values for an empty editor', () => {
    const node = textNode(
      'text',
      [{ attrs: { textAlign: 'right' }, runs: [] }],
      { verticalAlignment: 'bottom' },
    );
    const marks = [
      textSchema.marks.fontFamily.create({
        value: 'Roboto',
        tokenRef: null,
      }),
      textSchema.marks.fontWeight.create({
        value: 700,
        tokenRef: null,
      }),
      textSchema.marks.fontSize.create({
        value: 24,
        tokenRef: null,
      }),
      textSchema.marks.lineHeight.create({
        value: { unit: 'percent', value: 150 },
        tokenRef: null,
      }),
      textSchema.marks.letterSpacing.create({
        value: { unit: 'px', value: 2 },
        tokenRef: null,
      }),
    ];

    const result = resolve({
      nodes: [node],
      activeEditor: {
        nodeId: node.id,
        state: editorState(node, 1, 1, marks),
      },
    });

    expect(expectResolved(result)).toEqual({
      fontFamily: 'Roboto',
      fontWeight: 700,
      fontSize: 24,
      lineHeight: { unit: 'percent', value: 150 },
      letterSpacing: { unit: 'px', value: 2 },
      horizontalAlignment: 'right',
      verticalAlignment: 'bottom',
    });
  });
});

describe('resolveTextCreationProperties — canvas selection', () => {
  it('resolves uniform whole-node and multi-node sources', () => {
    const first = textNode('first', [
      {
        attrs: { textAlign: 'center' },
        runs: [styledRun('one', { fontSize: 24 })],
      },
    ]);
    const second = textNode('second', [
      {
        attrs: { textAlign: 'center' },
        runs: [styledRun('two', { fontSize: 24 })],
      },
    ]);

    expect(expectResolved(resolve({ nodes: [first] })).fontSize).toBe(24);
    expect(expectResolved(resolve({ nodes: [first, second] }))).toMatchObject({
      fontSize: 24,
      horizontalAlignment: 'center',
    });
  });

  it('ignores non-text nodes but returns unsupported when no text exists', () => {
    const rectangle = { ...createTestNode('rect'), id: 'rect' };
    const text = textNode('text', [
      { runs: [styledRun('text', { fontSize: 24 })] },
    ]);

    expect(resolve({ nodes: [rectangle] })).toEqual({
      status: 'unsupported',
    });
    expect(expectResolved(resolve({ nodes: [rectangle, text] })).fontSize).toBe(
      24,
    );
  });

  it('rejects the complete candidate when one field is mixed', () => {
    const node = textNode('text', [
      {
        runs: [
          styledRun('one', { fontSize: 16 }),
          styledRun('two', { fontSize: 24 }),
        ],
      },
    ]);

    expect(resolve({ nodes: [node] })).toEqual({ status: 'mixed' });
  });

  it('normalizes equivalent font-weight representations before comparison', () => {
    const node = textNode('text', [
      {
        runs: [
          styledRun('one', { fontWeight: 'Regular' }),
          styledRun('two', { fontWeight: 400 }),
        ],
      },
    ]);

    expect(expectResolved(resolve({ nodes: [node] })).fontWeight).toBe(400);
  });

  it('rejects malformed unit values instead of partially accepting them', () => {
    const node = textNode('text', [
      {
        runs: [
          styledRun('text', {
            lineHeight: { unit: 'auto', value: 20 },
          }),
        ],
      },
    ]);

    expect(resolve({ nodes: [node] })).toEqual({
      status: 'unresolvable',
    });
  });

  it.each([
    { unit: 'px', value: -1 },
    { unit: 'percent', value: -1 },
  ] as const)(
    'rejects config-invalid $unit line height values',
    (lineHeight) => {
      const node = textNode('text', [
        {
          runs: [styledRun('text', { lineHeight })],
        },
      ]);

      expect(resolve({ nodes: [node] })).toEqual({
        status: 'unresolvable',
      });
    },
  );
});

describe('resolveTextCreationProperties — binding provenance', () => {
  it('returns unresolvable when a referenced token cannot resolve', () => {
    const node = textNode('text', [
      {
        runs: [
          styledRun('bound', { fontSize: 50 }, { fontSize: 'var.missing' }),
        ],
      },
    ]);

    expect(resolve({ nodes: [node] })).toEqual({ status: 'unresolvable' });
  });

  it('accepts one uniform binding and strips it from the output', () => {
    const node = textNode('text', [
      {
        runs: [
          styledRun('one', { fontSize: 50 }, { fontSize: 'var.size' }),
          styledRun('two', { fontSize: 50 }, { fontSize: 'var.size' }),
        ],
      },
    ]);

    const value = expectResolved(
      resolve({
        nodes: [node],
        resolvableTokens: ['var.size'],
      }),
    );

    expect(value.fontSize).toBe(50);
    expect(value).toEqual({
      ...DEFAULT_TEXT_CREATION_PROPERTIES,
      fontSize: 50,
    });
    expect(JSON.stringify(value)).not.toContain('var.size');
  });

  it('treats different bindings with equal resolved values as mixed', () => {
    const node = textNode('text', [
      {
        runs: [
          styledRun('one', { fontSize: 50 }, { fontSize: 'var.first' }),
          styledRun('two', { fontSize: 50 }, { fontSize: 'var.second' }),
        ],
      },
    ]);

    expect(
      resolve({
        nodes: [node],
        resolvableTokens: ['var.first', 'var.second'],
      }),
    ).toEqual({ status: 'mixed' });
  });

  it('treats an equal bound value and literal as mixed', () => {
    const node = textNode('text', [
      {
        runs: [
          styledRun('bound', { fontSize: 50 }, { fontSize: 'var.size' }),
          styledRun('literal', { fontSize: 50 }),
        ],
      },
    ]);

    expect(
      resolve({
        nodes: [node],
        resolvableTokens: ['var.size'],
      }),
    ).toEqual({ status: 'mixed' });
  });
});
