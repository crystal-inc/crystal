import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';

import {
  SuitePromptCancelledError,
  SuitePromptUnavailableError,
  selectSuitesInteractively,
} from '../../cli/suitePrompt.ts';

class TestInput extends PassThrough {
  readonly isTTY = true;
  rawMode = false;

  setRawMode(mode: boolean): this {
    this.rawMode = mode;
    return this;
  }
}

class TestOutput extends PassThrough {
  readonly isTTY = true;
  readonly columns = 120;
  readonly rows = 40;
}

function interactiveStreams(): Readonly<{
  input: TestInput;
  output: TestOutput;
  text: () => string;
}> {
  const input = new TestInput();
  const output = new TestOutput();
  let rendered = '';
  output.on('data', (chunk: Buffer) => {
    rendered += chunk.toString();
  });
  return { input, output, text: () => rendered };
}

test('the prompt selects a parent directly and renders available children as included', async () => {
  const streams = interactiveStreams();
  const selection = selectSuitesInteractively('web', streams);

  streams.input.write('\u001b[B \r');

  assert.deepEqual(await selection, ['editor']);
  assert.match(streams.text(), /\[x\] editor/);
  assert.match(streams.text(), /\[x\] components.*included by editor/);
  assert.match(streams.text(), /\[x\] creation.*included by editor/);
  assert.match(streams.text(), /\[x\] smoke.*included by editor/);
  assert.equal(streams.input.rawMode, false);
});

test('selecting full includes the complete current suite subtree', async () => {
  const streams = interactiveStreams();
  const selection = selectSuitesInteractively('web', streams);

  streams.input.write(' \r');

  assert.deepEqual(await selection, ['full']);
  assert.match(streams.text(), /\[x\] editor.*included by full/);
  assert.match(streams.text(), /\[x\] components.*included by full/);
  assert.match(streams.text(), /\[x\] creation.*included by full/);
  assert.match(streams.text(), /\[x\] smoke.*included by full/);
});

test('selecting creation includes the smoke leaf', async () => {
  const streams = interactiveStreams();
  const selection = selectSuitesInteractively('web', streams);

  streams.input.write('\u001b[B\u001b[B\u001b[B \r');

  assert.deepEqual(await selection, ['creation']);
  assert.match(streams.text(), /\[x\] smoke.*included by creation/);
});

test('enter keeps the prompt open until at least one suite is selected', async () => {
  const streams = interactiveStreams();
  const selection = selectSuitesInteractively('macos', streams);

  streams.input.write('\r');
  streams.input.write(' \r');

  assert.deepEqual(await selection, ['full']);
  assert.match(streams.text(), /Choose at least one suite/);
});

test('Ctrl-C rejects with a dedicated cancellation error', async () => {
  const streams = interactiveStreams();
  const selection = selectSuitesInteractively('web', streams);

  streams.input.write('\u0003');

  await assert.rejects(selection, SuitePromptCancelledError);
  assert.equal(streams.input.rawMode, false);
});

test('a bare suite fails clearly outside an interactive terminal', async () => {
  await assert.rejects(
    selectSuitesInteractively('web', {
      input: new PassThrough(),
      output: new PassThrough(),
    }),
    SuitePromptUnavailableError,
  );
});
