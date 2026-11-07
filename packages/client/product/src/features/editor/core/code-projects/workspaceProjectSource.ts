import type { RepositorySource } from '@repo/api-contracts';

export type WorkspaceProjectSource =
  | { kind: 'folder'; directory: string; name: string }
  | RepositorySource;

export function repositoryKey(url: string) {
  const github =
    /^(?:https:\/\/github\.com\/|ssh:\/\/(?:git@)?github\.com\/|(?:git@)?github\.com:)([^?#]+)$/i.exec(
      url,
    )?.[1];
  const path = github
    ?.replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .toLowerCase();
  return path ? `https://github.com/${path}` : url;
}

export function sourceKey(source: WorkspaceProjectSource) {
  switch (source.kind) {
    case 'folder':
      return `folder:${source.directory}`;
    case 'github':
      return repositoryKey(`https://github.com/${source.owner}/${source.name}`);
    case 'url':
      return repositoryKey(source.url);
  }
}

export function projectSourceName(source: WorkspaceProjectSource) {
  if (source.kind !== 'url') return source.name;
  return (
    source.url
      .replace(/\/+$/, '')
      .split(/[:/]/)
      .at(-1)
      ?.replace(/\.git$/i, '') || 'Repository'
  );
}
