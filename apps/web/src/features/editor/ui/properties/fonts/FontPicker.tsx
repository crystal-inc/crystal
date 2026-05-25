import { useState, useRef } from 'react';
import { FONT_LIST, FONT_CATEGORIES, type FontCategory } from '@/features/editor/core/fonts/fontList';
import { loadGoogleFont, loadGoogleFontPreview } from '@/features/editor/core/fonts/loadFont';
import { getSharedFontLoader } from '@/features/editor/core/fonts/bootstrapCanvasKitFonts';
import { useClickOutside, useMountEffect, useHoverIntent } from '@repo/shared/react';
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
  const [activeCategory, setActiveCategory] = useState<FontCategory | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useClickOutside(containerRef, () => setOpen(false), open);

  const filtered = FONT_LIST.filter((f) => {
    const matchesSearch = !search || f.family.toLowerCase().includes(search.toLowerCase());
    const matchesCategory = !activeCategory || f.category === activeCategory;
    return matchesSearch && matchesCategory;
  });

  const grouped = FONT_CATEGORIES
    .map((cat) => ({
      ...cat,
      fonts: filtered.filter((f) => f.category === cat.value),
    }))
    .filter((g) => g.fonts.length > 0);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className={`w-full h-7 rounded px-2 text-[11px] text-left truncate cursor-pointer focus:outline-none ${mixed ? 'text-foreground-muted' : 'text-foreground-secondary'}`}
        style={{ background: 'var(--panel-input-bg)' }}
      >
        {mixed ? 'Mixed' : value}
      </button>

      {open && (
        <div className="absolute top-8 left-0 z-50 w-64 rounded-lg shadow-lg border border-border overflow-hidden" style={{ background: 'var(--panel-bg)' }}>
          <div className="p-2 border-b border-border">
            <input
              autoFocus
              type="text"
              placeholder="Search fonts..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full h-7 rounded px-2 text-[11px] text-foreground-secondary bg-transparent border border-border focus:outline-none focus:border-primary"
            />
          </div>

          <div className="flex gap-1 px-2 py-1.5 border-b border-border overflow-x-auto">
            <CategoryChip
              label="All"
              active={activeCategory === null}
              onClick={() => setActiveCategory(null)}
            />
            {FONT_CATEGORIES.map((cat) => (
              <CategoryChip
                key={cat.value}
                label={cat.label}
                active={activeCategory === cat.value}
                onClick={() => setActiveCategory(activeCategory === cat.value ? null : cat.value)}
              />
            ))}
          </div>

          <div ref={listRef} className="max-h-72 overflow-y-auto">
            {grouped.map((group) => (
              <div key={group.value}>
                <div className="px-3 py-1.5 text-[10px] text-foreground-tertiary font-medium">
                  {group.label}
                </div>
                {group.fonts.map((font) => (
                  <FontOption
                    key={font.family}
                    family={font.family}
                    selected={font.family === value}
                    onClick={() => {
                      // DOM @font-face — keeps the picker preview rows in
                      // the right typeface. Canvas-side registration is
                      // the caller's responsibility (TextInputs has the
                      // current weight + italic in scope, so it fires
                      // ensureFontLoaded for the right tuple from its
                      // onChange handler — keyboard nav + fast clicks +
                      // programmatic clicks all flow through onChange).
                      loadGoogleFont(font.family, font.weights);
                      onChange(font.family);
                      setOpen(false);
                      setSearch('');
                    }}
                    listRef={listRef}
                  />
                ))}
              </div>
            ))}
            {grouped.length === 0 && (
              <div className="px-3 py-4 text-[11px] text-foreground-tertiary text-center">
                No fonts found
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function CategoryChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] cursor-pointer transition-colors ${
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
  listRef,
}: {
  family: string;
  selected: boolean;
  onClick: () => void;
  listRef: React.RefObject<HTMLDivElement | null>;
}) {
  const ref = useRef<HTMLButtonElement>(null);

  useMountEffect(() => {
    const el = ref.current;
    const root = listRef.current;
    if (!el || !root) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          loadGoogleFontPreview(family);
          observer.disconnect();
        }
      },
      { root, threshold: 0 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  });

  // Hover-preload: settle on a row → kick off the canvas-side binary fetch
  // so click→render is instant. `useHoverIntent` handles the 120ms delay,
  // pointerleave/blur cancellation, focus mirror for keyboard nav, and
  // unmount cleanup. Manifest-unknown families resolve as a no-op; the
  // explicit `.catch` swallows fetch errors so a Google Fonts 404 doesn't
  // surface as an unhandled rejection per hovered row.
  const hoverBindings = useHoverIntent(() => {
    getSharedFontLoader()
      .ensureFontLoaded(family, 400, false)
      .catch(() => {
        // Loader marks the slot 'failed' so future hovers don't retry; no
        // need to log per-hover (one console.warn would spam during sweep).
      });
    loadGoogleFontPreview(family);
  }, HOVER_INTENT_MS);

  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      {...hoverBindings}
      className={`w-full px-3 py-1.5 text-left text-[13px] cursor-pointer truncate transition-colors ${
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
