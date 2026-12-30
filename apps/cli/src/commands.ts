// The five commands, over any `LinkHost` (the command line passes the Node
// one; tests pass their own). Each reads the project folder and writes only its
// `.crystal/` state; `applyProject`, which is experimental, writes the sources too.

import { parse, print } from '@repo/crystal-format';
import {
  buildContract,
  readContract,
  type Contract,
} from '@repo/code-link/contract';
import {
  check,
  differs,
  formatReport,
  type Report,
} from '@repo/code-link/check';
import { derive } from '@repo/code-link/derive';
import { designState } from '@repo/code-link/design';
import { designTree } from '@repo/code-link/designTree';
import {
  bindDesign,
  connectBrief,
  formatUnmet,
  matchDesign,
} from '@repo/code-link/connect';
import { emitCrystal } from '@repo/code-link/emit';
import { designFollowsCode } from '@repo/code-link/follow';
import {
  instrumentAtTier,
  mapThroughChannel,
  type LinkHost,
} from '@repo/code-link/link';
import {
  applyEdits,
  formatPlan,
  planDesignToCode,
  reagree,
  type SyncPlan,
} from '@repo/code-link/sync';
import { verifyPlan } from '@repo/code-link/verify';
import { pageScript } from '@repo/code-link/web';
import {
  CONTRACT_PATH,
  DESIGN_PATH,
  readSources,
  readState,
  replaceFiles,
  writeState,
} from './project';

export interface Output {
  readonly lines: readonly string[];
  /** 0: agreed / done; 1: the design and the code differ (check) or work is left */
  readonly exitCode: 0 | 1;
}

/**
 * Maps the project and writes the design and the contract next to the code. A
 * design that is already there is never replaced: `connect` starts from it.
 */
export async function init(
  dir: string,
  host: LinkHost,
  viewport: { w: number; h: number },
  onStep?: (s: string) => void,
): Promise<Output> {
  if ((await readState(dir, DESIGN_PATH)) !== null)
    throw new Error(
      `${DESIGN_PATH} already exists in ${dir}. Run \`crystal connect\` to bind it to the code, or move it away to map the project again.`,
    );
  const sources = await readSources(dir);
  const mapped = await mapThroughChannel(sources, host, { onStep });
  const derived = derive(mapped.map, sources);
  const contract: Contract = {
    ...buildContract(derived, mapped.map.baseline.boundary, viewport),
    channelTier: mapped.tier,
  };
  await replaceFiles(dir, [
    {
      path: DESIGN_PATH,
      text: emitCrystal(derived, { title: 'Live', viewport }),
      expected: null,
    },
  ]);
  await writeState(
    dir,
    CONTRACT_PATH,
    JSON.stringify(contract, null, 2) + '\n',
  );
  const roles = [...mapped.map.roles.values()];
  return {
    exitCode: 0,
    lines: [
      `${roles.filter((r) => r.kind === 'visual').length} of ${mapped.map.literals.length} values decide what the program shows (${mapped.unmapped} could not be put on the live channel)`,
      ...derived.components.map(
        (c) =>
          `component ${c.name} ×${c.instances.length}  props: ${c.propDefs.map((p) => p.id).join(', ') || '—'}`,
      ),
      ...derived.tokens.map(
        (t) =>
          `token ${t.path} = ${t.value}  ← ${t.literal.file}:${t.literal.line}`,
      ),
      `wrote ${DESIGN_PATH} and ${CONTRACT_PATH}`,
    ],
  };
}

interface Compared {
  readonly contract: Contract;
  readonly design: string;
  readonly report: Report;
  readonly sources: ReadonlyMap<string, string>;
}

async function compare(dir: string, host: LinkHost): Promise<Compared> {
  const contractText = await readState(dir, CONTRACT_PATH);
  const design = await readState(dir, DESIGN_PATH);
  if (!contractText || !design)
    throw new Error(
      `No contract here yet: run \`crystal init\` in ${dir} first.`,
    );
  const contract = readContract(contractText);
  const sources = await readSources(dir);
  const inst = instrumentAtTier(sources, contract.channelTier);
  const url = await host.start(inst.files);
  const frame = await host.capture(url, pageScript(inst.meta, new Map()));
  return {
    contract,
    design,
    report: check(contract, designState(design, contract), frame, sources),
    sources,
  };
}

