import { useState, useEffect, type JSX } from 'react';

const HEX_6 = /^#[0-9a-fA-F]{6}$/;
const HEX_3 = /^#[0-9a-fA-F]{3}$/;

function expandHex3(hex: string): string {
  const [, r, g, b] = hex;
  return `#${r}${r}${g}${g}${b}${b}`;
}

interface HexInputProps {
  value: string;
  onChange: (value: string) => void;
  className?: string;
}

function normalize(raw: string): string | null {
  if (HEX_6.test(raw)) return raw;
  if (HEX_3.test(raw)) return expandHex3(raw);
  return null;
}

export function HexInput({
  value,
  onChange,
  className,
}: HexInputProps): JSX.Element {
  const [local, setLocal] = useState(value);
  useEffect(() => {
    setLocal(value);
  }, [value]);

  const handleChange = (raw: string) => {
    setLocal(raw);
    const hex = normalize(raw);
    if (hex) onChange(hex);
  };

  return (
    <input
      type='text'
      value={local}
      onChange={(e) => handleChange(e.target.value)}
      onBlur={() => {
        const hex = normalize(local);
        if (hex) {
          setLocal(hex);
          onChange(hex);
        } else setLocal(value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
      className={
        className ??
        'flex-1 min-w-0 text-[11px] font-mono text-foreground-secondary bg-transparent border-none focus:outline-none'
      }
    />
  );
}
