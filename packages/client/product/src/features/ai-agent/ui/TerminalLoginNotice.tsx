import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { cn } from '@repo/ui-kit/utils/cn';
import { TerminalFix } from './TerminalFix';

/**
 * The notice of an agent that signs in only in a terminal: `Run <cmd> in your terminal.` with the
 * command's chip, on the dashboard's surface. The one markup, wherever the row puts it.
 */
export function TerminalLoginNotice({
  command,
  className,
}: {
  readonly command: string;
  /** The spacing of the slot it sits in. */
  readonly className?: string;
}) {
  return (
    <div className={cn('command-chip-on-dashboard', className)}>
      <InlineNotice appearance='plain' severity='info'>
        <TerminalFix command={command} />
      </InlineNotice>
    </div>
  );
}
