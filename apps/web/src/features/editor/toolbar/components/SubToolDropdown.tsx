import { Popover } from '@repo/ui-kit/containers/Popover';
import { useToolStore } from '@/features/editor/shared/stores/tools';
import type { ToolId, SubToolDefinition } from '@/features/editor/shared/types/tools';
import { ShortcutBadge } from './ShortcutBadge';

interface SubToolDropdownProps {
  toolId: ToolId;
  subTools: SubToolDefinition[];
  onClose: () => void;
}

export function SubToolDropdown({
  toolId,
  subTools,
  onClose,
}: SubToolDropdownProps) {
  const activeSubTools = useToolStore((s) => s.activeSubTools);
  const setSubTool = useToolStore((s) => s.setSubTool);

  return (
    <div className='absolute bottom-full left-0 mb-2'>
      <Popover>
        {subTools.map((sub) => (
          <button
            key={sub.id}
            type='button'
            onClick={() => {
              sub.onSelect?.();
              if (!sub.action) setSubTool(toolId, sub.id);
              onClose();
            }}
            className={`
              flex items-center gap-3 px-4 py-1.5 rounded-full w-full transition-all duration-200 cursor-pointer
              ${
                activeSubTools[toolId] === sub.id
                  ? 'text-primary-foreground'
                  : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground'
              }
            `}
            style={activeSubTools[toolId] === sub.id ? {
              background: 'var(--primary-gradient)',
              boxShadow: 'var(--primary-shadow)',
            } : undefined}
          >
            <sub.icon size={16} />
            <span className='text-sm whitespace-nowrap'>{sub.label}</span>
            {sub.shortcut && (
              <ShortcutBadge
                keys={sub.shortcut}
                active={activeSubTools[toolId] === sub.id}
              />
            )}
          </button>
        ))}
      </Popover>
    </div>
  );
}
