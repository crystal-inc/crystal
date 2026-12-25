import { describe, expect, it } from 'vitest';
import type { Contract } from '../src/contract';
import type { Frame } from '../src/frame';
import type { LinkHost } from '../src/link';
import { CaptureBusyError, CaptureCancelledError } from '../src/probe';
import { applyEdits, type LiteralEdit, type SyncPlan } from '../src/sync';
import { judgeEdits, verifyPlan } from '../src/verify';
import {
  capture,
  connected,
  designOf,
  layerAt,
  pageSources,
  planned,
  PLANS,
} from './_records';
import { viteHost } from './_viteProject';

const MAIN = 'src/main.tsx';
const sources = pageSources({ plans: PLANS });
const main = sources.get(MAIN)!;

/** An edit of the first `raw` after some text of the page's code, meant for a layer. */
function edit(
  contract: Contract,
  after: string,
  raw: string,
  to: string,
  at: string,
  attr: string,
  value: string | number,
): LiteralEdit {
  const start = main.indexOf(raw, main.indexOf(after) + after.length);
  return {
    file: MAIN,
    start,
    end: start + raw.length,
    line: main.slice(0, start).split('\n').length,
    from: raw,
    to,
    reason: `${at}.${attr}`,
    intends: [{ node: layerAt(contract, at), attr, value }],
  };
}
const planOf = (...edits: LiteralEdit[]): SyncPlan => ({
  edits,
  agent: [],
  conflicts: [],
});

/** The host of a page, its starts counted, with what it shows changed on the way. */
function watched(change: (frame: Frame, captures: number) => Frame = (f) => f) {
  const host = viteHost(sources);
  const seen = { starts: 0, captures: 0, last: new Map<string, string>() };
  return {
    seen,
    host: {
      start: async (files) => {
        seen.starts++;
        seen.last = new Map(files);
        return host.start(files);
      },
      capture: async (url, script) =>
        change(await host.capture(url, script), ++seen.captures),
    } satisfies Pick<LinkHost, 'start' | 'capture'>,
  };
}
const contract = await connected(sources);
const current = { sources, frame: await capture(contract, sources) };

const rename = edit(
  contract,
  "name: '",
  'Studio',
  'Atelier',
  'main/article2/h30',
  'text',
  'Atelier',
);
const reprice = edit(
  contract,
  "price: '",
  '$0',
  '$5',
  'main/article1/p1',
  'text',
  '$5',
);
// meant for the second card, written into the third
const astray = edit(
  contract,
  "'Scale'",
  '16',
  '24',
  'main/article2',
  'radius',
  24,
);

