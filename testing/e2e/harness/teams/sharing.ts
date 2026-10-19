import { readE2EAccount } from '../../config/e2eAccount.ts';
import {
  waitForMessageTo,
  messageLinkForPath,
  messageIdsTo,
} from '../../services/authStack/mailpit.ts';
import { teamsUi, TEAMS_TIMEOUT, type TeamsBrowser } from './catalog.ts';

export async function deliveredInvitation(
  email: string,
  excludeIds: readonly string[] = [],
): Promise<URL> {
  const message = await waitForMessageTo({
    mailpitApiOrigin: readE2EAccount().mailpitApiOrigin,
    to: email,
    subjectIncludes: 'invited to Crystal',
    timeoutMs: TEAMS_TIMEOUT,
    excludeIds,
  });
  return messageLinkForPath(message.text, '/invitations');
}
export async function acceptInvitation(
  email: string,
  driver?: TeamsBrowser,
  delivered?: URL,
): Promise<void> {
  const ui = teamsUi(driver);
  const link = delivered ?? (await deliveredInvitation(email));
  await ui.openLink(link.href);
  await ui.screen('Invitation');
  await ui.click('Accept invitation');
  await ui.driver
    .$('[aria-label="Invitation"]')
    .waitForDisplayed({ reverse: true, timeout: TEAMS_TIMEOUT });
}

export async function inviteToFile(
  email: string,
  driver?: TeamsBrowser,
): Promise<void> {
  const ui = teamsUi(driver);
  await ui.click('Share');
  await ui.screen('Share');
  await ui.click('Invite by email');
  await ui.screen('Invite to resource');
  await ui.fill('Email address', email);
  await ui.click('Send invitation');
  await ui.driver
    .$('[aria-label="Invite to resource"]')
    .waitForDisplayed({ reverse: true, timeout: TEAMS_TIMEOUT });
  await ui.click('Close');
}

export async function inviteToTeam(
  email: string,
  teamId: string,
  role: 'Member' | 'Admin' = 'Member',
  driver?: TeamsBrowser,
): Promise<URL> {
  const ui = teamsUi(driver);
  const previous = await messageIdsTo(readE2EAccount().mailpitApiOrigin, email);
  await ui.navigate(`/teams/${teamId}/settings/invitations`);
  await ui.screen('Invite a team member');
  await ui.fill('Email', email);
  await ui.select('Invitation role', role);
  await ui.click('Send invitation');
  return deliveredInvitation(email, previous);
}
export async function inviteToProject(
  email: string,
  level: 'Can view' | 'Can edit',
  driver?: TeamsBrowser,
): Promise<URL> {
  const ui = teamsUi(driver);
  const previous = await messageIdsTo(readE2EAccount().mailpitApiOrigin, email);
  await ui.click('Share project…');
  await ui.screen('Share');
  await ui.click('Invite by email');
  await ui.fill('Email address', email);
  await ui.select('Access', level);
  await ui.click('Send invitation');
  await ui.driver
    .$('[aria-label="Invite to resource"]')
    .waitForDisplayed({ reverse: true, timeout: TEAMS_TIMEOUT });
  await ui.click('Close');
  return deliveredInvitation(email, previous);
}
