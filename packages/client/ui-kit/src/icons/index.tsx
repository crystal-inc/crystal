import type { JSX } from 'react';
import {
  HugeiconsIcon,
  type HugeiconsProps,
  type IconSvgElement,
} from '@hugeicons/react';
import {
  AlertTriangle as AlertTriangleData,
  AlignCenter as AlignCenterData,
  AlignHorizontalCenterIcon as AlignCenterHorizontalData,
  AlignVerticalCenterIcon as AlignCenterVerticalData,
  AlignEndHorizontalIcon as AlignEndHorizontalData,
  AlignEndVerticalIcon as AlignEndVerticalData,
  AlignHorizontalDistributeCenterIcon as AlignHorizontalDistributeCenterData,
  AlignLeft as AlignLeftData,
  AlignRight as AlignRightData,
  AlignStartHorizontalIcon as AlignStartHorizontalData,
  AlignStartVerticalIcon as AlignStartVerticalData,
  AlignVerticalDistributeCenterIcon as AlignVerticalDistributeCenterData,
  Anchor as AnchorData,
  ArrowRight as ArrowRightData,
  ArrowLeft as ArrowLeftData,
  ArrowUp as ArrowUpData,
  Attachment01Icon as AttachmentData,
  Blend as BlendData,
  Bookshelf01Icon as BookshelfData,
  Braces as BracesData,
  ChatAddIcon as ChatAddData,
  Check as CheckData,
  ChevronDown as ChevronDownData,
  ChevronRight as ChevronRightData,
  Circle as CircleData,
  CircleDashed as CircleDashedData,
  Columns3 as Columns3Data,
  ColorsIcon as ColorsIconData,
  Comment02Icon as CommentData,
  ComponentIcon as ComponentData,
  CommandIcon as CommandData,
  Copy as CopyData,
  Cursor02Icon as CursorData,
  Diamond as DiamondData,
  Download as DownloadData,
  Eye as EyeData,
  EyeOff as EyeOffData,
  File as FileData,
  FileUp as FileUpData,
  Folder03Icon as FolderData,
  FlipHorizontal2 as FlipHorizontal2Data,
  FlipVertical2 as FlipVertical2Data,
  FrameIcon as FrameData,
  Globe as GlobeData,
  Grid3X3Icon as Grid3X3Data,
  GripVertical as GripVerticalData,
  Group as GroupData,
  HandIcon as HandData,
  ImageIcon as ImageIconData,
  LayoutGrid as LayoutGridData,
  Link as LinkData,
  List as ListData,
  ListOrdered as ListOrderedData,
  Loading02Icon as Loader2Data,
  Maximize2 as Maximize2Data,
  MessageCircle as MessageCircleData,
  Minimize2 as Minimize2Data,
  Minus as MinusData,
  MoreHorizontalIcon as MoreHorizontalData,
  Moon as MoonData,
  MousePointer2 as MousePointer2Data,
  MoveHorizontal as MoveHorizontalData,
  MoveVertical as MoveVerticalData,
  PanelLeft as PanelLeftData,
  PanelRightClose as PanelRightCloseData,
  PanelRightOpen as PanelRightOpenData,
  Pen as PenData,
  PenTool as PenToolData,
  Pencil as PencilData,
  Pentagon as PentagonData,
  Play as PlayData,
  Plus as PlusData,
  Puzzle as PuzzleData,
  ReplaceIcon as ReplaceData,
  RotateCw as RotateCwData,
  Rows3 as Rows3Data,
  Ruler as RulerData,
  Scissors as ScissorsData,
  Search as SearchData,
  Settings2 as Settings2Data,
  ShieldOff as ShieldOffData,
  SlidersHorizontal as SlidersHorizontalData,
  Square as SquareData,
  SquareDashed as SquareDashedBottomData,
  Star as StarData,
  Store02Icon as StoreData,
  Strikethrough as StrikethroughData,
  Sun as SunData,
  Trash2 as Trash2Data,
  Type as TypeData,
  Underline as UnderlineData,
  Upload as UploadData,
  X as XData,
} from '@hugeicons/core-free-icons';

