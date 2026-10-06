import {
  MANAGED_PROVIDER_IDENTITIES,
  type DeviceAgentAdapterId,
  type ManagedProvider,
  type ProviderConnectionRequest,
} from '@repo/api-contracts';

type ConnectionMethod = Extract<
  ProviderConnectionRequest,
  { action: 'start' }
>['method'];

export interface ProviderConnectorDefinition {
  readonly provider: ManagedProvider;
  readonly adapterId: DeviceAgentAdapterId;
  readonly name: string;
  readonly company: string;
  readonly apiKeyLabel: string;
  readonly defaultMethod: ConnectionMethod;
  readonly methods: readonly {
    readonly id: ConnectionMethod;
    readonly label: string;
    readonly connectLabel: string;
  }[];
}

const CONNECTION_METHODS = [
  {
    id: 'subscription',
    label: 'Subscription',
    connectLabel: 'Connect with subscription',
  },
  { id: 'api', label: 'Direct API', connectLabel: 'Connect with API' },
] as const satisfies ProviderConnectorDefinition['methods'];

const PRESENTATION = {
  codex: {
    name: 'Codex',
    company: 'OpenAI',
    apiKeyLabel: 'OpenAI API key',
  },
  claude: {
    name: 'Claude Code',
    company: 'Anthropic',
    apiKeyLabel: 'Anthropic API key',
  },
} satisfies Record<
  ManagedProvider,
  Pick<ProviderConnectorDefinition, 'name' | 'company' | 'apiKeyLabel'>
>;

export const PROVIDER_CONNECTORS: readonly ProviderConnectorDefinition[] =
  MANAGED_PROVIDER_IDENTITIES.map(({ id, adapterId }) => ({
    provider: id,
    adapterId,
    ...PRESENTATION[id],
    defaultMethod: 'subscription',
    methods: CONNECTION_METHODS,
  }));