describe('verifyPlan', () => {
  it('accepts a change that works after one look, and leaves its copy running', async () => {
    const { host, seen } = watched();
    const plan = planOf(rename);
    const out = await verifyPlan(contract, plan, current, host);
    expect(out).toMatchObject({ plan, refused: [] });
    expect(seen).toMatchObject({ starts: 1, captures: 1 });
    expect(out.copy?.sources.get(MAIN)).toBe(main.replace('Studio', 'Atelier'));
    expect(out.copy?.frame.nodes.map((n) => n.text)).toContain('Atelier');
  });

  it('starts nothing for a plan without edits', async () => {
    const { host, seen } = watched();
    const plan = planOf();
    expect(await verifyPlan(contract, plan, current, host)).toEqual({
      plan,
      refused: [],
      copy: null,
    });
    expect(seen.starts).toBe(0);
  });

  it('keeps the good changes of a plan, seen together, and says what the bad one did', async () => {
    const { host, seen } = watched();
    const out = await verifyPlan(
      contract,
      planOf(rename, astray, reprice),
      current,
      host,
    );
    expect(out.plan.edits).toEqual([rename, reprice]);
    expect(out.refused.map((r) => r.edit)).toEqual([astray]);
    expect(out.plan.agent).toMatchObject([
      {
        node: layerAt(contract, 'main/article2'),
        attr: 'radius',
        from: 12,
        to: 24,
        why: expect.stringContaining(
          'the corner radius of the box around “Studio” is 12, not 24',
        ),
      },
    ]);
    // what runs last is exactly what is accepted
    expect(out.copy?.sources.get(MAIN)).toBe(
      main.replace('Studio', 'Atelier').replace('$0', '$5'),
    );
    const { host: other } = watched();
    const url = await other.start(seen.last);
    expect((await other.capture(url, '')).nodes.map((n) => n.text)).toEqual(
      expect.arrayContaining(['Atelier', '$5']),
    );
  });

  it('refuses a change that moves something it is not for, and names it', async () => {
    // it does what the design says, and a border comes with it
    const { host } = watched((frame) => ({
      ...frame,
      nodes: frame.nodes.map((n) =>
        n.key === 'main/article3' && JSON.stringify(frame).includes('Atelier')
          ? { ...n, paint: { ...n.paint, strokeWidth: 2 } }
          : n,
      ),
    }));
    const out = await verifyPlan(
      contract,
      planOf(rename, reprice),
      current,
      host,
    );
    expect(out.plan.edits).toEqual([reprice]);
    expect(out.refused).toMatchObject([
      {
        edit: rename,
        why: expect.stringMatching(
          /changing Studio in src\/main\.tsx, line 5, to Atelier also changed the border width of the box around “Scale” from nothing to 2/,
        ),
      },
    ]);
  });

  it('refuses the change that cannot stand beside the others', async () => {
    // each works alone; together they add a box
    const { host } = watched((frame) => {
      const shown = JSON.stringify(frame);
      const [h1] = frame.nodes.filter((n) => n.role === 'h1');
      return shown.includes('Atelier') && shown.includes('"$5"')
        ? {
            ...frame,
            nodes: [...frame.nodes, { ...h1!, key: 'main/p9', text: 'Extra' }],
          }
        : frame;
    });
    const out = await verifyPlan(
      contract,
      planOf(rename, reprice),
      current,
      host,
    );
    expect(out.plan.edits).toEqual([rename]);
    expect(out.refused).toMatchObject([
      { edit: reprice, why: expect.stringContaining('also added “Extra”') },
    ]);
    expect(out.copy?.sources.get(MAIN)).toBe(main.replace('Studio', 'Atelier'));
  });

  it('shows the sources as they are again when it accepts nothing', async () => {
    const { host } = watched();
    const out = await verifyPlan(contract, planOf(astray), current, host);
    expect(out.plan.edits).toEqual([]);
    expect(out.copy?.sources).toEqual(sources);
    expect(out.copy?.frame).toEqual(current.frame);
  });

  it('refuses a change the project does not run with', async () => {
    const { host } = watched();
    const broken = { ...rename, to: `Atelier' +` };
    const out = await verifyPlan(
      contract,
      planOf(broken, reprice),
      current,
      host,
    );
    expect(out.plan.edits).toEqual([reprice]);
    expect(out.refused[0]?.why).toMatch(/^the project does not run after/);
  });

  it('drops a task that the accepted changes already did', async () => {
    const { host } = watched();
    const node = layerAt(contract, 'main/article2/h30');
    const task = { node, attr: 'text', from: 'Studio', why: 'layout' };
    const out = await verifyPlan(
      contract,
      {
        ...planOf(rename),
        agent: [
          { ...task, to: 'Atelier' },
          { ...task, to: 'Other' },
        ],
      },
      current,
      host,
    );
    expect(out.plan.agent).toEqual([{ ...task, to: 'Other' }]);
  });

  it.each([new CaptureBusyError('busy'), new CaptureCancelledError('off')])(
    'answers nothing when it could not look (%s)',
    async (error) => {
      const { host } = watched(() => {
        throw error;
      });
      await expect(
        verifyPlan(contract, planOf(rename), current, host),
      ).rejects.toBe(error);
    },
  );

  describe('a page that moves by itself', () => {
    const heading = (frame: Frame, over: Partial<Frame['nodes'][number]>) => ({
      ...frame,
      nodes: frame.nodes.map((n) => (n.role === 'h1' ? { ...n, ...over } : n)),
    });
    const greetings = ['Hello', 'Good day', 'Welcome'];

    it('is held to what does not', async () => {
      // the heading greets with other words on every look
      const { host } = watched((f, n) =>
        heading(f, { text: greetings[n % 3]! }),
      );
      const out = await verifyPlan(
        contract,
        planOf(rename, astray),
        current,
        host,
      );
      expect(out.plan.edits).toEqual([rename]);
      expect(out.refused.map((r) => r.edit)).toEqual([astray]);
    });

    it('may gain and lose rows of data', async () => {
      const { host } = watched((f, n) => ({
        ...f,
        nodes: [
          ...f.nodes,
          ...greetings.slice(n % 3).map((text, i) => ({
            ...f.nodes[1]!,
            key: `main/h10/li${i}`,
            parent: 'main/h10',
            text,
          })),
        ],
      }));
      const out = await verifyPlan(contract, planOf(rename), current, host);
      expect(out.plan.edits).toEqual([rename]);
    });

    it('still has to show the change itself', async () => {
      const { host } = watched((f, n) => ({
        ...f,
        nodes: f.nodes.map((x) =>
          x.key === 'main/article2/h30' ? { ...x, text: `Studio ${n}` } : x,
        ),
      }));
      const out = await verifyPlan(contract, planOf(rename), current, host);
      expect(out.plan.edits).toEqual([]);
    });
  });
});

