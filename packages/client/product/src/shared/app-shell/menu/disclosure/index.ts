import { MenuDisclosureContent } from './components/Content';
import { MenuDisclosureIndicator } from './components/Indicator';
import { MenuDisclosureRoot } from './components/Root';
import { MenuDisclosureTrigger } from './components/Trigger';

export const MenuDisclosure = {
  Root: MenuDisclosureRoot,
  Trigger: MenuDisclosureTrigger,
  Indicator: MenuDisclosureIndicator,
  Content: MenuDisclosureContent,
} as const;
