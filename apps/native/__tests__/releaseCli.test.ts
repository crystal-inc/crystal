import { expect, it, vi } from 'vitest';
import { createReleaseCommand } from '../scripts/release/cli';

it('dispatches packaging defaults and explicit signing modes without invoking a real build', async () => {
  const actions = {
    package: vi.fn(async () => undefined),
    draft: vi.fn(async () => undefined),
  };
  await createReleaseCommand(actions).parseAsync(['package'], { from: 'user' });
  expect(actions.package).toHaveBeenLastCalledWith({
    appSigning: 'adhoc',
    updaterSigning: 'unsigned',
  });
  await createReleaseCommand(actions).parseAsync(
    ['package', '--app-signing', 'developer-id', '--updater-signing', 'signed'],
    { from: 'user' },
  );
  expect(actions.package).toHaveBeenLastCalledWith({
    appSigning: 'developer-id',
    updaterSigning: 'signed',
  });
  await createReleaseCommand(actions).parseAsync(['draft'], { from: 'user' });
  expect(actions.draft).toHaveBeenCalledOnce();
});

it.each(
  [
    [],
    ['unknown'],
    ['package', 'extra'],
    ['draft', 'extra'],
    ['package', '--updater-singning', 'signed'],
    ['package', '--updater-signing', 'invalid'],
    ['package', '--app-signing'],
    ['draft', '--updater-signing', 'signed'],
  ].map((rawArgs) => ({ rawArgs })),
)(
  'rejects invalid commands before any build or publication: $rawArgs',
  async ({ rawArgs }) => {
    const actions = {
      package: vi.fn(async () => undefined),
      draft: vi.fn(async () => undefined),
    };
    const command = createReleaseCommand(actions);
    for (const child of [command, ...command.commands])
      child.exitOverride().configureOutput({
        writeOut: () => undefined,
        writeErr: () => undefined,
      });
    await expect(
      command.parseAsync(rawArgs, { from: 'user' }),
    ).rejects.toThrow();
    expect(actions.package).not.toHaveBeenCalled();
    expect(actions.draft).not.toHaveBeenCalled();
  },
);
