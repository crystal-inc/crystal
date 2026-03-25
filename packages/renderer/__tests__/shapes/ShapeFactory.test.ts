import { describe, it, expect } from 'vitest';
import { ShapeFactory } from '../../src/shapes/ShapeFactory';

describe('ShapeFactory', () => {
  it('registers and checks types', () => {
    const factory = new ShapeFactory();
    expect(factory.has('rect')).toBe(false);
    factory.register('rect', class {} as any);
    expect(factory.has('rect')).toBe(true);
  });

  it('throws for unregistered type', () => {
    const factory = new ShapeFactory();
    expect(() => factory.create({ type: 'unknown' } as any, {} as any)).toThrow('No shape registered');
  });
});
