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

const VENDOR_ICON_EXPORTS = [
  'AlertTriangle',
  'AlignCenter',
  'AlignCenterHorizontal',
  'AlignCenterVertical',
  'AlignEndHorizontal',
  'AlignEndVertical',
  'AlignHorizontalDistributeCenter',
  'AlignLeft',
  'AlignRight',
  'AlignStartHorizontal',
  'AlignStartVertical',
  'AlignVerticalDistributeCenter',
  'Anchor',
  'ArrowRight',
  'ArrowLeft',
  'ArrowUp',
  'Attachment',
  'Blend',
  'Bookshelf',
  'Braces',
  'ChatAdd',
  'Check',
  'ChevronDown',
  'ChevronLeft',
  'ChevronRight',
  'Circle',
  'CircleDashed',
  'Columns3',
  'ColorsIcon',
  'Comment',
  'Component',
  'Command',
  'Copy',
  'Cursor',
  'Diamond',
  'Download',
  'Eye',
  'EyeOff',
  'File',
  'FileUp',
  'Folder',
  'FlipHorizontal2',
  'FlipVertical2',
  'Frame',
  'Globe',
  'Grid3X3',
  'GripVertical',
  'Group',
  'Hand',
  'Home',
  'ImageIcon',
  'LayoutGrid',
  'Link',
  'List',
  'ListOrdered',
  'Loader2',
  'Maximize2',
  'MessageCircle',
  'Minimize2',
  'Minus',
  'MoreHorizontal',
  'Moon',
  'MousePointer2',
  'MoveHorizontal',
  'MoveVertical',
  'PanelLeft',
  'PanelLeftClose',
  'PanelLeftOpen',
  'PanelRightClose',
  'PanelRightOpen',
  'Pen',
  'PenTool',
  'Pencil',
  'Pentagon',
  'Pin',
  'Play',
  'Plus',
  'Puzzle',
  'Replace',
  'RotateCw',
  'Rows3',
  'Ruler',
  'Scissors',
  'Search',
  'SelectPoint3d',
  'Settings2',
  'Shield',
  'ShieldOff',
  'SlidersHorizontal',
  'Square',
  'SquareDashedBottom',
  'Star',
  'Store',
  'Strikethrough',
  'Sun',
  'Trash2',
  'Type',
  'Underline',
  'Upload',
  'X',
] as const;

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
  it.each(VENDOR_ICON_EXPORTS)('%s remains a renderable SVG export', (name) => {
    const Icon = icons[name];
    const { container } = render(<Icon aria-label={name} />);

    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('uses Iconoir dimensions and stroke defaults', () => {
    const { container } = render(<icons.Search size={18} />);
    const svg = container.querySelector('svg')!;

    expect(svg.getAttribute('width')).toBe('18');
    expect(svg.getAttribute('height')).toBe('18');
    expect(svg.getAttribute('stroke-width')).toBe('1.5');
  });

  it('lets explicit dimensions override size independently', () => {
    const { container } = render(
      <icons.Search
        size={18}
        width={24}
        height={12}
        strokeWidth={2}
        className='search-icon'
        aria-label='Search documents'
      />,
    );
    const svg = container.querySelector('svg')!;

    expect(svg.getAttribute('width')).toBe('24');
    expect(svg.getAttribute('height')).toBe('12');
    expect(svg.getAttribute('stroke-width')).toBe('2');
    expect(svg.getAttribute('class')).toBe('search-icon');
    expect(svg.getAttribute('aria-label')).toBe('Search documents');
  });

  it('forwards an SVG ref', () => {
    const ref = createRef<SVGSVGElement>();

    render(<icons.Search ref={ref} />);

    expect(ref.current?.tagName.toLowerCase()).toBe('svg');
  });

  it('keeps mapping transforms while merging caller styles', () => {
    const { container } = render(
      <icons.FlipVertical2 style={{ opacity: 0.5 }} />,
    );
    const svg = container.querySelector('svg')!;

    expect(svg.style.transform).toBe('rotate(90deg)');
    expect(svg.style.opacity).toBe('0.5');
  });

  it.each(REQUESTED_ICON_MAPPINGS)(
    '%s uses the requested Iconoir glyph',
    (_name, AppIcon, IconoirIcon) => {
      const { container } = render(
        <>
          <AppIcon />
          <IconoirIcon />
        </>,
      );
      const renderedSvgs = container.querySelectorAll('svg');
      const appSvg = renderedSvgs[0]!;
      const iconoirSvg = renderedSvgs[1]!;

      expect(appSvg.innerHTML).toBe(iconoirSvg.innerHTML);
    },
  );
});
