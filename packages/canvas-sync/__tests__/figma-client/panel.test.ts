/**
 * What the panel actually says, driven through its own script.
 *
 * Every other assertion about `ui.html` in this suite reads it as TEXT, which
 * can show that a sentence exists somewhere in the file. It cannot show which
 * sentence a person is left looking at — and that is the whole of the bug this
 * suite exists for.
 *
 * A failed WebSocket handshake fires `error` and THEN `close`, always. Both
 * handlers wrote to one status line, so the message that survived was decided
 * by event order rather than by what happened, and what survived was "Crystal
 * refused the connection" — said to somebody who, on a public listing, most
 * likely has no Crystal on the machine at all. Nothing refused anything.
 * Nothing was listening.
 *
 * So the script is executed rather than read. The DOM it needs is small and
 * hand-built here: a browser is not required to prove which of two sentences is
 * on screen after two events, and jsdom would put a whole environment between
 * the test and a claim that fits in a line.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** The inline script out of `ui.html`, which is what the artifact ships. */
function panelScript(): string {
  const html = readFileSync(fileURLToPath(new URL('../../figma-client/source/ui.html', import.meta.url)), 'utf8');
  const opens = html.indexOf('<script>');
  const closes = html.lastIndexOf('</script>');
  if (opens === -1 || closes === -1) throw new Error('ui.html has no inline script');
  return html.slice(opens + '<script>'.length, closes);
}

interface FakeElement {
  textContent: string;
  hidden: boolean;
  disabled: boolean;
  value: string;
  placeholder: string;
  onclick: (() => void) | null;
  checked: boolean;
}

const element = (over: Partial<FakeElement> = {}): FakeElement => ({
  textContent: '',
  hidden: false,
  disabled: false,
  value: '',
  placeholder: '',
  onclick: null,
  checked: false,
  ...over,
});

interface FakeSocket {
  url: string;
  readyState: number;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  closed: boolean;
  sent: string[];
}

interface Panel {
  /** What the status line currently reads. */
  status(): string;
  /** What the intro line above the code field currently reads. */
  how(): string;
  /** Everything posted up to the main thread. */
  posted(): readonly Record<string, unknown>[];
  /** The sockets the panel opened, in order. */
  sockets(): readonly FakeSocket[];
  /** Type a pairing code and press the button. */
  connectWithCode(code: string): void;
  /** Hand the panel a stored session token, as the main thread does on resume. */
  resumeWith(sessionToken: string): void;
  /** Press the button with whatever the panel is currently holding. */
  press(): void;
}

function mountPanel(): Panel {
  const nodes = new Map<string, FakeElement>([
    ['code', element()],
    ['adopt', element()],
    ['how', element()],
    ['connect', element()],
    ['status', element()],
  ]);
  const codeLabel = element();
  // The three adoption radios, with the safe one pre-selected exactly as the
  // markup has it — the panel reads whichever is `checked`.
  const adoptions = [
    element({ value: 'merge', checked: true }),
    element({ value: 'client' }),
    element({ value: 'document' }),
  ];

  const posted: Record<string, unknown>[] = [];
  const sockets: FakeSocket[] = [];

  const need = (id: string): FakeElement => {
    const found = nodes.get(id);
    if (found === undefined) throw new Error(`the panel asked for an element the test does not have: ${id}`);
    return found;
  };

  const fakeDocument = {
    getElementById: (id: string): FakeElement => need(id),
    querySelector: (selector: string): FakeElement | null => {
      if (selector === 'label[for="code"]') return codeLabel;
      if (selector === 'input[name="adopt"]:checked') return adoptions.find((one) => one.checked) ?? null;
      throw new Error(`the panel used a selector the test does not model: ${selector}`);
    },
  };

  const fakeParent = {
    postMessage: (message: { pluginMessage: Record<string, unknown> }): void => {
      posted.push(message.pluginMessage);
    },
  };

  const fakeWindow: { onmessage: ((event: { data: unknown }) => void) | null } = { onmessage: null };

  class FakeWebSocket implements FakeSocket {
    static readonly OPEN = 1;
    url: string;
    readyState = 0;
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    closed = false;
    sent: string[] = [];

    constructor(url: string) {
      this.url = url;
      sockets.push(this);
    }

    close(): void {
      this.closed = true;
    }

    send(frame: string): void {
      this.sent.push(frame);
    }
  }

  // The panel's own script, compiled with the globals it expects handed in as
  // parameters. Nothing is interpolated into the body: it is one committed file
  // in this repository, read whole, and it is the exact text the artifact ships
  // — which is the point, since a copy of it here could drift from what a
  // person actually runs. The alternative, importing the script as a module,
  // would need it to stop being inline, and inline is a constraint the plugin
  // sandbox puts on the artifact rather than a choice.
  const run = new Function('document', 'parent', 'window', 'WebSocket', 'console', panelScript()) as (
    documentArg: unknown,
    parentArg: unknown,
    windowArg: unknown,
    socketArg: unknown,
    consoleArg: unknown,
  ) => void;

  // A console that swallows: the panel writes a note there on a socket error,
  // and a test run should not be judged on whether it printed.
  run(fakeDocument, fakeParent, fakeWindow, FakeWebSocket, { warn: () => undefined });

  const press = (): void => {
    const click = need('connect').onclick;
    if (click === null) throw new Error('the panel never wired its button');
    click();
  };

  return {
    status: () => need('status').textContent,
    how: () => need('how').textContent,
    posted: () => posted,
    sockets: () => sockets,
    press,
    connectWithCode: (code) => {
      need('code').value = code;
      press();
    },
    resumeWith: (sessionToken) => {
      if (fakeWindow.onmessage === null) throw new Error('the panel never listened for the main thread');
      fakeWindow.onmessage({ data: { pluginMessage: { type: 'main.resume', sessionToken } } });
    },
  };
}

