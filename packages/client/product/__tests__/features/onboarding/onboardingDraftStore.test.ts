import { describe, expect, it } from 'vitest';
import { EMPTY_ONBOARDING_ANSWERS } from '@repo/api-contracts';
import {
  createOnboardingDraftStore,
  type PendingOnboarding,
} from '@/features/onboarding/core/onboardingDraftStore';

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const now = Date.parse('2026-10-02T12:00:00.000Z');
const sevenDays = 7 * 24 * 60 * 60 * 1000;
const accountKey = 'crystal:onboarding-draft:v1:account-a';
const otherAccountKey = 'crystal:onboarding-draft:v1:account-b';
const initialState: PendingOnboarding = {
  status: 'pending',
  version: 1,
  revision: 3,
  currentStep: 'role',
  answers: { ...EMPTY_ONBOARDING_ANSWERS },
};
const partialDraft: PendingOnboarding = {
  ...initialState,
  currentStep: 'tools',
  answers: {
    ...EMPTY_ONBOARDING_ANSWERS,
    role: 'other',
    roleOther: 'Designer & developer 🌱',
    discoverySource: 'friends_colleagues',
    workContext: 'freelancer',
    tools: ['figma', 'other'],
    toolsOther: 'My tools',
  },
};

function createStorage(): DraftStorage {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
}
function createStore(storage: DraftStorage, userId = 'account-a') {
  return createOnboardingDraftStore(userId, {
    getStorage: () => storage,
    now: () => now,
  });
}
function envelope(pending: unknown = partialDraft, savedAt = now) {
  return { schemaVersion: 1, savedAt, pending };
}

