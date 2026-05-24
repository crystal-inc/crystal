import { describe, it, expect } from 'vitest';
import { Container } from 'pixi.js';
import { configureShapeContainerInteractivity } from '../../src/rendering/NodeSyncRenderer';

describe('shape container interactivity', () => {
  it('marks shape containers as non-interactive (input is DOM-driven)', () => {
    const c = new Container();
    configureShapeContainerInteractivity(c);
    expect(c.eventMode).toBe('none');
  });
});
