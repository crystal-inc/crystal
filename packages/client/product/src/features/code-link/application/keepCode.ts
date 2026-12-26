import { fromWorkspace, type CrystalDocument } from '@repo/crystal-format';
import type { Contract } from '@repo/code-link/contract';
import type { WorkspaceDoc } from '@repo/workspace';
import type { Agreed } from './agree';
import { compareProject } from './compareProject';
import { standing, type Conflict, type Decision } from './decisions';
import { followDecisions } from './followDecisions';
import type { ProjectLink } from './projectLink';
import { writeCode } from './writeCode';

export interface KeptCode extends Agreed {
  /** the decisions that still applied; the others no longer do */
  readonly settled: readonly Decision[];
  /** those of them that wait: carried out, they would move layers nobody kept the code for */
  readonly held: readonly Conflict[];
}

/** Conflicts a person settled for the code, and nothing else (`followDecisions`). */
export async function keepCode(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  decisions: readonly Decision[],
): Promise<KeptCode> {
  const changes = await compareProject(doc, link, contract);
  const settled = standing(changes.report, decisions).filter(
    (d) => d.keep === 'code',
  );
  const follow = (design: CrystalDocument) =>
    followDecisions(design, contract, changes.report, settled);
  const { held } = follow(fromWorkspace(doc));
  // nothing may move yet: the canvas and the code are as they were compared
  if (held.length === settled.length)
    return { contract, changes, settled, held };
  const followed = await writeCode(
    doc,
    link,
    contract,
    changes,
    (design) => follow(design).document,
  );
  return { ...followed, settled, held };
}
