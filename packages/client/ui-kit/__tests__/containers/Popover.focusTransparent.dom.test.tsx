import { describe, expect, it, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { Popover } from '../../src/containers/Popover';

afterEach(cleanup);

describe('<Popover focusTransparent>', () => {
  it('keeps focus on the anchor and ignores pointer events', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    try {
      render(
        <Popover anchor={input} onClose={() => {}} focusTransparent>
          contents
        </Popover>,
      );
      expect(document.activeElement).toBe(input);
      const content = document.querySelector<HTMLElement>(
        '[data-popover-content]',
      );
      expect(content?.style.pointerEvents).toBe('none');
    } finally {
      input.remove();
    }
  });
});
