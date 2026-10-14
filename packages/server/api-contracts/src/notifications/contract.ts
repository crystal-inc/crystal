import { oc } from '@orpc/contract';
import { z } from 'zod';
import {
  okSchema,
  pageInputSchema,
  pageSchema,
  resourceIdSchema,
} from '../catalog/types';
import { notificationRecordSchema, teamActivityEventSchema } from './types';

export const listNotificationsSchema = z
  .object({ page: pageInputSchema })
  .strict();
export const markNotificationReadSchema = z
  .object({ notificationId: resourceIdSchema })
  .strict();
export const teamActivityInputSchema = z
  .object({ teamId: resourceIdSchema, page: pageInputSchema })
  .strict();
export const notificationsContract = {
  list: oc
    .input(listNotificationsSchema)
    .output(pageSchema(notificationRecordSchema)),
  markRead: oc.input(markNotificationReadSchema).output(okSchema),
  teamActivity: oc
    .input(teamActivityInputSchema)
    .output(pageSchema(teamActivityEventSchema)),
};

export type ListNotificationsInput = z.infer<typeof listNotificationsSchema>;

export type MarkNotificationReadInput = z.infer<
  typeof markNotificationReadSchema
>;

export type TeamActivityInput = z.infer<typeof teamActivityInputSchema>;
