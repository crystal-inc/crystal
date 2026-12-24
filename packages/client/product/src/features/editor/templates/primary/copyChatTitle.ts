import { notify } from '@repo/ui-kit/feedback/notify';

export async function copyChatTitle(title: string) {
  try {
    await navigator.clipboard.writeText(title);
    notify('Chat title copied');
  } catch {
    notify('Could not copy the chat title', { severity: 'error' });
  }
}
