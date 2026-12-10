import { test } from 'vitest';
import { devTrace, type DevTraceEntry } from '../../src';

test('devTrace accepts only registered channels', () => {
  devTrace('creation.pointer-down');
  devTrace('workspace-runner.run.opened');

  const entry: DevTraceEntry = {
    sequence: 1,
    elapsedMs: 0,
    channel: 'creation',
    event: 'creation.pointer-down',
    details: {},
  };

  void entry;

  // @ts-expect-error Runtime trace events must use a registered channel.
  devTrace('unregistered-channel.event');
});
