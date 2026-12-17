import { PlaySolid } from '@repo/ui-kit/icons';
import { usePrototypePlay } from '@/features/editor/core/hooks';
import { PLAY_PROTOTYPE_SHORTCUT_KEYS } from '@/features/editor/core/hooks/usePrototypePlayShortcut';
import { Toolbar } from '../index';

/**
 * Plays the prototype: the flow the selection is on, else the page's first
 * flow, else the selected screen. A labelled action in a bar of its own, so it
 * is never mistaken for the Live switch's play/pause knob beside the tools.
 */
export function PlayTool() {
  const { play } = usePrototypePlay();
  return (
    <Toolbar.TextButton
      tone='primary'
      label='Play prototype'
      shortcut={PLAY_PROTOTYPE_SHORTCUT_KEYS}
      icon={<PlaySolid size={12} />}
      onClick={() => void play()}
    >
      Play
    </Toolbar.TextButton>
  );
}
