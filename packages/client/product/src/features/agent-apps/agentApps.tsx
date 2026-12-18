import type { McpSetupClient } from '@repo/api-contracts/mcp-host/client-setup';
import {
  AppWindow,
  Braces,
  Code,
  Command,
  Component,
  Computer,
  Diamond,
  Frame,
  Puzzle,
  Rocket,
  Sparks,
  Star,
  XLogo,
  type IconComponent,
} from '@repo/ui-kit/icons';
import { AiProviderLogo } from '@/features/ai-agent/connectors/ui/AiProviderLogo';
import type { McpClientSetupHost } from '@/platform';
import { AppMark } from '@/shared/components/AppMark';
import { AGENT_APP_MARKS, AGENT_APP_PICTURES } from './agentAppMarks';
import { MANUAL_CLIENTS, type ManualClient } from './manualInstructions';

export interface ClientPresentation {
  readonly name: string;
  readonly detail: string;
  readonly mark: { readonly provider: 'claude' | 'codex' } | IconComponent;
}

export const CLIENTS: Readonly<Record<McpSetupClient, ClientPresentation>> = {
  'claude-code': {
    name: 'Claude Code',
    detail: 'Terminal agent',
    mark: { provider: 'claude' },
  },
  codex: { name: 'Codex', detail: 'CLI and app', mark: { provider: 'codex' } },
  // Cursor's desktop app is Grok Build now; its settings stay where Cursor kept them.
  cursor: { name: 'Grok Build', detail: 'Formerly Cursor', mark: Braces },
  'claude-desktop': {
    name: 'Claude',
    detail: 'Desktop app',
    mark: { provider: 'claude' },
  },
  vscode: { name: 'VS Code', detail: 'Code editor', mark: Code },
  gemini: { name: 'Gemini CLI', detail: 'Terminal agent', mark: Sparks },
  windsurf: { name: 'Windsurf', detail: 'Code editor', mark: AppWindow },
  antigravity: { name: 'Antigravity', detail: 'Code editor', mark: Rocket },
  kiro: { name: 'Kiro', detail: 'Code editor', mark: Diamond },
  copilot: { name: 'Copilot CLI', detail: 'Terminal agent', mark: Command },
  cline: { name: 'Cline', detail: 'Editor agent', mark: Component },
  opencode: { name: 'opencode', detail: 'Terminal agent', mark: Computer },
  vibe: { name: 'Mistral Vibe', detail: 'Terminal agent', mark: Star },
  muse: { name: 'Muse Code', detail: 'Terminal agent', mark: Sparks },
  grok: { name: 'Grok Build CLI', detail: 'Terminal agent', mark: XLogo },
  qwen: { name: 'Qwen Code', detail: 'Terminal agent', mark: Sparks },
  zed: { name: 'Zed', detail: 'Code editor', mark: Frame },
  amp: { name: 'Amp', detail: 'Terminal agent', mark: Command },
  bob: { name: 'IBM Bob', detail: 'Code editor', mark: Code },
  codebuddy: { name: 'CodeBuddy', detail: 'Terminal agent', mark: Command },
  codewhale: { name: 'Codewhale', detail: 'Terminal agent', mark: Command },
  commandcode: {
    name: 'Command Code',
    detail: 'Terminal agent',
    mark: Command,
  },
  continue: { name: 'Continue', detail: 'Editor agent', mark: Component },
  cortex: { name: 'Cortex Code', detail: 'Snowflake agent', mark: Command },
  crush: { name: 'Crush', detail: 'Terminal agent', mark: Command },
  deepagents: { name: 'Deep Agents', detail: 'Terminal agent', mark: Command },
  deepcode: { name: 'DeepCode', detail: 'Terminal agent', mark: Command },
  devin: { name: 'Devin', detail: 'Terminal agent', mark: Command },
  factory: { name: 'Factory Droid', detail: 'Terminal agent', mark: Command },
  firebender: { name: 'Firebender', detail: 'Editor agent', mark: Component },
  gajae: { name: 'Gajae Code', detail: 'Terminal agent', mark: Command },
  'gitlab-duo': { name: 'GitLab Duo', detail: 'Terminal agent', mark: Command },
  jcode: { name: 'jcode', detail: 'Terminal agent', mark: Command },
  kilo: { name: 'Kilo Code', detail: 'Editor agent', mark: Component },
  kimi: { name: 'Kimi Code', detail: 'Terminal agent', mark: Command },
  mimo: { name: 'MiMo Code', detail: 'Terminal agent', mark: Command },
  omp: { name: 'oh-my-pi', detail: 'Terminal agent', mark: Command },
  openhands: { name: 'OpenHands', detail: 'Terminal agent', mark: Command },
  pi: { name: 'Pi', detail: 'Terminal agent', mark: Command },
  rovodev: { name: 'Rovo Dev', detail: 'Terminal agent', mark: Command },
  tabnine: { name: 'Tabnine', detail: 'Terminal agent', mark: Command },
  xum: { name: 'Xum', detail: 'Terminal agent', mark: Command },
  zcode: { name: 'ZCode', detail: 'Terminal agent', mark: Command },
  zero: { name: 'Zero', detail: 'Terminal agent', mark: Command },
  maki: { name: 'Maki', detail: 'Terminal agent', mark: Command },
  reasonix: { name: 'Reasonix', detail: 'Terminal agent', mark: Command },
  goose: { name: 'Goose', detail: 'Agent', mark: Command },
  hermes: { name: 'Hermes', detail: 'Agent', mark: Command },
  auggie: { name: 'Auggie CLI', detail: 'Terminal agent', mark: Command },
  autohand: { name: 'Autohand Code', detail: 'Terminal agent', mark: Command },
  'crow-cli': { name: 'Crow CLI', detail: 'Terminal agent', mark: Command },
  dimcode: { name: 'DimCode', detail: 'Terminal agent', mark: Command },
  junie: { name: 'Junie', detail: 'Terminal agent', mark: Command },
  kimchi: { name: 'Kimchi', detail: 'Terminal agent', mark: Command },
  'minimax-code': {
    name: 'MiniMax Code',
    detail: 'Terminal agent',
    mark: Command,
  },
  nova: { name: 'Nova', detail: 'Terminal agent', mark: Command },
  poolside: { name: 'Poolside', detail: 'Terminal agent', mark: Command },
  qoder: { name: 'Qoder CLI', detail: 'Terminal agent', mark: Command },
  sigit: { name: 'siGit Code', detail: 'Terminal agent', mark: Command },
  stakpak: { name: 'Stakpak', detail: 'Terminal agent', mark: Command },
};

