import '@/styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(() => {
  document.body.replaceChildren();
});

describe('themed scrollbar', () => {
  it('draws a 4px thumb inside an 8px bar in the scrollbar greys', () => {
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

    // An 8px bar whose thumb clips a 2px transparent border, so it reads as
    // 4px but stays easy to grab, in the scrollbar greys (183f584b4).
    expect(scrollbarStyle.width).toBe('8px');
    expect(thumbStyle.borderTopWidth).toBe('2px');
    expect(thumbStyle.backgroundClip).toBe('padding-box');
    const probe = document.createElement('div');
    probe.style.backgroundColor = rootStyle
      .getPropertyValue('--scrollbar-thumb')
      .trim();
    document.body.append(probe);
    expect(thumbStyle.backgroundColor).toBe(
      getComputedStyle(probe).backgroundColor,
    );
  });
});
