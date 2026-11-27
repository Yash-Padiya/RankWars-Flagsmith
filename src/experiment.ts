import { Flag, type Flagsmith } from '@flagsmith/nodejs';
import { VARIANTS, type Variant } from './rankers/index.js';

// Must match the Flagsmith feature name and metric event name EXACTLY (case-sensitive).
export const EXPERIMENT_FEATURE = 'search_ranking';
export const CONVERSION_EVENT = 'result_clicked';

// Where the served variant came from. Stored on every search log so our own
// report can count only real experiment exposures, like Flagsmith does.
export type AssignmentSource = 'flagsmith' | 'fallback' | 'override';

export interface Assignment {
  variant: Variant;
  // True only when Flagsmith recorded an exposure for this identity.
  exposed: boolean;
  source: AssignmentSource;
}

export interface Experiment {
  assign(userId: string): Promise<Assignment>;
  trackClick(userId: string): void;
}

// Only the two SDK methods we use, so tests can pass a fake client.
export type ExperimentClient = Pick<Flagsmith, 'getExperimentFlag' | 'trackEvent'>;
type Logger = Pick<Console, 'warn'>;

const FALLBACK: Assignment = { variant: 'control', exposed: false, source: 'fallback' };
const isVariant = (v: unknown): v is Variant => VARIANTS.includes(v as Variant);

export function createExperiment(client: ExperimentClient, log: Logger = console): Experiment {
  return {
    async assign(userId) {
      let flag;
      try {
        // EXPOSURE: this call evaluates the flag for this identity AND, if the
        // identity is enrolled in the running experiment, buffers an exposure event.
        flag = await client.getExperimentFlag(EXPERIMENT_FEATURE, userId);
      } catch (err) {
        log.warn(`[experiment] Flagsmith unavailable, serving control: ${(err as Error).message}`);
        return FALLBACK;
      }

      // DefaultFlag = feature not found; disabled = kill switch. Both mean "control".
      if (!(flag instanceof Flag) || !flag.enabled) {
        log.warn(`[experiment] "${EXPERIMENT_FEATURE}" missing or disabled, serving control`);
        return FALLBACK;
      }
      if (!isVariant(flag.value)) {
        log.warn(`[experiment] unknown variation value ${JSON.stringify(flag.value)}, serving control`);
        return FALLBACK;
      }
      // Same conditions under which the SDK records an exposure (sdk/index.ts getExperimentFlag).
      const exposed = flag.experiment?.inExperiment === true && flag.variant !== undefined;
      return { variant: flag.value, exposed, source: 'flagsmith' };
    },

    trackClick(userId) {
      try {
        // CONVERSION: buffered and sent in the next batch. Flagsmith joins it
        // to the exposure by `identifier`, so it must be the same user id.
        client.trackEvent(CONVERSION_EVENT, { identifier: userId });
      } catch (err) {
        // Analytics must never break the click endpoint.
        log.warn(`[experiment] failed to track ${CONVERSION_EVENT}: ${(err as Error).message}`);
      }
    },
  };
}
