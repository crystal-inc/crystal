import { describe, it, expect } from 'vitest';
import { NODE_TYPE_CONFIG } from '../../../src/nodes/typeConfig/typeRegistry';

describe('NODE_TYPE_CONFIG', () => {
  it('frame accepts children', () => {
    expect(NODE_TYPE_CONFIG.frame.parenting.acceptsChildren).toBe(true);
    expect(NODE_TYPE_CONFIG.frame.parenting.rootOnly).toBe(false);
  });

  it('slice has full outline-only + root-only + no auto-layout participation', () => {
    expect(NODE_TYPE_CONFIG.slice.hitTest.outlineOnly).toBe(true);
    expect(NODE_TYPE_CONFIG.slice.parenting.rootOnly).toBe(true);
    expect(NODE_TYPE_CONFIG.slice.parenting.acceptsChildren).toBe(false);
    expect(NODE_TYPE_CONFIG.slice.geometry.primitive).toBe('none');
    expect(NODE_TYPE_CONFIG.slice.autoLayout.participates).toBe(false);
  });

  it('ellipse has ellipse geometry, defaults elsewhere', () => {
    expect(NODE_TYPE_CONFIG.ellipse.geometry.primitive).toBe('ellipse');
    expect(NODE_TYPE_CONFIG.ellipse.parenting.acceptsChildren).toBe(false);
    expect(NODE_TYPE_CONFIG.ellipse.autoLayout.participates).toBe(true);
  });

  it('text is textEditable and has no geometry primitive', () => {
    expect(NODE_TYPE_CONFIG.text.editing.textEditable).toBe(true);
    expect(NODE_TYPE_CONFIG.text.geometry.primitive).toBe('none');
  });

  it('line and arrow use point-to-point creation + polyline geometry', () => {
    expect(NODE_TYPE_CONFIG.line.creation.mode).toBe('point-to-point');
    expect(NODE_TYPE_CONFIG.line.geometry.primitive).toBe('polyline');
    expect(NODE_TYPE_CONFIG.arrow.creation.mode).toBe('point-to-point');
    expect(NODE_TYPE_CONFIG.arrow.geometry.primitive).toBe('polyline');
  });

  it('rect inherits all defaults', () => {
    expect(NODE_TYPE_CONFIG.rect.geometry.primitive).toBe('rect');
    expect(NODE_TYPE_CONFIG.rect.creation.mode).toBe('drag');
    expect(NODE_TYPE_CONFIG.rect.parenting.acceptsChildren).toBe(false);
  });

  it('image uses rect geometry', () => {
    expect(NODE_TYPE_CONFIG.image.geometry.primitive).toBe('rect');
  });

  it('path uses path geometry', () => {
    expect(NODE_TYPE_CONFIG.path.geometry.primitive).toBe('path');
  });

  it('frame uses body-when-empty hover behavior', () => {
    expect(NODE_TYPE_CONFIG.frame.parenting.hoverBehavior).toBe('body-when-empty');
  });

  it('section uses label-only hover behavior', () => {
    expect(NODE_TYPE_CONFIG.section.parenting.hoverBehavior).toBe('label-only');
  });

  it('non-container types default to body hover behavior', () => {
    for (const type of ['rect', 'ellipse', 'text', 'line', 'arrow', 'image', 'path', 'slice'] as const) {
      expect(NODE_TYPE_CONFIG[type].parenting.hoverBehavior).toBe('body');
    }
  });

  it('group selects as a unit; frame / section are click-into containers', () => {
    expect(NODE_TYPE_CONFIG.group.parenting.selectsAsUnit).toBe(true);
    expect(NODE_TYPE_CONFIG.frame.parenting.selectsAsUnit).toBe(false);
    expect(NODE_TYPE_CONFIG.section.parenting.selectsAsUnit).toBe(false);
  });

  it('group hides its child container labels (like frame-in-frame)', () => {
    expect(NODE_TYPE_CONFIG.group.display.hidesChildContainerLabels).toBe(true);
  });
});
