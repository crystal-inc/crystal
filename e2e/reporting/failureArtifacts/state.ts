const attemptArtifactErrors: string[] = [];
let lifecycleReport: unknown = null;

export function artifactError(error: unknown): string {
  return error instanceof Error
    ? `${error.name}: ${error.message}`
    : `UnknownError: ${String(error)}`;
}

export function clearArtifactErrors(): void {
  attemptArtifactErrors.length = 0;
}

export function recordArtifactError(artifact: string, error: unknown): void {
  attemptArtifactErrors.push(`${artifact}: ${artifactError(error)}`);
}

export function readArtifactErrors(): readonly string[] {
  return Object.freeze([...attemptArtifactErrors]);
}

export function clearLifecycleReport(): void {
  lifecycleReport = null;
}

export function recordLifecycleReport(report: unknown): void {
  lifecycleReport = structuredClone(report);
}

export function readLifecycleReport(): unknown {
  return lifecycleReport === null ? null : structuredClone(lifecycleReport);
}