/** What to change in the code where the design is ahead, and what is left after it. */
function codeWork({ contract, report, sources }: Compared): string[] {
  const plan = planDesignToCode(contract, report, sources);
  const lines: string[] = [];
  if (plan.edits.length || plan.agent.length)
    lines.push(
      'TO SHOW THE DESIGN, change in the code:',
      formatPlan({ ...plan, conflicts: [] }),
      ...alsoUsed(plan),
    );
  if ([...report.items, ...report.tokens].some((x) => x.verdict === 'conflict'))
    lines.push(
      'Settle each conflict: change the design or the code so that both show the same.',
    );
  if ([...report.items, ...report.tokens].some((x) => x.verdict === 'agreed'))
    lines.push(
      'The design and the code changed the same way: `crystal follow` records that they agree.',
    );
  return lines;
}

/**
 * The three-way check: who is ahead, attribute by attribute, with the deciding
 * line and, where the design is ahead, what to change there. A change that is not
 * carried is listed and never fails the check by itself: a page cannot show all of
 * them, so CI might not pass again whatever the code does.
 */
export async function checkProject(
  dir: string,
  host: LinkHost,
): Promise<Output> {
  const compared = await compare(dir, host);
  const { report } = compared;
  const apart = report.violations.length > 0 || report.tokens.some(differs);
  const lines = [formatReport(report), ...codeWork(compared)];
  if (!apart && !report.notCarried.length)
    lines.push(
      'The linked values are the same in the design and the code. What was added only in the code is not looked for.',
    );
  if (report.notCarried.length)
    lines.push(
      'Changes that are not carried do not fail the check. Change the code yourself where it should show them. A change leaves the list once the page shows it; for the ones a page cannot show, run `crystal connect` again.',
    );
  return { exitCode: apart ? 1 : 0, lines };
}

async function saveAgreement(
  dir: string,
  host: LinkHost,
  previous: Contract,
): Promise<Contract> {
  const after = await compare(dir, host);
  const next = reagree(previous, after.report, after.sources);
  await writeState(dir, CONTRACT_PATH, JSON.stringify(next, null, 2) + '\n');
  return next;
}

/** What the edits of a plan change where the page does not show it. */
const alsoUsed = ({ edits }: SyncPlan): string[] =>
  edits.flatMap(({ file, line, alsoUsedBy }) =>
    alsoUsedBy?.length
      ? [
          `  ${file}:${line} is also used by ${alsoUsedBy.join(', ')}, which the page does not show: look there too`,
        ]
      : [],
  );

/**
 * Design → code, behind `--experimental`: the only command that writes the
 * sources of a project. Every design change a constant decides lands in that constant,
 * once a private copy showed that it does what the design says and nothing else.
 */
export async function applyProject(
  dir: string,
  host: LinkHost,
  onStep?: (s: string) => void,
): Promise<Output> {
  const { contract, design, report, sources } = await compare(dir, host);
  const planned = planDesignToCode(contract, report, sources);
  if (planned.conflicts.length)
    return {
      exitCode: 1,
      lines: [
        formatPlan(planned),
        'Settle the conflicts first: edit the design or the code so they no longer both moved.',
      ],
    };
  const { plan, refused } = await verifyPlan(
    contract,
    planned,
    { sources, frame: report.frame },
    host,
    onStep,
  );
  const files = [...applyEdits(sources, plan.edits)].map(([path, text]) => ({
    path,
    text,
    expected: sources.get(path) ?? null,
  }));
  if (files.length) {
    // the values come from the design, so they are held to it as well
    await replaceFiles(dir, [
      ...files,
      { path: DESIGN_PATH, text: design, expected: design },
    ]);
    onStep?.(`Wrote ${files.map(({ path }) => path).join(', ')}`);
  }
  await saveAgreement(dir, host, contract);
  const left = plan.agent.length > 0 || refused.length > 0;
  return {
    exitCode: left ? 1 : 0,
    lines: [
      formatPlan(plan),
      ...alsoUsed(plan),
      ...report.notCarried.map(
        ({ name, what }) => `  not carried to the code  ${name}: ${what}`,
      ),
    ],
  };
}

