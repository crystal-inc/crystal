import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import {
  Comment,
  Component,
  Compose,
  FileBlank,
  Home,
  Search,
  SelectPoint3d,
} from '@repo/ui-kit/icons';
import { AgentWorkIndicator } from '@/features/agent/ui/AgentWorkIndicator';
import { AgentWorkMark } from '@/features/agent/ui/AgentWorkMark';
import { CardSectionHeading } from '@/features/editor/templates/primary/CardSectionHeading';
import { Avatar } from '@/features/profile/avatar/Avatar';
import { TitlebarTextButton } from '@/shared/app-shell/controls/TitlebarTextButton';
import {
  PANEL_CARD_CLOSED_WIDTH,
  PROPERTIES_PANEL_DEFAULT_WIDTH,
  RIGHT_PANEL_MODULE_RADIUS,
} from '@/shared/app-shell/metrics';
import { PANEL_CARD_CLASS } from '@/shared/app-shell/panelCard';
import { ProjectMark } from '@/shared/app-shell/sidebar/ProjectMark';
import { Sidebar } from '@/shared/app-shell/sidebar/Sidebar';
import { SidebarHeading } from '@/shared/app-shell/sidebar/SidebarHeading';
import { SidebarPlusButton } from '@/shared/app-shell/sidebar/SidebarPlusButton';
import { SidebarRow } from '@/shared/app-shell/sidebar/SidebarRow';
import {
  SIDEBAR_CHILD_ROW_CLASS_NAME,
  SIDEBAR_LIST_CLASS_NAME,
  SIDEBAR_ROW_CLASS_NAME,
} from '@/shared/app-shell/sidebar/rowStyles';
import { useSidebarPanel } from '@/shared/app-shell/sidebar/useSidebarPanel';
import { PageTab } from '@/shared/app-shell/tabs/PageTab';
import { TAB_SLOT_CLASS_NAME } from '@/shared/app-shell/tabs/styles';
import { TabStrip } from '@/shared/app-shell/tabs/TabStrip';
import { TITLEBAR_SEPARATOR_CLASS_NAME } from '@/shared/app-shell/titlebarStyles';
import { PanelFold } from '@/shared/panel';

/**
 * The editor's window around a scene's canvas, rendered by the product's own
 * components: the Projects sidebar, the titlebar with the chats' and the pages'
 * tabs, and the cards over the canvas. What the editor reads from a signed-in
 * account and an open file is made up here. chrome/window.css lays it out;
 * chrome/agent-work.ts shows the agent at work in it.
 */
const noop = () => {};

const FILE = 'Lumen';
const OTHER_FILES = ['Nightjar', 'Harbor checkout', 'Field notes'];
const PAGES = ['Page 1', 'Brand'];
const ACCOUNT = {
  displayName: 'Nora Hale',
  email: 'nora@lumen.example',
  avatarUrl: null,
};

/** One of the open file's chats, as SidebarChats.tsx lists it. */
function ChatRow({ title, active, works }) {
  return (
    <button
      type='button'
      aria-current={active ? 'page' : undefined}
      data-chat-row={active ? '' : undefined}
      className={SIDEBAR_CHILD_ROW_CLASS_NAME}
    >
      <Comment
        aria-hidden='true'
        size={16}
        strokeWidth={1.5}
        className='shrink-0'
      />
      <span
        className='min-w-0 flex-1 truncate'
        data-chat-title={active ? '' : undefined}
      >
        {title}
      </span>
      {works ? <AgentWorkMark data-agent-work='' className='ml-auto' /> : null}
    </button>
  );
}

