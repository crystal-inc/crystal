// What has to change in the code so that it shows the design, for a person or
// their own agent: the same plan Crystal would carry out, in words.

import type { Contract } from '@repo/code-link/contract';
import {
  planDesignToCode,
  type AgentTask,
  type LiteralEdit,
} from '@repo/code-link/sync';
import type { ProjectChanges } from './compareProject';
import {
  agentTasks,
  keptForDesign,
  keyOf,
  rowsOf,
  taskKey,
  type Decision,
} from './decisions';

/** What makes the code show one value of the design: a constant to change, or why none does. */
export type Instruction =
  { readonly edit: LiteralEdit } | { readonly why: string };

/**
 * An instruction for every value the design changed, by what it is about
 * (`keyOf`). For a conflict it is what keeping the design would take.
 */
export function codeInstructions(
  contract: Contract,
  { report, sources }: ProjectChanges,
): ReadonlyMap<string, Instruction> {
  const rows = [...rowsOf(report).values()];
  const kept = rows
    .filter((row) => row.verdict === 'conflict')
    .map((on) => ({ on, keep: 'design' as const }));
  const plan = planDesignToCode(
    contract,
    keptForDesign(contract, report, kept),
    sources,
  );
  return new Map<string, Instruction>([
    ...plan.agent.map((task) => [taskKey(task), { why: task.why }] as const),
    ...plan.edits.flatMap((edit) =>
      aboutOf(edit).map((about) => [about, { edit }] as const),
    ),
  ]);
}

/** What an edit is about: every value it decides, and its token. */
const aboutOf = (edit: LiteralEdit): string[] => [
  ...edit.intends.map((i) => keyOf(i)),
  ...(edit.token ? [keyOf({ path: edit.token })] : []),
];

export interface CodeWork {
  /** the constants to change */
  readonly edits: readonly LiteralEdit[];
  /** the values no constant expresses */
  readonly agent: readonly AgentTask[];
  /** how many values wait for a person, because both sides changed them */
  readonly conflicts: number;
}

/** What the code needs to show the design. `planned` is as in `agentTasks`. */
export function codeWork(
  contract: Contract,
  changes: ProjectChanges,
  decisions: readonly Decision[],
  planned: readonly AgentTask[],
): CodeWork {
  const agent = agentTasks(contract, changes, decisions, planned);
  const asked = new Set(agent.map(taskKey));
  const kept = keptForDesign(contract, changes.report, decisions);
  const { edits } = planDesignToCode(contract, kept, changes.sources);
  return {
    edits: edits.filter((e) => !aboutOf(e).some((about) => asked.has(about))),
    agent,
    conflicts: [...rowsOf(kept).values()].filter(
      (row) => row.verdict === 'conflict',
    ).length,
  };
}

const alsoUsed = ({ alsoUsedBy }: LiteralEdit): string =>
  alsoUsedBy?.length
    ? ` It is also used by ${alsoUsedBy.join(', ')}, which the page does not show.`
    : '';

/** A number, with its unit if it has one, reads as it is; anything else is told apart by quotes. */
const quoted = (value: string): string =>
  /^-?(\d+\.?\d*|\.\d+)([a-z]+|%)?$/i.test(value)
    ? value
    : JSON.stringify(value);

/** `Change 14 to 22 in src/app.js, line 1.`, or another way to begin it. */
export const editText = (edit: LiteralEdit, change = 'Change'): string =>
  `${change} ${quoted(edit.from)} to ${quoted(edit.to)} in ${edit.file}, line ${edit.line}.${alsoUsed(edit)}`;

const LAYERS_NAMED = 3;

/** What an edit decides, which tells its constant from others of the same value on the line. */
function decidedBy(edit: LiteralEdit, layer: (node: string) => string): string {
  const layers = new Map<string, string[]>();
  for (const { node, attr } of edit.intends)
    layers.set(attr, [...(layers.get(attr) ?? []), layer(node)]);
  return [
    ...(edit.token ? [`token ${edit.token}`] : []),
    ...[...layers].map(([attr, all]) => {
      const more = all.length - LAYERS_NAMED;
      return `${attr} of ${all.slice(0, LAYERS_NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
    }),
  ].join('; ');
}

/**
 * The brief for whoever changes the code: the constants to change, and the
 * values no constant expresses. `nameOf` is what the design calls a layer.
 */
export function codeBrief(
  project: string,
  {
    edits,
    agent,
  }: { edits: readonly LiteralEdit[]; agent: readonly AgentTask[] },
  nameOf: (node: string) => string,
): string {
  const layer = (node: string) => {
    const name = nameOf(node);
    return name === node ? node : `${name} (${node})`;
  };
  return [
    `Change the code of the project "${project}" so the running app shows these design values. The design is the spec;`,
    'change only what is listed, keep every other value as it is, and keep values that the design binds to tokens on their tokens.',
    '',
    ...edits.map((e) => `- ${decidedBy(e, layer)}: ${editText(e)}`),
    ...agent.map(
      (t) =>
        `- ${t.token ? `token ${t.token}, shown by ${layer(t.node)} ${t.attr}` : `${layer(t.node)} ${t.attr}`}: ${t.from ?? '—'} → ${t.to ?? '—'}${t.literal ? ` (today decided by ${t.literal})` : ''}. ${t.why}`,
    ),
    '',
    'When you are done, say what you changed and where.',
  ].join('\n');
}
