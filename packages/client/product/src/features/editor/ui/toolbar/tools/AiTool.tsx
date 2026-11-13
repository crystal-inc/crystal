import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { Tooltip } from '@repo/ui-kit/overlays';
import { CrystalMark } from '@/shared/components/CrystalMark';

interface AiToolProps {
  active?: boolean;
  onClick?: () => void;
}

/** AI destination at the trailing edge of the unified toolbar. */
export function AiTool({ active = false, onClick }: AiToolProps) {
  return (
    <Tooltip label='Crystal'>
      <ToolIconButton
        active={active}
        showIndicator={false}
        activeClassName='text-foreground'
        onClick={onClick}
        aria-pressed={active}
        aria-expanded={active}
        aria-controls='editor-ai-prompt'
        icon={<CrystalMark solid={active} width={18} height={18} />}
        className='h-10 w-10 rounded-lg'
      />
    </Tooltip>
  );
}
