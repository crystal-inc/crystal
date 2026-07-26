import type { SuiteName } from "./suites.ts";

const WDIO_SPEC_FLAG = "--spec";
const WDIO_SUITE_FLAG = "--suite";

export function parseExplicitWdioSpecSelection(
  argv: readonly string[],
): string | undefined {
  const flagIndexes: number[] = [];
  let joinedArgument: string | undefined;
  let hasSuite = false;
  for (const [index, argument] of argv.entries()) {
    if (argument === WDIO_SPEC_FLAG) {
      flagIndexes.push(index);
    } else if (argument.startsWith(`${WDIO_SPEC_FLAG}=`)) {
      joinedArgument ??= argument;
    }
    if (
      argument === WDIO_SUITE_FLAG ||
      argument.startsWith(`${WDIO_SUITE_FLAG}=`)
    ) {
      hasSuite = true;
    }
  }

  if (joinedArgument !== undefined) {
    throw new Error(
      `WDIO ${WDIO_SPEC_FLAG} accepts only one separate path value; joined ${JSON.stringify(joinedArgument)} syntax is unsupported`,
    );
  }
  if (flagIndexes.length > 1) {
    throw new Error(`WDIO ${WDIO_SPEC_FLAG} may be provided only once`);
  }

  const flagIndex = flagIndexes[0];
  if (flagIndex === undefined) return undefined;
  const values: string[] = [];
  for (let index = flagIndex + 1; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === undefined || argument.startsWith("-")) break;
    values.push(argument);
  }
  if (values.length !== 1) {
    throw new Error(`WDIO ${WDIO_SPEC_FLAG} requires exactly one path value`);
  }
  if (hasSuite) {
    throw new Error(
      `WDIO ${WDIO_SPEC_FLAG} cannot be combined with WDIO ${WDIO_SUITE_FLAG}`,
    );
  }
  return values[0];
}

export function filterWdioSuiteSelection(
  name: SuiteName,
  concreteSpecs: readonly string[],
  quarantinedSpecs: readonly string[],
): readonly string[] {
  const quarantine = new Set(quarantinedSpecs);
  return concreteSpecs.filter((spec) =>
    name === "quarantine" ? quarantine.has(spec) : !quarantine.has(spec),
  );
}