describe('verifyPlan on what no layer states', () => {
  /** What the page shows when some text is on it, with a box of it changed. */
  const when =
    (text: string, key: string, over: (n: Frame['nodes'][number]) => object) =>
    (frame: Frame): Frame =>
      JSON.stringify(frame).includes(text)
        ? {
            ...frame,
            nodes: frame.nodes.map((n) =>
              n.key === key ? { ...n, ...over(n) } : n,
            ),
          }
        : frame;
  const widen = edit(
    contract,
    'radius: ',
    '12',
    '20',
    'main/article1',
    'radius',
    20,
  );

  it('refuses a change that gives another box another padding or link', async () => {
    for (const [stated, says] of [
      [
        { 'css.padding-top': '32px' },
        'the top padding of the box around “Scale” from nothing to 32px',
      ],
      [{ '@href': '/buy/a' }, 'the link of the box around “Scale”'],
    ] as const) {
      const { host } = watched(
        when('Atelier', 'main/article3', () => ({ stated })),
      );
      const out = await verifyPlan(
        contract,
        planOf(rename, reprice),
        current,
        host,
      );
      expect(out.plan.edits).toEqual([reprice]);
      expect(out.refused[0]?.why).toContain(says);
    }
  });

  it('judges a corner beside a text as it would alone', async () => {
    const taller = when('"radius":20', 'main/h10', (n) => ({
      box: { ...n.box, h: n.box.h + 8 },
    }));
    for (const plan of [planOf(widen), planOf(widen, rename)]) {
      const out = await verifyPlan(
        contract,
        plan,
        current,
        watched(taller).host,
      );
      expect(out.plan.edits).toEqual(plan.edits.filter((e) => e !== widen));
      expect(out.refused).toMatchObject([
        { edit: widen, why: expect.stringContaining('the height of') },
      ]);
    }
  });

  it('tells about a token that no layer of the page draws', async () => {
    const plan: SyncPlan = planOf({
      ...edit(contract, 'radius: ', '12', '20', 'main/article1', 'radius', 20),
      token: 'size.unused',
      tokenValue: '20px',
      intends: [],
    });
    const frozen = { ...current.frame };
    const out = await verifyPlan(contract, plan, current, {
      ...watched().host,
      capture: async () => frozen,
    });
    expect(out.plan.edits).toEqual([]);
    expect(out.plan.agent).toMatchObject([
      { token: 'size.unused', to: '20px', why: expect.any(String) },
    ]);
  });
});

describe('verifyPlan on a token', () => {
  const recolour = async (change: (f: Frame) => Frame) => {
    const { plan } = await planned(
      contract,
      designOf(contract, {}, { 'color.accent': '#e8590c' }),
      sources,
    );
    expect(plan.edits).toMatchObject([{ token: 'color.accent' }]);
    const frame = change(current.frame);
    const { host } = watched(change);
    return verifyPlan(
      contract,
      { ...plan, edits: [...plan.edits, rename] },
      { sources, frame },
      host,
    );
  };
  const with_ =
    (paint: (accent: unknown) => Record<string, string | number>) =>
    (frame: Frame): Frame => {
      const accent = frame.nodes.find((n) => n.role === 'button')!.paint.fill;
      return {
        ...frame,
        nodes: frame.nodes.map((n) =>
          n.role === 'h1'
            ? { ...n, paint: { ...n.paint, ...paint(accent) } }
            : n,
        ),
      };
    };

  it.each([
    [
      'draws a border the design does not have',
      (a: unknown) => ({ stroke: String(a) }),
    ],
    [
      'is mixed into another colour',
      (a: unknown) => ({ fill: a === '#5b3df5' ? '#eeeaff' : '#fdeee6' }),
    ],
  ])('takes it everywhere when it %s', async (_, paint) => {
    const out = await recolour(with_(paint));
    expect(out.refused).toEqual([]);
    expect(out.plan.edits).toHaveLength(2);
  });

  it('refuses it when something else than a colour moves', async () => {
    const out = await recolour(
      with_((a) => ({ opacity: a === '#5b3df5' ? 1 : 0.5 })),
    );
    expect(out.plan.edits).toEqual([rename]);
    expect(out.plan.agent).toMatchObject([{ token: 'color.accent' }]);
  });
});

