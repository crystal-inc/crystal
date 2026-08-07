import { Root } from './components/Root';
import { Trigger } from './components/Trigger';
import { Content } from './components/Content';
import { DetachItem } from './components/DetachItem';
import { ResetAllItem } from './components/ResetAllItem';
import { ResetSpecificSub } from './components/ResetSpecificSub';

export { useInstanceMenu, InstanceMenuProvider } from './context/InstanceMenuContext';

export const InstanceMenu = {
  Root,
  Trigger,
  Content,
  ResetAllItem,
  ResetSpecificSub,
  DetachItem,
} as const;
