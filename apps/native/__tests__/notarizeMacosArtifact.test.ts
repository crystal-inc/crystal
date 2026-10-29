import { expect, it, vi } from 'vitest';
import {
  captureAppleTool,
  notarizeAndStapleMacosArtifact,
  type AppleToolRequest,
  type AppleToolResult,
} from '../scripts/release/notarizeMacosArtifact';

const id = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
const result = (code = 0, value: unknown = {}, stderr = '') => ({
  code,
  stdout: JSON.stringify(value),
  stderr,
});
const accepted = () => result(0, { id, status: 'Accepted' });
const pending = () => result(0, { id, status: 'In Progress' });
const input = {
  uploadPath: '/private/source/app.zip',
  staplePath: '/private/source/Crystal.app',
  artifact: 'app' as const,
};

function fixture(responses: AppleToolResult[]) {
  const calls: AppleToolRequest[] = [];
  const sleeps: number[] = [];
  const messages: string[] = [];
  let time = 0;
  const deps = {
    env: {
      APPLE_ID: 'fixture-person@example.invalid',
      APPLE_PASSWORD: 'fixture-password',
      APPLE_TEAM_ID: 'FIXTURETEAM',
    },
    execute: async (request: AppleToolRequest) => {
      calls.push(request);
      return (
        responses.shift() ?? result(1, {}, 'fixture transport unavailable')
      );
    },
    now: () => time,
    sleep: async (milliseconds: number) => {
      sleeps.push(milliseconds);
      time += milliseconds;
    },
    report: (message: string) => {
      messages.push(message);
    },
  };
  return { deps, calls, sleeps, messages };
}

it('uploads once, accepts a UUID acknowledgement despite submit exit 1, then staples and validates', async () => {
  const f = fixture([result(1, { id }), accepted(), result(), result()]);
  await notarizeAndStapleMacosArtifact(input, f.deps);
  expect(f.calls.map((call) => call.args.slice(0, 2))).toEqual([
    ['notarytool', 'submit'],
    ['notarytool', 'wait'],
    ['stapler', 'staple'],
    ['stapler', 'validate'],
  ]);
  expect(f.calls[0].args).toContain('--output-format');
  expect(f.calls[0].args).not.toContain('--wait');
  expect(f.calls[1].args[2]).toBe(id);
  expect(f.calls[2].args[2]).toBe(input.staplePath);
});

it('recovers a failed wait using Accepted info for the same ID without uploading again', async () => {
  const f = fixture([
    result(0, { id }),
    result(1),
    accepted(),
    result(),
    result(),
  ]);
  await notarizeAndStapleMacosArtifact(input, f.deps);
  expect(f.calls.map((call) => call.args[1])).toEqual([
    'submit',
    'wait',
    'info',
    'staple',
    'validate',
  ]);
  expect(f.calls[2].args[2]).toBe(id);
});

it('resumes waiting on the same submission when info is still In Progress', async () => {
  const f = fixture([
    result(0, { id }),
    result(1),
    pending(),
    accepted(),
    result(),
    result(),
  ]);
  await notarizeAndStapleMacosArtifact(input, f.deps);
  expect(f.calls.map((call) => call.args[1])).toEqual([
    'submit',
    'wait',
    'info',
    'wait',
    'staple',
    'validate',
  ]);
  expect(
    f.calls
      .filter((call) => call.args[1] === 'wait')
      .every((call) => call.args[2] === id),
  ).toBe(true);
  expect(f.sleeps).toEqual([5000]);
});

it.each(['Invalid', 'Rejected'])(
  'stops on Apple status %s before stapling',
  async (status) => {
    const f = fixture([result(0, { id }), result(0, { id, status })]);
    await expect(notarizeAndStapleMacosArtifact(input, f.deps)).rejects.toThrow(
      'artifact=app operation=wait exit=0',
    );
    expect(f.calls.map((call) => call.args[1])).toEqual(['submit', 'wait']);
  },
);

it.each(['not-a-uuid', undefined])(
  'rejects malformed or missing submission IDs without retrying',
  async (badId) => {
    const f = fixture([result(0, { id: badId })]);
    await expect(notarizeAndStapleMacosArtifact(input, f.deps)).rejects.toThrow(
      'operation=submit',
    );
    expect(f.calls).toHaveLength(1);
  },
);

