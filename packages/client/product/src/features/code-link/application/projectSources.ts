import type {
  CodeProjectLocalInput,
  CodeProjectLocalResult,
} from '@repo/api-contracts';

export interface ProjectRef {
  readonly workspaceId: string;
  readonly projectId: string;
}

export interface ProjectSources {
  readonly sources: ReadonlyMap<string, string>;
  readonly truncated: boolean;
  /** Present when the user selected a browser folder that includes local images. */
  readonly readAsset?: (path: string) => Promise<Blob | undefined>;
}

export type ProjectExecute = (
  workspaceId: string,
  input: CodeProjectLocalInput,
  operationId: string,
  signal?: AbortSignal,
) => Promise<CodeProjectLocalResult>;

export async function readProjectSources(
  ref: ProjectRef,
  execute?: ProjectExecute,
  signal?: AbortSignal,
) {
  if (!execute)
    throw new Error(
      'Local projects are unavailable. Choose Import folder in the Code panel.',
    );
  const result = await execute(
    ref.workspaceId,
    { action: 'read_sources', projectId: ref.projectId },
    crypto.randomUUID(),
    signal,
  );
  if (!('sources' in result))
    throw new Error(
      'The project sources could not be read. Choose Import folder in the Code panel.',
    );
  return {
    sources: new Map(result.sources.map(({ path, text }) => [path, text])),
    truncated: result.truncated,
  };
}
