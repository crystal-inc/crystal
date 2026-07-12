import { describe, it, expect } from 'vitest';
import { createNotify } from '../../../src/frontends/runtime/notify';
import { makeFakeNotifyPort } from './_fakeSideChannels';

describe('createNotify (R5 neutral capability)', () => {
  it('shows a message through the port and returns a cancel handle', () => {
    const port = makeFakeNotifyPort();
    const notify = createNotify(port);

    const handle = notify.show('Saved');

    expect(port.calls).toHaveLength(1);
    expect(port.calls[0]!.message).toBe('Saved');
    expect(typeof handle.cancel).toBe('function');
  });

  it('renames figma `timeout` → the port `timeoutMs` and forwards error + button', () => {
    const port = makeFakeNotifyPort();
    const notify = createNotify(port);
    const action = (): void => {};

    notify.show('Oops', { timeout: 3000, error: true, button: { text: 'Undo', action } });

    expect(port.calls[0]!.opts).toEqual({ timeoutMs: 3000, error: true, button: { text: 'Undo', action } });
  });

  it('cancel() forwards to the port handle (never a silent no-op)', () => {
    const port = makeFakeNotifyPort();
    const notify = createNotify(port);

    notify.show('Working…').cancel();

    expect(port.cancels).toBe(1);
  });

  it('passes a bare message through with no opts', () => {
    const port = makeFakeNotifyPort();
    createNotify(port).show('hi');
    expect(port.calls[0]!.opts).toEqual({ timeoutMs: undefined, error: undefined, button: undefined });
  });
});
