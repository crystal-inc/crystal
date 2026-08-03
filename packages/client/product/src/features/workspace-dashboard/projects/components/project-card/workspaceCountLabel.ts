export function workspaceCountLabel(count: number): string {
  if (count === 0) return 'No workspaces';
  return `${count} ${count === 1 ? 'workspace' : 'workspaces'}`;
}
