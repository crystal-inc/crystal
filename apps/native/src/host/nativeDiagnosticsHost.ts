import type { ClientHost } from '@repo/product/platform';
import { z } from 'zod';
import {
  isJournalCheckpointRunning,
  onJournalCheckpointChange,
  textCoreMegabytes,
} from './pageMemory';
const metadata = z
  .array(
    z
      .object({
        eventId: z.string().min(1).max(64),
        size: z
          .number()
          .int()
          .min(0)
          .max(16 * 1024 * 1024),
        owner: z.string().max(512).nullable(),
        release: z.string().max(128),
        consent: z
          .object({
            accountGeneration: z.number().int().nonnegative().safe(),
            deviceGeneration: z.number().int().nonnegative().safe(),
            deviceId: z.string().uuid(),
          })
          .strict()
          .optional(),
      })
      .strict(),
  )
  .max(20);
const code = z.string().max(32);
const count = z.number().int().safe().nonnegative();
export function createNativeDiagnosticsHost(
  invoke: (
    command: string,
    input?: Record<string, unknown>,
  ) => Promise<unknown>,
): NonNullable<ClientHost['nativeDiagnostics']> {
  type ReadPageState = Parameters<
    NonNullable<NonNullable<ClientHost['nativeDiagnostics']>['reportPageState']>
  >[0];
  let readPageState: ReadPageState | undefined;
  const sendPageState = async (read: ReadPageState) => {
    await invoke('report_page_state', {
      state: {
        ...read(),
        textCoreMb: textCoreMegabytes(),
        checkpointRunning: isJournalCheckpointRunning(),
      },
    });
  };
  return {
    async reportPageState(read) {
      if (!readPageState)
        onJournalCheckpointChange(() => {
          if (readPageState) void sendPageState(readPageState).catch(() => {});
        });
      readPageState = read;
      await sendPageState(read);
    },
    async syncWebContentDiagnostic(receipt) {
      return z
        .object({
          eventId: z.string().regex(/^[0-9a-f]{32}$/),
          timestamp: count,
          reason: code,
          platform: code,
          windowState: code.nullable(),
          memoryPressure: code.nullable(),
          recovery: code.nullable(),
          appAgeMs: count,
          pageAgeMs: count.nullable(),
          pageMemoryMb: count.nullable(),
          losses: count,
          recoveredAfterMs: count,
          largeMemory: z.boolean().nullable(),
          outOfSightMs: count.nullable(),
          pageState: z
            .object({
              ageMs: count,
              fileOpen: z.boolean(),
              fileLayers: count.nullable(),
              filesOpened: count,
              closedFilesInMemory: count,
              agentWorking: z.boolean(),
              textCoreMb: count,
              checkpointRunning: z.boolean(),
            })
            .strict()
            .nullable(),
        })
        .strict()
        .nullable()
        .parse(await invoke('sync_web_content_diagnostic', { receipt }));
    },
    async setIdentity(authorization) {
      await invoke('native_crash_set_identity', { authorization });
    },
    async setPrivacyPolicy(policy) {
      await invoke('native_crash_set_privacy_policy', { policy });
    },
    async pending() {
      return metadata.parse(await invoke('native_crash_pending'));
    },
    async upload(eventId, authorization) {
      await invoke('native_crash_upload', { eventId, authorization });
    },
  };
}
