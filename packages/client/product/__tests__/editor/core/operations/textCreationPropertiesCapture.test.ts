import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OperationResult } from '@repo/workspace/operations';

const mocks = vi.hoisted(() => ({
  applyMarkToYFragment: vi.fn(),
  applyParagraphAttrToYFragment: vi.fn(),
  captureEditedTextCreationProperties: vi.fn(),
  getCurrentDoc: vi.fn(() => ({})),
  graph: {
    getNode: vi.fn(() => ({
      id: 'text',
      type: 'text',
      components: { text: { doc: {} } },
    })),
    updateComponent: vi.fn(),
    batchUpdate: (write: () => void) => write(),
    editTextBody: vi.fn(() => true),
  },
  runWorkspaceAction: vi.fn(),
}));

vi.mock('@repo/engine/nodes', async (importOriginal) => {
  const original = await importOriginal<typeof import('@repo/engine/nodes')>();
  return {
    ...original,
    applyMarkToYFragment: mocks.applyMarkToYFragment,
    applyParagraphAttrToYFragment: mocks.applyParagraphAttrToYFragment,
  };
});

vi.mock('@/features/editor/core/engine/currentDoc', () => ({
  getCurrentDoc: mocks.getCurrentDoc,
}));

vi.mock('@/features/editor/core/stores/scene', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/features/editor/core/stores/scene')
  >()),
  requireGraph: () => mocks.graph,
}));

vi.mock('@/features/editor/core/workspace/workspaceActions', () => ({
  runWorkspaceAction: mocks.runWorkspaceAction,
}));

// Canonical mark/paragraph operations now enter the same runner through the explicit-context adapter.
vi.mock('@/features/editor/core/workspace/workspaceOperationContext', () => ({
  executeOperationAction: mocks.runWorkspaceAction,
}));

vi.mock(
  '@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties')
    >()),
    captureEditedTextCreationProperties:
      mocks.captureEditedTextCreationProperties,
  }),
);

import { applyParagraphAttr } from '@/features/editor/core/operations/text/applyParagraphAttr';
import { applyTextMark } from '@/features/editor/core/operations/text/applyTextMark';
import { applyTextVerticalAlign } from '@/features/editor/core/text/applyTextEdit';

type Action = () => Promise<OperationResult>;

const cases: ReadonlyArray<readonly [name: string, action: Action]> = [
  [
    'text mark',
    () =>
      applyTextMark({
        nodeIds: ['text'],
        markName: 'fontSize',
        value: 24,
      }),
  ],
  [
    'paragraph attribute',
    () =>
      applyParagraphAttr({
        nodeIds: ['text'],
        attrName: 'textAlign',
        value: 'center',
      }),
  ],
  ['vertical alignment', () => applyTextVerticalAlign(['text'], 'middle')],
];

describe('text creation properties capture ordering', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(cases)(
    'captures %s only after success and ignores a rejected commit',
    async (_name, action) => {
      let resolveCommit: (() => void) | undefined;
      mocks.runWorkspaceAction.mockImplementation(
        async (
          _doc: unknown,
          _label: string,
          run: (mutation: unknown) => OperationResult,
        ) => {
          const result = run({});
          await new Promise<void>((resolve) => {
            resolveCommit = resolve;
          });
          return result;
        },
      );

      const pending = action();

      expect(mocks.captureEditedTextCreationProperties).not.toHaveBeenCalled();
      expect(resolveCommit).toBeTypeOf('function');
      resolveCommit!();
      await pending;
      expect(mocks.captureEditedTextCreationProperties).toHaveBeenCalledOnce();
      mocks.captureEditedTextCreationProperties.mockClear();
      mocks.runWorkspaceAction.mockImplementation(
        async (
          _doc: unknown,
          _label: string,
          run: (mutation: unknown) => OperationResult,
        ) => {
          run({});
          throw new Error('commit failed');
        },
      );

      await expect(action()).rejects.toThrow('commit failed');
      expect(mocks.captureEditedTextCreationProperties).not.toHaveBeenCalled();
    },
  );
});
