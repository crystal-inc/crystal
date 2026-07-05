import { describe, it, expect } from 'vitest';
import { analyzeSource } from '../../src/cli/analyze';

describe('analyzeSource', () => {
  it('maps createRectangle + resize + fills to registry method keys', () => {
    const code = `
      export async function run(u: any) {
        await u.edit('x', (tx: any) => {
          const r = tx.createRectangle();
          r.width = 10;
          r.fills = [{ type: 'gradient' }];
          return r.ref;
        });
      }`;
    const { methods } = analyzeSource(code);
    expect(methods.has('node.create')).toBe(true);      // createRectangle
    expect(methods.has('node.transform')).toBe(true);   // .width =
    expect(methods.has('node.gradientFill')).toBe(true);// .fills =
  });

  it('flags a universal-looking call it cannot map as unknown, not silently dropped', () => {
    const { methods, unknown } = analyzeSource('u.createWeirdThing();');
    expect(methods.size).toBe(0);
    expect(unknown.has('createWeirdThing')).toBe(true);
  });

  it('ignores non-API identifiers', () => {
    const { methods, unknown } = analyzeSource('const a = Math.max(1, 2); console.log(a);');
    expect(methods.size).toBe(0);
    expect(unknown.size).toBe(0);
  });
});
