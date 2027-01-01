import type { CSSProperties, JSX, ReactNode, SVGProps } from 'react';
import {
  AlignCenter as IconoirAlignCenter,
  AlignHorizontalCenters as IconoirAlignHorizontalCenters,
  AlignHorizontalSpacing as IconoirAlignHorizontalSpacing,
  AlignLeft as IconoirAlignLeft,
  AlignRight as IconoirAlignRight,
  AlignVerticalCenters as IconoirAlignVerticalCenters,
  AlignVerticalSpacing as IconoirAlignVerticalSpacing,
  ArrowDown as IconoirArrowDown,
  ArrowLeft as IconoirArrowLeft,
  ArrowRight as IconoirArrowRight,
  ArrowSeparate as IconoirArrowSeparate,
  ArrowSeparateVertical as IconoirArrowSeparateVertical,
  ArrowUp as IconoirArrowUp,
  Attachment as IconoirAttachment,
  BookStack as IconoirBookStack,
  ChatBubble as IconoirChatBubble,
  Check as IconoirCheck,
  Circle as IconoirCircle,
  Clock as IconoirClock,
  InfoCircle as IconoirInfoCircle,
  Code as IconoirCode,
  CodeBrackets as IconoirCodeBrackets,
  ColorPicker as IconoirColorPicker,
  Collapse as IconoirCollapse,
  CompAlignBottom as IconoirCompAlignBottom,
  CompAlignLeft as IconoirCompAlignLeft,
  CompAlignRight as IconoirCompAlignRight,
  CompAlignTop as IconoirCompAlignTop,
  Component as IconoirComponent,
  ControlSlider as IconoirControlSlider,
  Copy as IconoirCopy,
  BrainElectricity as IconoirBrainElectricity,
  Brightness as IconoirBrightness,
  BrightnessWindow as IconoirBrightnessWindow,
  Square3dFromCenter as IconoirSquare3dFromCenter,
  CursorPointer as IconoirCursorPointer,
  Cloud as IconoirCloud,
  Undo as IconoirUndo,
  Computer as IconoirComputer,
  DesignNib as IconoirDesignNib,
  DotsGrid3x3 as IconoirDotsGrid3x3,
  Download as IconoirDownload,
  Drag as IconoirDrag,
  DragHandGesture as IconoirDragHandGesture,
  EditPencil as IconoirEditPencil,
  Enlarge as IconoirEnlarge,
  Expand as IconoirExpand,
  Eye as IconoirEye,
  EyeClosed as IconoirEyeClosed,
  Figma as IconoirFigma,
  Flip as IconoirFlip,
  FrameAltEmpty as IconoirFrameAltEmpty,
  Group as IconoirGroup,
  HalfMoon as IconoirHalfMoon,
  HomeSimpleDoor as IconoirHomeSimpleDoor,
  Import as IconoirImport,
  Intersect as IconoirIntersect,
  KeyCommand as IconoirKeyCommand,
  LayoutLeft as IconoirLayoutLeft,
  Link as IconoirLink,
  List as IconoirList,
  Lock as IconoirLock,
  LockSlash as IconoirLockSlash,
  LogOut as IconoirLogOut,
  MediaImage as IconoirMediaImage,
  MediaVideo as IconoirMediaVideo,
  Message as IconoirMessage,
  Minus as IconoirMinus,
  MoreHoriz as IconoirMoreHoriz,
  NavArrowDown as IconoirNavArrowDown,
  NavArrowLeft as IconoirNavArrowLeft,
  NavArrowRight as IconoirNavArrowRight,
  NumberedListLeft as IconoirNumberedListLeft,
  OpenNewWindow as IconoirOpenNewWindow,
  PageEdit as IconoirPageEdit,
  Palette as IconoirPalette,
  Pentagon as IconoirPentagon,
  Pin as IconoirPin,
  Play as IconoirPlay,
  Pause as IconoirPause,
  SoundHigh as IconoirSoundHigh,
  SoundOff as IconoirSoundOff,
  Plus as IconoirPlus,
  PlusSquare as IconoirPlusSquare,
  PlusCircle as IconoirPlusCircle,
  Puzzle as IconoirPuzzle,
  Reduce as IconoirReduce,
  Refresh as IconoirRefresh,
  Repeat as IconoirRepeat,
  Rhombus as IconoirRhombus,
  Ruler as IconoirRuler,
  Scissor as IconoirScissor,
  Search as IconoirSearch,
  SelectWindow as IconoirSelectWindow,
  SelectPoint3d as IconoirSelectPoint3d,
  ShareAndroid as IconoirShare,
  ShieldAlert as IconoirShieldAlert,
  ShieldCheck as IconoirShieldCheck,
  ShieldXmark as IconoirShieldXmark,
  Shop as IconoirShop,
  SidebarCollapse as IconoirSidebarCollapse,
  SidebarExpand as IconoirSidebarExpand,
  Square as IconoirSquare,
  SquareDashed as IconoirSquareDashed,
  Sparks as IconoirSparks,
  Star as IconoirStar,
  Strikethrough as IconoirStrikethrough,
  SubmitDocument as IconoirSubmitDocument,
  SunLight as IconoirSunLight,
  TableRows as IconoirTableRows,
  Text as IconoirText,
  Trash as IconoirTrash,
  Underline as IconoirUnderline,
  Upload as IconoirUpload,
  User as IconoirUser,
  ViewColumns2 as IconoirViewColumns2,
  ViewColumns3 as IconoirViewColumns3,
  ViewGrid as IconoirViewGrid,
  WarningCircle as IconoirWarningCircle,
  WarningTriangle as IconoirWarningTriangle,
  WrapText as IconoirWrapText,
  Xmark as IconoirXmark,
  X as IconoirXLogo,
  Rocket as IconoirRocket,
  GraphUp as IconoirGraphUp,
  Youtube as IconoirYoutube,
  Mail as IconoirMail,
  AppWindow as IconoirAppWindow,
  SkipNext as IconoirSkipNext,
} from 'iconoir-react';
import {
  Pause as IconoirPauseSolid,
  Play as IconoirPlaySolid,
} from 'iconoir-react/solid';

