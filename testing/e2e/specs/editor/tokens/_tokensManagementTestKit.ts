import {
  findAllByAccessibleName,
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../../../harness/core/accessibility/element.ts';
import type { Harness } from '../../../harness/index.ts';

async function hasControl(harness: Harness, name: string): Promise<boolean> {
  return (
    (
      await findAllByAccessibleName(
        harness.target,
        harness.automationProfile,
        name,
      )
    ).length > 0
  );
}

async function leaveView(harness: Harness, backControl: string): Promise<void> {
  if (!(await hasControl(harness, backControl))) return;
  await harness.input.clickControl(
    await waitForUniqueByAccessibleName(
      harness.target,
      harness.automationProfile,
      backControl,
    ),
  );
  await waitForAbsentByAccessibleName(
    harness.target,
    harness.automationProfile,
    backControl,
  );
}

/** Reach Set and Theme configuration from the List, Table, or a Set editor. */
export async function openTokensManagement(harness: Harness): Promise<void> {
  await leaveView(harness, 'Back to Manage');
  if (!(await hasControl(harness, 'Back to tokens'))) {
    await harness.input.clickControl(
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Manage',
      ),
    );
  }
  await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Add token set',
  );
}

export async function closeTokensManagement(harness: Harness): Promise<void> {
  await leaveView(harness, 'Back to Manage');
  await leaveView(harness, 'Back to tokens');
}

export async function withTokensManagement<T>(
  harness: Harness,
  body: () => Promise<T>,
): Promise<T> {
  await openTokensManagement(harness);
  try {
    return await body();
  } finally {
    await closeTokensManagement(harness);
  }
}
