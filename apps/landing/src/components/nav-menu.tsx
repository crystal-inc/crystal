'use client';

import type { JSX, MouseEvent } from 'react';
import { useCopy } from '../i18n/locale-context';
import { NavAnchor } from './nav-anchor';

type NavLink = { readonly label: string; readonly href: string };

const ID = 'nav-menu';

/** A followed link closes the menu: the page may stay (mail, the blog's own link). */
function closeAfterLink(event: MouseEvent<HTMLDivElement>) {
  if ((event.target as Element).closest('a'))
    event.currentTarget.hidePopover?.();
}

/**
 * The header's links on phones, behind one button. A native popover: a tap
 * outside or Escape closes it, and the browser reports it open or closed.
 */
export function NavMenu(): JSX.Element {
  const landingCopy = useCopy();
  const { product, menus, links } = landingCopy.navigation;
  // Product's pages are too many for a phone: its way into the docs stands
  // for them. A link in two menus (Docs) is listed once.
  const rows: readonly NavLink[] = [
    ...product.footer,
    ...menus.flatMap((menu): readonly NavLink[] => menu.links),
    ...links,
  ].filter(
    (link, index, all) =>
      // GitHub stays beside the button.
      link.href !== landingCopy.sourceHref &&
      all.findIndex((other) => other.href === link.href) === index,
  );

  return (
    <>
      <button
        aria-label={landingCopy.menuLabel}
        className='hero-secondary nav-menu-button'
        popoverTarget={ID}
        type='button'
      >
        <span />
        <span />
      </button>
      <div className='nav-menu' id={ID} onClick={closeAfterLink} popover='auto'>
        {rows.map((link) => (
          <NavAnchor href={link.href} key={link.label} label={link.label} />
        ))}
      </div>
    </>
  );
}
