export interface NetworkTransportRequest {
  readonly url: URL
  readonly address: string
  readonly method: string
  readonly headers: Readonly<Record<string, string>>
  readonly body?: Uint8Array
  readonly maxResponseBytes: number
  readonly timeoutMs: number
  readonly signal?: AbortSignal
}

export interface NetworkTransportResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string | undefined>>
  readonly body: Uint8Array
}

export interface NetworkTransportPort {
  request(input: NetworkTransportRequest): Promise<NetworkTransportResponse>
}
