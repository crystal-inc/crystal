import { describe, expect, it } from 'vitest';
import { AgentArtifactSchema } from '../../src/agent/artifacts';
import { AgentChatComponentSchema } from '../../src/agent/chat-components';
import {
  ANALYTICS_FEATURES,
  AnalyticsDataSchema,
  ProductAnalyticsEventSchema,
} from '../../src/product-analytics/contract';

// Literal records admitted by the pre-retirement chat and analytics contracts.
const card = {
  component: 'action-card',
  title: 'Preview',
  action: { type: 'open-focus', pageId: 'p1', nodeId: 'n1' },
};
const event = {
  schemaVersion: 1,
  eventId: '00000000-0000-4000-8000-000000000001',
  occurredAt: '2026-11-13T12:00:00Z',
  installId: '00000000-0000-4000-8000-000000000002',
  launchId: '00000000-0000-4000-8000-000000000003',
  platform: 'macos',
  build: '1.0.0',
  storage: 'local',
  actor: 'human',
  data: { type: 'feature.used', feature: 'focus-mode' },
};

describe('retired Focus compatibility', () => {
  it('reads a historical card while refusing to author that retired action', () => {
    const artifact = { kind: 'ui', id: 'ui:old', references: [], ...card };
    expect(AgentArtifactSchema.parse(artifact)).toEqual(artifact);
    expect(AgentChatComponentSchema.safeParse(card).success).toBe(false);
    expect(
      AgentArtifactSchema.safeParse({
        ...artifact,
        action: { ...card.action, execute: 'run' },
      }).success,
    ).toBe(false);
    expect(
      AgentArtifactSchema.safeParse({
        ...artifact,
        action: { ...card.action, nodeId: '' },
      }).success,
    ).toBe(false);
  });

  it('accepts an old queued analytics event without offering the retired feature to writers', () => {
    expect(ProductAnalyticsEventSchema.parse(event)).toEqual(event);
    expect(ANALYTICS_FEATURES).not.toContain('focus-mode');
    expect(AnalyticsDataSchema.safeParse(event.data).success).toBe(false);
    expect(
      ProductAnalyticsEventSchema.safeParse({
        ...event,
        data: { ...event.data, feature: 'unknown-feature' },
      }).success,
    ).toBe(false);
    expect(
      ProductAnalyticsEventSchema.safeParse({
        ...event,
        data: { ...event.data, extra: true },
      }).success,
    ).toBe(false);
  });
});
