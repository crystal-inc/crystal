import { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { Layers } from '@/features/editor/ui/layers';
import { VariablesAssetEntry, VariablesSidebarCard } from '@/features/variables/panel';
import { useVariableManagerVisibility } from '@/features/variables/manager/hooks/useVariableManagerVisibility';
import { useNavigation } from '@/app/router';
import { useWorkspaceIndex, useAiMode } from '@/features/editor/core/hooks';
import blueLogo from '@/assets/icons/blue_logo.svg';
import pinkLogo from '@/assets/icons/pink_logo.svg';

type Browser = 'layers' | 'assets';

export function PrimaryLayersPanel() {
  const { route, navigate } = useNavigation();
  const [browser, setBrowser] = useState<Browser>('layers');
  const [browserOpen, setBrowserOpen] = useState(true);
  // When open, the left sidebar SWITCHES to the dedicated variables card view —
  // Pages + Layers/Assets hide; ✕ returns to the normal sidebar.
  const [variablesOpen, setVariablesOpen] = useState(false);
  // Anchor for the ⤢ pop-out (the manager opens BESIDE the panel).
  const panelRef = useRef<HTMLDivElement>(null);
  const { toggle } = useVariableManagerVisibility();

  const workspaceId = route.screen === 'editor' ? route.workspaceId : null;
  const { entries, renameWorkspace } = useWorkspaceIndex();
  const workspaceName =
    (workspaceId && entries?.find((e) => e.id === workspaceId)?.name) ||
    'Untitled';

  return (
    <Layers.Provider>
      <div ref={panelRef} className='flex flex-col flex-1 min-h-0'>
        <WorkspaceLogoHeader
          name={workspaceName}
          onRename={(next) => {
            if (workspaceId) void renameWorkspace(workspaceId, next);
          }}
          onBack={() => navigate({ screen: 'picker' })}
        />

        {variablesOpen ? (
          // The card owns its own scroll, so it renders OUTSIDE a ScrollArea and
          // fills the remaining column.
          <VariablesSidebarCard
            onClose={() => setVariablesOpen(false)}
            onPopOut={() => {
              toggle(panelRef);
              setVariablesOpen(false);
            }}
          />
        ) : (
          <ScrollArea className='flex-1 min-h-0'>
            <Section
              label='Pages'
              action={<Layers.AddPageButton />}
              bodyClassName='pb-3'
            >
              <Layers.Pages />
            </Section>

            <BrowserSection
              browser={browser}
              onBrowserChange={setBrowser}
              open={browserOpen}
              onOpenChange={setBrowserOpen}
            >
              {browser === 'layers' ? (
                <Layers.Tree />
              ) : (
                <VariablesAssetEntry onOpen={() => setVariablesOpen(true)} />
              )}
            </BrowserSection>
          </ScrollArea>
        )}
      </div>
    </Layers.Provider>
  );
}

interface WorkspaceLogoHeaderProps {
  name: string;
  onRename: (next: string) => void;
  onBack: () => void;
}

export function WorkspaceLogoHeader({
  name,
  onRename,
  onBack,
}: WorkspaceLogoHeaderProps) {
  const { aiActive } = useAiMode();
  const [isEditing, setIsEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleStartEdit = () => {
    setIsEditing(true);
    requestAnimationFrame(() => inputRef.current?.select());
  };

  return (
    <div
      className='group flex items-center gap-4 px-5 py-6 shrink-0'
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      <button
        type='button'
        onClick={onBack}
        aria-label='Back to workspaces'
        className='shrink-0 cursor-pointer rounded-md transition-opacity hover:opacity-80'
      >
        <img
          src={aiActive ? pinkLogo : blueLogo}
          alt='Back to workspaces'
          width={26}
          className='block h-[29px] w-auto'
        />
      </button>

      <div className='flex min-w-0 flex-1 flex-col'>
        {isEditing ? (
          <WorkspaceNameInput
            inputRef={inputRef}
            name={name}
            onCommit={(next) => {
              if (next && next !== name) onRename(next);
              setIsEditing(false);
            }}
          />
        ) : (
          <span
            onClick={handleStartEdit}
            className='font-display cursor-text truncate text-[12px] font-[450] text-foreground group-hover:border-b group-hover:border-foreground-muted/20 leading-3'
          >
            {name}
          </span>
        )}
        <span className='truncate text-[9px] font-[350] text-foreground-subtle'>
          Personal Team
        </span>
      </div>

      <button
        type='button'
        aria-label='Workspace menu'
        className='shrink-0 cursor-pointer text-foreground-muted opacity-50 transition-opacity hover:opacity-100'
      >
        <ChevronDown size={14} />
      </button>
    </div>
  );
}

function WorkspaceNameInput({
  inputRef,
  name,
  onCommit,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  name: string;
  onCommit: (next: string) => void;
}) {
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => onCommit(next.trim()),
  });

  return (
    <input
      ref={inputRef}
      type='text'
      {...bindings}
      className='font-display text-[12px] font-[450] text-foreground bg-transparent border-none focus:outline-none flex-1 min-w-0'
    />
  );
}

interface BrowserSectionProps {
  browser: Browser;
  onBrowserChange: (next: Browser) => void;
  open: boolean;
  onOpenChange: (next: boolean) => void;
  children: React.ReactNode;
}

/** Section header with an inline "Layers / Assets" toggle. Chevron
 *  collapses the whole section; the two text labels switch which content
 *  renders. Visually matches `Section` from `@repo/ui-kit/layout` so it
 *  belongs to the same family. */
function BrowserSection({
  browser,
  onBrowserChange,
  open,
  onOpenChange,
  children,
}: BrowserSectionProps) {
  return (
    <div
      className='last:border-b-0'
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      <div className='flex items-center w-full px-5 py-3 gap-1'>
        <button
          type='button'
          onClick={() => onBrowserChange('layers')}
          className={`text-[12px] font-medium text-foreground-secondary cursor-pointer transition-opacity ${
            browser === 'layers' ? 'opacity-100' : 'opacity-35 hover:opacity-70'
          }`}
        >
          Layers
        </button>
        <span className='text-[12px] text-foreground-muted opacity-35 select-none'>
          /
        </span>
        <button
          type='button'
          onClick={() => onBrowserChange('assets')}
          className={`text-[12px] font-medium text-foreground-secondary cursor-pointer transition-opacity ${
            browser === 'assets' ? 'opacity-100' : 'opacity-35 hover:opacity-70'
          }`}
        >
          Assets
        </button>
        <button
          type='button'
          onClick={() => onOpenChange(!open)}
          aria-label={open ? 'Collapse' : 'Expand'}
          className='ml-1 flex items-center justify-center cursor-pointer text-foreground-muted opacity-50 hover:opacity-100 transition-opacity'
        >
          <ChevronDown
            size={10}
            className={`transition-transform duration-200 ${open ? '' : '-rotate-90'}`}
          />
        </button>
      </div>
      {open && <div className='pb-3'>{children}</div>}
    </div>
  );
}
