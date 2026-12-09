export type ProfileScope = 'owned' | 'eligible';

const PROFILE_SCOPE_FLAG = '--crystal-profile-scope';

export function parseProfileScope(argv: readonly string[]): ProfileScope {
  const flagIndexes: number[] = [];
  let joinedValue: string | undefined;
  for (const [index, argument] of argv.entries()) {
    if (argument === PROFILE_SCOPE_FLAG) {
      flagIndexes.push(index);
    } else if (argument.startsWith(`${PROFILE_SCOPE_FLAG}=`)) {
      joinedValue ??= argument;
    }
  }

  if (joinedValue !== undefined) {
    throw new Error(
      `${PROFILE_SCOPE_FLAG} requires exactly one separate value: "owned" or "eligible"`,
    );
  }

  if (flagIndexes.length > 1) {
    throw new Error(`${PROFILE_SCOPE_FLAG} may be provided only once`);
  }

  const flagIndex = flagIndexes[0];
  if (flagIndex === undefined) {
    return 'eligible';
  }

  const value = argv[flagIndex + 1];
  if (value === undefined || value.startsWith('-')) {
    throw new Error(
      `${PROFILE_SCOPE_FLAG} requires exactly one value: "owned" or "eligible"`,
    );
  }
  if (value !== 'owned' && value !== 'eligible') {
    throw new Error(
      `Unknown ${PROFILE_SCOPE_FLAG} value ${JSON.stringify(value)}. Expected "owned" or "eligible"`,
    );
  }
  return value;
}
