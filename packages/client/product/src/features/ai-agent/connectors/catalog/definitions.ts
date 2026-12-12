import {
  MANAGED_PROVIDER_IDENTITIES,
  type AcpAgentId,
  type AgentCatalogEntry,
  type DeviceAgentAdapterId,
  type ManagedProvider,
} from '@repo/api-contracts';

/** A native provider's method is `subscription` or `api`; an ACP agent's is its catalog method's id. */
export interface ProviderConnectorMethod<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
  readonly connectLabel: string;
  /** The method signs in with an API key the user types: the key field shows. */
  readonly takesApiKey?: true;
}

export interface ProviderConnectorDefinition<
  Provider extends ManagedProvider | AcpAgentId = ManagedProvider,
  Method extends string = 'subscription' | 'api',
> {
  readonly provider: Provider;
  /** Native providers only. */
  readonly adapterId?: DeviceAgentAdapterId;
  readonly name: string;
  readonly company: string;
  readonly apiKeyLabel: string;
  readonly defaultMethod: Method;
  readonly methods: readonly ProviderConnectorMethod<Method>[];
}

export type AcpConnectorDefinition = ProviderConnectorDefinition<
  AcpAgentId,
  string
>;

const CONNECTION_METHODS = [
  {
    id: 'subscription',
    label: 'Subscription',
    connectLabel: 'Connect with subscription',
  },
  {
    id: 'api',
    label: 'Direct API',
    connectLabel: 'Connect with API',
    takesApiKey: true,
  },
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

/**
 * An ACP agent's connector, from its catalog entry: one card per `agent`-kind sign-in method, named
 * by the agent, then `Direct API` when the agent has an API-key method. A terminal method has no
 * card: the agent signs in there by the command its row shows. Pass an ACP entry only.
 */
export function acpConnectorDefinition(
  entry: AgentCatalogEntry,
): AcpConnectorDefinition {
  const signInMethods = entry.signInMethods ?? [];
  const methods: ProviderConnectorMethod[] = signInMethods
    .filter((method) => method.kind === 'agent')
    .map((method) => ({
      id: method.id,
      label: method.name,
      connectLabel: method.name,
    }));
  const keyMethod = signInMethods.find((method) => method.kind === 'api-key');
  if (keyMethod)
    methods.push({
      id: keyMethod.id,
      label: 'Direct API',
      connectLabel: 'Connect with API',
      takesApiKey: true,
    });
  return {
    // The caller lists the catalog's ACP entries only.
    provider: entry.id as AcpAgentId,
    name: entry.displayName,
    company: entry.description ?? '',
    apiKeyLabel: `${entry.displayName} API key`,
    defaultMethod: methods[0]?.id ?? '',
    methods,
  };
}