it('rejects a status response for a different submission even when it says Accepted', async () => {
  const f = fixture([
    result(0, { id }),
    result(1, { id: otherId, status: 'Accepted' }),
  ]);
  await expect(notarizeAndStapleMacosArtifact(input, f.deps)).rejects.toThrow(
    'operation=wait',
  );
  expect(f.calls).toHaveLength(2);
});

it('does not accept a successful but malformed wait response', async () => {
  const f = fixture([
    result(0, { id }),
    { code: 0, stdout: 'not JSON', stderr: '' },
  ]);
  await expect(notarizeAndStapleMacosArtifact(input, f.deps)).rejects.toThrow(
    'operation=wait',
  );
  expect(f.calls).toHaveLength(2);
});

it.each([1, 68, 75])(
  'retries bounded temporary stapler exit %s without resubmitting',
  async (code) => {
    const f = fixture([
      result(0, { id }),
      accepted(),
      result(code),
      result(),
      result(),
    ]);
    await notarizeAndStapleMacosArtifact(input, f.deps);
    expect(f.calls.map((call) => call.args[1])).toEqual([
      'submit',
      'wait',
      'staple',
      'staple',
      'validate',
    ]);
    expect(f.sleeps).toEqual([5000]);
  },
);

it('bounds a missing CloudKit ticket retry and still validates after recovery', async () => {
  const f = fixture([
    result(0, { id }),
    accepted(),
    result(65, {}, 'CloudKit query failed: Record not found'),
    result(),
    result(),
  ]);
  await notarizeAndStapleMacosArtifact(input, f.deps);
  expect(f.sleeps).toEqual([5000]);
  expect(f.calls.at(-1)?.args.slice(0, 2)).toEqual(['stapler', 'validate']);
});

it('bounds persistent staple failure to the 5, 15 and 30 second backoffs', async () => {
  const f = fixture([result(0, { id }), accepted()]);
  await expect(notarizeAndStapleMacosArtifact(input, f.deps)).rejects.toThrow(
    'operation=staple exit=1',
  );
  expect(f.sleeps).toEqual([5000, 15000, 30000]);
  expect(f.calls.filter((call) => call.args[1] === 'staple')).toHaveLength(4);
  expect(f.calls.some((call) => call.args[1] === 'validate')).toBe(false);
});

it.each([64, 66, 73, 77])(
  'fails immediately on permanent stapler exit %s',
  async (code) => {
    const f = fixture([result(0, { id }), accepted(), result(code)]);
    await expect(notarizeAndStapleMacosArtifact(input, f.deps)).rejects.toThrow(
      `operation=staple exit=${code}`,
    );
    expect(f.calls).toHaveLength(3);
    expect(f.sleeps).toEqual([]);
  },
);

it('fails immediately on an invalid validation ticket even after a successful staple', async () => {
  const f = fixture([result(0, { id }), accepted(), result(), result(65)]);
  await expect(notarizeAndStapleMacosArtifact(input, f.deps)).rejects.toThrow(
    'operation=validate exit=65',
  );
  expect(f.calls).toHaveLength(4);
  expect(f.sleeps).toEqual([]);
});

it('bounds repeated wait transport failures by one 30 minute deadline', async () => {
  const f = fixture([result(0, { id })]);
  await expect(notarizeAndStapleMacosArtifact(input, f.deps)).rejects.toThrow(
    'operation=wait',
  );
  expect(f.sleeps.reduce((sum, ms) => sum + ms, 0)).toBe(30 * 60 * 1000);
  expect(f.calls.filter((call) => call.args[1] === 'submit')).toHaveLength(1);
  expect(f.calls.some((call) => call.args[0] === 'stapler')).toBe(false);
});

it('keeps credentials, paths, child errors and raw Apple output out of logs and thrown errors', async () => {
  const f = fixture([
    result(0, { id }),
    result(0, {
      id,
      status: 'Rejected',
      message: 'fixture-password /private/source',
    }),
  ]);
  let message = '';
  try {
    await notarizeAndStapleMacosArtifact(input, f.deps);
  } catch (error) {
    message = String(error);
  }
  const visible = f.messages.join('\n') + message;
  expect(visible).not.toContain('fixture-password');
  expect(visible).not.toContain('fixture-person');
  expect(visible).not.toContain('/private/source');
  expect(visible).not.toContain('Rejected');
  expect(visible).toContain(
    'Apple notarization failed: artifact=app operation=wait exit=0',
  );
});

