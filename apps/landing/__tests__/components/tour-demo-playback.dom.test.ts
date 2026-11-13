import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectTourDemo, syncTourDemo } from '../../src/components/tour-demo-playback';

const snapshot = (mode: string) =>
  new DOMParser().parseFromString(
    readFileSync(
      join(
        process.cwd(),
        'public',
        mode === 'agent' ? 'editor-agent-embed.html' : 'editor-embed.html',
      ),
      'utf8',
    ),
    'text/html',
  );

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('tour demos with the captured product UI', () => {
  it('builds layers in order and finishes the actual chat, then restores its working composer', () => {
    const doc = snapshot('agent');
    syncTourDemo(doc, 'agent', 0);
    expect(doc.querySelectorAll('[data-panel-rect-id]')).toHaveLength(0);
    expect(
      doc.querySelector('[data-agent-activity-status]')?.textContent,
    ).toContain('Planning');
    syncTourDemo(doc, 'agent', 4);
    expect(doc.querySelectorAll('[data-panel-rect-id]')).toHaveLength(4);
    expect(
      doc.querySelector('[data-agent-activity-status]')?.textContent,
    ).toContain('Adding the settings tab');
    syncTourDemo(doc, 'agent', 6);
    expect(
      doc
        .querySelector('[data-agent-activity-status]')
        ?.getAttribute('data-agent-activity-status'),
    ).toBe('completed');
    expect(
      doc
        .querySelector('[data-agent-activity-status] .activity-dot')
        ?.hasAttribute('data-active'),
    ).toBe(false);
    expect(
      doc.querySelector('#editor-ai-chat-composer')?.textContent,
    ).not.toContain('Stop');
    syncTourDemo(doc, 'agent', 0);
    expect(
      doc
        .querySelector('[data-agent-activity-status] .activity-dot')
        ?.hasAttribute('data-active'),
    ).toBe(true);
    expect(doc.querySelectorAll('#editor-ai-chat-composer')).toHaveLength(1);
  });

  it('previews autocomplete without inserting a layer until Tab acceptance', () => {
    const doc = snapshot('autocomplete');
    expect(doc.querySelector('[data-canvas-autocomplete-controls]')).toBeNull();
    syncTourDemo(doc, 'autocomplete', 2);
    expect(doc.querySelectorAll('[data-panel-rect-id]')).toHaveLength(3);
    syncTourDemo(doc, 'autocomplete', 4);
    expect(doc.querySelectorAll('[data-panel-rect-id]')).toHaveLength(4);
    expect(doc.querySelector('[role="tree"]')?.textContent).toContain(
      'Settings',
    );
  });

  it('waits for the snapshot, cancels timers on unmount and shows a static result with reduced motion', () => {
    vi.useFakeTimers();
    let reduced = false;
    const motion = {
      get matches() {
        return reduced;
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal('matchMedia', () => motion);
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const phase = vi.fn();
    const disconnect = connectTourDemo(frame, 'autocomplete', phase);
    expect(phase).not.toHaveBeenCalled();
    frame.contentDocument!.body.innerHTML =
      '<div data-work-surface-frame></div>';
    frame.dispatchEvent(new Event('load'));
    expect(phase).toHaveBeenLastCalledWith(0);
    vi.advanceTimersByTime(2000);
    expect(phase).toHaveBeenLastCalledWith(2);
    disconnect();
    expect(vi.getTimerCount()).toBe(0);
    phase.mockClear();
    vi.advanceTimersByTime(20000);
    frame.dispatchEvent(new Event('load'));
    expect(phase).not.toHaveBeenCalled();
    reduced = true;
    const disconnectStatic = connectTourDemo(frame, 'agent', phase);
    expect(phase).toHaveBeenLastCalledWith(6);
    expect(vi.getTimerCount()).toBe(0);
    disconnectStatic();
  });
});
