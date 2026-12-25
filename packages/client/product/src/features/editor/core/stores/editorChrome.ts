import { create } from 'zustand';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';

/** What the reader keeps open around the canvas, on this device. */
export interface EditorChrome {
  /** The projects sidebar, left of the container. */
  readonly sidebarOpen: boolean;
  /** The page header over the canvas. */
  readonly headerOpen: boolean;
  /** The Layers card with its tree; closed, it is only its bar. */
  readonly layersOpen: boolean;
  /** The Canvas options in the card over the canvas; closed, only their bar. */
  readonly canvasOptionsOpen: boolean;
}

interface EditorChromeStore extends EditorChrome {
  update(next: Partial<EditorChrome>): void;
}

const DEFAULT_EDITOR_CHROME: EditorChrome = {
  sidebarOpen: true,
  headerOpen: false,
  layersOpen: false,
  canvasOptionsOpen: false,
};

/** The saved choices alone, each falling back to its default. */
function editorChromeOf(source: Partial<EditorChrome> | null): EditorChrome {
  const choice = (key: keyof EditorChrome) =>
    typeof source?.[key] === 'boolean'
      ? source[key]
      : DEFAULT_EDITOR_CHROME[key];
  return {
    sidebarOpen: choice('sidebarOpen'),
    headerOpen: choice('headerOpen'),
    layersOpen: choice('layersOpen'),
    canvasOptionsOpen: choice('canvasOptionsOpen'),
  };
}

export const useEditorChromeStore = create<EditorChromeStore>((set, get) => ({
  ...editorChromeOf(
    editorStorage.get<Partial<EditorChrome> | null>(
      EDITOR_STORAGE_KEYS.editorChrome,
      null,
    ),
  ),
  update: (next) => {
    set(next);
    editorStorage.set(EDITOR_STORAGE_KEYS.editorChrome, editorChromeOf(get()));
  },
}));