/** The manual setup's tabs: the most used apps, then any other app. */
export const MANUAL: Readonly<
  Record<ManualClient, Pick<ClientPresentation, 'name' | 'mark'>>
> = {
  'claude-code': CLIENTS['claude-code'],
  codex: CLIENTS.codex,
  cursor: CLIENTS.cursor,
  vscode: CLIENTS.vscode,
  gemini: CLIENTS.gemini,
  antigravity: CLIENTS.antigravity,
  copilot: CLIENTS.copilot,
  other: { name: 'Other', mark: Puzzle },
};

export const isManualClient = (
  client: McpSetupClient,
): client is Extract<McpSetupClient, ManualClient> =>
  (MANUAL_CLIENTS as readonly string[]).includes(client);

/**
 * The apps most people use, in the order a list leads with them; every other app follows, in the
 * catalogue's order.
 */
export const POPULAR_CLIENTS: readonly McpSetupClient[] = [
  'claude-code',
  'codex',
  'cursor',
  'claude-desktop',
  'vscode',
  'gemini',
  'windsurf',
  'antigravity',
  'copilot',
];

/** The agent apps found on this Mac; one query for every surface that lists them. */
export function agentAppsQuery(setup: McpClientSetupHost | null) {
  return {
    queryKey: ['device-agent-setup', 'clients'] as const,
    queryFn: () => setup!.inspect(),
    staleTime: Infinity,
    retry: false,
  };
}

export function ClientMark({
  client,
}: {
  readonly client: McpSetupClient | 'other';
}) {
  const { mark: Mark } = client === 'other' ? MANUAL.other : CLIENTS[client];
  // The app's own logo where there is one; the icon stands in for the rest.
  const brand = client === 'other' ? undefined : AGENT_APP_MARKS[client];
  const picture = client === 'other' ? undefined : AGENT_APP_PICTURES[client];
  return (
    <AppMark>
      {'provider' in Mark ? (
        <AiProviderLogo provider={Mark.provider} />
      ) : brand ? (
        <svg
          focusable='false'
          viewBox={brand.viewBox ?? '0 0 24 24'}
          fill='currentColor'
          fillRule={brand.evenOdd ? 'evenodd' : undefined}
        >
          <g transform={brand.transform}>
            {brand.paths.map((path, index) => (
              <path key={index} d={path.d} fillOpacity={path.opacity} />
            ))}
          </g>
        </svg>
      ) : picture ? (
        <img src={picture} alt='' className='rounded-[3px] grayscale' />
      ) : (
        <Mark />
      )}
    </AppMark>
  );
}

/**
 * The apps that run on another app's settings, said in one short line: up to two by name, the
 * rest counted. `full` names them all, for a tooltip.
 */
export function alsoIn(
  via: readonly string[],
): { short: string; full: string } | null {
  if (via.length === 0) return null;
  const list = (names: readonly string[]) =>
    names.length === 1
      ? names[0]!
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  const full = `Also in ${list(via)}`;
  if (via.length <= 2) return { short: full, full };
  return {
    short: `Also in ${via.slice(0, 2).join(', ')} and ${via.length - 2} more`,
    full,
  };
}
