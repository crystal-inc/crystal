import '../../_setup/clientHost';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FEEDBACK_LIMITS } from '@repo/api-contracts';
import { FeedbackRow } from '@/features/feedback/ui/FeedbackRow';
import { ImageConversionError } from '@/shared/images/convertImage';
import { SidebarContext } from '@/shared/app-shell/sidebar/SidebarContext';

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  notify: vi.fn(),
  convertImage: vi.fn(),
}));
vi.mock('@/shared/api/client', () => ({
  apiClient: { feedback: { send: mocks.send } },
}));
vi.mock('@/shared/images/convertImage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/images/convertImage')>()),
  convertImage: mocks.convertImage,
}));
vi.mock('@repo/ui-kit/feedback/notify', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@repo/ui-kit/feedback/notify')>()),
  notify: mocks.notify,
}));

const image = (name: string) => new File(['x'], name, { type: 'image/png' });
const field = () => screen.getByRole<HTMLTextAreaElement>('textbox');
const kindButton = (name: string) => screen.getByRole('button', { name });
const sendButton = () => screen.getByRole('button', { name: 'Send' });
const paste = (...files: File[]) =>
  fireEvent.paste(field(), { clipboardData: { files } });

async function openDialog() {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SidebarContext value={{ id: 'sidebar', open: true }}>
        <FeedbackRow />
      </SidebarContext>
    </QueryClientProvider>,
  );
  const open = () =>
    user.click(screen.getByRole('button', { name: 'Feedback' }));
  await open();
  return { user, open };
}

beforeEach(() => {
  let count = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(
    () => `blob:${(count += 1)}`,
  );
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  mocks.send.mockResolvedValue({});
  mocks.convertImage.mockResolvedValue({
    bytes: new Uint8Array([1, 2, 3]),
    mimeType: 'image/jpeg',
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mocks.send.mockReset();
  mocks.notify.mockReset();
  mocks.convertImage.mockReset();
});

it('sends the message with its pictures, thanks for it and starts afresh', async () => {
  const { user, open } = await openDialog();
  expect(sendButton()).toHaveProperty('disabled', true);
  await user.click(kindButton('Idea'));
  // Straight on to writing it.
  await user.keyboard('  Lock a token  ');
  const picture = image('canvas.png');
  paste(picture);
  await user.click(sendButton());

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(mocks.send).toHaveBeenCalledWith({
    kind: 'idea',
    message: 'Lock a token',
    images: [expect.any(File)],
  });
  // What goes out is the picture made to fit, not the file itself.
  expect(mocks.convertImage).toHaveBeenCalledWith(
    picture,
    expect.objectContaining({
      fit: expect.objectContaining({ maxBytes: FEEDBACK_LIMITS.imageBytes }),
    }),
  );
  const [sent]: File[] = mocks.send.mock.calls[0]![0].images;
  expect(sent).toMatchObject({ type: 'image/jpeg', size: 3 });
  expect(mocks.notify).toHaveBeenCalledWith('Thanks for your feedback!');
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1');
  await open();
  expect(kindButton('Idea').getAttribute('aria-pressed')).toBe('false');
  expect(field().value).toBe('');
  expect(screen.queryByRole('list', { name: 'Images' })).toBeNull();
});

it('keeps what was written when it is closed or cannot be sent', async () => {
  mocks.send.mockRejectedValue(new Error('offline'));
  const { user, open } = await openDialog();
  await user.click(kindButton('Bug'));
  await user.type(field(), 'Lock a token');
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await open();
  expect(kindButton('Bug').getAttribute('aria-pressed')).toBe('true');
  expect(field().value).toBe('Lock a token');

  await user.keyboard('{Meta>}{Enter}{/Meta}');
  await screen.findByText("Couldn't send feedback. Try again.");
  expect(field().value).toBe('Lock a token');
  expect(mocks.notify).not.toHaveBeenCalled();
});

it('says which picture problem kept it from being sent', async () => {
  mocks.convertImage.mockRejectedValue(
    new ImageConversionError('unsupported-format'),
  );
  const { user } = await openDialog();
  await user.type(field(), 'Look');
  paste(image('broken.png'));
  await user.click(sendButton());
  const problem = "This image format isn't supported here";
  await screen.findByText(problem, { exact: false });
  expect(mocks.send).not.toHaveBeenCalled();

  await user.click(screen.getByRole('button', { name: 'Remove broken.png' }));
  expect(screen.queryByText(problem, { exact: false })).toBeNull();
});

it('takes as many pictures as there is room for and lets them be removed', async () => {
  const { user } = await openDialog();
  paste(
    ...Array.from({ length: FEEDBACK_LIMITS.images + 1 }, (_, index) =>
      image(`${index}.png`),
    ),
  );
  expect(screen.getByText('You can add up to 4 images.')).toBeTruthy();
  const images = screen.getByRole('list', { name: 'Images' });
  expect(within(images).getAllByRole('listitem')).toHaveLength(4);

  await user.click(screen.getByRole('button', { name: 'Remove 0.png' }));
  expect(within(images).getAllByRole('listitem')).toHaveLength(3);
  expect(screen.queryByText('You can add up to 4 images.')).toBeNull();
});

it('can be sent without saying what it is about', async () => {
  const { user } = await openDialog();
  await user.type(field(), 'Lovely app');
  await user.click(sendButton());
  await waitFor(() =>
    expect(mocks.send).toHaveBeenCalledWith({
      kind: null,
      message: 'Lovely app',
      images: [],
    }),
  );
});
