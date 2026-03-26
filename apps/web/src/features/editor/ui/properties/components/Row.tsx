import { Row } from '@repo/ui-kit/layout/Row';
import type { ReactNode } from 'react';

interface PropertiesRowProps {
  label: string;
  children: ReactNode;
}

export function PropertiesRow({ label, children }: PropertiesRowProps) {
  return <Row label={label}>{children}</Row>;
}