export type IconProps = Omit<SVGProps<SVGSVGElement>, 'strokeWidth'> & {
  size?: string | number;
  strokeWidth?: number;
};

type IconoirIcon = typeof IconoirSearch;

type IconMappingOptions = {
  transform?: CSSProperties['transform'];
  strokeDasharray?: string;
};

/** React 19: `ref` is a regular prop, so no `forwardRef` wrapper is needed. */
function createIcon(
  IconoirIcon: IconoirIcon,
  displayName: string,
  options: IconMappingOptions = {},
) {
  const Icon = ({
    size,
    width,
    height,
    strokeWidth = 1.5,
    strokeDasharray,
    style,
    ...props
  }: IconProps) => (
    <IconoirIcon
      {...props}
      width={width ?? size ?? '1.5em'}
      height={height ?? size ?? '1.5em'}
      strokeWidth={strokeWidth}
      strokeDasharray={strokeDasharray ?? options.strokeDasharray}
      style={
        options.transform
          ? {
              transformOrigin: 'center',
              transform: options.transform,
              ...style,
            }
          : style
      }
    />
  );

  Icon.displayName = displayName;
  return Icon;
}

export type IconComponent = ReturnType<typeof createIcon>;

/** Iconoir's 24 grid with its round caps and joins, for a glyph of our own. */
function Drawing({
  size,
  width,
  height,
  strokeWidth = 1.5,
  ...props
}: IconProps): JSX.Element {
  return (
    <svg
      width={width ?? size ?? '1.5em'}
      height={height ?? size ?? '1.5em'}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth={strokeWidth}
      strokeLinecap='round'
      strokeLinejoin='round'
      {...props}
    />
  );
}

/** A glyph of our own, where Iconoir has none that suits the set. `glyph` is drawn on render, so
 *  loading this module needs no JSX runtime. */
function drawIcon(displayName: string, glyph: () => ReactNode): IconComponent {
  const Icon = (props: IconProps) => <Drawing {...props}>{glyph()}</Drawing>;

  Icon.displayName = displayName;
  return Icon;
}

