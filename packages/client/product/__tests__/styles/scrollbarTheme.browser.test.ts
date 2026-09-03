import '@/styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(() => {
  document.body.replaceChildren();
});

describe('themed scrollbar', () => {
  it('uses the compact width and the shared input surface color', () => {
    const area = document.createElement('div');
    area.className = 'scrollbar-themed';
    area.style.cssText = 'height: 40px; overflow-y: scroll; width: 80px;';

    const content = document.createElement('div');
    content.style.height = '120px';
    area.append(content);
    document.body.append(area);

    const rootStyle = getComputedStyle(document.documentElement);
    const scrollbarStyle = getComputedStyle(area, '::-webkit-scrollbar');
    const thumbStyle = getComputedStyle(area, '::-webkit-scrollbar-thumb');

    expect(scrollbarStyle.width).toBe('4px');
    expect(thumbStyle.backgroundColor).toBe(
      rootStyle.getPropertyValue('--panel-input-bg').trim(),
    );
  });
});
