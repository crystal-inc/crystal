import { useState } from 'react';
import type { DesignTool } from '@repo/api-contracts';
import { useDesignConnection } from './useDesignConnection';

/**
 * How an import menu's row reaches a design tool: pressing it opens the tool's sign-in at once,
 * and the window to pick what to import once an account is connected, or when that failed.
 */
export function useDesignToolWindow(tool: DesignTool) {
  const [open, setOpen] = useState(false);
  const connection = useDesignConnection(tool);
  const show = () => setOpen(true);
  return {
    connection,
    open,
    close: () => setOpen(false),
    press: () => {
      if (connection.state === 'disconnected') connection.connect(show);
      else show();
    },
  };
}
