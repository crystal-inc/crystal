export const conversationQueryKeys = {
  all: ['conversations'] as const,
  detail: (conversationId: string) =>
    ['conversations', 'detail', conversationId] as const,
};
