'use client';

import {
  useCallback,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type JSX,
  type ReactNode,
} from 'react';
import { docHref, docSections } from '../content/docs/pages';
import { useCopy } from '../i18n/locale-context';
import { NavAnchor } from './nav-anchor';

function Chevron(): JSX.Element {
  return (
    <svg
      aria-hidden='true'
      className='nav-chevron'
      fill='none'
      focusable='false'
      viewBox='0 0 12 12'
    >
      <path
        d='M3 4.5 6 7.5l3-3'
        stroke='currentColor'
        strokeLinecap='round'
        strokeLinejoin='round'
        strokeWidth='1.25'
      />
    </svg>
  );
}

/**
 * How long a menu waits after the pointer leaves it before it closes: the
 * time a pointer takes to cross from the button, beside it, to a far column
 * of a panel much wider than the button. Coming back cancels it; reaching
 * another menu closes it at once.
 */
const HOVER_CLOSE_DELAY_MS = 300;

/**
 * The bar's menus: one open at a time, so a pointer reaching the next menu
 * hands over to it at once, while leaving one only closes it after
 * HOVER_CLOSE_DELAY_MS.
 */
function useMenuBar() {
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancel = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const open = useCallback(
    (menu: string) => {
      cancel();
      setOpenMenu(menu);
    },
    [cancel],
  );
  const close = useCallback(() => {
    cancel();
    setOpenMenu(null);
  }, [cancel]);
  const closeSoon = useCallback(
    (menu: string) => {
      cancel();
      timer.current = setTimeout(() => {
        timer.current = null;
        setOpenMenu((current) => (current === menu ? null : current));
      }, HOVER_CLOSE_DELAY_MS);
    },
    [cancel],
  );
  // The bar's teardown drops a close still waiting.
  const connect = useCallback(
    (bar: HTMLDivElement | null) => (bar ? cancel : undefined),
    [cancel],
  );

  return { openMenu, open, close, closeSoon, connect };
}

/**
 * One header menu: a hover opens it on a mouse, a click or Enter on any
 * pointer. Escape, a click outside or focus leaving it closes it at once; the
 * pointer leaving it closes it after a moment (useMenuBar).
 */
function NavDropdown({
  children,
  className,
  label,
  open,
  onOpen,
  onClose,
  onCloseSoon,
}: {
  /** The panel's content, given the menu's close. */
  children: (close: () => void) => ReactNode;
  className?: string;
  label: string;
  open: boolean;
  onOpen: (menu: string) => void;
  /** Closes it at once. */
  onClose: () => void;
  /** Closes it after the pointer has had time to come back. */
  onCloseSoon: (menu: string) => void;
}): JSX.Element {
  const id = useId();
  // The click that lands after a hover opened the menu keeps it open.
  const openedByHover = useRef(false);
  const close = onClose;

  const connect = useCallback(
    (root: HTMLDivElement | null) => {
      if (!root) return;
      const onPointerDown = (event: PointerEvent) => {
        if (!root.contains(event.target as Node) && root.dataset.open) close();
      };
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || !root.contains(document.activeElement))
          return;
        close();
        root.querySelector('button')?.focus();
      };
      document.addEventListener('pointerdown', onPointerDown);
      document.addEventListener('keydown', onKeyDown);
      return () => {
        document.removeEventListener('pointerdown', onPointerDown);
        document.removeEventListener('keydown', onKeyDown);
      };
    },
    [close],
  );

  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (open && !event.currentTarget.contains(event.relatedTarget)) close();
  };

  return (
    <div
      className='nav-dropdown'
      data-open={open || undefined}
      onBlur={onBlur}
      onPointerEnter={(event) => {
        if (event.pointerType !== 'mouse') return;
        openedByHover.current = !open;
        onOpen(label);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== 'mouse') return;
        openedByHover.current = false;
        onCloseSoon(label);
      }}
      ref={connect}
    >
      <button
        aria-controls={id}
        aria-expanded={open}
        className='nav-item'
        onClick={() => {
          if (openedByHover.current) openedByHover.current = false;
          else if (open) close();
          else onOpen(label);
        }}
        type='button'
      >
        {label}
        <Chevron />
      </button>
      <div
        className={['nav-dropdown-panel', className].filter(Boolean).join(' ')}
        hidden={!open}
        id={id}
      >
        {children(close)}
      </div>
    </div>
  );
}

function LinkList({
  close,
  links,
}: {
  close: () => void;
  links: readonly { label: string; href: string }[];
}): JSX.Element {
  return (
    <>
      {links.map((link) => (
        <NavAnchor
          className='nav-dropdown-link'
          href={link.href}
          key={link.href}
          label={link.label}
          onNavigate={close}
        />
      ))}
    </>
  );
}

/**
 * Product as the docs' map: a column per docs section, each page one link
 * into its docs page, then the way to all of them and the download.
 */
function ProductPanel({ close }: { close: () => void }): JSX.Element {
  const landingCopy = useCopy();
  return (
    <>
      <div className='nav-product-groups'>
        {docSections(landingCopy).map((section) => (
          <div className='nav-product-group' key={section.id}>
            <p className='nav-product-title'>{section.title}</p>
            <LinkList
              close={close}
              links={section.pages.map((page) => ({
                label: page.menuLabel ?? page.title,
                href: docHref(section, page),
              }))}
            />
          </div>
        ))}
      </div>
      <div className='nav-product-footer'>
        <LinkList close={close} links={landingCopy.navigation.product.footer} />
      </div>
    </>
  );
}

/** The header's centre: Product and Resources menus, Pricing, Contact us. */
export function NavLinks(): JSX.Element {
  const { product, menus, links } = useCopy().navigation;
  const { openMenu, open, close, closeSoon, connect } = useMenuBar();
  const menuProps = (label: string) => ({
    label,
    open: openMenu === label,
    onOpen: open,
    onClose: close,
    onCloseSoon: closeSoon,
  });

  return (
    <div className='nav-links' ref={connect}>
      <NavDropdown className='nav-product' {...menuProps(product.label)}>
        {(close) => <ProductPanel close={close} />}
      </NavDropdown>
      {menus.map((menu) => (
        <NavDropdown key={menu.label} {...menuProps(menu.label)}>
          {(close) => <LinkList close={close} links={menu.links} />}
        </NavDropdown>
      ))}
      {links.map((link) => (
        <NavAnchor
          className='nav-item'
          href={link.href}
          key={link.label}
          label={link.label}
        />
      ))}
    </div>
  );
}