export const AlertTriangle = createIcon(
  IconoirWarningTriangle,
  'AlertTriangle',
);
export const AlertCircle = createIcon(IconoirWarningCircle, 'AlertCircle');
export const AlignCenter = createIcon(IconoirAlignCenter, 'AlignCenter');
// Named for the line layers are aligned to, not for the way they move:
// `AlignStartVertical` aligns left, `AlignStartHorizontal` aligns top.
export const AlignCenterHorizontal = createIcon(
  IconoirAlignVerticalCenters,
  'AlignCenterHorizontal',
);
export const AlignCenterVertical = createIcon(
  IconoirAlignHorizontalCenters,
  'AlignCenterVertical',
);
export const AlignEndHorizontal = createIcon(
  IconoirCompAlignBottom,
  'AlignEndHorizontal',
);
export const AlignEndVertical = createIcon(
  IconoirCompAlignRight,
  'AlignEndVertical',
);
export const AlignHorizontalDistributeCenter = createIcon(
  IconoirAlignHorizontalSpacing,
  'AlignHorizontalDistributeCenter',
);
export const AlignLeft = createIcon(IconoirAlignLeft, 'AlignLeft');
export const AlignRight = createIcon(IconoirAlignRight, 'AlignRight');
export const AlignStartHorizontal = createIcon(
  IconoirCompAlignTop,
  'AlignStartHorizontal',
);
export const AlignStartVertical = createIcon(
  IconoirCompAlignLeft,
  'AlignStartVertical',
);
export const AlignVerticalDistributeCenter = createIcon(
  IconoirAlignVerticalSpacing,
  'AlignVerticalDistributeCenter',
);
export const Anchor = createIcon(IconoirPin, 'Anchor');
export const ArrowDown = createIcon(IconoirArrowDown, 'ArrowDown');
export const ArrowRight = createIcon(IconoirArrowRight, 'ArrowRight');
export const ArrowLeft = createIcon(IconoirArrowLeft, 'ArrowLeft');
export const ArrowUp = createIcon(IconoirArrowUp, 'ArrowUp');
export const Attachment = createIcon(IconoirAttachment, 'Attachment');
export const Blend = createIcon(IconoirIntersect, 'Blend');
export const Bookshelf = createIcon(IconoirBookStack, 'Bookshelf');
export const Braces = createIcon(IconoirCodeBrackets, 'Braces');
export const ChatAdd = createIcon(IconoirPlusCircle, 'ChatAdd');
export const Check = createIcon(IconoirCheck, 'Check');
export const ChevronDown = createIcon(IconoirNavArrowDown, 'ChevronDown');
export const ChevronLeft = createIcon(IconoirNavArrowLeft, 'ChevronLeft');
export const ChevronRight = createIcon(IconoirNavArrowRight, 'ChevronRight');
export const Circle = createIcon(IconoirCircle, 'Circle');
export const Clock = createIcon(IconoirClock, 'Clock');
export const Code = createIcon(IconoirCode, 'Code');
export const CircleDashed = createIcon(IconoirCircle, 'CircleDashed', {
  strokeDasharray: '3 3',
});
export const Columns3 = createIcon(IconoirViewColumns3, 'Columns3');
export const ColorsIcon = createIcon(IconoirPalette, 'ColorsIcon');
export const Comment = createIcon(IconoirMessage, 'Comment');
export const Component = createIcon(IconoirComponent, 'Component');
export const Command = createIcon(IconoirKeyCommand, 'Command');
export const Copy = createIcon(IconoirCopy, 'Copy');
export const BrainElectricity = createIcon(
  IconoirBrainElectricity,
  'BrainElectricity',
);
export const Brightness = createIcon(IconoirBrightness, 'Brightness');
export const BrightnessWindow = createIcon(
  IconoirBrightnessWindow,
  'BrightnessWindow',
);
export const Square3dFromCenter = createIcon(
  IconoirSquare3dFromCenter,
  'Square3dFromCenter',
);
/** A view stack: distinct from the overlapping sheets used for Copy. */
export const Layers = drawIcon('Layers', () => (
  <>
    <path d='m12 3 9 5-9 5-9-5 9-5Z' />
    <path d='m3 12 9 5 9-5M3 16l9 5 9-5' />
  </>
));

