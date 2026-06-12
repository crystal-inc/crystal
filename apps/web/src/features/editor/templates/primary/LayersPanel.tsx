import { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { Layers } from '@/features/editor/ui/layers';
import { useNavigation } from '@/app/router';
import { useWorkspaceIndex } from '@/features/editor/core/hooks';
import blueLogo from '@/assets/icons/blue_logo.svg';
import pinkLogo from '@/assets/icons/pink_logo.svg';
import { useAiMode } from '@/features/editor/core/hooks';

type Browser = 'layers' | 'assets';

export function PrimaryLayersPanel() {
  const { route, navigate } = useNavigation();
  const [browser, setBrowser] = useState<Browser>('layers');
  const [browserOpen, setBrowserOpen] = useState(true);

  const workspaceId = route.screen === 'editor' ? route.workspaceId : null;
  const { entries, renameWorkspace } = useWorkspaceIndex();
  const workspaceName =
    (workspaceId && entries?.find((e) => e.id === workspaceId)?.name) || 'Untitled';

  return (
    <Layers.Provider>
      <WorkspaceLogoHeader
        name={workspaceName}
        onRename={(next) => {
          if (workspaceId) void renameWorkspace(workspaceId, next);
        }}
        onBack={() => navigate({ screen: 'picker' })}
      />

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
          {browser === 'layers' ? <Layers.Tree /> : <Layers.AssetsPlaceholder />}
        </BrowserSection>
      </ScrollArea>
    </Layers.Provider>
  );
}

interface WorkspaceLogoHeaderProps {
  name: string;
  onRename: (next: string) => void;
  onBack: () => void;
}

/** Branded left-panel header: logo (back-to-workspaces, blue/pink by AI mode)
 *  + inline-editable workspace name + static team subtitle + a decorative
 *  chevron (reserved for a future workspace menu — no-op today). */
export function WorkspaceLogoHeader({ name, onRename, onBack }: WorkspaceLogoHeaderProps) {
  const { aiActive } = useAiMode();
  const [isEditing, setIsEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleStartEdit = () => {
    setIsEditing(true);
    requestAnimationFrame(() => inputRef.current?.select());
  };

  return (
    <div
      className='group flex items-center gap-2.5 px-3 pt-3 pb-2.5 shrink-0'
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
          width={22}
          className='block h-[24px] w-auto'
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
            className='cursor-text truncate text-[13px] font-medium text-foreground group-hover:border-b group-hover:border-foreground-muted/20'
          >
            {name}
          </span>
        )}
        <span className='truncate text-[11px] text-foreground-muted'>Personal Team</span>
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
      className='text-[13px] font-medium text-foreground bg-transparent border-none focus:outline-none flex-1 min-w-0'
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
      <div className='flex items-center w-full px-3 pt-3 pb-2 gap-1'>
        <button
          type='button'
          onClick={() => onBrowserChange('layers')}
          className={`text-[12px] font-semibold text-foreground-secondary cursor-pointer transition-opacity ${
            browser === 'layers' ? 'opacity-100' : 'opacity-35 hover:opacity-70'
          }`}
        >
          Layers
        </button>
        <span className='text-[12px] text-foreground-muted opacity-35 select-none'>/</span>
        <button
          type='button'
          onClick={() => onBrowserChange('assets')}
          className={`text-[12px] font-semibold text-foreground-secondary cursor-pointer transition-opacity ${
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
