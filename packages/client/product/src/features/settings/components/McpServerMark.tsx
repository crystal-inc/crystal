import type { ReactElement } from 'react';
import { Code, Computer } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { AiProviderLogo } from '@/features/ai-agent/connectors/ui/AiProviderLogo';
import { AppMark } from '@/shared/components/AppMark';
import figma from '../assets/mcp-server-icons/figma.svg';
import github from '../assets/mcp-server-icons/github.svg';
import linear from '../assets/mcp-server-icons/linear.svg';
import notion from '../assets/mcp-server-icons/notion.svg';
import pencil from '../assets/mcp-server-icons/pencil.png';
import wonder from '../assets/mcp-server-icons/wonder.png';
import type { McpServerMarkId } from '../mcpServerMark';

function McpPlug() {
  return (
    <svg
      aria-hidden='true'
      width='16'
      height='16'
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth='1.6'
      strokeLinecap='round'
      strokeLinejoin='round'
    >
      <path d='M9 3v4M15 3v4M6 7h12v4a6 6 0 0 1-12 0V7zM12 17v4' />
    </svg>
  );
}

// Reuse the landing page's marks and ship the Wonder and pen.dev site icons with the app.
const marks = {
  computer: <Computer size={16} aria-hidden />,
  figma,
  github,
  linear,
  node: <Code size={16} aria-hidden />,
  notion,
  openai: <AiProviderLogo provider='codex' className='size-4' />,
  pencil,
  plug: <McpPlug />,
  wonder,
} satisfies Record<McpServerMarkId, string | ReactElement>;

export function McpServerMark({ id }: { id: McpServerMarkId }) {
  const mark = marks[id];
  return (
    <AppMark>
      {typeof mark === 'string' ? (
        <img
          src={mark}
          alt=''
          className={cn(
            'size-4 object-contain',
            id === 'github' && 'dark:invert',
          )}
        />
      ) : (
        mark
      )}
    </AppMark>
  );
}
