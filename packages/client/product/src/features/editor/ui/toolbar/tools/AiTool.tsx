import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { GlazeMark } from '@/features/editor/ui/ai/GlazeMark';

interface AiToolProps {
  active?: boolean;
  onClick?: () => void;
}

/** AI destination at the trailing edge of the unified toolbar. */
export function AiTool({ active = false, onClick }: AiToolProps) {
  return (
    <ToolIconButton
      active={active}
      showIndicator={false}
      activeClassName='text-foreground'
      onClick={onClick}
      title='Glaze'
      aria-label='Glaze'
      aria-pressed={active}
      aria-expanded={active}
      aria-controls='editor-ai-prompt'
      icon={<GlazeMark solid={active} width={18} height={18} />}
      className='h-10 w-10 rounded-lg text-foreground'
    />
  );
}