export const Cursor = createIcon(IconoirCursorPointer, 'Cursor');
export const Cloud = createIcon(IconoirCloud, 'Cloud');
export const Undo = createIcon(IconoirUndo, 'Undo');
export const Computer = createIcon(IconoirComputer, 'Computer');
export const Diamond = createIcon(IconoirRhombus, 'Diamond');
export const Download = createIcon(IconoirDownload, 'Download');
export const Eye = createIcon(IconoirEye, 'Eye');
export const EyeOff = createIcon(IconoirEyeClosed, 'EyeOff');
/** A sheet with soft corners, one of them cut. */
const SHEET =
  'M12.26 2.5H7.5a3 3 0 0 0-3 3v13a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3V9.74a3 3 0 0 0-.88-2.12l-4.24-4.24a3 3 0 0 0-2.12-.88Z';
/** The sheet with two lines of writing. */
export const File = drawIcon('File', () => (
  <>
    <path d={SHEET} />
    <path d='M8.75 13h6.5M8.75 17h3.5' />
  </>
));
/** The sheet with a mark for the kind of file it is, about 9 across and centred on (12, 14.2). */
export function FileOfKind({ children, ...props }: IconProps): JSX.Element {
  return (
    <Drawing {...props}>
      <path d={SHEET} />
      {children}
    </Drawing>
  );
}
/** A Figma file: the sheet with Figma's mark in outline. */
export const FileFigma = drawIcon('FileFigma', () => (
  <>
    <path d={SHEET} />
    <path
      strokeWidth={1.16}
      d='M12 8.74h-1.74a1.74 1.74 0 0 0 0 3.48H12ZM12 8.74h1.74a1.74 1.74 0 0 1 0 3.48H12ZM12 12.22h-1.74a1.74 1.74 0 0 0 0 3.48H12ZM12 15.7h-1.74A1.74 1.74 0 1 0 12 17.44ZM15.48 13.96a1.74 1.74 0 1 1-3.48 0 1.74 1.74 0 0 1 3.48 0Z'
    />
  </>
));
/** A file of markup: the sheet with a pair of angle brackets. */
export const FileCode = drawIcon('FileCode', () => (
  <>
    <path d={SHEET} />
    <path d='m9.9 11.7-2.4 2.5 2.4 2.5M14.1 11.7l2.4 2.5-2.4 2.5' />
  </>
));
/** An empty sheet with soft corners, one of them folded. */
export const FileBlank = drawIcon('FileBlank', () => (
  <>
    <path d='M13.26 2.5H7.5a3 3 0 0 0-3 3v13a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3V8.74a3 3 0 0 0-.88-2.12l-3.24-3.24a3 3 0 0 0-2.12-.88Z' />
    <path d='M14 2.6v3.9A1.5 1.5 0 0 0 15.5 8h3.9' />
  </>
));
export const FileUp = createIcon(IconoirSubmitDocument, 'FileUp');
/** Figma's mark in outline, for the app rather than a file of it. */
export const FigmaMark = createIcon(IconoirFigma, 'FigmaMark');
/** Paper's mark. Always solid: in outline it reads as Copy. Smaller than the outlines beside it,
 *  which a solid square outweighs at their size. */
