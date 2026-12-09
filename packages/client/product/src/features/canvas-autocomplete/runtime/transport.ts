import type {
  CanvasAutocompleteCompleteRequest,
  CanvasAutocompleteCompleteResponse,
  CanvasAutocompleteReportRequest,
} from '@repo/api-contracts';
import { apiClient } from '@/shared/api/client';

export interface AutocompleteTransport {
  complete(
    input: CanvasAutocompleteCompleteRequest,
    signal: AbortSignal,
  ): Promise<CanvasAutocompleteCompleteResponse>;
  report(input: CanvasAutocompleteReportRequest): Promise<void>;
}

export const apiAutocompleteTransport: AutocompleteTransport = {
  complete: (input, signal) =>
    apiClient.canvasAutocomplete.complete(input, { signal }),
  async report(input) {
    await apiClient.canvasAutocomplete.report(input);
  },
};

let current: AutocompleteTransport = apiAutocompleteTransport;

export function getAutocompleteTransport(): AutocompleteTransport {
  return current;
}

/** Test and E2E-fixture seam only; production never calls this. `null` restores the API transport. */
export function setAutocompleteTransport(
  transport: AutocompleteTransport | null,
): void {
  current = transport ?? apiAutocompleteTransport;
}
