import { useState, useRef, useEffect, useCallback } from 'react';
import { FONT_LIST, FONT_CATEGORIES, type FontCategory } from '@/features/editor/core/fonts/fontList';
import { loadGoogleFont, loadGoogleFontPreview } from '@/features/editor/core/fonts/loadFont';

interface FontPickerProps {
  value: string;
  onChange: (family: string) => void;
}

export function FontPicker({ value, onChange }: FontPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<FontCategory | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open && searchRef.current) {
      searchRef.current.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [open]);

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
        className="w-full h-7 rounded px-2 text-[11px] text-foreground-secondary text-left truncate cursor-pointer focus:outline-none"
        style={{ background: 'var(--panel-input-bg)' }}
      >
        {value}
      </button>

      {open && (
        <div className="absolute top-8 left-0 z-50 w-64 rounded-lg shadow-lg border border-border overflow-hidden" style={{ background: 'var(--panel-bg)' }}>
          <div className="p-2 border-b border-border">
            <input
              ref={searchRef}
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
                <div className="px-3 py-1.5 text-[10px] text-foreground-tertiary font-medium uppercase tracking-wider">
                  {group.label}
                </div>
                {group.fonts.map((font) => (
                  <FontOption
                    key={font.family}
                    family={font.family}
                    selected={font.family === value}
                    onClick={() => {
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

  const loadPreview = useCallback(() => {
    loadGoogleFontPreview(family);
  }, [family]);

  useEffect(() => {
    const el = ref.current;
    const root = listRef.current;
    if (!el || !root) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          loadPreview();
          observer.disconnect();
        }
      },
      { root, threshold: 0 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [loadPreview, listRef]);

  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      className={`w-full px-3 py-1.5 text-left text-[13px] cursor-pointer truncate transition-colors ${
        selected
          ? 'bg-primary/10 text-primary'
          : 'text-foreground-secondary hover:bg-foreground-secondary/5'
      }`}
      style={{ fontFamily: `'${family}', sans-serif` }}
    >
      {family}
    </button>
  );
}
