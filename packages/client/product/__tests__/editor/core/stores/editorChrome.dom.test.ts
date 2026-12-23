import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';

const load = async () =>
  (await import('@/features/editor/core/stores/editorChrome'))
    .useEditorChromeStore;

beforeEach(() => vi.resetModules());
afterEach(() => localStorage.clear());

it('starts with the sidebar shown, the header hidden and the cards closed', async () => {
  expect((await load()).getState()).toMatchObject({
    sidebarOpen: true,
    headerOpen: false,
    layersOpen: false,
    canvasOptionsOpen: false,
  });
});

it('keeps each choice on this device and the rest at their defaults', async () => {
  (await load()).getState().update({ headerOpen: true });
  vi.resetModules();
  expect((await load()).getState()).toMatchObject({
    sidebarOpen: true,
    headerOpen: true,
  });
});

it('falls back for a saved value it cannot read', async () => {
  editorStorage.set(EDITOR_STORAGE_KEYS.editorChrome, {
    sidebarOpen: 'no',
    layersOpen: true,
  });
  expect((await load()).getState()).toMatchObject({
    sidebarOpen: true,
    layersOpen: true,
  });
});
