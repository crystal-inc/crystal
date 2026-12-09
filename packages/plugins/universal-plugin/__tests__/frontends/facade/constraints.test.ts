import { describe, it, expect } from 'vitest';
import { runFigmaPlugin } from '../../../src/frontends/facade/figma/figmaFacade';
import { runPenpotPlugin } from '../../../src/frontends/facade/penpot/penpotFacade';
import {
  nodeId,
  type NodeId,
  type NodeSnapshot,
  type Operation,
} from '../../../src/ir/operation';
import type { Constraints } from '../../../src/constraints';
import {
  figmaConstraintToNeutral,
  neutralConstraintToFigma,
} from '../../../src/convert/figma';
import {
  penpotHorizontalToNeutral,
  penpotVerticalToNeutral,
  neutralConstraintToPenpotHorizontal,
  neutralConstraintToPenpotVertical,
} from '../../../src/convert/penpot';

function fakeBackend() {
  const committed: { label: string; ops: Operation[] }[] = [];
  let n = 0;
  const backend = {
    hydrate: async (): Promise<ReadonlyMap<NodeId, NodeSnapshot>> => new Map(),
    selection: async (): Promise<readonly NodeId[]> => [],
    commit: async (label: string, ops: Operation[]) => {
      committed.push({ label, ops });
      return [];
    },
    newId: (): NodeId => nodeId(`t${++n}`),
  };
  return { backend, committed };
}

const constraintsOps = (ops: Operation[]) =>
  ops.filter(
    (o): o is Extract<Operation, { kind: 'set-constraints' }> =>
      o.kind === 'set-constraints',
  );

describe('figma façade — constraints ⇄ neutral', () => {
  it('stages a set-constraints op with the neutral values (figma MAX/SCALE → max/scale)', async () => {
    const { backend, committed } = fakeBackend();
    await runFigmaPlugin(backend, (figma) => {
      const r = figma.createRectangle();
      r.constraints = { horizontal: 'MAX', vertical: 'SCALE' };
    });
    const [op] = constraintsOps(committed[0]!.ops);
    expect(op?.value).toEqual({ horizontal: 'max', vertical: 'scale' });
  });

  it('the getter reads figma enums back (round-trip through the neutral buffer)', async () => {
    const readBack = await runFigmaPlugin(backend0().backend, (figma) => {
      const r = figma.createRectangle();
      r.constraints = { horizontal: 'CENTER', vertical: 'STRETCH' };
      return r.constraints;
    });
    expect(readBack).toEqual({ horizontal: 'CENTER', vertical: 'STRETCH' });
  });
});

describe('penpot façade — per-axis constraints ⇄ neutral', () => {
  it('constraintsHorizontal/Vertical map to ONE set-constraints op with both neutral axes', async () => {
    const { backend, committed } = fakeBackend();
    await runPenpotPlugin(backend, (penpot) => {
      const s = penpot.createRectangle();
      s.constraintsHorizontal = 'right'; // → max
      s.constraintsVertical = 'topbottom'; // → stretch
    });
    // The last set-constraints op carries both axes (each write emits the full pair).
    const ops = constraintsOps(committed[0]!.ops);
    expect(ops.at(-1)?.value).toEqual({
      horizontal: 'max',
      vertical: 'stretch',
    });
  });

  it('the getters read penpot enums back', async () => {
    const readBack = await runPenpotPlugin(backend0().backend, (penpot) => {
      const s = penpot.createRectangle();
      s.constraintsHorizontal = 'leftright';
      s.constraintsVertical = 'bottom';
      return [s.constraintsHorizontal, s.constraintsVertical] as const;
    });
    expect(readBack).toEqual(['leftright', 'bottom']);
  });
});

describe('neutral pivot is loss-free — figma value → crystal neutral → penpot value → neutral', () => {
  const NEUTRAL_VALUES = ['min', 'max', 'center', 'stretch', 'scale'] as const;

  it('every neutral value survives a figma round-trip', () => {
    for (const v of NEUTRAL_VALUES) {
      expect(figmaConstraintToNeutral(neutralConstraintToFigma(v))).toBe(v);
    }
  });

  it('every neutral value survives a penpot per-axis round-trip', () => {
    for (const v of NEUTRAL_VALUES) {
      expect(
        penpotHorizontalToNeutral(neutralConstraintToPenpotHorizontal(v)),
      ).toBe(v);
      expect(
        penpotVerticalToNeutral(neutralConstraintToPenpotVertical(v)),
      ).toBe(v);
    }
  });

  it('a figma constraint pivots to the equivalent penpot constraint through the neutral names', () => {
    // figma STRETCH → neutral stretch → penpot leftright / topbottom.
    const neutral: Constraints = {
      horizontal: figmaConstraintToNeutral('STRETCH'),
      vertical: figmaConstraintToNeutral('MAX'),
    };
    expect(neutralConstraintToPenpotHorizontal(neutral.horizontal)).toBe(
      'leftright',
    );
    expect(neutralConstraintToPenpotVertical(neutral.vertical)).toBe('bottom');
  });
});

// Fresh backend per read-return test (the harness returns the plugin fn's value).
function backend0() {
  return fakeBackend();
}
