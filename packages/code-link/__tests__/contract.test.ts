import { beforeAll, describe, expect, it } from 'vitest';
import { parse, print } from '@repo/crystal-format';
import { designFollowsCode } from '../src/follow';
import { probe } from '../src/probe';
import { derive, withIdPrefix, type Derivation } from '../src/derive';
import { emitCrystal } from '../src/emit';
import {
  buildContract,
  CONTRACT_VERSION,
  ContractFormatError,
  readContract,
  retargetContract,
  type Contract,
} from '../src/contract';
import { designState } from '../src/design';
import { check, type Report } from '../src/check';
import { applyEdits, planDesignToCode, reagree } from '../src/sync';
import { render, rebuild, SOURCES } from './_program';
import { withOwnFill, withToken } from './_designEdits';

let der: Derivation;
let contract: Contract;
let crystal: string;

beforeAll(async () => {
  const map = await probe(SOURCES, rebuild());
  der = derive(map, SOURCES);
  contract = buildContract(der, map.baseline.boundary, map.baseline.viewport);
  crystal = emitCrystal(der, {
    title: 'Live',
    viewport: map.baseline.viewport,
  });
});

const verdicts = (design: string, sources: ReadonlyMap<string, string>) =>
  check(contract, designState(design, contract), render(sources), sources);
const withSource = (file: string, from: string, to: string) =>
  new Map(SOURCES).set(file, SOURCES.get(file)!.replace(from, to));

describe('derived design', () => {
  it('is a valid Crystal document', () => {
    const { ok, diagnostics } = parse(crystal, { mode: 'strict' });
    expect(diagnostics).toEqual([]);
    expect(ok).toBe(true);
  });

  it('reads one component with the per-instance field as its prop', () => {
    expect(der.components).toHaveLength(1);
    expect(der.components[0]?.instances).toHaveLength(2);
    expect(der.components[0]?.propDefs.map((p) => p.id)).toEqual(['name']);
  });

  it('names tokens after the constants that decide them', () => {
    expect(der.tokens.map((t) => t.path).sort()).toEqual([
      'color.accent',
      'color.ink',
      'color.surface',
      'size.radius',
    ]);
  });

  it('binds the row gap to the literal that moves the second card', () => {
    const gap = der.bindings.find((b) => b.attr === 'gap');
    expect(gap?.literal.raw).toBe('20');
  });
});

describe('a derivation in a namespace', () => {
  it('keeps design and contract naming the same layers', async () => {
    const map = await probe(SOURCES, rebuild());
    const named = withIdPrefix(derive(map, SOURCES), 'proj-');
    const c = buildContract(
      named,
      map.baseline.boundary,
      map.baseline.viewport,
    );
    const text = emitCrystal(named, {
      title: 'Live',
      viewport: map.baseline.viewport,
      pageId: 'proj-live',
      tokenSet: { id: 'proj-code', name: 'Pricing (code)' },
    });
    expect(parse(text, { mode: 'strict' }).diagnostics).toEqual([]);
    expect(Object.keys(c.nodes).every((id) => id.startsWith('proj-'))).toBe(
      true,
    );
    const report = check(c, designState(text, c), render(SOURCES), SOURCES);
    expect(report.violations).toEqual([]);
  });
});

