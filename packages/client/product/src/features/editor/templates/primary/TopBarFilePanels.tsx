import { Code, Component, SelectPoint3d } from '@repo/ui-kit/icons';
import { TitlebarTextButton } from '@/shared/app-shell/controls/TitlebarTextButton';
import { useWorkSpace } from './WorkSpaceContext';

/** The open file's Code, Components and Tokens: each opens its panel right of the canvas, one at a time. */
export function TopBarFilePanels() {
  const {
    codeOpen,
    componentsOpen,
    tokensOpen,
    showCode,
    showComponents,
    showTokens,
  } = useWorkSpace();
  return (
    <div className='ml-1.5 flex shrink-0 items-center gap-1'>
      <TitlebarTextButton
        icon={Code}
        aria-pressed={codeOpen}
        onClick={showCode}
      >
        Code
      </TitlebarTextButton>
      <TitlebarTextButton
        icon={Component}
        aria-pressed={componentsOpen}
        onClick={showComponents}
      >
        Components
      </TitlebarTextButton>
      <TitlebarTextButton
        icon={SelectPoint3d}
        aria-pressed={tokensOpen}
        onClick={showTokens}
      >
        Tokens
      </TitlebarTextButton>
    </div>
  );
}
