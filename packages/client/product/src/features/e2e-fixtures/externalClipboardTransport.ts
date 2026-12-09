export interface E2EExternalClipboardPayload {
  readonly plainText: string;
  readonly html: string;
}

let pendingPayload: E2EExternalClipboardPayload | null = null;

export function parseE2EExternalClipboardPayload(
  serialized: string,
): E2EExternalClipboardPayload {
  const value: unknown = JSON.parse(serialized);
  if (value === null || typeof value !== 'object') {
    throw new Error('E2E external clipboard payload must be an object');
  }
  const candidate = value as Readonly<Record<string, unknown>>;
  if (
    typeof candidate.plainText !== 'string' ||
    typeof candidate.html !== 'string'
  ) {
    throw new Error(
      'E2E external clipboard payload requires plainText and html strings',
    );
  }
  return {
    plainText: candidate.plainText,
    html: candidate.html,
  };
}

export function stageE2EExternalClipboardPayload(
  payload: E2EExternalClipboardPayload,
): void {
  pendingPayload = { ...payload };
}

export function clearE2EExternalClipboardPayload(): void {
  pendingPayload = null;
}

function takePendingPayload(): E2EExternalClipboardPayload | null {
  const payload = pendingPayload;
  pendingPayload = null;
  return payload;
}

function redispatchPreparedPaste(event: ClipboardEvent): void {
  if (!event.isTrusted) return;
  const payload = takePendingPayload();
  if (payload === null) return;
  const target = event.target;
  if (!(target instanceof EventTarget)) {
    throw new Error('Trusted E2E paste event has no dispatch target');
  }

  event.preventDefault();
  event.stopImmediatePropagation();

  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', payload.plainText);
  clipboardData.setData('text/html', payload.html);
  target.dispatchEvent(
    new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData,
    }),
  );
}

window.addEventListener('paste', redispatchPreparedPaste, true);
