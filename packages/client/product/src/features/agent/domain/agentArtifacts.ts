import {
  agentArtifactUri,
  type AgentArtifact,
  type AgentChatAction,
} from '@repo/api-contracts';

/** Current document-independent artifacts after persisted event admission. */
type StoredChatComponentArtifact = Extract<AgentArtifact, { kind: 'ui' }>;

export type CurrentChatComponentArtifact = Omit<
  StoredChatComponentArtifact,
  'action'
> & {
  action: Extract<
    StoredChatComponentArtifact['action'],
    { type: AgentChatAction['type'] }
  >;
};
export type CurrentAgentArtifact =
  | Exclude<AgentArtifact, { kind: 'ui' }>
  | CurrentChatComponentArtifact;

export interface AgentArtifactEntry {
  readonly seq: number;
  readonly artifact: CurrentAgentArtifact;
}
export type AgentArtifactResolver = (
  reference: string,
  atSeq?: number,
) => CurrentAgentArtifact | undefined;

/** Index result references once per catalog change. */
export function createAgentArtifactResolver(
  entries: readonly AgentArtifactEntry[],
): AgentArtifactResolver {
  const references = new Map<string, AgentArtifactEntry[]>();
  for (const entry of entries) {
    for (const reference of [
      agentArtifactUri(entry.artifact.id),
      ...entry.artifact.references.filter(
        (reference) => !reference.startsWith('artifact:'),
      ),
    ]) {
      const versions = references.get(reference);
      if (versions) versions.push(entry);
      else references.set(reference, [entry]);
    }
  }
  return (reference, atSeq = Number.POSITIVE_INFINITY) => {
    let versions = references.get(reference);
    if (!versions) {
      try {
        versions = references.get(decodeURI(reference));
      } catch {
        return;
      }
    }
    if (!versions) return;
    let low = 0;
    let high = versions.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (versions[middle]!.seq <= atSeq) low = middle + 1;
      else high = middle;
    }
    return versions[low - 1]?.artifact;
  };
}

export type AgentInspectionImage =
  | Readonly<{ kind: 'image'; assetRef: string }>
  | Readonly<{
      kind: 'file';
      file: Readonly<{ deviceId: string; path: string }>;
    }>;

/** Inspection tools refer to explicit results, independent of prose history boundaries. */
export function resolveInspectionImages(
  references: readonly string[],
  resolve: AgentArtifactResolver,
): readonly AgentInspectionImage[] {
  return references.flatMap((reference): AgentInspectionImage[] => {
    if (!reference.startsWith('artifact:'))
      return [{ kind: 'image', assetRef: reference }];
    const artifact = resolve(reference);
    if (!artifact || artifact.kind === 'ui') return [];
    return artifact.kind === 'file'
      ? [{ kind: 'file', file: artifact.file }]
      : [{ kind: 'image', assetRef: artifact.assetRef }];
  });
}
