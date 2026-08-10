import { ContextMenu } from '@repo/ui-kit/overlays';
import { Content } from './components/Content';
import { DetachItem } from './components/DetachItem';
import { ResetAllItem } from './components/ResetAllItem';
import { ResetSpecificSubmenu } from './components/ResetSpecificSubmenu';
import { Root } from './components/Root';
import { Trigger } from './components/Trigger';

/** The complete three-dot menu for one or more selected instances. */
export function InstanceOptionsMenu({ instanceIds }: { instanceIds: readonly string[] }) {
  return (
    <Root instanceIds={instanceIds}>
      <Trigger />
      <Content>
        <ResetAllItem />
        <ResetSpecificSubmenu />
        <ContextMenu.Separator />
        <DetachItem />
      </Content>
    </Root>
  );
}
