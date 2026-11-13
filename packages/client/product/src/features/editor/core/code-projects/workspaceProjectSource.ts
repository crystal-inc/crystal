export type WorkspaceProjectFolder = {
  kind: 'folder';
  directory: string;
  name: string;
};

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
