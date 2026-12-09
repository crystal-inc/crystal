import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import {
  confirmTokenFromMessage,
  waitForMessageTo,
} from '../../../services/authStack/mailpit.ts';

// The exact text the server mails (apps/server/src/features/auth/application/confirmation-mail.ts),
// as a real Mailpit v1.31.0 instance returned it in the `Text` field.
const CONFIRMATION_TEXT =
  'Confirm your email address and choose your password: http://localhost:4173/auth/confirm?token=D-2uLRLI0aSpQSZ6xQOlqAAzE8xyWugxmDP0Ba4Enpg';

test('confirmTokenFromMessage extracts the token from the confirmation link', () => {
  assert.equal(
    confirmTokenFromMessage(CONFIRMATION_TEXT, '/auth/confirm'),
    'D-2uLRLI0aSpQSZ6xQOlqAAzE8xyWugxmDP0Ba4Enpg',
  );
});

test('confirmTokenFromMessage ignores a link to a different page', () => {
  const text =
    'Reset your password: http://localhost:4173/auth/reset?token=AbC';
  assert.equal(confirmTokenFromMessage(text, '/auth/confirm'), null);
});

test('confirmTokenFromMessage refuses a message with two confirmation links rather than guessing', () => {
  const link = 'http://localhost:4173/auth/confirm?token=';
  assert.equal(
    confirmTokenFromMessage(`${link}A ${link}B`, '/auth/confirm'),
    null,
  );
});

test('confirmTokenFromMessage reads the one link a mail repeats for pasting', () => {
  const link = 'http://localhost:3020/auth/confirm?token=abc';
  const text = `Confirm email ${link}\n\nPaste this link into your browser:\n\n${link}\n`;
  assert.equal(confirmTokenFromMessage(text, '/auth/confirm'), 'abc');
});

test('confirmTokenFromMessage returns null for a confirmation link without a token', () => {
  const text = 'Confirm: http://localhost:4173/auth/confirm?other=1';
  assert.equal(confirmTokenFromMessage(text, '/auth/confirm'), null);
});

// A stand-in for Mailpit's HTTP API, shaped like the real v1.31.0 responses: a summary list,
// then one message by ID carrying the body in `Text`.
interface FakeMessage {
  readonly ID: string;
  readonly to: string;
  readonly Subject: string;
  readonly Text: string;
}

async function fakeMailpit(
  messages: FakeMessage[],
): Promise<{ origin: string; server: Server }> {
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.url === '/api/v1/messages') {
      response.end(
        JSON.stringify({
          messages: messages.map(({ ID, to, Subject }) => ({
            ID,
            To: [{ Name: '', Address: to }],
            Subject,
          })),
        }),
      );
      return;
    }
    const found = messages.find(
      ({ ID }) => request.url === `/api/v1/message/${ID}`,
    );
    if (found === undefined) {
      response.statusCode = 404;
      response.end('{}');
      return;
    }
    response.end(
      JSON.stringify({
        ID: found.ID,
        Subject: found.Subject,
        Text: found.Text,
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, server };
}

test('waitForMessageTo returns the message matching BOTH recipient and subject', async () => {
  const { origin, server } = await fakeMailpit([
    {
      ID: 'a',
      to: 'other@crystal.test',
      Subject: 'Confirm your email address',
      Text: 'wrong recipient',
    },
    {
      ID: 'b',
      to: 'me@crystal.test',
      Subject: 'Reset your password',
      Text: 'wrong subject',
    },
    {
      ID: 'c',
      to: 'me@crystal.test',
      Subject: 'Confirm your email address',
      Text: 'the one',
    },
  ]);
  try {
    const message = await waitForMessageTo({
      mailpitApiOrigin: origin,
      to: 'me@crystal.test',
      subjectIncludes: 'Confirm your email',
      timeoutMs: 2_000,
    });
    assert.equal(message.text, 'the one');
  } finally {
    server.close();
  }
});

test('waitForMessageTo waits for a message that arrives later', async () => {
  const messages: FakeMessage[] = [];
  const { origin, server } = await fakeMailpit(messages);
  setTimeout(
    () =>
      messages.push({
        ID: 'late',
        to: 'me@crystal.test',
        Subject: 'Confirm your email address',
        Text: 'late',
      }),
    300,
  );
  try {
    const message = await waitForMessageTo({
      mailpitApiOrigin: origin,
      to: 'me@crystal.test',
      subjectIncludes: 'Confirm',
      timeoutMs: 5_000,
    });
    assert.equal(message.text, 'late');
  } finally {
    server.close();
  }
});

test('waitForMessageTo times out with an error naming the recipient', async () => {
  const { origin, server } = await fakeMailpit([
    {
      ID: 'a',
      to: 'other@crystal.test',
      Subject: 'Confirm your email address',
      Text: 'x',
    },
  ]);
  try {
    await assert.rejects(
      waitForMessageTo({
        mailpitApiOrigin: origin,
        to: 'me@crystal.test',
        subjectIncludes: 'Confirm',
        timeoutMs: 600,
      }),
      /me@crystal\.test/,
    );
  } finally {
    server.close();
  }
});
