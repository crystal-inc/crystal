import { createContext, use, type ReactNode } from 'react';

interface MenuDisclosureContextValue {
  state: {
    expanded: boolean;
  };
  actions: {
    toggle(): void;
  };
  meta: {
    contentId: string;
  };
}

const MenuDisclosureContext = createContext<MenuDisclosureContextValue | null>(
  null,
);

export function useMenuDisclosure() {
  const context = use(MenuDisclosureContext);

  if (context === null) {
    throw new Error(
      'AppShell.Menu.Disclosure components must be used inside Disclosure.Root',
    );
  }

  return context;
}

export function MenuDisclosureProvider({
  children,
  value,
}: {
  children: ReactNode;
  value: MenuDisclosureContextValue;
}) {
  return (
    <MenuDisclosureContext value={value}>{children}</MenuDisclosureContext>
  );
}
