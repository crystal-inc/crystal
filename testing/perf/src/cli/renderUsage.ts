/**
 * Renders a `--help` string from the same option declarations `parseArgs`
 * consumes, so a flag documented here is a flag `parseArgs` actually accepts.
 */
export interface CliOptionSpec {
  readonly type: 'string' | 'boolean';
  readonly multiple?: boolean;
  readonly short?: string;
  readonly valueHint?: string;
  readonly description: string;
}

export type CliOptionMap = Record<string, CliOptionSpec>;

export interface CliUsageSpec {
  readonly command: string;
  readonly description: string;
  readonly options: CliOptionMap;
  readonly examples?: readonly string[];
}

const TOTAL_WIDTH = 78;
const INDENT = '  ';
const COLUMN_GAP = 2;

function optionLabel(name: string, spec: CliOptionSpec): string {
  const flag = spec.short ? `-${spec.short}, --${name}` : `--${name}`;
  const hint = spec.valueHint ? ` ${spec.valueHint}` : '';
  return `${flag}${hint}`;
}

function optionText(spec: CliOptionSpec): string {
  return spec.multiple ? `${spec.description} Repeatable.` : spec.description;
}

/** Greedy word wrap — matches how the hand-written USAGE strings wrapped. */
function wrapWords(text: string, width: number): string[] {
  const words = text.split(/\s+/).filter((w) => w.length > 0);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (current && next.length > width) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function renderOption(
  name: string,
  spec: CliOptionSpec,
  column: number,
  width: number,
): string {
  const label = optionLabel(name, spec);
  const [firstLine = '', ...restLines] = wrapWords(optionText(spec), width);
  const head = `${INDENT}${label.padEnd(column - INDENT.length)}${firstLine}`;
  const tail = restLines.map((line) => `${' '.repeat(column)}${line}`);
  return [head, ...tail].join('\n');
}

export function renderUsage(spec: CliUsageSpec): string {
  const entries = Object.entries(spec.options);
  const maxLabelLength = Math.max(
    ...entries.map(([name, opt]) => optionLabel(name, opt).length),
  );
  const column = INDENT.length + maxLabelLength + COLUMN_GAP;
  const width = Math.max(TOTAL_WIDTH - column, 20);

  const optionsBlock = `Options:\n${entries.map(([name, opt]) => renderOption(name, opt, column, width)).join('\n')}`;
  const examplesBlock = spec.examples
    ? `\n\nExamples:\n${spec.examples.map((e) => `  ${e}`).join('\n')}`
    : '';

  return `Usage: ${spec.command}\n\n${spec.description}\n\n${optionsBlock}${examplesBlock}\n`;
}
