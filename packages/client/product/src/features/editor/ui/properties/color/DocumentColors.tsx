import { Tooltip } from '@repo/ui-kit/overlays';
import { rgbaToCss, rgbaToHex, type RGBA } from '@repo/paint';
import { useDocumentColors } from './useDocumentColors';

interface DocumentColorsProps {
  onSelect: (color: RGBA) => void;
}

export function DocumentColors({ onSelect }: DocumentColorsProps) {
  const colors = useDocumentColors();
  if (colors.length === 0) return null;

  return (
    <div className='flex flex-col gap-1.5'>
      <span className='text-caption font-medium text-foreground-muted'>
        Document colors
      </span>
      <div className='flex flex-wrap gap-1.5'>
        {colors.map((color) => (
          <Tooltip
            key={`${rgbaToHex(color)}:${color.a.toFixed(3)}`}
            text={rgbaToHex(color).toUpperCase()}
            size='compact'
          >
            <button
              type='button'
              aria-label={`Use ${rgbaToHex(color).toUpperCase()}`}
              className='size-5 cursor-pointer rounded-md ring-1 ring-inset ring-foreground/10 transition-shadow hover:ring-foreground/30'
              style={{ backgroundColor: rgbaToCss(color) }}
              onClick={() => onSelect(color)}
            />
          </Tooltip>
        ))}
      </div>
    </div>
  );
}
