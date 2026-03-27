import { useState, useCallback, useRef } from 'react';
import { TOOL_GROUPS } from '../constants/tools';
import { SHORTCUTS, matchesShortcut } from '../constants/shortcuts';
import { useToolStore } from '@/features/editor/shared/stores/tools';
import { useClickOutside } from '@/shared/hooks/useClickOutside';
import { useKeyDown } from '@/shared/hooks/useKeyDown';
import { ToolGroup } from './ToolGroup';
import { SubToolDropdown } from './SubToolDropdown';
import { PencilSmoothingSlider } from './PencilSmoothingSlider';
import type { ToolDefinition } from '@/features/editor/shared/types/tools';

function findToolById(id: string): ToolDefinition | undefined {
  for (const group of TOOL_GROUPS) {
    const tool = group.tools.find((t) => t.id === id);
    if (tool) return tool;
  }
  return undefined;
}

export default function Toolbar() {
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const setTool = useToolStore((s) => s.setTool);
  const setSubTool = useToolStore((s) => s.setSubTool);

  const handleSubToolToggle = useCallback((toolId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setOpenDropdown((prev) => (prev === toolId ? null : toolId));
  }, []);

  useKeyDown(useCallback((e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

    if (e.key === 'Escape') {
      setTool('move');
      setOpenDropdown(null);
      return;
    }

    const match = SHORTCUTS.find((s) => matchesShortcut(e, s));
    if (match) {
      e.preventDefault();
      match.onSelect?.();
      if (!match.action) {
        if (match.subTool) setSubTool(match.tool, match.subTool);
        else setTool(match.tool);
      }
      setOpenDropdown(null);
    }
  }, [setTool, setSubTool]));

  const closeDropdown = useCallback(() => setOpenDropdown(null), []);
  useClickOutside(toolbarRef, closeDropdown, !!openDropdown);

  const openTool = openDropdown ? findToolById(openDropdown) : null;

  return (
    <div
      ref={toolbarRef}
      className="fixed bottom-4 left-1/2 -translate-x-1/2 flex items-end gap-2 z-50"
    >
      {TOOL_GROUPS.map((group, i) => (
        <div key={i} className="relative">
          <ToolGroup
            tools={group.tools}
            onSubToolToggle={handleSubToolToggle}
          />
          {openTool && group.tools.some((t) => t.id === openDropdown) && openTool.subTools && (
            <SubToolDropdown
              toolId={openTool.id}
              subTools={openTool.subTools}
              onClose={() => setOpenDropdown(null)}
            />
          )}
        </div>
      ))}
      <PencilSmoothingSlider />
    </div>
  );
}
