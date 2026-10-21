import { afterEach, expect, it } from 'vitest';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import { notifyFailure } from '@/shared/notifyFailure';
import { CrystalImportError } from '@/features/crystal-file/crystalImportReport';

afterEach(clearAllToasts);

it.each([
  'Nie udało się otworzyć pliku.',
  'toString',
  '__proto__',
  'constructor',
])('shows English fallback text for an unexpected failure: %s', (message) => {
  notifyFailure(new Error(message), 'Could not import this file.');
  expect(getToastsSnapshot().at(-1)?.message).toBe(
    'Could not import this file.',
  );
});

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
