import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useEditorChromeStore } from '@/features/editor/core/stores/editorChrome';
import { CanvasCards } from '@/features/editor/templates/primary/CanvasCards';
import { INTRO_TOUR } from '@/features/tour/definitions/introTour';

const initial = useEditorChromeStore.getState();

afterEach(() => {
  cleanup();
  useEditorChromeStore.setState(initial, true);
});

it.each([true, false])(
  'has the canvas step on screen with the page header shown: %s',
  (headerOpen) => {
    useEditorChromeStore.setState({ headerOpen });
    render(<CanvasCards width={240} chats={[]} options />);
    const step = INTRO_TOUR.steps.find(({ id }) => id === 'canvas-options');
    expect(document.querySelector(step!.anchor)).toBeTruthy();
  },
);
