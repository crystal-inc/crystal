import { createRef } from 'react';
import { cleanup, render } from '@testing-library/react';
import {
  FrameAltEmpty,
  HomeSimpleDoor,
  Message,
  NavArrowLeft,
  Palette,
  PlusCircle,
  SidebarCollapse,
  SidebarExpand,
  Text,
} from 'iconoir-react';
import { afterEach, describe, expect, it } from 'vitest';
import * as icons from '../../src/icons';

const REQUESTED_ICON_MAPPINGS = [
  ['Frame', icons.Frame, FrameAltEmpty],
  ['Type', icons.Type, Text],
  ['Comment', icons.Comment, Message],
  ['ChatAdd', icons.ChatAdd, PlusCircle],
  ['ColorsIcon', icons.ColorsIcon, Palette],
  ['ChevronLeft', icons.ChevronLeft, NavArrowLeft],
  ['PanelLeftClose', icons.PanelLeftClose, SidebarCollapse],
  ['PanelLeftOpen', icons.PanelLeftOpen, SidebarExpand],
  ['Home', icons.Home, HomeSimpleDoor],
] as const;

afterEach(() => cleanup());

describe('@repo/ui-kit/icons vendor adapter', () => {
  it('uses Iconoir dimensions and stroke defaults', () => {
    const { container } = render(<icons.Search size={18} />);
    const svg = container.querySelector('svg')!;

    expect(svg.getAttribute('width')).toBe('18');
    expect(svg.getAttribute('height')).toBe('18');
    expect(svg.getAttribute('stroke-width')).toBe('1.5');
  });

  it('forwards the SVG ref while applying explicit dimensions and properties', () => {
    const ref = createRef<SVGSVGElement>();
    const { container } = render(
      <icons.Search
        ref={ref}
        size={18}
        width={24}
        height={12}
        strokeWidth={2}
        className='search-icon'
        aria-label='Search documents'
      />,
    );
    const svg = container.querySelector('svg')!;

    expect(ref.current).toBe(svg);
    expect(svg.getAttribute('width')).toBe('24');
    expect(svg.getAttribute('height')).toBe('12');
    expect(svg.getAttribute('stroke-width')).toBe('2');
    expect(svg.getAttribute('class')).toBe('search-icon');
    expect(svg.getAttribute('aria-label')).toBe('Search documents');
  });

  it('keeps mapping transforms while merging caller styles', () => {
    const { container } = render(
      <icons.FlipVertical2 style={{ opacity: 0.5 }} />,
    );
    const svg = container.querySelector('svg')!;

    expect(svg.style.transform).toBe('rotate(90deg)');
    expect(svg.style.opacity).toBe('0.5');
  });

  it('draws the custom loading ring and shield outline', () => {
    const { container } = render(
      <>
        <icons.Loader2 aria-label='Loading' />
        <icons.Shield aria-label='Shield' />
      </>,
    );
    const loading = container.querySelector('svg[aria-label="Loading"]');
    const shield = container.querySelector('svg[aria-label="Shield"]');

    expect(loading?.querySelector('circle')).toBeInstanceOf(SVGElement);
    expect(loading?.querySelector('path')?.getAttribute('d')).toMatch(/a/i);
    expect(shield?.querySelector('path')?.getAttribute('d')).toMatch(/z$/i);
  });

  it('renders the mapped icons with the requested Iconoir glyphs', () => {
    const { container } = render(
      <>
        {REQUESTED_ICON_MAPPINGS.map(([name, AppIcon, IconoirIcon]) => (
          <span key={name}>
            <AppIcon />
            <IconoirIcon />
          </span>
        ))}
      </>,
    );
    expect(container.children).toHaveLength(REQUESTED_ICON_MAPPINGS.length);

    REQUESTED_ICON_MAPPINGS.forEach(([name], index) => {
      const pair = container.children[index]!.querySelectorAll('svg');
      expect(pair, name).toHaveLength(2);
      expect(pair[0]!.innerHTML, name).toBe(pair[1]!.innerHTML);
    });
  });
});