export const PaperMark = drawIcon('PaperMark', () => (
  <path
    fill='currentColor'
    stroke='none'
    transform='translate(4.5 4.5) scale(0.7143)'
    d='M3 0H21V13H13V3H3ZM0 3H3V13H13V21H0Z'
  />
));
/** A closed folder with soft corners and nothing drawn across it. */
export const Folder = drawIcon('Folder', () => (
  <path d='M2.5 7a3 3 0 0 1 3-3h2.9a3 3 0 0 1 2.4 1.2l.45.6A3 3 0 0 0 13.65 7h4.85a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-13a3 3 0 0 1-3-3V7Z' />
));
export const FlipHorizontal2 = createIcon(IconoirFlip, 'FlipHorizontal2');
export const FlipVertical2 = createIcon(IconoirFlip, 'FlipVertical2', {
  transform: 'rotate(90deg)',
});
export const Frame = createIcon(IconoirFrameAltEmpty, 'Frame');
/** A globe with one meridian and the equator: more lines run together at menu size. */
export const Globe = drawIcon('Globe', () => (
  <>
    <circle cx='12' cy='12' r='8.25' />
    <path d='M3.75 12h16.5M12 3.75c2.38 2.29 3.57 5.04 3.57 8.25s-1.19 5.96-3.57 8.25c-2.38-2.29-3.57-5.04-3.57-8.25S9.62 6.04 12 3.75Z' />
  </>
));
export const Grid3X3 = createIcon(IconoirDotsGrid3x3, 'Grid3X3');
export const GripVertical = createIcon(IconoirDrag, 'GripVertical');
export const Group = createIcon(IconoirGroup, 'Group');
export const Hand = createIcon(IconoirDragHandGesture, 'Hand');
export const ExternalLink = createIcon(IconoirOpenNewWindow, 'ExternalLink');
export const Enlarge = createIcon(IconoirEnlarge, 'Enlarge');
export const Home = createIcon(IconoirHomeSimpleDoor, 'Home');
export const Info = createIcon(IconoirInfoCircle, 'Info');
export const InsertPage = createIcon(IconoirImport, 'InsertPage');
export const ImageIcon = createIcon(IconoirMediaImage, 'ImageIcon');
export const VideoIcon = createIcon(IconoirMediaVideo, 'VideoIcon');
export const LayoutGrid = createIcon(IconoirViewGrid, 'LayoutGrid');
export const Link = createIcon(IconoirLink, 'Link');
export const List = createIcon(IconoirList, 'List');
export const ListOrdered = createIcon(IconoirNumberedListLeft, 'ListOrdered');
export const Lock = createIcon(IconoirLock, 'Lock');
export const Unlock = createIcon(IconoirLockSlash, 'Unlock');
/** A loading spinner: a faint ring with one arc, spun by `animate-spin`. */
export function Loader2({
  size = '1.5em',
  width,
  height,
  strokeWidth = 1.5,
  ...props
}: IconProps) {
  return (
    <svg
      width={width ?? size}
      height={height ?? size}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth={strokeWidth}
      strokeLinecap='round'
      {...props}
    >
      <circle cx='12' cy='12' r='8.5' opacity={0.25} />
      <path d='M12 3.5a8.5 8.5 0 0 1 8.5 8.5' />
    </svg>
  );
}
Loader2.displayName = 'Loader2';
export const Maximize2 = createIcon(IconoirExpand, 'Maximize2');
export const MessageCircle = createIcon(IconoirChatBubble, 'MessageCircle');
export const Minimize2 = createIcon(IconoirCollapse, 'Minimize2');
export const Minus = createIcon(IconoirMinus, 'Minus');
export const MoreHorizontal = createIcon(IconoirMoreHoriz, 'MoreHorizontal');
export const Moon = createIcon(IconoirHalfMoon, 'Moon');
export const MousePointer2 = createIcon(IconoirCursorPointer, 'MousePointer2');
export const MoveHorizontal = createIcon(
  IconoirArrowSeparate,
  'MoveHorizontal',
);
export const ArrowSeparateVertical = createIcon(
  IconoirArrowSeparateVertical,
  'ArrowSeparateVertical',
);
export const MoveVertical = createIcon(
  IconoirArrowSeparateVertical,
  'MoveVertical',
);
export const PanelLeft = createIcon(IconoirLayoutLeft, 'PanelLeft');
export const PanelRight = createIcon(IconoirLayoutLeft, 'PanelRight', {
  transform: 'scaleX(-1)',
});
export const PanelLeftClose = createIcon(
  IconoirSidebarCollapse,
  'PanelLeftClose',
);
export const PanelLeftOpen = createIcon(IconoirSidebarExpand, 'PanelLeftOpen');
export const PanelRightClose = createIcon(
  IconoirSidebarCollapse,
  'PanelRightClose',
  { transform: 'scaleX(-1)' },
);
export const PanelRightOpen = createIcon(
  IconoirSidebarExpand,
  'PanelRightOpen',
  { transform: 'scaleX(-1)' },
);
export const Pen = createIcon(IconoirDesignNib, 'Pen');
export const PenTool = createIcon(IconoirDesignNib, 'PenTool');
export const Pencil = createIcon(IconoirEditPencil, 'Pencil');
export const Pentagon = createIcon(IconoirPentagon, 'Pentagon');
export const PageEdit = createIcon(IconoirPageEdit, 'PageEdit');
export const PickElement = createIcon(IconoirSelectWindow, 'PickElement');
export const Pin = createIcon(IconoirPin, 'Pin');
export const Pipette = createIcon(IconoirColorPicker, 'Pipette');
export const Play = createIcon(IconoirPlay, 'Play');
export const PlaySolid = createIcon(IconoirPlaySolid, 'PlaySolid');
export const PauseSolid = createIcon(IconoirPauseSolid, 'PauseSolid');
export const Pause = createIcon(IconoirPause, 'Pause');
export const Volume = createIcon(IconoirSoundHigh, 'Volume');
export const VolumeOff = createIcon(IconoirSoundOff, 'VolumeOff');
export const PlusCircle = createIcon(IconoirPlusCircle, 'PlusCircle');
export const Plus = createIcon(IconoirPlus, 'Plus');
export const PlusSquare = createIcon(IconoirPlusSquare, 'PlusSquare');
export const Puzzle = createIcon(IconoirPuzzle, 'Puzzle');
export const Reduce = createIcon(IconoirReduce, 'Reduce');
export const Replace = createIcon(IconoirRepeat, 'Replace');
export const RotateCw = createIcon(IconoirRefresh, 'RotateCw');
export const Rows3 = createIcon(IconoirTableRows, 'Rows3');
export const Ruler = createIcon(IconoirRuler, 'Ruler');
export const RulerVertical = createIcon(IconoirRuler, 'RulerVertical', {
  transform: 'rotate(90deg)',
});
export const Scissors = createIcon(IconoirScissor, 'Scissors');
export const Search = createIcon(IconoirSearch, 'Search');
export const SelectPoint3d = createIcon(IconoirSelectPoint3d, 'SelectPoint3d');
/** A gear of six soft lobes, so it stays clear at icon sizes. */
export const Settings2 = drawIcon('Settings2', () => (
  <>
    <path d='M12 2.45C14 2.45 14.44 4.57 15.82 5.37C17.21 6.17 19.27 5.49 20.27 7.22C21.27 8.96 19.65 10.4 19.65 12C19.65 13.6 21.27 15.04 20.27 16.77C19.27 18.51 17.21 17.83 15.83 18.63C14.44 19.43 14 21.55 12 21.55C10 21.55 9.56 19.43 8.18 18.63C6.79 17.83 4.73 18.51 3.73 16.78C2.73 15.04 4.35 13.6 4.35 12C4.35 10.4 2.73 8.96 3.73 7.23C4.73 5.49 6.79 6.17 8.18 5.37C9.56 4.57 10 2.45 12 2.45Z' />
    <circle cx='12' cy='12' r='3' />
  </>
));
export const LogOut = createIcon(IconoirLogOut, 'LogOut');
export const Shield = drawIcon('Shield', () => (
  <path d='M12 3 4 6v5c0 5 3.5 8.5 8 10 4.5-1.5 8-5 8-10V6l-8-3Z' />
));
/** A window with a side panel at its left. */
export const SidebarLeft = drawIcon('SidebarLeft', () => (
  <>
    <rect x='3' y='4' width='18' height='16' rx='4' />
    <path d='M9.5 4v16' />
  </>
));
export const ShieldAlert = createIcon(IconoirShieldAlert, 'ShieldAlert');
export const ShieldCheck = createIcon(IconoirShieldCheck, 'ShieldCheck');
export const ShieldOff = createIcon(IconoirShieldXmark, 'ShieldOff');
export const SlidersHorizontal = createIcon(
  IconoirControlSlider,
  'SlidersHorizontal',
);
export const Square = createIcon(IconoirSquare, 'Square');
export const SquareDashedBottom = createIcon(
  IconoirSquareDashed,
  'SquareDashedBottom',
);
export const Sparks = createIcon(IconoirSparks, 'Sparks');
export const Star = createIcon(IconoirStar, 'Star');
export const Store = createIcon(IconoirShop, 'Store');
export const Strikethrough = createIcon(IconoirStrikethrough, 'Strikethrough');
export const Sun = createIcon(IconoirSunLight, 'Sun');
export const Trash2 = createIcon(IconoirTrash, 'Trash2');
export const Type = createIcon(IconoirText, 'Type');
export const Underline = createIcon(IconoirUnderline, 'Underline');
export const Share = createIcon(IconoirShare, 'Share');
export const Upload = createIcon(IconoirUpload, 'Upload');
export const User = createIcon(IconoirUser, 'User');
export const ViewColumns2 = createIcon(IconoirViewColumns2, 'ViewColumns2');
export const WrapText = createIcon(IconoirWrapText, 'WrapText');
export const X = createIcon(IconoirXmark, 'X');
/** The X (formerly Twitter) brand mark, not a close icon; that is `X`. */
export const XLogo = createIcon(IconoirXLogo, 'XLogo');
export const Rocket = createIcon(IconoirRocket, 'Rocket');
export const GraphUp = createIcon(IconoirGraphUp, 'GraphUp');
export const Youtube = createIcon(IconoirYoutube, 'Youtube');
export const Mail = createIcon(IconoirMail, 'Mail');
export const AppWindow = createIcon(IconoirAppWindow, 'AppWindow');
export const SkipNext = createIcon(IconoirSkipNext, 'SkipNext');

