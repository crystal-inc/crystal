import { useId, useState, type ReactNode } from 'react';
import { MenuDisclosureProvider } from '../context/MenuDisclosureContext';

interface MenuDisclosureRootProps {
  children: ReactNode;
  defaultExpanded?: boolean;
}

export function MenuDisclosureRoot({
  children,
  defaultExpanded = false,
}: MenuDisclosureRootProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const contentId = useId();

  return (
    <MenuDisclosureProvider
      value={{
        state: { expanded },
        actions: {
          toggle: () => setExpanded((current) => !current),
        },
        meta: { contentId },
      }}
    >
      {children}
    </MenuDisclosureProvider>
  );
}
