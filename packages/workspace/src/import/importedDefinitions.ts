import type { SourceImportIR } from '@repo/engine/import';
import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';

/** What an import refers to and the document keeps for every page: shaders and tokens. */
type Definitions = Pick<SourceImportIR, 'programs' | 'tokens'>;

interface Bringing {
  readonly programs: ReadonlySet<string>;
  readonly hasTokens: boolean;
  readonly ended: Promise<void>;
}

const underWay = new WeakMap<WorkspaceDoc, Set<Bringing>>();

/**
 * The end of an import that is still bringing definitions this one shares, or undefined when it
 * may go on. Used from there, they would go with that import when it is given up or undone.
 */
export function sharedDefinitionsUnderWay(
  doc: WorkspaceDoc,
  { programs = [], tokens }: Definitions,
): Promise<void> | undefined {
  for (const other of underWay.get(doc) ?? [])
    if (
      (tokens && other.hasTokens) ||
      programs.some(({ id }) => other.programs.has(id))
    )
      return other.ended;
  return undefined;
}

/** Notes that an import brings definitions. Answers how to say it landed, or was given up. */
export function bringDefinitions(
  doc: WorkspaceDoc,
  { programs = [], tokens }: Definitions,
): () => void {
  const all = underWay.get(doc) ?? new Set<Bringing>();
  underWay.set(doc, all);
  let end = () => {};
  const ended = new Promise<void>((resolve) => {
    end = resolve;
  });
  const own: Bringing = {
    programs: new Set(programs.map(({ id }) => id)),
    hasTokens: tokens !== undefined,
    ended,
  };
  all.add(own);
  return () => {
    all.delete(own);
    end();
  };
}
