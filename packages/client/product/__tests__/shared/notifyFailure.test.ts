import { afterEach, expect, it } from 'vitest';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import { notifyFailure } from '@/shared/notifyFailure';
import { runNotifiedAction } from '@/shared/runNotifiedAction';
import { CrystalImportError } from '@/features/crystal-file/crystalImportReport';

afterEach(clearAllToasts);

it.each(['Nie udało się otworzyć pliku.'])(
  'shows English fallback text for an unexpected failure: %s',
  (message) => {
    notifyFailure(new Error(message), 'Could not import this file.');
    expect(getToastsSnapshot().at(-1)?.message).toBe(
      'Could not import this file.',
    );
  },
);

it('uses owned Crystal copy without showing parser diagnostics', () => {
  const error = new CrystalImportError('parse', 'design.crystal has no pages');
  notifyFailure(error, 'Could not import this file.');
  expect(getToastsSnapshot().at(-1)?.message).toBe(
    'This .crystal file contains invalid design data.',
  );
});

it('accepts a feature-owned message without importing its error type', () => {
  notifyFailure(
    {
      userMessage: 'This .fig file is incomplete or damaged.',
      message: 'raw parser detail',
    },
    'Import failed',
  );
  expect(getToastsSnapshot().at(-1)?.message).toBe(
    'This .fig file is incomplete or damaged.',
  );
  expect(getToastsSnapshot().at(-1)?.severity).toBe('error');
});

it('does not use an inherited user message', () => {
  notifyFailure(
    Object.create({ userMessage: 'prototype detail' }),
    'Import failed',
  );
  expect(getToastsSnapshot().at(-1)?.message).toBe('Import failed');
});

it('says storage is full when a notified action fails on quota', async () => {
  await expect(
    runNotifiedAction('rename Token Set', () =>
      Promise.reject(new DOMException('quota', 'QuotaExceededError')),
    ),
  ).resolves.toBe(false);
  expect(getToastsSnapshot().at(-1)?.message).toBe(
    'This device has run out of storage space. Free some space and try again.',
  );
});

it('keeps a notified action’s own wording for any other failure', async () => {
  await runNotifiedAction('rename Token Set', () =>
    Promise.reject(new Error('raw detail')),
  );
  expect(getToastsSnapshot().at(-1)?.message).toBe(
    'Could not rename Token Set',
  );
});
