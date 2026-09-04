import '@/styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(() => {
  document.body.replaceChildren();
});

/** Mount `html` under <body> and return the first element in it. */
function mount(html: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.append(host);
  return host.firstElementChild as HTMLElement;
}

describe('app-wide text selection', () => {
  it('is off on the document body, so a stray drag sweeps nothing', () => {
    expect(getComputedStyle(document.body).userSelect).toBe('none');
  });

  it('is off on ordinary chrome — a label, a layer row, a button', () => {
    for (const html of [
      '<span>Rectangle</span>',
      '<div role="treeitem">Frame</div>',
      '<button type="button">Export</button>',
    ]) {
      expect(getComputedStyle(mount(html)).userSelect).toBe('none');
    }
  });

  it('is restored on every surface meant to be typed into', () => {
    // The set `isTypingInInput` recognises in shared/utils/keyboard.ts.
    for (const html of [
      '<input type="text" />',
      '<textarea></textarea>',
      '<select><option>a</option></select>',
      '<div contenteditable="true">Body copy</div>',
      // The canvas ProseMirror editor mounts the bare attribute form.
      '<div contenteditable>Body copy</div>',
    ]) {
      expect(getComputedStyle(mount(html)).userSelect).toBe('text');
    }
  });

  it('stays off for contenteditable="false" — markup that turns editing OFF', () => {
    expect(
      getComputedStyle(mount('<div contenteditable="false">Read only</div>')).userSelect,
    ).toBe('none');
  });

  // The `select-text` opt-out the AI transcript uses cannot be checked here:
  // this pipeline has no Tailwind plugin, so no utility is generated to compete
  // with the base layer. `textSelection.test.ts` compiles the stylesheet with
  // the real engine and pins that half.
});