it.runIf(process.platform === 'darwin')(
  'captures real Apple CLI output without inheriting child streams',
  async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    try {
      const captured = await captureAppleTool({
        args: ['notarytool', '--version'],
        timeoutMs: 10000,
      });
      expect(captured.code).toBe(0);
      expect(captured.stdout).toMatch(/^\d+\.\d+/u);
      expect(log).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  },
  // Cover the child command's 10-second budget and runner overhead.
  15000,
);

it.each(['wait', 'info'])(
  'uses verified Accepted JSON despite nonzero %s exit',
  async (operation) => {
    const verified = result(1, { id, status: 'Accepted' });
    const f = fixture([
      result(0, { id }),
      ...(operation === 'wait' ? [verified] : [result(1), verified]),
      result(),
      result(),
    ]);
    await notarizeAndStapleMacosArtifact(input, f.deps);
    expect(f.calls.filter((call) => call.args[1] === 'submit')).toHaveLength(1);
    expect(f.calls.at(-1)?.args.slice(0, 2)).toEqual(['stapler', 'validate']);
  },
);

it('sanitizes rejected child-process promises before they become release errors', async () => {
  const f = fixture([]);
  f.deps.execute = async () => {
    throw new Error('fixture-password /private/source/app.zip --password');
  };
  await expect(notarizeAndStapleMacosArtifact(input, f.deps)).rejects.toThrow(
    'Apple notarization failed: artifact=app operation=submit exit=1',
  );
  expect(f.messages.join('\n')).not.toMatch(
    /fixture-password|private|--password/u,
  );
});

it('does not retry an unrecognized staple data error', async () => {
  const f = fixture([
    result(0, { id }),
    accepted(),
    result(65, {}, 'invalid ticket data'),
  ]);
  await expect(notarizeAndStapleMacosArtifact(input, f.deps)).rejects.toThrow(
    'operation=staple exit=65',
  );
  expect(f.sleeps).toEqual([]);
});

it('retries a temporary validation lookup without uploading or stapling again', async () => {
  const f = fixture([
    result(0, { id }),
    accepted(),
    result(),
    result(75),
    result(),
  ]);
  await notarizeAndStapleMacosArtifact(input, f.deps);
  expect(f.calls.map((call) => call.args[1])).toEqual([
    'submit',
    'wait',
    'staple',
    'validate',
    'validate',
  ]);
  expect(f.sleeps).toEqual([5000]);
});

it.each(['app', 'dmg'] as const)(
  'reports %s operations before invoking Apple and marks nonzero results as failed',
  async (artifact) => {
    const f = fixture([
      result(1, { id }),
      result(1),
      accepted(),
      result(),
      result(),
    ]);
    const execute = f.deps.execute;
    f.deps.execute = async (request) => {
      expect(f.messages.at(-1)).toBe(
        `Release step: ${artifact}-${request.args[1]} started`,
      );
      return execute(request);
    };
    await notarizeAndStapleMacosArtifact({ ...input, artifact }, f.deps);
    expect(
      f.messages.filter((message) => message.startsWith('Release step:')),
    ).toEqual([
      `Release step: ${artifact}-submit started`,
      `Release step: ${artifact}-submit failed`,
      `Release step: ${artifact}-wait started`,
      `Release step: ${artifact}-wait failed`,
      `Release step: ${artifact}-info started`,
      `Release step: ${artifact}-info finished`,
      `Release step: ${artifact}-staple started`,
      `Release step: ${artifact}-staple finished`,
      `Release step: ${artifact}-validate started`,
      `Release step: ${artifact}-validate finished`,
    ]);
  },
);

it('reports a pending Apple wait before the tool returns', async () => {
  const f = fixture([result(0, { id }), result(), result()]);
  const execute = f.deps.execute;
  let enterWait!: () => void;
  let finishWait!: (value: AppleToolResult) => void;
  const entered = new Promise<void>((resolve) => {
    enterWait = resolve;
  });
  const waiting = new Promise<AppleToolResult>((resolve) => {
    finishWait = resolve;
  });
  f.deps.execute = async (request) => {
    if (request.args[1] === 'wait') {
      enterWait();
      return waiting;
    }
    return execute(request);
  };
  const release = notarizeAndStapleMacosArtifact(input, f.deps);
  await entered;
  expect(f.messages.at(-1)).toBe('Release step: app-wait started');
  expect(f.messages).not.toContain('Release step: app-wait finished');
  finishWait(accepted());
  await release;
  expect(f.messages).toContain('Release step: app-wait finished');
});
