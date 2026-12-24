import { describe, expect, it } from 'vitest';
import { mark } from '@/features/tour/starter/markup';
import { CRYSTAL_MARK_PATHS } from '@/shared/components/CrystalMark';

interface MarkVertex {
  x: number;
  y: number;
  handleIn: { x: number; y: number } | null;
  handleOut: { x: number; y: number } | null;
}

function shapesOf(markup: string): { vertices: MarkVertex[] }[] {
  const json = /subPaths=\{(.*)\} \/>$/.exec(markup)?.[1];
  return JSON.parse(json ?? '[]') as { vertices: MarkVertex[] }[];
}

/** Path data the vertices draw, in the source's own commands. */
function pathOf(vertices: readonly MarkVertex[]): string {
  const [first] = vertices;
  if (!first) return '';
  let d = `M${first.x} ${first.y}`;
  vertices.forEach((from, index) => {
    const to = vertices[(index + 1) % vertices.length] ?? first;
    const out = from.handleOut;
    const into = to.handleIn;
    d +=
      out && into
        ? `C${from.x + out.x} ${from.y + out.y} ${to.x + into.x} ${to.y + into.y} ${to.x} ${to.y}`
        : `L${to.x} ${to.y}`;
  });
  return `${d}Z`;
}

const numbers = (d: string) =>
  (d.match(/-?\d*\.?\d+/g) ?? []).map((value) => Number(value));
const commands = (d: string) => d.replace(/[^A-Z]/g, '');
/** Every segment written out: a repeated `C` or `L` may leave its letter off. */
const segments = (d: string) =>
  d.replace(/([CL])([^A-Z]*)/g, (_, command: string, args: string) => {
    const size = command === 'C' ? 6 : 2;
    return command.repeat(numbers(args).length / size) + args;
  });

describe('the mark on the welcome canvas', () => {
  it('draws the same curves and straight edges as the shared mark', () => {
    const shapes = shapesOf(mark('m', 81, '#000000'));
    expect(shapes).toHaveLength(CRYSTAL_MARK_PATHS.length);
    CRYSTAL_MARK_PATHS.forEach((source, index) => {
      const drawn = pathOf(shapes[index]?.vertices ?? []);
      expect(commands(drawn)).toBe(commands(segments(source)));
      numbers(source).forEach((value, at) =>
        expect(numbers(drawn)[at]).toBeCloseTo(value, 1),
      );
    });
  });
});
