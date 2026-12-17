import { ContextMenu } from '@repo/ui-kit/overlays';
import { ArrowLeft, X } from '@repo/ui-kit/icons';

/**
 * What a connection dropped on empty canvas can still be: an interaction with
 * no screen to go to. Opened where it was dropped; choosing nothing (Cancel,
 * Escape, a click elsewhere) adds nothing.
 */
export function ConnectDropMenu({
  x,
  y,
  onChoose,
  onCancel,
}: {
  /** Client px. */
  x: number;
  y: number;
  onChoose(action: 'back' | 'close-overlay'): void;
  onCancel(): void;
}) {
  return (
    <ContextMenu appearance='inverted' onDismiss={onCancel}>
      <ContextMenu.OpenAt x={x} y={y} />
      <ContextMenu.Content>
        <ContextMenu.Item
          icon={<ArrowLeft />}
          onSelect={() => onChoose('back')}
        >
          Back
        </ContextMenu.Item>
        <ContextMenu.Item
          icon={<X />}
          onSelect={() => onChoose('close-overlay')}
        >
          Close overlay
        </ContextMenu.Item>
        <ContextMenu.Separator />
        <ContextMenu.Item shortcut='Esc' onSelect={onCancel}>
          Cancel
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}
