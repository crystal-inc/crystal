import type { ComponentProps } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

type MenuItemPresentation = 'interactive' | 'disabled';

function menuItemClassName(
  presentation: MenuItemPresentation,
  className?: string,
) {
  return cn(
    'flex h-7 w-full items-center gap-2.5 rounded-[10px] px-2 text-left text-menu-item font-semibold transition-[color,background-color] [&>svg]:size-3.5 [&>svg]:shrink-0',
    presentation === 'interactive'
      ? 'text-app-menu hover:bg-app-control-hover hover:text-foreground active:bg-app-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 aria-[current=page]:bg-app-menu-selected aria-[current=page]:text-foreground-subtle aria-[current=page]:hover:text-foreground aria-[pressed=true]:bg-app-menu-selected aria-[pressed=true]:text-foreground-subtle aria-[pressed=true]:hover:text-foreground'
      : 'cursor-default text-app-label-muted',
    className,
  );
}

interface MenuLinkProps extends Omit<ComponentProps<'a'>, 'href'> {
  href: NonNullable<ComponentProps<'a'>['href']>;
  current?: boolean;
}

export function MenuLink({
  current = false,
  className,
  'aria-current': ariaCurrent,
  ...props
}: MenuLinkProps) {
  return (
    <a
      {...props}
      aria-current={current ? 'page' : ariaCurrent}
      className={menuItemClassName('interactive', className)}
    />
  );
}

interface MenuButtonProps extends ComponentProps<'button'> {
  pressed?: boolean;
}

export function MenuButton({
  pressed,
  type = 'button',
  className,
  'aria-pressed': ariaPressed,
  ...props
}: MenuButtonProps) {
  return (
    <button
      {...props}
      type={type}
      aria-pressed={pressed ?? ariaPressed}
      className={menuItemClassName('interactive', className)}
    />
  );
}

export function MenuNestedButton({
  type = 'button',
  className,
  ...props
}: ComponentProps<'button'>) {
  return (
    <button
      {...props}
      type={type}
      className={menuItemClassName('interactive', cn('pl-7', className))}
    />
  );
}

type MenuDisabledProps = Pick<
  ComponentProps<'div'>,
  | 'children'
  | 'className'
  | 'id'
  | 'title'
  | 'aria-label'
  | 'aria-labelledby'
  | 'aria-describedby'
  | 'aria-description'
  | 'aria-details'
  | 'ref'
>;

export function MenuDisabled({
  children,
  className,
  id,
  title,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  'aria-description': ariaDescription,
  'aria-details': ariaDetails,
  ref,
}: MenuDisabledProps) {
  return (
    <div
      ref={ref}
      id={id}
      title={title}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      aria-description={ariaDescription}
      aria-details={ariaDetails}
      aria-disabled='true'
      className={menuItemClassName('disabled', className)}
    >
      {children}
    </div>
  );
}
