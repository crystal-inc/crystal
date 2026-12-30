import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';

/** Shader definitions by id and tokens by path, with how many imports of this session use each. */
const uses = new WeakMap<WorkspaceDoc, Map<string, number>>();

export interface ImportedDefinitions {
  readonly programs: readonly string[];
  readonly tokens: readonly string[];
}

const keysOf = ({ programs, tokens }: ImportedDefinitions) => [
  ...programs.map((id) => `program:${id}`),
  ...tokens.map((path) => `token:${path}`),
];

/**
 * Notes what an import uses of the definitions a document keeps for every page, whether it brought
 * them or found them there. Two imports can be under way at once, and the one taken away must
 * leave what the other uses. Answers how to let go, for an import taken away; one that landed
 * keeps its uses.
 */
export function claimDefinitions(
  doc: WorkspaceDoc,
  used: ImportedDefinitions,
): () => void {
  const counts = uses.get(doc) ?? new Map<string, number>();
  uses.set(doc, counts);
  const keys = keysOf(used);
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return () => {
    for (const key of keys) {
      const left = (counts.get(key) ?? 0) - 1;
      if (left > 0) counts.set(key, left);
      else counts.delete(key);
    }
  };
}

export const isProgramUsed = (doc: WorkspaceDoc, id: string): boolean =>
  uses.get(doc)?.has(`program:${id}`) ?? false;

export const isTokenUsed = (doc: WorkspaceDoc, path: string): boolean =>
  uses.get(doc)?.has(`token:${path}`) ?? false;
