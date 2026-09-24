import { PropertiesSection } from './components/Section';
import { PropertiesGrid } from './components/Grid';
import { PropertiesStack } from './components/Stack';
import { PropertiesRow } from './components/Row';
import { PropertiesField } from './components/Field';
import { PropertiesDivider } from './components/Divider';
import { PropertiesEmptyState } from './components/EmptyState';
import { PropertiesLabel } from './components/Label';

export const Properties = {
  Section: PropertiesSection,
  Grid: PropertiesGrid,
  Stack: PropertiesStack,
  Row: PropertiesRow,
  Field: PropertiesField,
  Divider: PropertiesDivider,
  EmptyState: PropertiesEmptyState,
  Label: PropertiesLabel,
} as const;
