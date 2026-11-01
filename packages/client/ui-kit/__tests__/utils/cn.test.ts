import { describe, expect, it } from 'vitest';
import { cn } from '../../src/utils/cn';

describe('cn', () => {
  it('lets later utilities override conflicting earlier utilities', () => {
    expect(cn('flex h-8 px-2', 'grid h-10 px-3')).toBe('grid h-10 px-3');
  });
});

describe('Crystal theme classes', () => {
  it('keeps a text size and colour independently in either order', () => {
    expect(cn('text-label', 'text-foreground')).toBe(
      'text-label text-foreground',
    );
    expect(cn('text-foreground-muted', 'text-caption')).toBe(
      'text-foreground-muted text-caption',
    );
    expect(cn('hover:text-control', 'hover:text-danger')).toBe(
      'hover:text-control hover:text-danger',
    );
  });

  it('recognises the control height as a size utility', () => {
    expect(cn('h-control', 'h-8')).toBe('h-8');
    expect(cn('h-8', 'h-control')).toBe('h-control');
  });

  it('accepts the existing conditional, object and nested array inputs', () => {
    expect(
      cn('menu-content', { 'text-label': true, hidden: false }, [
        'text-foreground',
        [null, undefined, false],
      ]),
    ).toBe('menu-content text-label text-foreground');
  });
});