describe('onboarding draft store', () => {
  it('restores answers and current progress after recreating the account store', () => {
    const storage = createStorage();
    createStore(storage).save(partialDraft);

    expect(createStore(storage).load(initialState)).toEqual(partialDraft);
  });

  it('returns the server state when this account has no draft', () => {
    expect(createStore(createStorage()).load(initialState)).toBe(initialState);
  });

  it('keeps each account draft isolated when saving, loading, and clearing', () => {
    const storage = createStorage();
    const firstAccount = createStore(storage);
    const secondAccount = createStore(storage, 'account-b');
    firstAccount.save(partialDraft);
    expect(secondAccount.load(initialState)).toBe(initialState);

    const secondDraft: PendingOnboarding = {
      ...initialState,
      currentStep: 'discovery_source',
      answers: { ...initialState.answers, role: 'founder' },
    };
    secondAccount.save(secondDraft);
    firstAccount.clear();

    expect(firstAccount.load(initialState)).toBe(initialState);
    expect(secondAccount.load(initialState)).toEqual(secondDraft);
  });

  it('encodes account IDs without allowing a key suffix to alias another account', () => {
    const storage = createStorage();
    createStore(storage, 'account/a:b').save(partialDraft);
    expect(
      storage.getItem('crystal:onboarding-draft:v1:account%2Fa%3Ab'),
    ).not.toBeNull();
    expect(createStore(storage, 'account%2Fa%3Ab').load(initialState)).toBe(
      initialState,
    );
  });

  const invalidDrafts: [string, string][] = [
    ['corrupt JSON', '{'],
    ['null JSON', 'null'],
    [
      'unknown storage schema',
      JSON.stringify({ ...envelope(), schemaVersion: 2 }),
    ],
    [
      'unknown questionnaire version',
      JSON.stringify(envelope({ ...partialDraft, version: 2 })),
    ],
    [
      'older server revision',
      JSON.stringify(envelope({ ...partialDraft, revision: 2 })),
    ],
    [
      'newer server revision',
      JSON.stringify(envelope({ ...partialDraft, revision: 4 })),
    ],
    [
      'expired snapshot',
      JSON.stringify(envelope(partialDraft, now - sevenDays)),
    ],
    ['future snapshot', JSON.stringify(envelope(partialDraft, now + 1))],
    [
      'missing timestamp',
      JSON.stringify({ schemaVersion: 1, pending: partialDraft }),
    ],
    [
      'invalid timestamp',
      JSON.stringify({ ...envelope(), savedAt: 'yesterday' }),
    ],
    [
      'unknown step',
      JSON.stringify(envelope({ ...partialDraft, currentStep: 'invalid' })),
    ],
    [
      'inapplicable company step',
      JSON.stringify(envelope({ ...partialDraft, currentStep: 'company' })),
    ],
    [
      'invalid answer',
      JSON.stringify(
        envelope({
          ...partialDraft,
          answers: { ...partialDraft.answers, role: 'invalid' },
        }),
      ),
    ],
    [
      'missing answer field',
      JSON.stringify(
        envelope({ ...partialDraft, answers: { role: 'founder' } }),
      ),
    ],
    [
      'unexpected envelope fields',
      JSON.stringify({ ...envelope(), email: 'unexpected@example.test' }),
    ],
    [
      'unexpected state fields',
      JSON.stringify(
        envelope({ ...partialDraft, accessToken: 'unexpected-token' }),
      ),
    ],
    [
      'unexpected answer fields',
      JSON.stringify(
        envelope({
          ...partialDraft,
          answers: {
            ...partialDraft.answers,
            sessionToken: 'unexpected-token',
          },
        }),
      ),
    ],
    [
      'completed state',
      JSON.stringify(
        envelope({
          status: 'completed',
          version: 1,
          revision: 3,
          answers: partialDraft.answers,
          completedAt: '2026-10-02T12:00:00.000Z',
        }),
      ),
    ],
    [
      'not-required state',
      JSON.stringify(envelope({ status: 'not_required' })),
    ],
  ];

  it.each(invalidDrafts)(
    'discards %s while preserving other account data',
    (_name, serialized) => {
      const storage = createStorage();
      storage.setItem(accountKey, serialized);
      storage.setItem(otherAccountKey, 'other-account-draft');
      storage.setItem('unrelated-preference', 'keep');

      expect(createStore(storage).load(initialState)).toBe(initialState);
      expect(storage.getItem(accountKey)).toBeNull();
      expect(storage.getItem(otherAccountKey)).toBe('other-account-draft');
      expect(storage.getItem('unrelated-preference')).toBe('keep');
    },
  );

  it('restores a draft immediately before its seven-day expiration', () => {
    const storage = createStorage();
    storage.setItem(
      accountKey,
      JSON.stringify(envelope(partialDraft, now - sevenDays + 1)),
    );
    expect(createStore(storage).load(initialState)).toEqual(partialDraft);
  });

  it('restores the company step when the saved answers require it', () => {
    const storage = createStorage();
    const companyDraft: PendingOnboarding = {
      ...partialDraft,
      currentStep: 'company',
      answers: { ...partialDraft.answers, workContext: 'company_employee' },
    };
    createStore(storage).save(companyDraft);
    expect(createStore(storage).load(initialState)).toEqual(companyDraft);
  });

  it('does not access storage when constructed', () => {
    let storageRequests = 0;
    const store = createOnboardingDraftStore('account-a', {
      getStorage: () => {
        storageRequests += 1;
        throw new DOMException('Storage blocked', 'SecurityError');
      },
    });
    expect(storageRequests).toBe(0);
    expect(store.load(initialState)).toBe(initialState);
    expect(() => store.save(partialDraft)).not.toThrow();
    expect(() => store.clear()).not.toThrow();
  });

  it('can be constructed and used without a browser window', () => {
    const store = createOnboardingDraftStore('account-a');
    expect(store.load(initialState)).toBe(initialState);
    expect(() => store.save(partialDraft)).not.toThrow();
    expect(() => store.clear()).not.toThrow();
  });

  it('falls back to server state when storage reads throw', () => {
    const storage: DraftStorage = {
      ...createStorage(),
      getItem: () => {
        throw new DOMException('Storage blocked', 'SecurityError');
      },
    };
    expect(createStore(storage).load(initialState)).toBe(initialState);
  });

  it('does not keep an in-memory duplicate when writing exceeds storage quota', () => {
    const storage: DraftStorage = {
      ...createStorage(),
      setItem: () => {
        throw new DOMException('Storage is full', 'QuotaExceededError');
      },
    };
    const store = createStore(storage);
    expect(() => store.save(partialDraft)).not.toThrow();
    expect(store.load(initialState)).toBe(initialState);
  });

  it('ignores removal failures when discarding an invalid draft or clearing it', () => {
    const storage = createStorage();
    storage.setItem(accountKey, '{');
    const blockedRemoval: DraftStorage = {
      ...storage,
      removeItem: () => {
        throw new DOMException('Storage blocked', 'SecurityError');
      },
    };
    const store = createStore(blockedRemoval);
    expect(store.load(initialState)).toBe(initialState);
    expect(() => store.clear()).not.toThrow();
  });
});
