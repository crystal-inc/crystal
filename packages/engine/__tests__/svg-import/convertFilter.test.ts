import { describe, it, expect } from 'vitest';
import { parseFilter } from '../../src/svg-import/convertFilter';
import { parseSync } from 'svgson';
import { createSkipReport } from '../../src/svg-import/skipReport';

function filterNode(svg: string) {
  return parseSync(svg).children[0]!.children[0]!;
}

describe('parseFilter', () => {
  it('feGaussianBlur → blur effect', () => {
    const node = filterNode(
      `<svg><defs><filter id="f"><feGaussianBlur stdDeviation="3"/></filter></defs></svg>`,
    );
    const report = createSkipReport();
    const effects = parseFilter(node, report);
    expect(effects).toHaveLength(1);
    expect(effects[0]!.type).toBe('blur');
    expect(effects[0]!.radius).toBe(3);
  });

  it('feDropShadow → dropShadow effect', () => {
    const node = filterNode(
      `<svg><defs><filter id="f"><feDropShadow dx="2" dy="3" stdDeviation="4" flood-color="black"/></filter></defs></svg>`,
    );
    const report = createSkipReport();
    const effects = parseFilter(node, report);
    expect(effects).toHaveLength(1);
    expect(effects[0]!.type).toBe('dropShadow');
    expect(effects[0]!.offset).toEqual({ x: 2, y: 3 });
    expect(effects[0]!.radius).toBe(4);
  });

  it('unknown filter primitive is reported and skipped', () => {
    const node = filterNode(
      `<svg><defs><filter id="f"><feColorMatrix values="..."/></filter></defs></svg>`,
    );
    const report = createSkipReport();
    const effects = parseFilter(node, report);
    expect(effects).toHaveLength(0);
    expect(report.build().skipped[0]?.kind).toBe('filter-primitive');
  });
});
