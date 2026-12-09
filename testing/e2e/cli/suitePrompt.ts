import type { Readable, Writable } from 'node:stream';

import { isCancel, Prompt, type State } from '@clack/core';

import {
  SUITE_NAMES,
  UnavailableSuiteError,
  resolveSpecSelection,
  type SuiteName,
} from '../config/suites.ts';
import { MACOS_TARGET, WEB_TARGET } from '../harness/core/runtime/target.ts';
import {
  createSuiteSelectionState,
  suiteSelectionEntries,
  toggleSuiteSelection,
  type SuiteSelectionState,
} from './suiteSelectionModel.ts';
import { SUITE_TREE, flattenSuiteTree } from './suiteTree.ts';
import type { E2ECliOptions } from './options.ts';

export class SuitePromptUnavailableError extends Error {
  constructor() {
    super(
      'Interactive --suite selection requires an interactive terminal. Pass a suite name explicitly in non-interactive environments.',
    );
    this.name = 'SuitePromptUnavailableError';
  }
}

export class SuitePromptCancelledError extends Error {
  constructor() {
    super('E2E suite selection was cancelled.');
    this.name = 'SuitePromptCancelledError';
  }
}

interface SuitePromptRuntime {
  readonly input?: Readable;
  readonly output?: Writable;
}

function isInteractiveStream(stream: Readable | Writable): boolean {
  return 'isTTY' in stream && stream.isTTY === true;
}

function unavailableSuites(
  targetName: E2ECliOptions['target'],
): readonly SuiteName[] {
  const target = targetName === 'web' ? WEB_TARGET : MACOS_TARGET;
  return SUITE_NAMES.filter((name) => {
    try {
      resolveSpecSelection({ kind: 'suites', names: [name] }, target);
      return false;
    } catch (error) {
      if (error instanceof UnavailableSuiteError) return true;
      throw error;
    }
  });
}

const FLAT_TREE = flattenSuiteTree(SUITE_TREE);
const ANCESTORS = new Map(
  FLAT_TREE.flatMap((entry) =>
    entry.kind === 'suite' ? [[entry.name, entry.ancestors] as const] : [],
  ),
);

function includedBy(
  state: SuiteSelectionState,
  name: SuiteName,
): SuiteName | undefined {
  return ANCESTORS.get(name)?.find((ancestor) =>
    state.direct.includes(ancestor),
  );
}

function renderPrompt(
  state: SuiteSelectionState,
  cursor: number,
  promptState: State,
  error: string,
): string {
  if (promptState === 'submit') {
    return `✔ E2E suites: ${state.direct.join(', ')}`;
  }
  if (promptState === 'cancel') {
    return '✖ E2E suite selection cancelled';
  }

  let suiteIndex = 0;
  const lines = ['? Select E2E suites'];
  for (const entry of suiteSelectionEntries(state)) {
    const indentation = '  '.repeat(entry.depth);
    if (entry.kind === 'group') {
      lines.push(`  ${indentation}${entry.label}`);
      continue;
    }

    const pointer = suiteIndex === cursor ? '›' : ' ';
    suiteIndex += 1;
    const check = entry.selected ? 'x' : ' ';
    const coveredBy = includedBy(state, entry.name);
    const status = entry.disabled
      ? ' · unavailable'
      : coveredBy === undefined
        ? ''
        : ` · included by ${coveredBy}`;
    lines.push(`${pointer} ${indentation}[${check}] ${entry.name}${status}`);
  }

  if (error.length > 0) lines.push(`! ${error}`);
  lines.push('  ↑/↓ move · Space select · Enter run · Ctrl-C cancel');
  return lines.join('\n');
}

export async function selectSuitesInteractively(
  target: E2ECliOptions['target'],
  { input = process.stdin, output = process.stdout }: SuitePromptRuntime = {},
): Promise<readonly SuiteName[]> {
  if (!isInteractiveStream(input) || !isInteractiveStream(output)) {
    throw new SuitePromptUnavailableError();
  }

  let state = createSuiteSelectionState({
    unavailable: unavailableSuites(target),
  });
  const suiteCount = suiteSelectionEntries(state).filter(
    (entry) => entry.kind === 'suite',
  ).length;
  let cursor = 0;

  const prompt = new Prompt<readonly SuiteName[]>(
    {
      input,
      output,
      render() {
        return renderPrompt(state, cursor, this.state, this.error);
      },
      validate(value) {
        return value === undefined || value.length === 0
          ? 'Choose at least one suite'
          : undefined;
      },
    },
    false,
  );
  prompt.value = state.direct;
  prompt.on('cursor', (action) => {
    switch (action) {
      case 'up':
      case 'left':
        cursor = (cursor - 1 + suiteCount) % suiteCount;
        break;
      case 'down':
      case 'right':
        cursor = (cursor + 1) % suiteCount;
        break;
      case 'space': {
        const entry = suiteSelectionEntries(state).filter(
          (candidate) => candidate.kind === 'suite',
        )[cursor];
        if (entry?.kind === 'suite') {
          state = toggleSuiteSelection(state, entry.name);
          prompt.value = state.direct;
        }
        break;
      }
    }
  });

  const result = await prompt.prompt();
  if (isCancel(result)) throw new SuitePromptCancelledError();
  if (result === undefined || result.length === 0) {
    throw new Error('Suite prompt submitted without a selection');
  }
  return result;
}