function ProjectsSidebar({ open, chats, chatOpen }) {
  const sidebar = useSidebarPanel({ open, setOpen: noop });
  return (
    <Sidebar
      id='editor-projects'
      label='Projects'
      resizeLabel='Resize projects'
      sidebar={sidebar}
      lead={
        <>
          <SidebarRow icon={Home} label='Home' />
          <SidebarRow icon={Compose} label='New chat' />
          <SidebarRow icon={Search} label='Search' />
        </>
      }
      account={
        // As AccountMenu.tsx draws a sidebar's foot.
        <span className={`${SIDEBAR_ROW_CLASS_NAME} gap-1.5 pl-1.5`}>
          <Avatar profile={ACCOUNT} size={20} quiet />
          <span className='min-w-0 flex-1 truncate'>{ACCOUNT.displayName}</span>
        </span>
      }
    >
      <SidebarHeading action={<SidebarPlusButton label='New file' />}>
        Projects
      </SidebarHeading>
      {/* The open file over its chats, as OpenFile.tsx draws them. */}
      <div className={`${SIDEBAR_LIST_CLASS_NAME} shrink-0 pb-1.5`}>
        <div className='group/row relative'>
          <button
            type='button'
            aria-current={chatOpen ? undefined : 'page'}
            data-file-row=''
            className={`${SIDEBAR_ROW_CLASS_NAME} pr-8 font-medium`}
          >
            <ProjectMark open />
            <span className='min-w-0 flex-1 truncate'>{FILE}</span>
          </button>
          <div className='absolute inset-y-0 right-1 flex items-center'>
            <SidebarPlusButton label='New chat' />
          </div>
        </div>
        {chats.map((chat) => (
          <ChatRow key={chat.title} {...chat} />
        ))}
      </div>
      {OTHER_FILES.map((name) => (
        <button key={name} type='button' className={SIDEBAR_ROW_CLASS_NAME}>
          <ProjectMark />
          <span className='min-w-0 flex-1 truncate'>{name}</span>
        </button>
      ))}
    </Sidebar>
  );
}

function Tabs({ label, icon, add, names }) {
  return (
    <TabStrip label={label} icon={icon} add={{ label: add, onClick: noop }}>
      {names.map(({ name, chat }, index) => (
        <span key={name} className={`${TAB_SLOT_CLASS_NAME} h-full`}>
          <PageTab
            id={name}
            name={name}
            active={index === 0}
            workIndicator={
              index === 0 ? (
                <AgentWorkIndicator className='agent-page-loader' />
              ) : null
            }
            onClose={chat ? noop : undefined}
            menu={chat ? undefined : [{ label: 'Rename', onSelect: noop }]}
          />
        </span>
      ))}
    </TabStrip>
  );
}

/** Layout.tsx's titlebar row: the chats' tabs over the chat, then the pages'. */
function Titlebar({ chat }) {
  return (
    <>
      {chat ? (
        <div className='chat-tabs'>
          <Tabs
            label='Open chats'
            icon={Comment}
            add='New chat'
            names={[{ name: chat, chat: true }]}
          />
          <span className={TITLEBAR_SEPARATOR_CLASS_NAME} />
        </div>
      ) : null}
      <div className='page-tabs'>
        <Tabs
          label='Open views'
          icon={FileBlank}
          add='New page'
          names={PAGES.map((name) => ({ name }))}
        />
      </div>
      <div className='mx-3 flex shrink-0 items-center gap-1'>
        <TitlebarTextButton icon={Component}>Components</TitlebarTextButton>
        <TitlebarTextButton icon={SelectPoint3d}>Tokens</TitlebarTextButton>
      </div>
    </>
  );
}

/**
 * A card over the canvas, as wide as the editor makes it: open over its
 * children, or closed to the row that heads it.
 */
export function CanvasCard({
  label,
  closedWidth = PANEL_CARD_CLOSED_WIDTH,
  className = '',
  children,
}) {
  const open = Boolean(children);
  return (
    <PanelFold
      open={open}
      size={PROPERTIES_PANEL_DEFAULT_WIDTH}
      foldedSize={closedWidth}
    >
      <FloatingContainer
        as='section'
        tone='panel'
        aria-label={label}
        radius={RIGHT_PANEL_MODULE_RADIUS}
        className={`${PANEL_CARD_CLASS} ${className}`}
      >
        <CardSectionHeading
          id={`${label.toLowerCase()}-heading`}
          open={open}
          onToggle={noop}
        >
          {label}
        </CardSectionHeading>
        {children}
      </FloatingContainer>
    </PanelFold>
  );
}

/**
 * The window's parts as markup: `{ sidebar, titlebar, canvasCard }`.
 * `chats` are the open file's, `{ title, active, works }`: the active one is
 * open, and an agent `works` in it. `chat` names the open chat's tab.
 */
export function renderWindow({ sidebarOpen, chats = [], chat }) {
  return {
    sidebar: renderToStaticMarkup(
      <ProjectsSidebar
        open={sidebarOpen}
        chats={chats}
        chatOpen={Boolean(chat)}
      />,
    ),
    titlebar: renderToStaticMarkup(<Titlebar chat={chat} />),
    canvasCard: renderToStaticMarkup(<CanvasCard label='Canvas' />),
  };
}
