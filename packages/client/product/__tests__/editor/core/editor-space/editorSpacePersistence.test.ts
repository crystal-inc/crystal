import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  EDITOR_SPACE_CHECKPOINT_DELAY_MS,
  createEditorSpacePersistence,
} from '@/features/editor/core/editor-space/editorSpacePersistence';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('writes a stream of camera changes (a pan, a zoom) once, after it goes quiet', () => {
  const write = vi.fn();
  const owner = createEditorSpacePersistence(write);
  for (let frame = 0; frame < 120; frame += 1) {
    owner.defer();
    vi.advanceTimersByTime(16);
  }
  expect(write).not.toHaveBeenCalled();
  vi.advanceTimersByTime(EDITOR_SPACE_CHECKPOINT_DELAY_MS);
  expect(write).toHaveBeenCalledTimes(1);
});

it('writes a tab or layout change at once, a pending camera with it, and nothing later', () => {
  const write = vi.fn();
  const owner = createEditorSpacePersistence(write);
  owner.defer();
  owner.request();
  expect(write).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(EDITOR_SPACE_CHECKPOINT_DELAY_MS * 2);
  expect(write).toHaveBeenCalledTimes(1);
});

it('writes nothing after dispose, even a change requested before it', () => {
  const write = vi.fn();
  const owner = createEditorSpacePersistence(write);
  owner.defer();
  owner.dispose();
  owner.defer();
  owner.request();
  owner.flush();
  vi.advanceTimersByTime(EDITOR_SPACE_CHECKPOINT_DELAY_MS * 2);
  expect(write).not.toHaveBeenCalled();
});
