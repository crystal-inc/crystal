import { expect, it } from 'vitest';
import { runReleaseStep } from '../scripts/release/releaseProgress';

it('announces a fixed phase before a pending operation and finishes after it returns', async () => {
  const messages: string[] = [];
  let finish!: (value: number) => void;
  const operation = new Promise<number>((resolve) => {
    finish = resolve;
  });
  const pending = runReleaseStep(
    'native-app',
    () => {
      expect(messages).toEqual(['Release step: native-app started']);
      return operation;
    },
    (message) => messages.push(message),
  );
  expect(messages).toEqual(['Release step: native-app started']);
  finish(42);
  await expect(pending).resolves.toBe(42);
  expect(messages).toEqual([
    'Release step: native-app started',
    'Release step: native-app finished',
  ]);
});

it('reports only a fixed failure state and rethrows the original failure without formatting it', async () => {
  const messages: string[] = [];
  const failure = {
    toString() {
      throw new Error('must not inspect private failure');
    },
  };
  await expect(
    runReleaseStep(
      'copy-app',
      () => {
        throw failure;
      },
      (message) => messages.push(message),
    ),
  ).rejects.toBe(failure);
  expect(messages).toEqual([
    'Release step: copy-app started',
    'Release step: copy-app failed',
  ]);
});
