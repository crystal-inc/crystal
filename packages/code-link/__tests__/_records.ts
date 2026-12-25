// A React page made of a list of records and a shared theme, compiled and run
// for real (`_viteProject`). A record carries a mark only the test reads, so a
// test knows which record a layer shows and which line holds it, whatever the
// edits did to the text.

import { check, type Report } from '../src/check';
import { cssHex } from '../src/color';
import { buildContract, type Contract } from '../src/contract';
import { derive } from '../src/derive';
import type { DesignState } from '../src/design';
import { emitCrystal } from '../src/emit';
import type { Frame } from '../src/frame';
import { instrumentAtTier, mapThroughChannel } from '../src/link';
import { planDesignToCode, type SyncPlan } from '../src/sync';
import { pageScript } from '../src/web';
import { viteHost } from './_viteProject';

export interface Plan {
  mark: number;
  name: string;
  price: string;
  tone: string;
  radius: number;
  /** a field the page does not use */
  extra?: boolean;
}

export const PLANS: readonly Plan[] = [
  { mark: 1, name: 'Starter', price: '$0', tone: '#333333', radius: 12 },
  { mark: 2, name: 'Studio', price: '$24', tone: '#333333', radius: 12 },
  { mark: 3, name: 'Scale', price: '$24', tone: '#c2410c', radius: 16 },
];

const oneLine = (p: Plan) =>
  `  { name: '${p.name}', price: '${p.price}', tone: '${p.tone}', radius: ${p.radius}${p.extra ? ', popular: true' : ''} },`;
const manyLines = (p: Plan) =>
  [
    '  {',
    `    name: '${p.name}',`,
    `    price: '${p.price}',`,
    `    tone: '${p.tone}',`,
    `    radius: ${p.radius},`,
    ...(p.extra ? ['    popular: true,'] : []),
    '  },',
  ].join('\n');

export interface Page {
  plans: readonly Plan[];
  /** how a record is written */
  record?: 'one line' | 'many lines';
  /** lines above the list */
  head?: readonly string[];
  /** the card is an `<article>` in a `<section>` of its own */
  wrapped?: boolean;
  accent?: string;
}

export function pageSources({
  plans,
  record = 'one line',
  head = [],
  wrapped = false,
  accent = '#5b3df5',
}: Page): Map<string, string> {
  const card = `<article style={{ background: plan.tone, borderRadius: plan.radius }}>
      <h3>{plan.name}</h3>
      <p>{plan.price}</p>
      <button style={{ background: theme.accent }}>Choose</button>
    </article>`;
  return new Map([
    [
      'src/theme.ts',
      `export const theme = {\n  ink: '#16141f',\n  accent: '${accent}',\n};\n`,
    ],
    [
      'src/main.tsx',
      `import { theme } from './theme';
${head.join('\n')}
const plans = [
${plans.map(record === 'one line' ? oneLine : manyLines).join('\n')}
];

function Card({ plan }: { plan: (typeof plans)[number] }) {
  return (
    ${wrapped ? `<div>\n      ${card.replaceAll('\n', '\n  ')}\n    </div>` : card}
  );
}

export default function App() {
  return (
    <main>
      <h1 style={{ color: theme.ink }}>Pricing</h1>
      {plans.map((plan) => (
        <Card key={plan.name} plan={plan} />
      ))}
    </main>
  );
}
`,
    ],
  ]);
}

/** The contract of a page as it is, made the way a host makes one, and its design. */
export async function linked(
  sources: ReadonlyMap<string, string>,
): Promise<{ contract: Contract; design: string }> {
  const { map, tier } = await mapThroughChannel(sources, viteHost(sources), {
    noiseRuns: 0,
  });
  const derived = derive(map, sources);
  const viewport = { w: 800, h: 600 };
  const contract = {
    ...buildContract(derived, 'web', viewport),
    channelTier: tier,
  };
  return {
    // as it is read back from its file
    contract: JSON.parse(JSON.stringify(contract)) as Contract,
    design: emitCrystal(derived, { title: 'Plans', viewport }),
  };
}

export const connected = async (sources: ReadonlyMap<string, string>) =>
  (await linked(sources)).contract;

/** What the design says: as agreed, with some of a layer's values or some tokens changed. */
export function designOf(
  contract: Contract,
  changed: Record<string, Record<string, string | number>> = {},
  tokens: Record<string, string> = {},
): DesignState {
  const drawn = (id: string) =>
    Object.fromEntries(
      contract.bindings.flatMap((b) => {
        const value = b.node === id && b.token && tokens[b.token];
        return value ? [[b.attr, cssHex(value) ?? parseFloat(value)]] : [];
      }),
    );
  return {
    tokens: new Map(
      contract.tokens.map((t) => [t.path, tokens[t.path] ?? t.value]),
    ),
    values: new Map(
      Object.entries(contract.assertions).map(([id, a]) => [
        id,
        { ...a, ...drawn(id), ...changed[id] },
      ]),
    ),
  };
}

/** What a page shows on the contract's channel. */
export async function capture(
  contract: Contract,
  sources: ReadonlyMap<string, string>,
): Promise<Frame> {
  const host = viteHost(sources);
  const inst = instrumentAtTier(sources, contract.channelTier);
  return host.capture(
    await host.start(inst.files),
    pageScript(inst.meta, new Map()),
  );
}

export async function planned(
  contract: Contract,
  design: DesignState,
  sources: ReadonlyMap<string, string>,
): Promise<{ frame: Frame; report: Report; plan: SyncPlan }> {
  const frame = await capture(contract, sources);
  const report = check(contract, design, frame, sources);
  return { frame, report, plan: planDesignToCode(contract, report, sources) };
}

/** The layer a contract has at a place of the page. */
export function layerAt(contract: Contract, frameKey: string): string {
  const found = Object.entries(contract.nodes).find(
    ([, n]) => n.frameKey === frameKey,
  );
  if (!found) throw new Error(`no layer at ${frameKey}`);
  return found[0];
}
