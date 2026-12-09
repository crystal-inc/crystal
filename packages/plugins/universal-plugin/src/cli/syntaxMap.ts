import {
  CAPABILITIES,
  type AnalyzerCallSelector,
  type AnalyzerSyntax,
} from '../capabilities/descriptor';

type SyntaxChannel = Exclude<keyof AnalyzerSyntax, 'callSelectors'>;

export interface SelectedCallRoute extends AnalyzerCallSelector {
  method: string;
}

function buildSyntaxIndex(
  channel: SyntaxChannel,
): Readonly<Record<string, readonly string[]>> {
  const mutable: Record<string, string[]> = {};
  for (const descriptor of CAPABILITIES) {
    for (const spelling of descriptor.syntax?.[channel] ?? []) {
      const methods = (mutable[spelling] ??= []);
      if (!methods.includes(descriptor.method)) methods.push(descriptor.method);
    }
  }
  return mutable;
}

/** Analyzer indexes derived from descriptor syntax: no parallel capability allowlist. */
export const CALL_SYNTAX_TO_METHODS = buildSyntaxIndex('calls');
export const QUALIFIED_CALL_SYNTAX_TO_METHODS =
  buildSyntaxIndex('qualifiedCalls');
export const WRITE_SYNTAX_TO_METHODS = buildSyntaxIndex('writes');
export const READ_SYNTAX_TO_METHODS = buildSyntaxIndex('reads');
export const CONFIG_SYNTAX_TO_METHODS = buildSyntaxIndex('config');

function buildSelectedCallIndex(): Readonly<
  Record<string, readonly SelectedCallRoute[]>
> {
  const mutable: Record<string, SelectedCallRoute[]> = {};
  for (const descriptor of CAPABILITIES) {
    for (const selector of descriptor.syntax?.callSelectors ?? []) {
      (mutable[selector.call] ??= []).push({
        ...selector,
        method: descriptor.method,
      });
    }
  }
  return mutable;
}

export const SELECTED_CALL_SYNTAX_TO_ROUTES = buildSelectedCallIndex();

/**
 * Backwards-compatible one-method view used only by the small SSOT assertion.
 * The analyzer consumes the plural indexes above so conservative aliases such as
 * `effects` and `setProperties` can report every implicated capability.
 */
export const SYNTAX_TO_METHOD: Readonly<Record<string, string>> =
  Object.fromEntries(
    [
      CALL_SYNTAX_TO_METHODS,
      QUALIFIED_CALL_SYNTAX_TO_METHODS,
      WRITE_SYNTAX_TO_METHODS,
      READ_SYNTAX_TO_METHODS,
      CONFIG_SYNTAX_TO_METHODS,
      Object.fromEntries(
        Object.entries(SELECTED_CALL_SYNTAX_TO_ROUTES).map(([name, routes]) => [
          name,
          routes.map((route) => route.method),
        ]),
      ),
    ].flatMap((index) =>
      Object.entries(index).map(
        ([name, methods]) => [name, methods[0]!] as const,
      ),
    ),
  );
