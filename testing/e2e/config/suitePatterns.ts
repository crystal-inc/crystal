export type WdioSpecEntry = string | string[];
export type WdioSuiteSpecs = WdioSpecEntry[];

export interface PrimarySuitePatternInput {
  readonly suiteGlob: string;
  readonly execution: 'resettable' | 'isolated';
  readonly excludedSpecs: ReadonlySet<string>;
  readonly isolatedSpecs: readonly string[];
  readonly resolveSpec: (spec: string) => string;
}

/**
 * Build one primary suite's complete WDIO execution shape from resolved
 * registry inputs. Exclusions are applied before isolated candidates become
 * standalone entries, so a quarantined isolated spec cannot be re-added.
 */
export function buildPrimarySuitePatterns({
  suiteGlob,
  execution,
  excludedSpecs,
  isolatedSpecs,
  resolveSpec,
}: PrimarySuitePatternInput): WdioSuiteSpecs {
  const exclusions = [...excludedSpecs].map((spec) => `!${resolveSpec(spec)}`);
  if (execution === 'isolated') return [suiteGlob, ...exclusions];

  const runnableIsolatedSpecs = isolatedSpecs.filter(
    (spec) => !excludedSpecs.has(spec),
  );
  const resettableGroup = [
    suiteGlob,
    ...exclusions,
    ...runnableIsolatedSpecs.map((spec) => `!${resolveSpec(spec)}`),
  ];
  return [
    resettableGroup,
    ...runnableIsolatedSpecs.map((spec) => resolveSpec(spec)),
  ];
}