export type IconProps = Omit<HugeiconsProps, 'icon' | 'altIcon'>;

/** React 19: `ref` is a regular prop, so no `forwardRef` wrapper is needed. */
function createIcon(icon: IconSvgElement, displayName: string) {
  const Icon = ({ strokeWidth = 1.7, ...props }: IconProps) => (
    <HugeiconsIcon icon={icon} strokeWidth={strokeWidth} {...props} />
  );

  Icon.displayName = displayName;
  return Icon;
}

export type IconComponent = ReturnType<typeof createIcon>;

export const AlertTriangle = createIcon(AlertTriangleData, 'AlertTriangle');
export const AlignCenter = createIcon(AlignCenterData, 'AlignCenter');
export const AlignCenterHorizontal = createIcon(
  AlignCenterHorizontalData,
  'AlignCenterHorizontal',
);
export const AlignCenterVertical = createIcon(
  AlignCenterVerticalData,
  'AlignCenterVertical',
);
export const AlignEndHorizontal = createIcon(
  AlignEndHorizontalData,
  'AlignEndHorizontal',
);
export const AlignEndVertical = createIcon(
  AlignEndVerticalData,
  'AlignEndVertical',
);
export const AlignHorizontalDistributeCenter = createIcon(
  AlignHorizontalDistributeCenterData,
  'AlignHorizontalDistributeCenter',
);
export const AlignLeft = createIcon(AlignLeftData, 'AlignLeft');
export const AlignRight = createIcon(AlignRightData, 'AlignRight');
export const AlignStartHorizontal = createIcon(
  AlignStartHorizontalData,
  'AlignStartHorizontal',
);
export const AlignStartVertical = createIcon(
  AlignStartVerticalData,
  'AlignStartVertical',
);
export const AlignVerticalDistributeCenter = createIcon(
  AlignVerticalDistributeCenterData,
  'AlignVerticalDistributeCenter',
);
export const Anchor = createIcon(AnchorData, 'Anchor');
export const ArrowRight = createIcon(ArrowRightData, 'ArrowRight');
export const ArrowLeft = createIcon(ArrowLeftData, 'ArrowLeft');
export const ArrowUp = createIcon(ArrowUpData, 'ArrowUp');
export const Attachment = createIcon(AttachmentData, 'Attachment');
export const Blend = createIcon(BlendData, 'Blend');
export const Bookshelf = createIcon(BookshelfData, 'Bookshelf');
export const Braces = createIcon(BracesData, 'Braces');
export const ChatAdd = createIcon(ChatAddData, 'ChatAdd');
export const Check = createIcon(CheckData, 'Check');
export const ChevronDown = createIcon(ChevronDownData, 'ChevronDown');
export const ChevronRight = createIcon(ChevronRightData, 'ChevronRight');
export const Circle = createIcon(CircleData, 'Circle');
export const CircleDashed = createIcon(CircleDashedData, 'CircleDashed');
export const Columns3 = createIcon(Columns3Data, 'Columns3');
export const ColorsIcon = createIcon(ColorsIconData, 'ColorsIcon');
export const Comment = createIcon(CommentData, 'Comment');
export const Component = createIcon(ComponentData, 'Component');
export const Command = createIcon(CommandData, 'Command');
export const Copy = createIcon(CopyData, 'Copy');
export const Cursor = createIcon(CursorData, 'Cursor');
export const Diamond = createIcon(DiamondData, 'Diamond');
export const Download = createIcon(DownloadData, 'Download');
export const Eye = createIcon(EyeData, 'Eye');
export const EyeOff = createIcon(EyeOffData, 'EyeOff');
export const File = createIcon(FileData, 'File');
export const FileUp = createIcon(FileUpData, 'FileUp');
export const Folder = createIcon(FolderData, 'Folder');
export const FlipHorizontal2 = createIcon(
  FlipHorizontal2Data,
  'FlipHorizontal2',
);
export const FlipVertical2 = createIcon(FlipVertical2Data, 'FlipVertical2');
export const Frame = createIcon(FrameData, 'Frame');
export const Globe = createIcon(GlobeData, 'Globe');
export const Grid3X3 = createIcon(Grid3X3Data, 'Grid3X3');
export const GripVertical = createIcon(GripVerticalData, 'GripVertical');
export const Group = createIcon(GroupData, 'Group');
export const Hand = createIcon(HandData, 'Hand');
export const ImageIcon = createIcon(ImageIconData, 'ImageIcon');
export const LayoutGrid = createIcon(LayoutGridData, 'LayoutGrid');
export const Link = createIcon(LinkData, 'Link');
export const List = createIcon(ListData, 'List');
export const ListOrdered = createIcon(ListOrderedData, 'ListOrdered');
export const Loader2 = createIcon(Loader2Data, 'Loader2');
export const Maximize2 = createIcon(Maximize2Data, 'Maximize2');
export const MessageCircle = createIcon(MessageCircleData, 'MessageCircle');
export const Minimize2 = createIcon(Minimize2Data, 'Minimize2');
export const Minus = createIcon(MinusData, 'Minus');
export const MoreHorizontal = createIcon(MoreHorizontalData, 'MoreHorizontal');
export const Moon = createIcon(MoonData, 'Moon');
export const MousePointer2 = createIcon(MousePointer2Data, 'MousePointer2');
export const MoveHorizontal = createIcon(MoveHorizontalData, 'MoveHorizontal');
export const MoveVertical = createIcon(MoveVerticalData, 'MoveVertical');
export const PanelLeft = createIcon(PanelLeftData, 'PanelLeft');
export const PanelRightClose = createIcon(
  PanelRightCloseData,
  'PanelRightClose',
);
export const PanelRightOpen = createIcon(PanelRightOpenData, 'PanelRightOpen');
export const Pen = createIcon(PenData, 'Pen');
export const PenTool = createIcon(PenToolData, 'PenTool');
export const Pencil = createIcon(PencilData, 'Pencil');
export const Pentagon = createIcon(PentagonData, 'Pentagon');
export const Play = createIcon(PlayData, 'Play');
export const Plus = createIcon(PlusData, 'Plus');
export const Puzzle = createIcon(PuzzleData, 'Puzzle');
export const Replace = createIcon(ReplaceData, 'Replace');
export const RotateCw = createIcon(RotateCwData, 'RotateCw');
export const Rows3 = createIcon(Rows3Data, 'Rows3');
export const Ruler = createIcon(RulerData, 'Ruler');
export const Scissors = createIcon(ScissorsData, 'Scissors');
export const Search = createIcon(SearchData, 'Search');
export const Settings2 = createIcon(Settings2Data, 'Settings2');
export const ShieldOff = createIcon(ShieldOffData, 'ShieldOff');
export const SlidersHorizontal = createIcon(
  SlidersHorizontalData,
  'SlidersHorizontal',
);
export const Square = createIcon(SquareData, 'Square');
export const SquareDashedBottom = createIcon(
  SquareDashedBottomData,
  'SquareDashedBottom',
);
export const Star = createIcon(StarData, 'Star');
export const Store = createIcon(StoreData, 'Store');
export const Strikethrough = createIcon(StrikethroughData, 'Strikethrough');
export const Sun = createIcon(SunData, 'Sun');
export const Trash2 = createIcon(Trash2Data, 'Trash2');
export const Type = createIcon(TypeData, 'Type');
export const Underline = createIcon(UnderlineData, 'Underline');
export const Upload = createIcon(UploadData, 'Upload');
export const X = createIcon(XData, 'X');

