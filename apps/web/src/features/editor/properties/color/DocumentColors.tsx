import { rgbaToCss, rgbaToHex } from '@repo/engine';
import type { RGBA } from '@repo/engine';
import { useDocumentColors } from './useDocumentColors';

interface DocumentColorsProps {
  onSelect: (color: RGBA) => void;
}

export function DocumentColors({ onSelect }: DocumentColorsProps) {
  const colors = useDocumentColors();
  if (colors.length === 0) return null;

  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10px] text-foreground-muted uppercase">Document colors</span>
      <div className="flex flex-wrap gap-1">
        {colors.map((color) => (
          <button
            key={`${rgbaToHex(color)}:${color.a.toFixed(3)}`} type="button"
            className="w-5 h-5 rounded-sm border border-border hover:border-foreground-muted"
            style={{ backgroundColor: rgbaToCss(color) }}
            onClick={() => onSelect(color)}
          />
        ))}
      </div>
    </div>
  );
}