/** Code → design: what the code changed is written into the design. */
export async function followProject(
  dir: string,
  host: LinkHost,
): Promise<Output> {
  const { contract, design, report } = await compare(dir, host);
  const parsed = parse(design, { mode: 'strict' });
  if (!parsed.ok)
    throw new Error(
      `${DESIGN_PATH} does not parse: ${parsed.diagnostics[0]?.message ?? 'invalid'}`,
    );
  const followed = print(designFollowsCode(parsed.doc, contract, report));
  const moved = followed !== design;
  if (moved)
    await replaceFiles(dir, [
      { path: DESIGN_PATH, text: followed, expected: design },
    ]);
  await saveAgreement(dir, host, contract);
  const { values } = designState(followed, contract);
  const unplaced = report.violations.filter(
    ({ node, attr, verdict, laidOut }) =>
      verdict === 'code-ahead' &&
      // a size the content gives is agreed on by the code alone
      !laidOut &&
      values.get(node)?.[attr] === undefined,
  );
  const gone = unplaced.filter(({ node }) => !values.has(node)).length;
  const unstated = unplaced.length - gone;
  const lines = [
    moved
      ? `${DESIGN_PATH} now shows the code's changes`
      : unplaced.length
        ? 'Nothing was written to the design.'
        : 'The design already shows the code.',
  ];
  if (gone)
    lines.push(
      `${gone} change${gone === 1 ? ' of the code has' : 's of the code have'} no place in the design: a layer was deleted, detached or shows another component.`,
    );
  if (unstated)
    lines.push(
      `${unstated} change${unstated === 1 ? ' of the code is a value' : 's of the code are values'} the design does not set, such as the size of a layer inside a component.`,
    );
  if (unplaced.length)
    lines.push(
      'Change the design where it should show them (a size inside a component: in the component), then run `crystal connect`.',
    );
  return { exitCode: 0, lines };
}

/**
 * Design first: the project's `.crystal/design.crystal` is the spec. While the
 * program does not show it, the result is the brief for whoever writes the
 * code (exit 1); once it does, the existing design — its ids and token names —
 * is bound to the literals that now decide it, and the contract starts agreed.
 */
export async function connectProject(
  dir: string,
  host: LinkHost,
  viewport: { w: number; h: number },
  stack: string,
  onStep?: (s: string) => void,
): Promise<Output> {
  const design = await readState(dir, DESIGN_PATH);
  if (!design)
    throw new Error(
      `No ${DESIGN_PATH} in ${dir}: connect starts from a design.`,
    );
  const tree = designTree(design);
  const sources = await readSources(dir);
  onStep?.('Running the program as it is');
  const plain = instrumentAtTier(sources, null);
  const match = matchDesign(
    tree,
    await host.capture(
      await host.start(plain.files),
      pageScript(plain.meta, new Map()),
    ),
  );
  if (match.unmet.length)
    return { exitCode: 1, lines: [connectBrief(tree, stack, match)] };
  const mapped = await mapThroughChannel(sources, host, { onStep });
  const contract = bindDesign(
    tree,
    derive(mapped.map, sources),
    mapped.map.baseline,
    viewport,
    mapped.tier,
  );
  await writeState(
    dir,
    CONTRACT_PATH,
    JSON.stringify(contract, null, 2) + '\n',
  );
  return {
    exitCode: 0,
    lines: [
      formatUnmet(match),
      `bound ${contract.bindings.length} design attributes and ${contract.tokens.length}/${tree.tokens.size} tokens to the code; wrote ${CONTRACT_PATH}`,
    ],
  };
}
