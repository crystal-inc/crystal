export type ExportRequest =
  | {
      readonly kind: 'node';
      readonly nodeId: number;
      readonly scale: number;
      readonly format: number;
      readonly quality: number;
      readonly contentsOnly: boolean;
    }
  | {
      readonly kind: 'region';
      readonly viewportX: number;
      readonly viewportY: number;
      readonly scale: number;
      readonly width: number;
      readonly height: number;
      readonly dpr: number;
      readonly background: number;
    }
  | {
      readonly kind: 'pdf';
      readonly nodeId: number;
      readonly contentsOnly: boolean;
    };

export type TransportOutcome =
  | { readonly kind: 'completed'; readonly bytes: Uint8Array }
  | { readonly kind: 'rejected' }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly detail: string };

export interface ExportTicket {
  readonly id: number;
  readonly result: Promise<TransportOutcome>;
  cancel(): void;
}

export interface ExportTransport {
  submit(request: ExportRequest): ExportTicket;
  dispose(): void;
}
