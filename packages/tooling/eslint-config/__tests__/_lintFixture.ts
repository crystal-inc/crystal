import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';

/**
 * Lint one snippet under `blocks`, and hand back what each guard reported.
 *
 * A real `ESLint` instance over a real flat config rather than a `Linter` with a
 * hand-built rule map, because the thing under test is partly the CONFIG: the
 * defect this suite exists to prevent is one guard's rules being replaced by
 * another's during config merging, and a harness that fed each rule its options
 * directly could not see that happen.
 *
 * The parser comes from `typescript-eslint`'s recommended config with its rules
 * stripped, so every snippet is parsed as TypeScript and nothing but the guards
 * can report. Type-aware linting is deliberately absent — these guards are
 * syntactic, and a type-aware harness would prove them under a setting they do
 * not run under.
 */
export async function lintFixture(
  code: string,
  blocks: readonly unknown[],
  filePath = 'src/fixture.ts',
): Promise<ESLint.LintResult['messages']> {
  const eslint = new ESLint({
    cwd: process.cwd(),
    overrideConfigFile: true,
    // `typescript-eslint`'s recommended set is used for its PARSER only. Its own
    // rules are dropped so an unused variable in a two-line fixture cannot be
    // mistaken for a guard reporting.
    overrideConfig: [
      ...tseslint.configs.recommended.map((block) => ({ ...block, rules: {} })),
      ...blocks,
    ] as ESLint.ConfigData[],
  });

  const [result] = await eslint.lintText(code, { filePath, warnIgnored: false });
  return result?.messages ?? [];
}

/** The rule ids that reported, deduplicated, in the order they first appear. */
export const rulesThatReported = (messages: ESLint.LintResult['messages']): string[] => [
  ...new Set(messages.map((message) => message.ruleId ?? '<fatal>')),
];
