import { useMutation } from '@tanstack/react-query';
import { FEEDBACK_LIMITS, type Feedback } from '@repo/api-contracts';
import { apiClient } from '@/shared/api/client';
import { convertImage } from '@/shared/images/convertImage';
import {
  CHAT_IMAGE_FORMATS,
  DOCUMENT_IMAGE_FIT,
} from '@/shared/images/imageConversionRules';

/** A picture as the server takes it: a PNG or JPEG, made smaller until it fits. */
async function prepareImage(file: File): Promise<File> {
  const { bytes, mimeType } = await convertImage(file, {
    keep: CHAT_IMAGE_FORMATS,
    fit: { ...DOCUMENT_IMAGE_FIT, maxBytes: FEEDBACK_LIMITS.imageBytes },
  });
  return new File([bytes], 'picture', { type: mimeType });
}

export function useSendFeedback() {
  return useMutation({
    retry: false,
    mutationFn: async ({ images, ...feedback }: Feedback) =>
      apiClient.feedback.send({
        ...feedback,
        images: await Promise.all(images.map(prepareImage)),
      }),
  });
}
