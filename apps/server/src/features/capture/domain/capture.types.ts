export interface Viewport {
  width: number
  fullHeight: boolean
}

export interface CaptureRequest {
  url: string
  viewport: Viewport
}