// --- Corner Radius Icons ---

type Corner = 'tl' | 'tr' | 'bl' | 'br';

const CORNER_PATHS: Record<Corner, string> = {
  tl: 'M4 20V10a6 6 0 0 1 6-6h10',
  tr: 'M20 20V10a6 6 0 0 0-6-6H4',
  bl: 'M4 4v10a6 6 0 0 0 6 6h10',
  br: 'M20 4v10a6 6 0 0 1-6 6H4',
};

export function CornerRadiusIcon({ corner }: { corner: Corner }): JSX.Element {
  return (
    <svg
      width={10}
      height={10}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth={2.5}
      strokeLinecap='round'
    >
      <path d={CORNER_PATHS[corner]} />
    </svg>
  );
}

export function UniformRadiusIcon(): JSX.Element {
  return (
    <svg
      width={12}
      height={12}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth={2}
      strokeLinecap='round'
    >
      <path d='M5 20V8a4 4 0 0 1 4-4h12' />
    </svg>
  );
}

export function LinkCornersIcon(): JSX.Element {
  return (
    <svg
      width={12}
      height={12}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth={2}
      strokeLinecap='round'
      strokeLinejoin='round'
    >
      <rect x='3' y='3' width='18' height='18' rx='4' />
    </svg>
  );
}

