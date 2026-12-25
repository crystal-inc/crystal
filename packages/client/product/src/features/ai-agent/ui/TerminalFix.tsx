import { TERMINAL_FIX_COPY } from '@/features/ai-agent/domain/aiNotices';
import { CommandChip } from './CommandChip';

/**
 * `Run <cmd> in your terminal.` with the command in its chip: the one fix of an agent that signs
 * in only in a terminal, wherever it shows. The surface around it maps the chip's colours.
 */
export function TerminalFix({ command }: { readonly command: string }) {
  return (
    <>
      {TERMINAL_FIX_COPY.before}
      <CommandChip command={command} />
      {TERMINAL_FIX_COPY.after}
    </>
  );
}
