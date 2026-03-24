import { useRef, useCallback } from 'react';
import { Pill } from '@repo/ui-kit/containers/Pill';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { useToolStore } from '@/features/editor/shared/stores/tools';
import type { ToolDefinition } from '@/features/editor/shared/types/tools';
import { ChevronDown } from 'lucide-react';

const LONG_PRESS_MS = 300;

interface ToolGroupProps {
  tools: ToolDefinition[];
  onSubToolToggle: (toolId: string, event: React.MouseEvent) => void;
}

export function ToolGroup({ tools, onSubToolToggle }: ToolGroupProps) {
  const activeTool = useToolStore((s) => s.activeTool);
  const activeSubTools = useToolStore((s) => s.activeSubTools);
  const setTool = useToolStore((s) => s.setTool);
  const longPressTimer = useRef<ReturnType<typeof setTimeout>>(null);
  const didLongPress = useRef(false);

  const handleMouseDown = useCallback(
    (tool: ToolDefinition, e: React.MouseEvent) => {
      if (!tool.subTools?.length) return;
      didLongPress.current = false;
      longPressTimer.current = setTimeout(() => {
        didLongPress.current = true;
        onSubToolToggle(tool.id, e);
      }, LONG_PRESS_MS);
    },
    [onSubToolToggle],
  );

  const handleMouseUp = useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }, []);

  const handleClick = useCallback(
    (tool: ToolDefinition) => {
      if (didLongPress.current) return;
      setTool(tool.id);
    },
    [setTool],
  );

  const isSingleTool = tools.length === 1;
  const singleToolActive = isSingleTool && activeTool === tools[0].id;

  return (
    <Pill
      style={singleToolActive ? {
        background: 'var(--primary-gradient)',
        boxShadow: 'var(--primary-shadow)',
        backdropFilter: 'none',
        WebkitBackdropFilter: 'none',
        border: 'none',
      } : undefined}
    >
      {tools.map((tool) => {
        const isActive = activeTool === tool.id;
        const hasSubTools = tool.subTools && tool.subTools.length > 0;

        const activeSubTool = hasSubTools
          ? tool.subTools!.find((st) => st.id === activeSubTools[tool.id])
          : null;
        const displayIcon = activeSubTool?.icon ?? tool.icon;

        const showActiveOnItem = isActive && !singleToolActive;

        return (
          <div
            key={tool.id}
            className='relative flex items-center rounded-full transition-all duration-200'
            style={showActiveOnItem ? {
              background: 'var(--primary-gradient)',
              boxShadow: 'var(--primary-shadow)',
            } : undefined}
          >
            <IconButton
              icon={displayIcon}
              active={isActive}
              className={isActive ? 'text-primary-foreground!' : ''}
              onClick={() => handleClick(tool)}
              onMouseDown={(e) => handleMouseDown(tool, e)}
              onMouseUp={handleMouseUp}
              title={`${tool.label}${tool.shortcut ? ` (${tool.shortcut})` : ''}`}
            />
            {hasSubTools && (
              <button
                type='button'
                onClick={(e) => onSubToolToggle(tool.id, e)}
                className={`flex items-center justify-center w-4 h-8 -ml-1 mr-1 cursor-pointer transition-colors ${
                  isActive ? 'text-primary-foreground/60' : 'text-foreground-muted hover:text-foreground'
                }`}
              >
                <ChevronDown size={10} />
              </button>
            )}
          </div>
        );
      })}
    </Pill>
  );
}
