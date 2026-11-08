import { afterEach, describe, expect, it } from 'vitest';
import {
  hasPendingEditorPrompt,
  setPendingEditorPrompt,
  takePendingEditorPrompt,
} from '@/features/editor/core/pending-prompt/pendingEditorPrompt';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

const brief: AiAttachmentRef = {
  id: 'attachment-1',
  name: 'brief.png',
  kind: 'image',
  file: { name: 'brief.png', toFile: async () => new File([], 'brief.png') },
};

afterEach(() => {
  takePendingEditorPrompt('w1');
  takePendingEditorPrompt('w2');
});

describe('pending editor prompt', () => {
  it('is taken once, by the workspace it was written for', () => {
    setPendingEditorPrompt('w1', '  Build a pricing page  ', {
      modelId: 'm1',
      attachments: [brief],
    });
    expect(hasPendingEditorPrompt('w2')).toBe(false);
    expect(takePendingEditorPrompt('w2')).toBeNull();
    expect(hasPendingEditorPrompt('w1')).toBe(true);
    expect(takePendingEditorPrompt('w1')).toEqual({
      text: 'Build a pricing page',
      modelId: 'm1',
      attachments: [brief],
    });
    expect(hasPendingEditorPrompt('w1')).toBe(false);
    expect(takePendingEditorPrompt('w1')).toBeNull();
  });

  it('keeps one prompt: the next one replaces it', () => {
    setPendingEditorPrompt('w1', 'First', { attachments: [brief] });
    setPendingEditorPrompt('w2', 'Second');
    expect(takePendingEditorPrompt('w1')).toBeNull();
    expect(takePendingEditorPrompt('w2')).toEqual({ text: 'Second' });
  });

  it('carries files without text, and clears on an empty prompt', () => {
    setPendingEditorPrompt('w1', ' ', { attachments: [brief] });
    expect(takePendingEditorPrompt('w1')).toEqual({
      text: '',
      attachments: [brief],
    });
    setPendingEditorPrompt('w1', 'Kept');
    setPendingEditorPrompt('w1', '   ', { attachments: [] });
    expect(hasPendingEditorPrompt('w1')).toBe(false);
  });
});
