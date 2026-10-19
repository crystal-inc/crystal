/** Hosted destinations are advisory rows from the current server capabilities. */
export function createHostedMoveDestinations(
  teams: readonly import('@repo/api-contracts').TeamSummary[],
  projects: readonly import('@repo/api-contracts').ProjectRecord[],
): {
  key: string;
  label: string;
  destination: import('@repo/api-contracts').TransferDestination;
}[] {
  const names = new Map(teams.map((team) => [team.id, team.name]));
  return [
    { key: 'draft', label: 'Personal Drafts', destination: { kind: 'draft' } },
    ...[...new Map(projects.map((project) => [project.id, project])).values()]
      .filter((project) => project.capabilities.canCreateChild)
      .map((project) => ({
        key: `project:${project.id}`,
        label: names.has(project.teamId)
          ? `${names.get(project.teamId)} / ${project.name}`
          : project.name,
        destination: { kind: 'project' as const, projectId: project.id },
      })),
  ];
}
