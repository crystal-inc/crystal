import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { useState } from 'react';
import {
  FONT_LIST,
  FONT_CATEGORIES,
  type FontCategory,
} from '@/features/editor/core/fonts/fontList';
import { getSharedFontLoader } from '@/features/editor/core/fonts/bootstrapWebFonts';
import { useHoverIntent } from '@repo/shared/react';
import { OverlayPortal, useOverlay } from '@repo/ui-kit/overlays';
import { Check, ChevronDown, Search } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { fontFamilyWithFallback } from '@repo/renderer';
import { PANEL_TOGGLE_ACTIVE_CLASS } from '../components/PanelToggleButton';

const HOVER_INTENT_MS = 120;

interface FontPickerProps {
  value: string;
  onChange: (family: string) => void;
  /** Multi-selection: render the button with a `Mixed` placeholder when the
   *  selected nodes don't share a font family. The dropdown still opens
   *  normally — picking a font commits to every selected node. */
  mixed?: boolean;
}

/**
 * The font family chooser: a trigger shaped like every other panel select,
 * opening a panel-surface menu with a search field, category filters and the
 * families grouped by category — each previewed in its own face. Enter picks
 * the first match, so "search, Enter" is the keyboard route.
 */
export function FontPicker({ value, onChange, mixed }: FontPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<FontCategory | null>(
    null,
  );
  const [triggerEl, setTriggerEl] = useState<HTMLButtonElement | null>(null);

  const close = () => {
    setOpen(false);
    setSearch('');
  };

  const { nodeId, setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open,
    onOpenChange: (o) => {
      if (!o) close();
    },
    anchor: triggerEl,
    placement: 'bottom-start',
    role: 'listbox',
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

  // Canvas-side registration is the consumer's job — TextInputs has the
  // current (weight, italic) tuple in scope and fires `ensureFontLoaded` from
  // its onChange, so the picker only commits the family.
  const pick = (family: string) => {
    onChange(family);
    close();
  };

  return (
    <div className='relative'>
      <button
        ref={setTriggerEl}
        type='button'
        aria-label='Font family'
        aria-haspopup='listbox'
        aria-expanded={open}
        value={mixed ? 'Mixed' : value}
        onClick={() => (open ? close() : setOpen(true))}
        className={cn(
          'relative flex h-control w-full cursor-pointer items-center rounded-md pl-2 pr-6 text-left text-control transition-colors focus:outline-none focus:ring-1 focus:ring-foreground',
          mixed ? 'text-foreground-muted' : 'text-foreground-secondary',
        )}
        style={{ background: 'var(--panel-input-bg)' }}
      >
        <OverflowFadeText>
          {mixed ? 'Mixed' : value.replace(/ \[web [0-9a-f]{8}\]$/, '')}
        </OverflowFadeText>
        <ChevronDown
          size={10}
          className='pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-foreground-muted'
        />
      </button>

      {open && (
        <OverlayPortal nodeId={nodeId}>
          <div
            ref={setFloating}
            {...getFloatingProps()}
            className='z-50 flex w-60 flex-col overflow-hidden rounded-md p-1'
            style={{
              ...floatingStyles,
              background: 'var(--panel-bg)',
              border: '0.5px solid var(--panel-border)',
              boxShadow: 'var(--panel-shadow)',
            }}
          >
            <label
              className='flex h-control shrink-0 items-center gap-1.5 rounded-md px-2 text-foreground-muted'
              style={{ background: 'var(--panel-input-bg)' }}
            >
              <Search size={12} className='shrink-0' />
              <input
                autoFocus
                type='text'
                aria-label='Search fonts'
                placeholder='Search fonts'
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  const first = grouped[0]?.fonts[0];
                  if (e.key === 'Enter' && first) {
                    e.preventDefault();
                    pick(first.family);
                  }
                }}
                className='min-w-0 flex-1 border-none bg-transparent text-control text-foreground outline-none placeholder:text-foreground-muted'
              />
            </label>

            <div
              role='group'
              aria-label='Font category'
              className='flex shrink-0 flex-wrap gap-0.5 px-0.5 pb-1 pt-1.5'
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

            <div className='-mx-1 max-h-72 overflow-y-auto border-t border-[var(--panel-border)] px-1 pt-1'>
              {grouped.map((group) => (
                <div key={group.value} role='group' aria-label={group.label}>
                  <div className='select-none px-2 pb-1 pt-2 text-caption font-semibold uppercase tracking-wide text-foreground-muted'>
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
                <div className='px-2 py-4 text-center text-control text-foreground-muted'>
                  No fonts found
                </div>
              )}
            </div>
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
        'h-6 shrink-0 cursor-pointer rounded-md px-2 text-caption transition-colors',
        active
          ? PANEL_TOGGLE_ACTIVE_CLASS
          : 'text-foreground-muted hover:bg-[var(--panel-input-bg)] hover:text-foreground',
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
    <button
      type='button'
      role='option'
      aria-selected={selected}
      onClick={onClick}
      {...hoverBindings}
      className={cn(
        'flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-[5px] pl-1.5 pr-2 text-left text-[13px] outline-none transition-colors',
        selected
          ? 'bg-[var(--panel-input-bg)] text-foreground'
          : 'text-foreground-secondary hover:bg-[var(--panel-input-bg)] hover:text-foreground focus-visible:bg-[var(--panel-input-bg)]',
      )}
    >
      <span className='flex w-3 shrink-0 items-center justify-center'>
        {selected && <Check size={12} />}
      </span>
      <OverflowFadeText style={{ fontFamily: fontFamilyWithFallback(family) }}>
        {family}
      </OverflowFadeText>
    </button>
  );
}
