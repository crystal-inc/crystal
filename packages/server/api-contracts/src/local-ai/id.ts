import { z } from 'zod';

export const LocalAiIdSchema = z.string().trim().min(1).max(512);