// --- Corner Radius Icons ---

/**
 * Compose: a sheet open at one corner with a pen writing into it; "start
 * something new to write", the new-chat glyph. Iconoir has no such mark, so it
 * is drawn here on the same 24 grid, round caps and joins.
 */
export function Compose({
  size = 16,
  strokeWidth = 1.5,
  className,
  ...rest
}: {
  size?: number;
  strokeWidth?: number;
  className?: string;
  'aria-hidden'?: boolean | 'true' | 'false';
}): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth={strokeWidth}
      strokeLinecap='round'
      strokeLinejoin='round'
      className={className}
      {...rest}
    >
      <path d='M11 4H7a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-4' />
      <path d='M17.6 4.4a1.9 1.9 0 0 1 2.7 2.7L12.5 15l-3.5 1 1-3.5z' />
    </svg>
  );
}

/** A speech bubble with soft corners, as large as `Home` and `Search` beside it. */
export const Chat = drawIcon('Chat', () => (
  <path d='M7.5 3h9A4.5 4.5 0 0 1 21 7.5v5.6a4.5 4.5 0 0 1-4.5 4.5h-3.4l-3.92 3.26c-.56.45-1.4.06-1.4-.67V17.6H7.5A4.5 4.5 0 0 1 3 13.1V7.5A4.5 4.5 0 0 1 7.5 3Z' />
));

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

