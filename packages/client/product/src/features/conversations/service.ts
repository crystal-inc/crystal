import type { ConversationApplication } from './application/createConversationApplication';
import type { ProductQueryOptions } from '@/shared/types/productDataOptions';
import type { ConversationRuntime } from './runtime/ConversationRuntime';
import type { AiExecutionService } from '@/features/ai-agent/aiExecutionService';

export interface ConversationService {
  application: ConversationApplication;
  queryOptions: ProductQueryOptions;
  runtime?: ConversationRuntime;
  aiExecution?: AiExecutionService;
}