describe('gap and padding', () => {
  const row = () => {
    const [id] = Object.entries(contract.nodes).find(
      ([, n]) => n.frameKey === 'root/row',
    )!;
    const at = crystal.split('\n').findIndex((l) => l.includes(`id="${id}"`));
    const withRow = (from: RegExp, to: string) =>
      crystal
        .split('\n')
        .map((l, i) => (i === at ? l.replace(from, to) : l))
        .join('\n');
    return { id, withRow };
  };

  it('carries a gap from the design into the constant that decides it', () => {
    const { id, withRow } = row();
    const design = withRow(/gap=\{20\}/, 'gap={32}');
    const plan = planDesignToCode(contract, verdicts(design, SOURCES), SOURCES);
    expect(plan.agent).toEqual([]);
    expect(plan.edits).toMatchObject([
      { from: '20', to: '32', intends: [{ node: id, attr: 'gap', value: 32 }] },
    ]);
    const next = new Map([...SOURCES, ...applyEdits(SOURCES, plan.edits)]);
    expect(
      verdicts(design, next).items.find((i) => i.attr === 'gap')?.verdict,
    ).toBe('agreed');
  });

  it('hands on a padding that no constant decides, and says nothing while it stays', () => {
    const { id, withRow } = row();
    expect(
      verdicts(crystal, SOURCES).items.filter((i) =>
        i.attr.startsWith('padding.'),
      ),
    ).toEqual([]);
    const design = withRow(/padding=\{\[0,/, 'padding={[16,');
    expect(design).not.toBe(crystal);
    const plan = planDesignToCode(contract, verdicts(design, SOURCES), SOURCES);
    expect(plan.edits).toEqual([]);
    expect(plan.agent).toMatchObject([
      { node: id, attr: 'padding.top', to: 16 },
    ]);
  });
});

describe('three-way check', () => {
  it('agrees when neither side moved', () => {
    expect(verdicts(crystal, SOURCES).violations).toEqual([]);
  });

  it('says the design is ahead when the designer changed a token', () => {
    const design = withToken(crystal, 'color.accent', '#e8590c');
    const report = verdicts(design, SOURCES);
    expect(report.tokens.find((t) => t.path === 'color.accent')?.verdict).toBe(
      'design-ahead',
    );
    expect(report.violations.map((v) => `${v.attr}:${v.verdict}`)).toEqual([
      'fill:design-ahead',
      'fill:design-ahead',
    ]);
  });

  it('says the code is ahead when a developer changed a constant', () => {
    const report = verdicts(
      crystal,
      withSource('src/theme.ts', 'radius: 14', 'radius: 18'),
    );
    expect(
      new Set(report.violations.map((v) => `${v.attr}:${v.verdict}`)),
    ).toEqual(new Set(['radius:code-ahead']));
    expect(report.violations[0]?.literals[0]).toMatchObject({
      file: 'src/theme.ts',
      raw: '18',
    });
  });

  it('reports a conflict when both moved the same constant differently', () => {
    const design = withToken(crystal, 'color.accent', '#e8590c');
    const report = verdicts(
      design,
      withSource('src/theme.ts', '#5b3df5', '#0a7cff'),
    );
    expect(report.tokens.find((t) => t.path === 'color.accent')?.verdict).toBe(
      'conflict',
    );
  });
});

describe('code → design', () => {
  const follow = (sources: Map<string, string>) => {
    const report = verdicts(crystal, sources);
    const next = print(
      designFollowsCode(
        parse(crystal, { mode: 'strict' }).doc,
        contract,
        report,
      ),
    );
    return {
      report,
      next,
      after: check(
        reagree(contract, report, sources),
        designState(next, contract),
        render(sources),
        sources,
      ),
    };
  };

  it('moves a token when the code moved its constant, and every bound layer with it', () => {
    const { next, after } = follow(
      withSource('src/theme.ts', 'radius: 14', 'radius: 18'),
    );
    expect(designState(next, contract).tokens.get('size.radius')).toBe('18px');
    expect(after.violations).toEqual([]);
  });

  it('carries a gap, and a text set as the paragraph it replaces', () => {
    const sources = withSource('src/App.tsx', 'gap: 20', 'gap: 28');
    sources.set(
      'src/App.tsx',
      sources.get('src/App.tsx')!.replace(`'Pricing'`, `'Plans'`),
    );
    const { next, after } = follow(sources);
    expect(next).toContain('gap={28}');
    // the bold heading is still one
    expect(next).toMatch(/<b>.*Plans.*<\/b>/);
    expect(after.violations).toEqual([]);
  });

  it('changes a component layer on the component, and an instance text on that instance', () => {
    const sources = withSource('src/App.tsx', 'fontSize: 18', 'fontSize: 20');
    sources.set(
      'src/App.tsx',
      sources.get('src/App.tsx')!.replace("'Studio'", "'Studio Pro'"),
    );
    const { report, next, after } = follow(sources);
    expect(
      report.violations.some(
        (v) => v.attr === 'text' && v.code === 'Studio Pro',
      ),
    ).toBe(true);
    expect(next).toContain('"name":"Studio Pro"');
    expect(after.violations).toEqual([]);
  });
});

describe('a value the design states no more', () => {
  const gradient = JSON.stringify([
    {
      paint: {
        type: 'linear-gradient',
        stops: [
          { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
          { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
        ],
        angle: 0,
      },
      opacity: 1,
      visible: true,
      referenceId: 'fill',
    },
  ]);
  it.each<[string, (design: string) => string]>([
    [
      'a token was deleted',
      (design) => design.replace(/\n *(?:accent|color\.accent): [^\n]*/, ''),
    ],
    [
      'a fill was made a gradient',
      (design) =>
        design
          .split('\n')
          .map((line) =>
            line.includes('{color.accent}')
              ? withOwnFill(line, `{${gradient}}`)
              : line,
          )
          .join('\n'),
    ],
  ])('stays as it was agreed on when %s', (_, change) => {
    const without = change(crystal);
    expect(without).not.toBe(crystal);
    // the developer changes the constant meanwhile
    const sources = withSource('src/theme.ts', '#5b3df5', '#0a7cff');
    const agreed = reagree(contract, verdicts(without, sources), sources);
    const back = check(
      agreed,
      designState(crystal, agreed),
      render(sources),
      sources,
    );
    expect(planDesignToCode(agreed, back, sources)).toEqual({
      edits: [],
      agent: [],
      conflicts: [],
    });
    expect(new Set(back.violations.map((i) => i.verdict))).toEqual(
      new Set(['code-ahead']),
    );
    expect(back.tokens.find((t) => t.path === 'color.accent')?.verdict).toBe(
      'code-ahead',
    );
  });
});

describe('a size of a layer inside a card that the code changed', () => {
  const sized = withSource(
    'src/App.tsx',
    "const heading = 'Pricing';",
    "const heading = 'Pricing';\nconst size = { cta: 200, inset: 24 };",
  );
  /** What is left once the design followed the code and both were agreed on. */
  const settled = async (from: string, to: string) => {
    const map = await probe(sized, rebuild(sized));
    const der = derive(map, sized);
    const held = buildContract(der, 'test', map.baseline.viewport);
    const design = emitCrystal(der, {
      title: 'Live',
      viewport: map.baseline.viewport,
    });
    const sources = new Map(sized);
    sources.set('src/App.tsx', sized.get('src/App.tsx')!.replace(from, to));
    const checked = (text: string, against: Contract) =>
      check(against, designState(text, against), render(sources), sources);
    const seen = checked(design, held);
    const next = print(
      designFollowsCode(parse(design, { mode: 'strict' }).doc, held, seen),
    );
    const after = checked(next, reagree(held, checked(next, held), sources));
    const widths = (report: Report) =>
      report.violations
        .filter((i) => i.attr === 'w')
        .map((i) => {
          const { frameKey, tag } = held.nodes[i.node]!;
          return `${tag} ${frameKey} ${i.base} → ${i.code}`;
        });
    return { before: widths(seen), after: widths(after) };
  };

  it('stays listed when a constant is that size: the component has no place for it', async () => {
    const { before, after } = await settled('cta: 200', 'cta: 180');
    expect(before).toEqual([
      'Frame root/row/card0/button 200 → 180',
      'Text root/row/card0/button 200 → 180',
      'Frame root/row/card1/button 200 → 180',
      'Text root/row/card1/button 200 → 180',
    ]);
    // the label only fills the button: no constant is its width
    expect(after).toEqual(before.filter((row) => row.startsWith('Frame')));
  });

  it('is agreed on silently when it only follows from another value', async () => {
    const { before, after } = await settled('inset: 24', 'inset: 30');
    expect(before).toEqual([
      'Text root/row/card0/title 192 → 180',
      'Text root/row/card1/title 192 → 180',
    ]);
    expect(after).toEqual([]);
  });
});

describe('the padding of a card that the code changed', () => {
  it('is the padding of the component', async () => {
    // `inset` is the name of a property, so no token carries it
    const spaced = withSource(
      'src/App.tsx',
      "const heading = 'Pricing';",
      "const heading = 'Pricing';\nconst card = { inset: 24 };",
    );
    const map = await probe(spaced, rebuild(spaced));
    const der = derive(map, spaced);
    const held = buildContract(der, 'test', map.baseline.viewport);
    const sources = new Map(spaced).set(
      'src/App.tsx',
      spaced.get('src/App.tsx')!.replace('inset: 24', 'inset: 30'),
    );
    const design = parse(
      emitCrystal(der, { title: 'Live', viewport: map.baseline.viewport }),
      { mode: 'strict' },
    ).doc;
    const seen = (doc: typeof design, against: Contract) =>
      check(
        against,
        designState(print(doc), against),
        render(sources),
        sources,
      );
    const before = seen(design, held);
    // of each card; the space on the right is what the boxes leave free
    expect(
      before.violations.filter((i) => i.attr === 'padding.left'),
    ).toHaveLength(2);

    const next = designFollowsCode(design, held, before);
    const { master } = held.nodes[der.components[0]!.instances[0]!]!;
    expect(next.nodes.get(master!)!.attrs.padding).toEqual([24, 24, 20, 30]);
    for (const id of der.components[0]!.instances)
      expect(next.nodes.get(id)!.attrs).not.toHaveProperty('padding');
    const after = seen(next, reagree(held, seen(next, held), sources));
    expect(after.violations).toEqual([]);
    expect(after.notCarried).toEqual([]);
  });
});

describe('design → code', () => {
  it('turns a token change into one constant edit that makes the code show the design', () => {
    const design = withToken(crystal, 'color.accent', '#e8590c');
    const plan = planDesignToCode(contract, verdicts(design, SOURCES), SOURCES);
    expect(plan.agent).toEqual([]);
    expect(plan.edits.map((e) => `${e.file}:${e.from}→${e.to}`)).toEqual([
      'src/theme.ts:#5b3df5→#e8590c',
    ]);
    const next = new Map(SOURCES);
    for (const [f, t] of applyEdits(SOURCES, plan.edits)) next.set(f, t);
    const after = verdicts(design, next);
    expect(after.violations).toEqual([]);
  });

  it('agrees again once the code shows the design, and the binding follows its literal', () => {
    const design = withToken(crystal, 'color.accent', '#e8590c');
    const plan = planDesignToCode(contract, verdicts(design, SOURCES), SOURCES);
    const next = new Map(SOURCES);
    for (const [f, t] of applyEdits(SOURCES, plan.edits)) next.set(f, t);
    const report = check(
      contract,
      designState(design, contract),
      render(next),
      next,
    );
    expect(
      report.items.filter((i) => i.verdict === 'agreed').map((i) => i.attr),
    ).toEqual(['fill', 'fill']);
    const after = reagree(contract, report, next);
    expect(after.tokens.find((t) => t.path === 'color.accent')).toMatchObject({
      value: '#e8590c',
      literal: { raw: '#e8590c' },
    });
    // the new agreed state: nothing to report any more, in either direction
    const again = check(after, designState(design, after), render(next), next);
    expect(again.items.every((i) => i.verdict === 'ok')).toBe(true);
    expect(again.tokens.every((t) => t.verdict === 'ok')).toBe(true);
  });

  it('hands a change the shared constant cannot express to an agent, with the reason', () => {
    // the designer recolours the page heading; the ink constant also paints the card titles
    const lines = crystal.split('\n');
    const i = lines.findIndex(
      (l) => l.includes('<Text ') && l.includes('>Pricing<'),
    );
    expect(i).toBeGreaterThan(-1);
    lines[i] = withOwnFill(lines[i]!, '"#ff0000"');
    const design = lines.join('\n');
    const plan = planDesignToCode(contract, verdicts(design, SOURCES), SOURCES);
    expect(plan.edits).toEqual([]);
    expect(plan.agent).toHaveLength(1);
    expect(plan.agent[0]?.why).toMatch(/instead of the token color\.ink/);
  });
});

describe('retargetContract', () => {
  it('moves every reference to a copy of the design, keeping layers that live inside instances', async () => {
    const map = await probe(SOURCES, rebuild());
    const contract = buildContract(
      derive(map, SOURCES),
      map.baseline.boundary,
      map.baseline.viewport,
    );
    // layers that exist only inside an instance: read through their instance and master
    const inside = Object.entries(contract.nodes).filter(
      ([id, n]) =>
        n.instance && n.master && n.instance !== id && n.master !== id,
    );
    expect(inside.length).toBeGreaterThan(0);
    const virtual = new Set(inside.map(([id]) => id));
    const copy = (id: string) => `copy-${id}`;
    const moved = retargetContract(contract, (id) =>
      virtual.has(id) ? undefined : copy(id),
    );
    for (const [id, n] of inside)
      expect(moved.nodes[id]).toMatchObject({
        instance: copy(n.instance!),
        master: copy(n.master!),
      });
    expect(moved.bindings).toHaveLength(contract.bindings.length);
    for (const b of moved.bindings) expect(moved.nodes[b.node]).toBeDefined();
    // a layer the copy lacks leaves the contract
    const none = retargetContract(contract, () => undefined);
    expect(Object.keys(none.nodes)).toEqual([]);
    expect(none.bindings).toEqual([]);
  });
});

describe('a contract as it is read from its file', () => {
  it('is the contract that was written', () => {
    expect(contract.version).toBe(CONTRACT_VERSION);
    expect(readContract(JSON.stringify(contract, null, 2))).toEqual(
      JSON.parse(JSON.stringify(contract)),
    );
  });

  it.each([
    ['of the format before', () => JSON.stringify({ ...contract, version: 1 })],
    ['of a later format', () => JSON.stringify({ ...contract, version: 99 })],
    ['without a version', () => '{}'],
    ['that is no object', () => 'null'],
    ['that is broken', () => '{ "version": 2,'],
  ])('is refused in plain words when it is one %s', (_, text) => {
    expect(() => readContract(text())).toThrow(ContractFormatError);
    expect(() => readContract(text())).toThrow(/link .* again/i);
  });

  it('is refused by the check as well, however it was read', () => {
    const { lines: _, ...old } = contract;
    const state = designState(crystal, contract);
    for (const stale of [{ ...contract, version: 1 }, old] as Contract[])
      expect(() => check(stale, state, render(SOURCES), SOURCES)).toThrow(
        ContractFormatError,
      );
  });
});
