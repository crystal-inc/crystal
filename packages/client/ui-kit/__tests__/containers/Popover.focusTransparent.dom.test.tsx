import { describe, expect, it, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { Popover } from '../../src/containers/Popover';

afterEach(cleanup);

describe('<Popover focusTransparent>', () => {
  it('does not steal focus from the anchor when mounted', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    render(
      <Popover anchor={input} onClose={() => {}} focusTransparent>
        contents
      </Popover>,
    );
    expect(document.activeElement).toBe(input);
    document.body.removeChild(input);
  });

  it('content has pointer-events: none when focusTransparent', () => {
    const anchor = document.createElement('div');
    document.body.appendChild(anchor);
    render(
      <Popover anchor={anchor} onClose={() => {}} focusTransparent>
        contents
      </Popover>,
    );
    const content = document.querySelector('[data-popover-content]') as HTMLElement | null;
    expect(content).not.toBeNull();
    expect(content!.style.pointerEvents).toBe('none');
    document.body.removeChild(anchor);
  });
});
