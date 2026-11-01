import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  getCurrentDoc,
  setCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';
import {
  installFocusModeDocumentScope,
  useFocusModeStore,
} from '@/features/focus-mode/core/stores/focusMode';

describe('focus mode store', () => {
  beforeEach(async () => {
    useFocusModeStore.setState(useFocusModeStore.getInitialState(), true);
    useCanvasPreferencesStore.setState(
      useCanvasPreferencesStore.getInitialState(),
      true,
    );
    setCurrentDoc(await WorkspaceTesting.open({ workspaceId: 'w1' }));
  });

  afterEach(() => {
    setCurrentDoc(null);
  });

  it('enters, navigates, goes back and exits along one history', () => {
    const s = useFocusModeStore.getState;
    s().enter('a');
    expect(s()).toMatchObject({ frameId: 'a', history: [] });
    s().navigate('b');
    s().navigate('c');
    expect(s()).toMatchObject({ frameId: 'c', history: ['a', 'b'] });
    s().back();
    expect(s()).toMatchObject({ frameId: 'b', history: ['a'] });
    s().exit();
    expect(s()).toMatchObject({ frameId: null, history: [] });
  });

  it('back with an empty history keeps the frame', () => {
    useFocusModeStore.getState().enter('a');
    useFocusModeStore.getState().back();
    expect(useFocusModeStore.getState().frameId).toBe('a');
  });

  it('navigate and back are no-ops while not focused', () => {
    useFocusModeStore.getState().navigate('b');
    useFocusModeStore.getState().back();
    expect(useFocusModeStore.getState()).toMatchObject({
      frameId: null,
      history: [],
    });
  });

  it('entering again starts a fresh history', () => {
    useFocusModeStore.getState().enter('a');
    useFocusModeStore.getState().navigate('b');
    useFocusModeStore.getState().enter('c');
    expect(useFocusModeStore.getState()).toMatchObject({
      frameId: 'c',
      history: [],
    });
  });

  it('setDevice persists per workspace and enter restores it', () => {
    useFocusModeStore.getState().enter('a');
    useFocusModeStore.getState().setDevice('iphone-15-pro');
    expect(useCanvasPreferencesStore.getState().focusDevices).toEqual({
      w1: 'iphone-15-pro',
    });
    useFocusModeStore.getState().exit();
    expect(useFocusModeStore.getState().device).toBe('iphone-15-pro'); // exit keeps the device
    useFocusModeStore.setState({ device: 'full' });
    useFocusModeStore.getState().enter('a');
    expect(useFocusModeStore.getState().device).toBe('iphone-15-pro');
  });

  it('keeps a custom preview width local to the session and clears it for a preset', () => {
    const s = useFocusModeStore.getState;
    s().enter('a');
    s().setCustomWidth(800);
    expect(s().customWidth).toBe(800);
    expect(useCanvasPreferencesStore.getState().focusDevices).toEqual({});
    s().navigate('b');
    s().back();
    expect(s().customWidth).toBe(800);
    s().setDevice('iphone-15-pro');
    expect(s().customWidth).toBeNull();
    s().setCustomWidth(600);
    s().exit();
    s().enter('a');
    expect(s().customWidth).toBeNull();
    expect(s().device).toBe('iphone-15-pro');
  });

  it('normalizes preview widths and ignores nonfinite input', () => {
    const s = useFocusModeStore.getState;
    s().enter('a');
    s().setCustomWidth(393.4);
    expect(s().customWidth).toBe(393);
    s().setCustomWidth(Number.NaN);
    s().setCustomWidth(Number.POSITIVE_INFINITY);
    expect(s().customWidth).toBe(393);
    s().setCustomWidth(-100);
    expect(s().customWidth).toBe(1);
    s().setCustomWidth(1_000_000);
    expect(s().customWidth).toBe(16384);
    s().setCustomWidth(null);
    expect(s().customWidth).toBeNull();
  });

  it('an unknown stored device falls back to full', () => {
    useCanvasPreferencesStore.getState().setFocusDevice('w1', 'watch');
    useFocusModeStore.setState({ device: 'ipad-pro-11' });
    useFocusModeStore.getState().enter('a');
    expect(useFocusModeStore.getState().device).toBe('full');
  });

  it('while its document scope is installed, exits when another document becomes current', async () => {
    const uninstall = installFocusModeDocumentScope(getCurrentDoc()!);
    try {
      useFocusModeStore.getState().enter('a');
      useFocusModeStore.getState().navigate('b');
      setCurrentDoc(await WorkspaceTesting.open({ workspaceId: 'w2' }));
      expect(useFocusModeStore.getState()).toMatchObject({
        frameId: null,
        history: [],
      });
    } finally {
      uninstall();
    }
  });

  it('while installed, exits when the document is unpublished', () => {
    const uninstall = installFocusModeDocumentScope(getCurrentDoc()!);
    try {
      useFocusModeStore.getState().enter('a');
      setCurrentDoc(null);
      expect(useFocusModeStore.getState().frameId).toBeNull();
    } finally {
      uninstall();
    }
  });

  it('uninstalling the scope (the editor unmounting) exits and stops listening', async () => {
    const doc = getCurrentDoc()!;
    const uninstall = installFocusModeDocumentScope(doc);
    useFocusModeStore.getState().enter('a');
    uninstall();
    expect(useFocusModeStore.getState().frameId).toBeNull();
    useFocusModeStore.getState().enter('a');
    setCurrentDoc(await WorkspaceTesting.open({ workspaceId: 'w3' }));
    expect(useFocusModeStore.getState().frameId).toBe('a');
  });

  it('republishing the same document keeps Focus', () => {
    const doc = getCurrentDoc()!;
    const uninstall = installFocusModeDocumentScope(doc);
    try {
      useFocusModeStore.getState().enter('a');
      setCurrentDoc(doc);
      expect(useFocusModeStore.getState().frameId).toBe('a');
    } finally {
      uninstall();
    }
  });
});
