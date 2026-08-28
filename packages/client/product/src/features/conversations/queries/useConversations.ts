import { useQuery } from '@tanstack/react-query';
import { useConversationService } from '../context/ConversationContext';
import { conversationQueryKeys } from './queryKeys';

export function useConversations() {
  const { application, queryOptions } = useConversationService();
  return useQuery({
    queryKey: conversationQueryKeys.all,
    queryFn: () => application.list(),
    ...queryOptions,
  });
}
