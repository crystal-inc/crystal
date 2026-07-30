import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Editor } from '@/features/editor/ui/editor';

describe('Editor.Content', () => {
  it('constrains its flex height so nested panels own their overflow', () => {
    render(
      <Editor.Content>
        <span>editor content</span>
      </Editor.Content>,
    );

    const content = screen.getByText('editor content').parentElement;

    expect(content?.classList.contains('flex-1')).toBe(true);
    expect(content?.classList.contains('min-h-0')).toBe(true);
  });
});
