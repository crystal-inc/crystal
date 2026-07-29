import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Editor } from '@/features/editor/ui/editor';
import { APP_SHELL_BAR_HEIGHT } from '@/shared/app-shell';

describe('Editor.TopBar', () => {
  it('renders the shell-filled titlebar band as a window drag region', () => {
    render(
      <Editor.TopBar>
        <span>toolbar content</span>
      </Editor.TopBar>,
    );

    const content = screen.getByText('toolbar content').parentElement;
    const topBar = content?.parentElement;
    const dragSurface = topBar?.querySelector(
      ':scope > [data-tauri-drag-region]',
    );

    expect(topBar?.style.height).toBe(`${APP_SHELL_BAR_HEIGHT}px`);
    expect(topBar?.classList.contains('bg-app-shell')).toBe(true);
    expect(dragSurface?.classList.contains('absolute')).toBe(true);
    expect(dragSurface?.classList.contains('inset-0')).toBe(true);
    expect(content?.classList.contains('h-full')).toBe(true);
    expect(content?.classList.contains('pointer-events-none')).toBe(true);
  });
});
