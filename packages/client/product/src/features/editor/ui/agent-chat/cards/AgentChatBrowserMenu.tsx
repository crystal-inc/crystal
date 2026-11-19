import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { ChevronDown, Copy, Globe } from '@repo/ui-kit/icons';
import type { ExternalBrowserHost } from '@/platform';
import { CrystalMark } from '@/shared/components/CrystalMark';

type MenuProps = Readonly<{
  url: string;
  resolveUrl?: () => Promise<string>;
  disabled: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  onOpenInCrystal: () => void;
}>;

/** Only the browser action has destinations; other cards keep one primary button. */
export function AgentChatBrowserMenu({
  browsers,
  ...props
}: MenuProps & Readonly<{ browsers?: ExternalBrowserHost }>) {
  return browsers ? (
    <InstalledBrowserMenu {...props} browsers={browsers} />
  ) : (
    <BrowserMenu {...props} />
  );
}

function BrowserMenu({
  url,
  resolveUrl,
  disabled,
  run,
  onOpenInCrystal,
  children,
}: MenuProps & Readonly<{ children?: ReactNode }>) {
  const copyLink = async () => {
    const clipboard = navigator.clipboard;
    if (!resolveUrl) return clipboard.writeText(url);
    if (typeof ClipboardItem === 'undefined' || !clipboard.write)
      return clipboard.writeText(await resolveUrl());

    // WebKit needs the clipboard write during the click, even if its data arrives later.
    const link = resolveUrl();
    const text = link.then(
      (value) => new Blob([value], { type: 'text/plain' }),
    );
    await Promise.all([
      link,
      clipboard.write([new ClipboardItem({ 'text/plain': text })]),
    ]);
  };
  return (
    <ContextMenu appearance='inverted'>
      <ContextMenu.ButtonTrigger
        label='Open in another browser'
        disabled={disabled}
        className='flex h-[31px] w-7 items-center justify-center rounded-r-[7px] border-l border-app-inverted-foreground/15 bg-app-inverted text-app-inverted-foreground hover:brightness-110 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-foreground'
      >
        <ChevronDown size={13} aria-hidden='true' />
      </ContextMenu.ButtonTrigger>
      <ContextMenu.Content className='min-w-[220px]'>
        <ContextMenu.Item
          icon={<CrystalMark solid />}
          onSelect={onOpenInCrystal}
        >
          Crystal
        </ContextMenu.Item>
        {children}
        <ContextMenu.Separator />
        <ContextMenu.Item
          icon={<Copy size={14} />}
          onSelect={() => void run(copyLink)}
        >
          Copy link
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}

function InstalledBrowserMenu({
  browsers,
  ...props
}: MenuProps & Readonly<{ browsers: ExternalBrowserHost }>) {
  const protocol = new URL(props.url).protocol;
  // Query when the card renders. Keep one list per web scheme in the app cache.
  // The probe URL is only used for OS registration lookup; opening uses the real URL.
  const query = useQuery({
    queryKey: ['external-browsers', protocol],
    queryFn: () => browsers.list(`${protocol}//example.invalid/`),
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });

  return (
    <BrowserMenu {...props}>
      {query.data ? (
        query.data.map((browser) => (
          <ContextMenu.Item
            key={browser.id}
            icon={
              browser.icon ? (
                <img
                  src={browser.icon}
                  alt=''
                  className='size-4 object-contain'
                />
              ) : (
                <Globe size={14} />
              )
            }
            onSelect={() =>
              void props.run(async () => {
                const url = props.resolveUrl
                  ? await props.resolveUrl()
                  : props.url;
                await browsers.open(url, browser.id);
              })
            }
          >
            {browser.name}
          </ContextMenu.Item>
        ))
      ) : query.isError ? (
        <ContextMenu.Item onSelect={() => void query.refetch()}>
          Could not load browsers. Retry
        </ContextMenu.Item>
      ) : (
        <ContextMenu.Item disabled onSelect={() => undefined}>
          Loading browsers…
        </ContextMenu.Item>
      )}
    </BrowserMenu>
  );
}
