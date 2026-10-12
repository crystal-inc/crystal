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
  /** Closes the group's tabs; the pages stay in the document. */
  onClosePages: () => void;
  disableClose: boolean;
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
  onClosePages,
  disableClose,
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
        <ContextMenu.Item onSelect={onClosePages} disabled={disableClose}>
          Close pages
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}
