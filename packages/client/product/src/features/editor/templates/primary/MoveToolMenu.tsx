import { useActiveTool } from '@/features/editor/core/hooks';
import { SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { Toolbar } from '@/features/editor/ui/toolbar';
import { MoveTool, HandTool } from '@/features/editor/ui/toolbar/tools';
import { MoveMenuTrigger } from '@/features/editor/ui/toolbar/triggers';

/** The Move / Hand menu, the first control of every tools row. */
export function MoveToolMenu() {
  const { activeTool, activeSubTools, setTool } = useActiveTool();
  return (
    <Toolbar.Menu
      active={activeTool === 'move'}
      label='Move'
      shortcut={
        (activeSubTools.move ?? 'move') === 'move'
          ? SHORTCUT_KEYS.move
          : undefined
      }
      onPrimaryClick={() => setTool('move')}
    >
      <Toolbar.Menu.Trigger>
        <MoveMenuTrigger />
      </Toolbar.Menu.Trigger>
      <Toolbar.Menu.Items>
        <MoveTool />
        <HandTool />
      </Toolbar.Menu.Items>
    </Toolbar.Menu>
  );
}