describe('judgeEdits', () => {
  const after = (change: (n: Frame['nodes'][number]) => object): Frame => ({
    ...current.frame,
    nodes: current.frame.nodes.map((n) => ({ ...n, ...change(n) })),
  });
  const widen = edit(
    contract,
    'radius: ',
    '12',
    '20',
    'main/article1',
    'radius',
    20,
  );

  it('lets the page be laid out again only by a change that lays out', () => {
    const lower = (text?: string) =>
      after((n) => ({
        box: { ...n.box, y: n.box.y + 8 },
        ...(n.key === 'main/article1'
          ? { paint: { ...n.paint, radius: 20 } }
          : {}),
        ...(text && n.key === 'main/article2/h30' ? { text } : {}),
      }));
    expect(
      judgeEdits(contract, [widen], current.frame, lower()).refused,
    ).toMatchObject([{ why: expect.stringContaining('also moved') }]);
    expect(
      judgeEdits(contract, [widen, rename], current.frame, lower('Atelier'))
        .accepted,
    ).toEqual([widen, rename]);
  });

  it('lets a space change with the one the design states, and no other', () => {
    const row = (gap: number, stated: Record<string, string>) => ({
      ...current.frame,
      nodes: ['row', 'row/a', 'row/b', 'aside'].map((key, i) => ({
        key,
        parent: key.startsWith('row/') ? 'row' : null,
        role: 'div',
        box: { x: i === 2 ? 40 + gap : 0, y: 0, w: i === 0 ? 300 : 40, h: 40 },
        paint: {},
        ...(stated[key] ? { stated: { [stated[key]!]: `${gap}px` } } : {}),
      })),
    });
    const held = {
      ...contract,
      bindings: [],
      nodes: {
        row: { frameKey: 'row', tag: 'Frame', children: ['row/a', 'row/b'] },
      },
    } as Contract;
    const wider = {
      ...rename,
      from: '16',
      to: '24',
      intends: [{ node: 'row', attr: 'gap', value: 24 }],
    };
    const refused = (stated: Record<string, string>) =>
      judgeEdits(held, [wider], row(16, stated), row(24, stated)).refused.map(
        (r) => r.why,
      );
    expect(refused({ row: 'css.column-gap' })).toEqual([]);
    expect(refused({ 'row/b': 'css.margin-left' })).toEqual([]);
    expect(refused({ aside: 'css.padding-left' })).toEqual([
      expect.stringContaining('also changed the left padding of'),
    ]);
  });

  it('accepts none of the changes when something else moved', () => {
    const frame = after((n) => ({
      paint: {
        ...n.paint,
        ...(n.key === 'main/article1' ? { radius: 20 } : {}),
        ...(n.role === 'h1' ? { opacity: 0.5 } : {}),
      },
      ...(n.key === 'main/article2/h30' ? { text: 'Atelier' } : {}),
    }));
    const judged = judgeEdits(contract, [widen, rename], current.frame, frame);
    expect(judged.accepted).toEqual([]);
    expect(judged.refused.map((r) => r.why)).toEqual(
      Array(2).fill(
        'these 2 changes together also changed the opacity of the box of “Pricing” from nothing to 0.5',
      ),
    );
    expect(
      judgeEdits(
        contract,
        [widen, rename],
        current.frame,
        frame,
        new Set(['main/h10|opacity']),
      ).refused,
    ).toEqual([]);
  });
});

it('writes nothing a plan did not have', async () => {
  const { host } = watched();
  const { plan } = await verifyPlan(contract, planOf(rename), current, host);
  expect([...applyEdits(sources, plan.edits)]).toEqual([
    [MAIN, main.replace('Studio', 'Atelier')],
  ]);
});
