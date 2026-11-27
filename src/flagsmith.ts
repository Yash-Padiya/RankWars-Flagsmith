import { Flagsmith } from '@flagsmith/nodejs';

export interface FlagsmithSettings {
  serverKey: string;
  apiUrl?: string; // self-hosted only, must end in /api/v1/
  eventsUrl?: string; // self-hosted only
}

// Created ONCE per process (in server.ts): the client owns the event buffer
// that batches exposures/conversions, so a second instance would split it.
export function createFlagsmith({ serverKey, apiUrl, eventsUrl }: FlagsmithSettings): Flagsmith {
  return new Flagsmith({
    environmentKey: serverKey,
    // Required for getExperimentFlag (exposures) and trackEvent (conversions).
    enableEvents: true,
    ...(apiUrl && { apiUrl }),
    ...(eventsUrl && { eventProcessorConfig: { eventsApiUrl: eventsUrl } }),
    // SDK defaults are 10s x 3 retries: a Flagsmith outage would stall search
    // for ~40s. We'd rather fall back to control quickly.
    requestTimeoutSeconds: 2,
    retries: 1,
  });
}
