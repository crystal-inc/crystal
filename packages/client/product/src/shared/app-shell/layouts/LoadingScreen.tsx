import { LoadingIndicator } from '@/shared/components/LoadingTrack';
import { StatusScreenFrame } from './StatusScreenFrame';

/**
 * A whole screen that is still on its way — the app opening, a library being read: the window's
 * own surface with the loading bar opening a file shows, never a bare line of text.
 */
export function LoadingScreen({
  label,
  onBack,
}: {
  /** What is loading, for assistive technology. */
  readonly label: string;
  readonly onBack?: () => void;
}) {
  return (
    <StatusScreenFrame onBack={onBack}>
      <LoadingIndicator label={label} />
    </StatusScreenFrame>
  );
}
