import { afterEach, describe, expect, it } from 'vitest';
import { mountAgentCanvas } from '../../scenes/kit/chrome/agent-canvas';
import { presence } from '../../scenes/kit/runtime/timeline';

describe('agent canvas presence', () => {
  afterEach(() => document.body.replaceChildren());

  it('follows the target when its box changes between moments', () => {
    const host = document.createElement('div');
    document.body.append(host);
    let box = { x: 10, y: 20, width: 300, height: 200 };
    const agent = mountAgentCanvas(host, () => box);
    const layer = presence([
      agent.working(1000, 2000),
      agent.scan('read', 1000),
    ]);

    layer.sync(1200);
    box = { x: 40, y: 60, width: 150, height: 100 };
    layer.sync(1300);

    const frame = host.querySelector('.agent-canvas-working-frame')!;
    expect(frame.getAttribute('x')).toBe('40.5');
    expect(frame.getAttribute('width')).toBe('149');
    const clip = host.querySelector('clipPath rect')!;
    expect(clip.getAttribute('x')).toBe('40');
    expect(clip.getAttribute('height')).toBe('100');
  });
});
