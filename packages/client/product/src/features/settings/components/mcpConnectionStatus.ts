import { LoadingSpinner } from '@/shared/components/LoadingSpinner';
import { AlertCircle, Check, Minus } from '@repo/ui-kit/icons';

export const MCP_CONNECTION_STATUS = {
  installed: { label: 'Installed', icon: Check },
  setupNeeded: { label: 'Setup needed', icon: AlertCircle },
  disabled: { label: 'Disabled', icon: Minus },
  adding: { label: 'Adding…', icon: LoadingSpinner },
  connecting: { label: 'Connecting…', icon: LoadingSpinner },
  disconnecting: { label: 'Disconnecting…', icon: LoadingSpinner },
};
