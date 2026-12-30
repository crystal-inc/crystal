import {
  resolveProgramInputs,
  type ProgramDefinition,
  type ProgramInputValue,
} from '@repo/paint';

/** A use of a program by its inputs. */
type Inputs = Readonly<Record<string, ProgramInputValue>>;

/**
 * Whether a use of `def` changes between frames: it reads the `time`
 * built-in, and its inputs do not multiply every read by zero. The canvas
 * stops redrawing by the same rule (render-core's `clock_rates`). The source
 * is read once, for every use.
 */
export function programMoves(
  def: ProgramDefinition,
): (inputs: Inputs) => boolean {
  if (def.pass && tokensOf(def.pass.source).includes('time')) return () => true;
  const tokens = tokensOf(def.source);
  const reads = [...tokens.keys()].filter((at) => tokens[at] === 'time');
  if (reads.length === 0) return () => false;
  // Where such a comment ends depends on who reads it.
  if (def.source.includes('**/')) return () => true;
  const knobs = new Set(
    def.inputs
      .map(({ name }) => name)
      .filter((name) => meansOnlyItsInput(tokens, name)),
  );
  const rates = reads.map((at) => ratesOf(tokens, at, knobs));
  if (rates.some((names) => names.length === 0)) return () => true;
  return (inputs) => {
    const isZero = (name: string) => {
      const spec = def.inputs.filter((input) => input.name === name);
      const floats = resolveProgramInputs({ ...def, inputs: spec }, inputs);
      return floats.length === 1 && floats[0] === 0;
    };
    return !rates.every((names) => names.some(isZero));
  };
}

const isName = (token = '') => /^[\p{L}_]/u.test(token);
const isNumber = (token = '') => /^\d/.test(token);
const divides = (token = '') => ['/', '%', '.'].includes(token);

/** Names and numbers whole, every other character on its own; no comments. */
function tokensOf(source: string): string[] {
  return (
    source
      .replace(/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, ' ')
      .match(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? []
  );
}

const isDeclared = (tokens: readonly string[], at: number) =>
  isName(tokens[at - 1]) && tokens[at - 1] !== 'return';

function meansOnlyItsInput(tokens: readonly string[], name: string): boolean {
  const uses = [...tokens.keys()].filter((at) => tokens[at] === name);
  return (
    uses.filter((at) => isDeclared(tokens, at)).length === 1 &&
    uses.every(
      (at) =>
        tokens[at + 1] !== '=' &&
        // `float a, speed;` declares it too, and looks like an argument.
        !(tokens[at - 1] === ',' && [',', ';'].includes(tokens[at + 1] ?? '')),
    )
  );
}

/** One past the factor at `at`: a name or a number, not a call or an element. */
function factorEnd(tokens: readonly string[], at: number): number | null {
  let end = at + 1;
  if (isNumber(tokens[at]) && tokens[end] === '.')
    end += isNumber(tokens[end + 1]) ? 2 : 1;
  else if (tokens[at] === '.' && isNumber(tokens[end])) end += 1;
  else if (!isNumber(tokens[at]) && !isName(tokens[at])) return null;
  return ['(', '[', '.'].includes(tokens[end] ?? '') ? null : end;
}

/** Those of `names` the read of `time` at `time` is multiplied by. */
function ratesOf(
  tokens: readonly string[],
  time: number,
  names: ReadonlySet<string>,
): string[] {
  const rates: string[] = [];
  // `a / time * b` divides by the clock first.
  if (divides(tokens[time - 1]) || isDeclared(tokens, time)) return rates;
  for (let at = time + 1; tokens[at] === '*' || tokens[at] === '/';) {
    const end = factorEnd(tokens, at + 1);
    if (end === null) break;
    const factor = tokens[at + 1]!;
    if (tokens[at] === '*') {
      if (names.has(factor)) rates.push(factor);
    } else if (isName(factor)) break;
    at = end;
  }
  // Back over `speed *` and `speed * 0.1 *`.
  for (let at = time; at >= 2 && tokens[at - 1] === '*';) {
    at -= 2;
    if (names.has(tokens[at]!) && !divides(tokens[at - 1]))
      rates.push(tokens[at]!);
    while (
      tokens[at - 1] === '.' ||
      (tokens[at] === '.' && isNumber(tokens[at - 1]))
    )
      at -= 1;
  }
  return rates;
}
