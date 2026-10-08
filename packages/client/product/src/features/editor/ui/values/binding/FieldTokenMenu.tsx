import type { ReactNode } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import { ContextMenu } from '@repo/ui-kit/overlays';

export interface FieldTokenMenuProps {
  readonly children: ReactNode;
  readonly className?: string;
  /** Null when the field may not be bound (X, Y, node name while unbound). */
  readonly onBind: (() => void) | null;
  /** Null when the field has no single value to make a Token from. */
  readonly onCreate: (() => void) | null;
  /** Null when there is no single value to copy (mixed). */
  readonly copyText: string | null;
}

async function copyValue(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notify('Value copied');
  } catch {
    notify('Could not copy the value', { severity: 'error' });
  }
}

/** A field's right-click menu (spec §5.1). */
export function FieldTokenMenu({
  children,
  className,
  onBind,
  onCreate,
  copyText,
}: FieldTokenMenuProps) {
  return (
    <ContextMenu>
      <ContextMenu.Trigger className={className}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Content>
        <ContextMenu.Item
          disabled={onBind === null}
          onSelect={() => onBind?.()}
        >
          Bind token…
        </ContextMenu.Item>
        <ContextMenu.Item
          disabled={onCreate === null}
          onSelect={() => onCreate?.()}
        >
          Create token from value
        </ContextMenu.Item>
        <ContextMenu.Separator />
        <ContextMenu.Item
          disabled={copyText === null}
          onSelect={() => {
            if (copyText !== null) void copyValue(copyText);
          }}
        >
          Copy value
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}
