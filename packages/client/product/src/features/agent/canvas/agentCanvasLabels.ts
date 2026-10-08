export const AGENT_CANVAS_LABELS = {
  create: { working: 'Creating', settled: 'Created' },
  edit: { working: 'Editing', settled: 'Updated' },
  read: { working: 'Reading', settled: 'Reviewed' },
  remove: { working: 'Removing', settled: 'Removed' },
  error: 'Stopped',
} as const;
