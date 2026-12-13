import { expect, it, vi } from 'vitest';
import {
  createMcpHostOwner,
  type McpHostContribution,
  type McpHostState,
} from '@/features/mcp-host/application/mcpHostOwner';

function recordingOwner() {
  const runs: {
    state: McpHostState<string>;
    close: ReturnType<typeof vi.fn>;
  }[] = [];
  const owner = createMcpHostOwner<string>((state) => {
    if (!state.library && !state.contribution) return undefined;
    const close = vi.fn();
    runs.push({ state, close });
    return { close };
  });
  const live = () => runs.filter((run) => !run.close.mock.calls.length);
  return { owner, runs, live };
}

const contribution = (openFileId: string) =>
  ({ openFileId, session: {} }) as unknown as McpHostContribution;

it('starts again when the library is provided after close, as an effect mounted twice does', () => {
  const { owner, runs, live } = recordingOwner();
  owner.provideLibrary('library');
  expect(live()).toHaveLength(1);

  owner.close();
  expect(live()).toHaveLength(0);

  owner.provideLibrary('library');
  expect(live()).toHaveLength(1);
  expect(live()[0]!.state).toEqual({ contribution: null, library: 'library' });
  expect(runs).toHaveLength(2);
});

it('starts again for a contribution after close, and withdrawals from before close change nothing', () => {
  const { owner, live } = recordingOwner();
  const withdrawBefore = owner.contribute(contribution('a'));
  const withdrawLibraryBefore = owner.provideLibrary('library');
  owner.close();
  expect(live()).toHaveLength(0);

  owner.contribute(contribution('b'));
  withdrawBefore();
  withdrawLibraryBefore();
  expect(live()).toHaveLength(1);
  expect(live()[0]!.state.contribution?.openFileId).toBe('b');
});

it('runs nothing after close until something is contributed or provided again', () => {
  const { owner, runs } = recordingOwner();
  owner.provideLibrary('library');
  owner.close();
  owner.close();
  expect(runs).toHaveLength(1);
  expect(runs[0]!.close).toHaveBeenCalledOnce();
});
