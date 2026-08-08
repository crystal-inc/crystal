import { Root } from './components/Root';
import { Trigger } from './components/Trigger';
import { Content } from './components/Content';
import { DetachItem } from './components/DetachItem';
import { ResetAllItem } from './components/ResetAllItem';
import { ResetSpecificSubmenu } from './components/ResetSpecificSubmenu';

export { useInstanceMenu, InstanceMenuProvider } from './context/InstanceMenuContext';

export const InstanceMenu = {
  Root,
  Trigger,
  Content,
  ResetAllItem,
  ResetSpecificSubmenu,
  DetachItem,
} as const;