export function UnlinkCornersIcon(): JSX.Element {
  return (
    <svg
      width={12}
      height={12}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth={2}
      strokeLinecap='round'
      strokeLinejoin='round'
    >
      <path d='M3 7V5a2 2 0 0 1 2-2h2' />
      <path d='M17 3h2a2 2 0 0 1 2 2v2' />
      <path d='M21 17v2a2 2 0 0 1-2 2h-2' />
      <path d='M7 21H5a2 2 0 0 1-2-2v-2' />
    </svg>
  );
}

export function SmoothingIcon(): JSX.Element {
  return (
    <svg
      width={12}
      height={12}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth={2}
      strokeLinecap='round'
    >
      <path d='M12 3c-5 0-9 4-9 9s4 9 9 9' />
      <path d='M12 3c5 0 9 4 9 9' />
    </svg>
  );
}

// --- Padding side icons (square outline + one bold side) ---

type Side = 'top' | 'right' | 'bottom' | 'left';

const SIDE_LINE: Record<
  Side,
  { x1: number; y1: number; x2: number; y2: number }
> = {
  top: { x1: 4, y1: 4, x2: 20, y2: 4 },
  right: { x1: 20, y1: 4, x2: 20, y2: 20 },
  bottom: { x1: 4, y1: 20, x2: 20, y2: 20 },
  left: { x1: 4, y1: 4, x2: 4, y2: 20 },
};

function PaddingSideIcon({ side }: { side: Side }): JSX.Element {
  const { x1, y1, x2, y2 } = SIDE_LINE[side];
  return (
    <svg
      width={12}
      height={12}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeLinecap='round'
    >
      <rect
        x='4'
        y='4'
        width='16'
        height='16'
        strokeWidth={1.25}
        opacity={0.35}
      />
      <line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={3} />
    </svg>
  );
}

export const PaddingTopIcon = (): JSX.Element => <PaddingSideIcon side='top' />;
export const PaddingRightIcon = (): JSX.Element => (
  <PaddingSideIcon side='right' />
);
export const PaddingBottomIcon = (): JSX.Element => (
  <PaddingSideIcon side='bottom' />
);
export const PaddingLeftIcon = (): JSX.Element => (
  <PaddingSideIcon side='left' />
);

// --- Stroke Icons ---

export function StrokeWidthIcon(): JSX.Element {
  return (
    <svg
      width={14}
      height={14}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth={2}
      strokeLinecap='round'
    >
      <line x1='4' y1='7' x2='20' y2='7' opacity='0.45' />
      <line x1='4' y1='12' x2='20' y2='12' />
      <line x1='4' y1='17' x2='20' y2='17' opacity='0.45' />
    </svg>
  );
}
