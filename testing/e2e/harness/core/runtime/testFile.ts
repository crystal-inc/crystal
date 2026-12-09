import { resolve } from 'node:path';

let activeTestFile: string | undefined;

export function beginTestFile(test: unknown): void {
  if (typeof test !== 'object' || test === null) {
    throw new Error('E2E runner test must expose its spec file');
  }
  const candidate =
    'file' in test && typeof test.file === 'string'
      ? test.file
      : 'filename' in test && typeof test.filename === 'string'
        ? test.filename
        : undefined;
  if (candidate === undefined || candidate.trim() === '') {
    throw new Error('E2E runner test must expose its spec file');
  }
  activeTestFile = resolve(candidate);
}

export function endTestFile(): void {
  activeTestFile = undefined;
}

export function currentTestFile(): string {
  if (activeTestFile === undefined) {
    throw new Error('No E2E spec file is active');
  }
  return activeTestFile;
}
