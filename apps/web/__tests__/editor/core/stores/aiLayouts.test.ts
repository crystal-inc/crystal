import { describe, it, expect, beforeEach } from 'vitest';
import {
  ALT_LAYOUTS_PREVIEW_KIND,
  type AltLayoutsPreviewMetadata,
} from '@repo/ai/experiments/alt-layouts';
import { useAiLayoutsStore } from '@/features/editor/core/stores/aiLayouts';

function makeMeta(overrides: Partial<AltLayoutsPreviewMetadata> = {}): AltLayoutsPreviewMetadata {
  return {
    kind: ALT_LAYOUTS_PREVIEW_KIND,
    frameId: 'frame-1',
    analysis: 'a stacked header + card grid',
    options: [{ strategyName: 'grid', tree: { children: [] } }],
    atoms: [
      {
        id: 'atom-0',
        label: 'header',
        bounds: { x: 0, y: 0, width: 100, height: 40 },
        memberIds: ['n1'],
      },
    ],
    ...overrides,
  };
}

describe('useAiLayoutsStore — atoms', () => {
  beforeEach(() => {
    useAiLayoutsStore.getState().reset();
  });

  it('defaults atoms to an empty array', () => {
    expect(useAiLayoutsStore.getState().atoms).toEqual([]);
  });

  it('receive(meta) carries meta.atoms onto the store state', () => {
    const meta = makeMeta();
    useAiLayoutsStore.getState().receive(meta);
    expect(useAiLayoutsStore.getState().atoms).toEqual(meta.atoms);
  });

  it('reset() clears atoms back to empty', () => {
    useAiLayoutsStore.getState().receive(makeMeta());
    useAiLayoutsStore.getState().reset();
    expect(useAiLayoutsStore.getState().atoms).toEqual([]);
  });
});
