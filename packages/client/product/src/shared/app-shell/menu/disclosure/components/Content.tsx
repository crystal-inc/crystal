import type { ComponentProps } from 'react';
import { useMenuDisclosure } from '../context/MenuDisclosureContext';

export function MenuDisclosureContent({
  children,
  ...props
}: ComponentProps<'div'>) {
  const { state, meta } = useMenuDisclosure();

  if (!state.expanded) return null;

  return (
    <div {...props} id={meta.contentId}>
      {children}
    </div>
  );
}
