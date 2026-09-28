import { createContext, use, type ReactNode } from 'react';
import type { ConversationService } from '../service';

const ConversationContext = createContext<ConversationService | null>(null);

export function ConversationProvider({
  service,
  children,
}: {
  service: ConversationService;
  children: ReactNode;
}) {
  return <ConversationContext value={service}>{children}</ConversationContext>;
}

export function useConversationService(): ConversationService {
  const service = use(ConversationContext);
  if (!service) {
    throw new Error(
      'useConversationService must be used within <ConversationProvider>',
    );
  }
  return service;
}

export function useOptionalConversationService(): ConversationService | null {
  return use(ConversationContext);
}
