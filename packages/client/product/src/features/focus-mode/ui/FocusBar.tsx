import type { ReactNode } from 'react';
import { Select } from '@repo/ui-kit/inputs/Select';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { AlertTriangle, X } from '@repo/ui-kit/icons';
import { FOCUS_DEVICES, isFocusDeviceId } from '../core/focusDevices';
import { isFocusGlobalKey } from '../core/hooks/useFocusKeyboardGuard';
import { useFocusOverlayContext } from './FocusOverlayContext';

const DEVICE_OPTIONS = FOCUS_DEVICES.map((device) => ({
  value: device.id,
  label: device.label,
}));

/**
 * The bar's controls handle their own keys (Enter, Space, arrows, Escape in a
 * menu …) on the way down; nothing they receive bubbles on to the editor's
 * window shortcuts. React's stopPropagation also stops the native event at the
 * root, and portaled menus bubble through here in the React tree.
 */
function Root({ children }: { children: ReactNode }) {
  return (
    <div
      role='toolbar'
      aria-label='Focus'
      onKeyDown={(event) => {
        if (!isFocusGlobalKey(event)) event.stopPropagation();
      }}
      className='flex h-8 items-center gap-1 rounded-xl bg-app-surface px-1.5 text-label text-foreground shadow-tight'
    >
      {children}
    </div>
  );
}

function Title() {
  const { state } = useFocusOverlayContext();
  return (
    <span className='max-w-56 truncate px-1.5 font-medium'>
      Focus · {state.name}
    </span>
  );
}

function DevicePicker() {
  const { state, actions } = useFocusOverlayContext();
  return (
    <Select
      aria-label='Device'
      value={state.device}
      onChange={(value) => {
        if (isFocusDeviceId(value)) actions.setDevice(value);
      }}
      options={DEVICE_OPTIONS}
      menuMinWidth={180}
      className='!h-6 w-40'
    />
  );
}

/** What the export approximated, and the twin's failure when it could not build. */
function Approximations() {
  const { state, actions } = useFocusOverlayContext();
  const { warnings, status, failure } = state.report;
  return (
    <>
      {status === 'failed' && failure !== null ? (
        <span
          role='status'
          className='flex max-w-64 items-center gap-1 truncate px-1 text-foreground-muted'
        >
          <AlertTriangle size={14} aria-hidden='true' className='shrink-0' />
          <span className='truncate'>{failure}</span>
        </span>
      ) : null}
      {warnings.length > 0 ? (
        <ContextMenu appearance='toolbar'>
          <ContextMenu.ButtonTrigger
            label={`${warnings.length} approximation${warnings.length === 1 ? '' : 's'}`}
            className='flex h-6 items-center gap-1 rounded-lg px-1.5 text-foreground-muted transition-colors hover:bg-app-control aria-expanded:bg-app-control'
          >
            <AlertTriangle size={14} aria-hidden='true' />
            <span>{warnings.length}</span>
          </ContextMenu.ButtonTrigger>
          <ContextMenu.Content className='max-w-80'>
            {warnings.map((warning, index) => (
              <ContextMenu.Item
                key={`${warning.nodeId}:${warning.code}:${index}`}
                onSelect={() => actions.selectNode(warning.nodeId)}
              >
                {warning.detail}
              </ContextMenu.Item>
            ))}
          </ContextMenu.Content>
        </ContextMenu>
      ) : null}
    </>
  );
}

/** The exit no page script can block. */
function Close() {
  const { actions } = useFocusOverlayContext();
  return (
    <IconButton
      ariaLabel='Exit Focus'
      title='Exit Focus'
      icon={X}
      onClick={actions.exit}
    />
  );
}

export const FocusBar = { Root, Title, DevicePicker, Approximations, Close };