/** A handshake that never completed: `error`, and then `close`. In that order. */
function failHandshake(socket: FakeSocket): void {
  socket.onerror?.();
  socket.onclose?.();
}

describe('the panel somebody with no Crystal is looking at', () => {
  it('says nothing answered, and never that Crystal refused them', () => {
    const panel = mountPanel();
    panel.connectWithCode('ABC123');
    const socket = panel.sockets()[0];
    expect(socket, 'pressing Connect should have opened a socket').toBeDefined();

    failHandshake(socket!);

    // The claim that was false. Nothing refused anything, because on the
    // commonest install there is nothing running to refuse.
    expect(panel.status()).not.toContain('refused');
    expect(panel.status()).not.toContain('Crystal refused the connection');
    // What is true, and knowable: nothing answered.
    expect(panel.status()).toContain('Nothing answered on this computer');
    // And both remedies, because a browser genuinely cannot tell a refused
    // upgrade from a port nobody is listening on — so a panel that named one
    // would be guessing again, in the other direction.
    expect(panel.status()).toContain('Crystal has to be open here with canvas sync started');
    expect(panel.status()).toContain('check the code');
  });

  it('is not talked over by the error that always precedes the close', () => {
    // The mechanism of the original bug. `onerror` fires first and `onclose`
    // second, so whatever `onerror` said was overwritten a moment later — which
    // is why the panel ended on a sentence about a refusal rather than on the
    // one about reaching the machine. Nothing may depend on that ordering now.
    const panel = mountPanel();
    panel.connectWithCode('ABC123');
    const socket = panel.sockets()[0]!;

    socket.onerror?.();
    const afterError = panel.status();
    socket.onclose?.();
    const afterClose = panel.status();

    expect(afterError).not.toContain('Could not reach Crystal on this machine');
    expect(afterClose).toContain('Nothing answered on this computer');
  });

  it('tells the main thread the handshake never opened, so a dead token is dropped', () => {
    const panel = mountPanel();
    panel.connectWithCode('ABC123');
    failHandshake(panel.sockets()[0]!);

    // Named for what was observed rather than for a cause, because the cause is
    // not observable. The main thread drops the stored token on this, which is
    // right either way: Crystal forgets every pairing when its bridge stops.
    expect(panel.posted()).toContainEqual({ type: 'ui.disconnected', reason: 'never-opened' });
    expect(panel.posted().some((message) => message.reason === 'refused')).toBe(false);
  });

  it('says a real disconnection was a disconnection, which is the case it CAN tell apart', () => {
    const panel = mountPanel();
    panel.connectWithCode('ABC123');
    const socket = panel.sockets()[0]!;

    socket.onopen?.();
    expect(panel.status()).toContain('Connected to Crystal');
    socket.onclose?.();

    // Opened and then ended is a different fact from never having opened, and it
    // is the one distinction the socket really does provide.
    expect(panel.status()).toBe('Disconnected from Crystal.');
    expect(panel.posted()).toContainEqual({ type: 'ui.disconnected', reason: 'closed' });
  });

  it('sends somebody back to a code when the pairing it remembered goes unanswered', () => {
    const panel = mountPanel();
    panel.resumeWith('token-1');
    panel.press();
    failHandshake(panel.sockets()[0]!);

    // Still no refusal claimed. What differs is the remedy: this person typed no
    // code, so telling them to check one would be advice about something they
    // did not do.
    expect(panel.status()).toContain('Nothing answered on this computer');
    expect(panel.status()).not.toContain('refused');
    expect(panel.status()).toContain('will need a fresh code');
    // ...and the panel puts the code field back, so a dead token is never a dead
    // end.
    expect(panel.how()).toContain('type the code it shows');
  });
});
