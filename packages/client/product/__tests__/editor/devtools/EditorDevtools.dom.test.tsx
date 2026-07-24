import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorDevtools } from '@/features/editor/devtools/EditorDevtools';
import { setProfilerBackend } from '@/features/editor/devtools/tabs/performance/frameMetricsBus';

function toggleDevtools(modifier: 'meta' | 'ctrl' = 'meta'): void {
  act(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'P',
        metaKey: modifier === 'meta',
        ctrlKey: modifier === 'ctrl',
        shiftKey: true,
      }),
    );
  });
}

function openDevtools(): void {
  toggleDevtools();
  expect(screen.getByRole('dialog', { name: 'Editor devtools' })).toBeTruthy();
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  setProfilerBackend('loading');
});

describe('EditorDevtools', () => {
  it('is hidden until Cmd+Shift+P opens it and Ctrl+Shift+P closes it', () => {
    render(<EditorDevtools />);

    expect(screen.queryByRole('dialog', { name: 'Editor devtools' })).toBeNull();

    openDevtools();
    toggleDevtools('ctrl');

    expect(screen.queryByRole('dialog', { name: 'Editor devtools' })).toBeNull();
  });

  it('renders one named dialog with a draggable header and close button', () => {
    render(<EditorDevtools />);
    openDevtools();

    const dialog = screen.getByRole('dialog', { name: 'Editor devtools' });
    expect(dialog.dataset.editorDevtoolsMarker).toBe('GLAZE_EDITOR_DEVTOOLS');
    expect(screen.getByText('Editor devtools')).toBeTruthy();
    expect(screen.getByLabelText('Editor devtools drag handle')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Close editor devtools' }));

    expect(screen.queryByRole('dialog', { name: 'Editor devtools' })).toBeNull();
  });

  it('keeps the active Performance controller alive across close and reopen', () => {
    setProfilerBackend('render-core');
    render(<EditorDevtools />);
    openDevtools();

    fireEvent.click(screen.getByRole('button', { name: 'record' }));
    toggleDevtools('ctrl');
    toggleDevtools();

    expect(screen.getByRole('button', { name: 'stop + export' })).toBeTruthy();
  });

  it('keeps active Performance recording through a Performance → Logs → Performance switch', () => {
    setProfilerBackend('render-core');
    render(<EditorDevtools />);
    openDevtools();

    fireEvent.click(screen.getByRole('button', { name: 'record' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Logs' }));

    expect(screen.getByRole('tab', { name: 'Logs' }).getAttribute('aria-selected')).toBe('true');

    fireEvent.click(screen.getByRole('tab', { name: 'Performance' }));

    expect(screen.getByRole('tab', { name: 'Performance' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: 'stop + export' })).toBeTruthy();
  });

  it('defaults to the Performance tab with connected tab semantics', () => {
    render(<EditorDevtools />);
    openDevtools();

    expect(screen.getByRole('tablist', { name: 'Editor devtools panels' })).toBeTruthy();

    const performanceTab = screen.getByRole('tab', { name: 'Performance' });
    const logsTab = screen.getByRole('tab', { name: 'Logs' });
    expect(performanceTab.getAttribute('aria-selected')).toBe('true');
    expect(performanceTab.tabIndex).toBe(0);
    expect(logsTab.getAttribute('aria-selected')).toBe('false');
    expect(logsTab.tabIndex).toBe(-1);

    const performancePanel = screen.getByRole('tabpanel', {
      name: 'Performance',
    });
    const logsPanel = document.getElementById(logsTab.getAttribute('aria-controls')!)!;
    expect(logsPanel.getAttribute('role')).toBe('tabpanel');
    expect(performanceTab.getAttribute('aria-controls')).toBe(performancePanel.id);
    expect(logsTab.getAttribute('aria-controls')).toBe(logsPanel.id);
    expect(logsPanel.hidden).toBe(true);
  });

  it('selects the Logs tab by click and displays its real empty tabpanel', () => {
    render(<EditorDevtools />);
    openDevtools();

    const performanceTab = screen.getByRole('tab', { name: 'Performance' });
    const logsTab = screen.getByRole('tab', { name: 'Logs' });
    fireEvent.click(logsTab);

    expect(performanceTab.getAttribute('aria-selected')).toBe('false');
    expect(logsTab.getAttribute('aria-selected')).toBe('true');
    const performancePanel = document.getElementById(performanceTab.getAttribute('aria-controls')!)!;
    expect(performancePanel.getAttribute('role')).toBe('tabpanel');
    expect(performancePanel.hidden).toBe(true);
    expect(screen.getByRole('tabpanel', { name: 'Logs' }).hidden).toBe(false);
  });

  it('selects and focuses tabs with ArrowLeft, ArrowRight, Home, and End', () => {
    render(<EditorDevtools />);
    openDevtools();

    const performanceTab = screen.getByRole('tab', { name: 'Performance' });
    const logsTab = screen.getByRole('tab', { name: 'Logs' });
    performanceTab.focus();

    fireEvent.keyDown(performanceTab, { key: 'ArrowRight' });
    expect(logsTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(logsTab);

    fireEvent.keyDown(logsTab, { key: 'ArrowRight' });
    expect(performanceTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(performanceTab);

    fireEvent.keyDown(performanceTab, { key: 'ArrowLeft' });
    expect(logsTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(logsTab);

    fireEvent.keyDown(logsTab, { key: 'Home' });
    expect(performanceTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(performanceTab);

    fireEvent.keyDown(performanceTab, { key: 'End' });
    expect(logsTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(logsTab);
  });

  it('moves the dialog when the header is dragged', () => {
    render(<EditorDevtools />);
    openDevtools();

    const dialog = screen.getByRole('dialog', { name: 'Editor devtools' });
    const header = screen.getByLabelText('Editor devtools drag handle');
    const startLeft = dialog.style.left;

    fireEvent.pointerDown(header, { clientX: 700, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(header, { clientX: 500, clientY: 180, pointerId: 1 });
    fireEvent.pointerUp(header, { clientX: 500, clientY: 180, pointerId: 1 });

    expect(dialog.style.left).not.toBe(startLeft);
    expect(dialog.style.top).toBeTruthy();
  });

  it('persists the dragged position under editor-devtools-pos', () => {
    const { unmount } = render(<EditorDevtools />);
    openDevtools();

    const header = screen.getByLabelText('Editor devtools drag handle');
    fireEvent.pointerDown(header, { clientX: 700, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(header, { clientX: 500, clientY: 180, pointerId: 1 });
    fireEvent.pointerUp(header, { clientX: 500, clientY: 180, pointerId: 1 });

    const persisted = window.localStorage.getItem('editor-devtools-pos');
    expect(persisted).not.toBeNull();
    unmount();

    render(<EditorDevtools />);
    openDevtools();

    const position = JSON.parse(persisted!) as { x: number; y: number };
    const dialog = screen.getByRole('dialog', { name: 'Editor devtools' });
    expect(dialog.style.left).toBe(`${position.x}px`);
    expect(dialog.style.top).toBe(`${position.y}px`);
  });
});
