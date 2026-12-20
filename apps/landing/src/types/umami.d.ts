export type UmamiEventDataValue =
  boolean | number | string | null | UmamiEventData | UmamiEventDataValue[];

export interface UmamiEventData {
  [key: string]: UmamiEventDataValue;
}

type UmamiTracker = {
  track: (eventName: string, eventData?: UmamiEventData) => Promise<void>;
};

declare global {
  interface Window {
    umami?: UmamiTracker;
    crystalUmamiBeforeSend?: (
      type: string,
      payload: { url: string; referrer?: string },
    ) => object | undefined;
  }
}
