import type { ConversationApplication } from './application/createConversationApplication';
import type { ProductQueryOptions } from '@/shared/types/productDataOptions';

export interface ConversationService {
  application: ConversationApplication;
  queryOptions: ProductQueryOptions;
}
