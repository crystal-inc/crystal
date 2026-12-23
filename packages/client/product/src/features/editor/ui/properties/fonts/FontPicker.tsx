import { SelectTrigger } from '@repo/ui-kit/inputs/Select';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { useState } from 'react';
import {
  FONT_LIST,
  FONT_CATEGORIES,
  type FontCategory,
} from '@/features/editor/core/fonts/fontList';
import { getSharedFontLoader } from '@/features/editor/core/fonts/bootstrapWebFonts';
import { HOVER_INTENT_MS, useHoverIntent } from '@repo/shared/react';
import {
  FIELD_MENU_ROW_CLASS_NAME,
  FieldMenu,
  fieldMenuSize,
  MENU_LABEL_CLASS_NAME,
  MENU_LAYER_CLASS_NAME,
  MENU_NOTE_CLASS_NAME,
  MenuRow,
  MenuSearch,
  menuSide,
  OverlayPortal,
  useOverlay,
} from '@repo/ui-kit/overlays';
import { Check } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { fontFamilyWithFallback } from '@repo/renderer';

/** As wide as the field, whatever the longest name. */
const sizeFontMenu = fieldMenuSize();

interface FontPickerProps {
  value: string;
  onChange: (family: string) => void;
  /** Multi-selection: render the button with a `Mixed` placeholder when the
   *  selected nodes don't share a font family. The dropdown still opens
   *  normally, picking a font commits to every selected node. */
  mixed?: boolean;
}

/**
 * The font family chooser: a trigger shaped like every other panel select,
 * opening a menu with a search field, category filters and the
 * families grouped by category, each previewed in its own face. Enter picks
 * the first match, so "search, Enter" is the keyboard route.
 */
export function FontPicker({ value, onChange, mixed }: FontPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<FontCategory | null>(
    null,
  );
  const [triggerEl, setTriggerEl] = useState<HTMLButtonElement | null>(null);
  const [menuEl, setMenuEl] = useState<HTMLDivElement | null>(null);

  const close = () => {
    // The search goes with the menu, so what had its focus takes it back.
    if (menuEl?.contains(document.activeElement)) triggerEl?.focus();
    setOpen(false);
    setSearch('');
  };

  const { nodeId, setFloating, floatingStyles, context, getFloatingProps } =
    useOverlay({
      open,
      onOpenChange: (o) => {
        if (!o) close();
      },
      anchor: triggerEl,
      placement: 'bottom-start',
      role: 'listbox',
      attached: true,
      applySize: sizeFontMenu,
    });

  const filtered = FONT_LIST.filter((f) => {
    const matchesSearch =
      !search || f.family.toLowerCase().includes(search.toLowerCase());
    const matchesCategory = !activeCategory || f.category === activeCategory;
    return matchesSearch && matchesCategory;
  });

  const grouped = FONT_CATEGORIES.map((cat) => ({
    ...cat,
    fonts: filtered.filter((f) => f.category === cat.value),
  })).filter((g) => g.fonts.length > 0);

  // Canvas-side registration is the consumer's job: TextInputs has the
  // current (weight, italic) tuple in scope and fires `ensureFontLoaded` from
  // its onChange, so the picker only commits the family.
  const pick = (family: string) => {
    onChange(family);
    close();
  };

  return (
    <div className='relative'>
      <SelectTrigger
        ref={setTriggerEl}
        appearance='surface'
        aria-label='Font family'
        label={mixed ? 'Mixed' : value.replace(/ \[web [0-9a-f]{8}\]$/, '')}
        value={mixed ? 'Mixed' : value}
        open={open}
        menuSide={menuSide(context.placement)}
        disabled={false}
        fadeText
        chevronSize={10}
        onClick={() => (open ? close() : setOpen(true))}
        className={cn('w-full', mixed && 'text-foreground-muted')}
      />

      {open && (
        <OverlayPortal nodeId={nodeId}>
          <div
            ref={(element) => {
              setFloating(element);
              setMenuEl(element);
            }}
            {...getFloatingProps()}
            className={MENU_LAYER_CLASS_NAME}
            style={floatingStyles}
          >
            <FieldMenu
              placement={context.placement}
              className='overflow-hidden'
            >
              <MenuSearch
                autoFocus
                aria-label='Search fonts'
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  const first = grouped[0]?.fonts[0];
                  if (e.key === 'Enter' && first) {
                    e.preventDefault();
                    pick(first.family);
                  }
                }}
              />

              <div
                role='group'
                aria-label='Font category'
                className='flex shrink-0 flex-wrap gap-0.5 pt-1'
              >
                <CategoryChip
                  label='All'
                  active={activeCategory === null}
                  onClick={() => setActiveCategory(null)}
                />
                {FONT_CATEGORIES.map((cat) => (
                  <CategoryChip
                    key={cat.value}
                    label={cat.label}
                    active={activeCategory === cat.value}
                    onClick={() =>
                      setActiveCategory(
                        activeCategory === cat.value ? null : cat.value,
                      )
                    }
                  />
                ))}
              </div>

              <div className='flex max-h-72 min-h-0 flex-col gap-px overflow-y-auto'>
                {grouped.map((group) => (
                  <div
                    key={group.value}
                    role='group'
                    aria-label={group.label}
                    className='flex flex-col gap-px'
                  >
                    <div
                      aria-hidden='true'
                      className={cn(MENU_LABEL_CLASS_NAME, 'px-1')}
                    >
                      {group.label}
                    </div>
                    {group.fonts.map((font) => (
                      <FontOption
                        key={font.family}
                        family={font.family}
                        selected={!mixed && font.family === value}
                        onClick={() => pick(font.family)}
                      />
                    ))}
                  </div>
                ))}
                {grouped.length === 0 && (
                  <div className={cn(MENU_NOTE_CLASS_NAME, 'py-4 text-center')}>
                    No fonts found
                  </div>
                )}
              </div>
            </FieldMenu>
          </div>
        </OverlayPortal>
      )}
    </div>
  );
}

function CategoryChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type='button'
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'h-6 shrink-0 cursor-pointer rounded-[6px] px-2 text-label transition-colors',
        active
          ? 'bg-[var(--editor-list-control)] text-foreground'
          : 'text-app-label-muted hover:bg-[var(--editor-list-hover)] hover:text-foreground',
      )}
    >
      {label}
    </button>
  );
}

function FontOption({
  family,
  selected,
  onClick,
}: {
  family: string;
  selected: boolean;
  onClick: () => void;
}) {
  // Hover-preload: settle on a row → fetch + register the font binary so
  // click → canvas render is instant. One call covers BOTH canvas
  // (harfbuzzjs) and DOM (`document.fonts`) because `registerFont` inside the
  // loader handles both registries. `useHoverIntent` handles the intent
  // delay, cancellation, the focus mirror for keyboard nav, and unmount
  // cleanup. Manifest-unknown families resolve as a no-op; the `.catch`
  // swallows fetch errors so a CDN 404 doesn't surface as an unhandled
  // rejection (the loader marks the slot 'failed' so hovers don't retry).
  const hoverBindings = useHoverIntent(() => {
    getSharedFontLoader()
      .ensureFontLoaded(family, 400, false)
      .catch(() => {});
  }, HOVER_INTENT_MS);

  return (
    <MenuRow
      role='option'
      aria-selected={selected}
      className={FIELD_MENU_ROW_CLASS_NAME}
      onClick={onClick}
      {...hoverBindings}
      trailing={selected ? <Check size={12} strokeWidth={1.75} /> : undefined}
    >
      <OverflowFadeText style={{ fontFamily: fontFamilyWithFallback(family) }}>
        {family}
      </OverflowFadeText>
    </MenuRow>
  );
}
