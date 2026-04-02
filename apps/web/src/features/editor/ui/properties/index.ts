import { PropertiesSection } from './components/Section';
import { PropertiesGrid } from './components/Grid';
import { PropertiesStack } from './components/Stack';
import { PropertiesRow } from './components/Row';
import { PropertiesDivider } from './components/Divider';

export const Properties = {
  Section: PropertiesSection,
  Grid: PropertiesGrid,
  Stack: PropertiesStack,
  Row: PropertiesRow,
  Divider: PropertiesDivider,
} as const;
