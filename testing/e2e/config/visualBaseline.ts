const UPDATE_VISUAL_BASELINE_FLAG = '--update-visual-baseline';

export function isVisualBaselineUpdate(): boolean {
  return process.argv.includes(UPDATE_VISUAL_BASELINE_FLAG);
}
