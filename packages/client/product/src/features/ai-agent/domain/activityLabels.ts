export interface ActivityLabels {
  readonly running: string;
  readonly completed?: string;
  readonly interrupted?: string;
}

/** Completed copy is optional; unsuccessful work never claims success. */
export function activityLabelForStatus(
  labels: ActivityLabels,
  status: 'running' | 'completed' | 'failed' | 'interrupted',
): string {
  if (status === 'completed') return labels.completed ?? labels.running;
  if (status === 'interrupted') return labels.interrupted ?? labels.running;
  return labels.running;
}