/** The angle between two lines: a rotation. */
export function AngleIcon(): JSX.Element {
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
      <path d='M21 20H3L15 4' />
      <path d='M14 20a11 11 0 0 0-4.4-8.8' />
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

function PaddingPairIcon({
  axis,
}: {
  axis: 'horizontal' | 'vertical';
}): JSX.Element {
  const horizontal = axis === 'horizontal';
  return (
    <svg
      width={12}
      height={12}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeLinecap='round'
      aria-hidden='true'
    >
      <rect
        x='4'
        y='4'
        width='16'
        height='16'
        strokeWidth={1.25}
        opacity={0.35}
      />
      {horizontal ? (
        <>
          <path d='M4 4v16M20 4v16' strokeWidth={3} />
        </>
      ) : (
        <>
          <path d='M4 4h16M4 20h16' strokeWidth={3} />
        </>
      )}
    </svg>
  );
}

export const PaddingHorizontalIcon = (): JSX.Element => (
  <PaddingPairIcon axis='horizontal' />
);
export const PaddingVerticalIcon = (): JSX.Element => (
  <PaddingPairIcon axis='vertical' />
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

/** Marks the controlled end of a stroke; the opposite direction shares the same glyph. */
export function StrokeEndpointIcon({
  end,
}: {
  end: 'start' | 'end';
}): JSX.Element {
  return (
    <svg
      width={14}
      height={14}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth={2}
      strokeLinecap='round'
      strokeLinejoin='round'
      aria-hidden='true'
    >
      <g transform={end === 'end' ? 'translate(24 0) scale(-1 1)' : undefined}>
        <rect x='3' y='9' width='6' height='6' rx='0.75' />
        <path d='M9 12H21' strokeDasharray='3 3' opacity='0.6' />
      </g>
    </svg>
  );
}
