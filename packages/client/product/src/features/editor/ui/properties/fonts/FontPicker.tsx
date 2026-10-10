import { useState } from 'react';
import {
  FONT_LIST,
  FONT_CATEGORIES,
  type FontCategory,
} from '@/features/editor/core/fonts/fontList';
import { getSharedFontLoader } from '@/features/editor/core/fonts/bootstrapWebFonts';
import { useHoverIntent } from '@repo/shared/react';
import { FloatingPortal, useOverlay } from '@repo/ui-kit/overlays';
import { fontFamilyWithFallback } from '@repo/renderer';

const HOVER_INTENT_MS = 120;

interface FontPickerProps {
  value: string;
  onChange: (family: string) => void;
  /** Multi-selection: render the button with a `Mixed` placeholder when the
   *  selected nodes don't share a font family. The dropdown still opens
   *  normally — picking a font commits to every selected node. */
  mixed?: boolean;
}

export function FontPicker({ value, onChange, mixed }: FontPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<FontCategory | null>(
    null,
  );
  const [triggerEl, setTriggerEl] = useState<HTMLButtonElement | null>(null);

  const { setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open,
    onOpenChange: (o) => {
      if (!o) setOpen(false);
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

  return (
    <div className='relative'>
      <button
        ref={setTriggerEl}
        type='button'
        aria-label='Font family'
        value={mixed ? 'Mixed' : value}
        onClick={() => setOpen(!open)}
        className={`w-full h-7 rounded px-2 text-label text-left truncate cursor-pointer focus:outline-none ${mixed ? 'text-foreground-muted' : 'text-foreground-secondary'}`}
        style={{ background: 'var(--panel-input-bg)' }}
      >
        {mixed ? 'Mixed' : value.replace(/ \[web [0-9a-f]{8}\]$/, '')}
      </button>

      {open && (
        <FloatingPortal>
          <div
            ref={setFloating}
            {...getFloatingProps()}
            className='z-50 w-64 rounded-lg shadow-lg border border-border overflow-hidden'
            style={{ ...floatingStyles, background: 'var(--panel-bg)' }}
          >
            <div className='p-2 border-b border-border'>
              <input
                autoFocus
                type='text'
                placeholder='Search fonts...'
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className='w-full h-7 rounded px-2 text-label text-foreground-secondary bg-transparent border border-border focus:outline-none focus:border-foreground'
              />
            </div>

            <div className='flex gap-1 px-2 py-1.5 border-b border-border overflow-x-auto'>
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

            <div className='max-h-72 overflow-y-auto'>
              {grouped.map((group) => (
                <div key={group.value}>
                  <div className='px-3 py-1.5 text-caption text-foreground-tertiary font-medium'>
                    {group.label}
                  </div>
                  {group.fonts.map((font) => (
                    <FontOption
                      key={font.family}
                      family={font.family}
                      selected={font.family === value}
                      onClick={() => {
                        // Canvas-side registration is the consumer's job —
                        // TextInputs has the current (weight, italic) tuple
                        // in scope and fires `ensureFontLoaded` from its
                        // onChange. Both registries (harfbuzzjs + document.fonts)
                        // are populated in one go by `registerFont` inside
                        // the loader, so picker only needs to commit the
                        // family change here.
                        onChange(font.family);
                        setOpen(false);
                        setSearch('');
                      }}
                    />
                  ))}
                </div>
              ))}
              {grouped.length === 0 && (
                <div className='px-3 py-4 text-label text-foreground-tertiary text-center'>
                  No fonts found
                </div>
              )}
            </div>
          </div>
        </FloatingPortal>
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
      onClick={onClick}
      className={`shrink-0 px-2 py-0.5 rounded-full text-caption cursor-pointer transition-colors ${
        active
          ? 'bg-primary text-white'
          : 'bg-transparent text-foreground-tertiary hover:text-foreground-secondary'
      }`}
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
  // click → canvas render is instant (matches the live-preview UX mature
  // design tools converge on). One call covers BOTH canvas (harfbuzzjs)
  // and DOM (`document.fonts`) because
  // `registerFont` inside the loader handles both registries. `useHoverIntent`
  // handles the 120ms intent delay, pointerleave/blur cancellation, focus
  // mirror for keyboard nav, and unmount cleanup so a sweep through the
  // picker doesn't fetch every hovered row. Manifest-unknown families
  // resolve as a no-op; the explicit `.catch` swallows fetch errors so a
  // CDN 404 doesn't surface as an unhandled rejection.
  const hoverBindings = useHoverIntent(() => {
    getSharedFontLoader()
      .ensureFontLoaded(family, 400, false)
      .catch(() => {
        // Loader marks the slot 'failed' so future hovers don't retry; no
        // need to log per-hover (one console.warn would spam during sweep).
      });
  }, HOVER_INTENT_MS);

  return (
    <button
      type='button'
      onClick={onClick}
      {...hoverBindings}
      className={`w-full px-3 py-1.5 text-left text-title cursor-pointer truncate transition-colors ${
        selected
          ? 'bg-primary/10 text-primary'
          : 'text-foreground-secondary hover:bg-foreground-secondary/5'
      }`}
      style={{ fontFamily: fontFamilyWithFallback(family) }}
    >
      {family}
    </button>
  );
}
