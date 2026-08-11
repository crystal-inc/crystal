import type { ReactNode } from 'react';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { PAGE_GROUP_COLORS, type PageGroupColor } from '@repo/workspace';

interface PageGroupMenuProps {
  children: ReactNode;
  collapsed: boolean;
  onRename: () => void;
  onSetColor: (color: PageGroupColor) => void;
  onToggleCollapse: () => void;
  onUngroup: () => void;
  onDeletePages: () => void;
  disableDelete: boolean;
}

const COLOR_LABELS: Record<PageGroupColor, string> = {
  gray: 'Gray',
  blue: 'Blue',
  green: 'Green',
  yellow: 'Yellow',
  orange: 'Orange',
  purple: 'Purple',
};

export function PageGroupMenu({
  children,
  collapsed,
  onRename,
  onSetColor,
  onToggleCollapse,
  onUngroup,
  onDeletePages,
  disableDelete,
}: PageGroupMenuProps) {
  return (
    <ContextMenu>
      <ContextMenu.Trigger className='shrink-0'>{children}</ContextMenu.Trigger>
      <ContextMenu.Content>
        <ContextMenu.Item onSelect={onRename}>Rename</ContextMenu.Item>
        <ContextMenu.Sub>
          <ContextMenu.SubTrigger>Color</ContextMenu.SubTrigger>
          <ContextMenu.SubContent>
            {PAGE_GROUP_COLORS.map((color) => (
              <ContextMenu.Item key={color} onSelect={() => onSetColor(color)}>
                {COLOR_LABELS[color]}
              </ContextMenu.Item>
            ))}
          </ContextMenu.SubContent>
        </ContextMenu.Sub>
        <ContextMenu.Item onSelect={onToggleCollapse}>
          {collapsed ? 'Expand' : 'Collapse'}
        </ContextMenu.Item>
        <ContextMenu.Separator />
        <ContextMenu.Item onSelect={onUngroup}>Ungroup</ContextMenu.Item>
        <ContextMenu.Item
          onSelect={onDeletePages}
          destructive
          disabled={disableDelete}
        >
          Delete pages
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}
