import { DefaultFlag, ExperimentMetadata, Flag } from '@flagsmith/nodejs';
import { describe, expect, it, vi } from 'vitest';
import { CONVERSION_EVENT, createExperiment, EXPERIMENT_FEATURE, type ExperimentClient } from '../src/experiment.js';

// Real SDK Flag objects, so these tests break if the SDK's shape changes.
const flag = (value: string, opts: { enabled?: boolean; inExperiment?: boolean; variant?: string } = {}) =>
  new Flag({
    value,
    enabled: opts.enabled ?? true,
    featureId: 1,
    featureName: EXPERIMENT_FEATURE,
    variant: opts.variant ?? value,
    experiment: new ExperimentMetadata({ id: 7, name: 'ranking', inExperiment: opts.inExperiment ?? true }),
  });

function setup(result: Flag | DefaultFlag | Error) {
  const client = {
    getExperimentFlag: vi.fn(async () => {
      if (result instanceof Error) throw result;
      return result;
    }),
    trackEvent: vi.fn(),
  };
  const log = { warn: vi.fn() };
  return { client, log, experiment: createExperiment(client as unknown as ExperimentClient, log) };
}

describe('experiment.assign', () => {
  it('asks Flagsmith for the search_ranking experiment flag with the user id as identity', async () => {
    const { client, experiment } = setup(flag('hybrid'));
    await experiment.assign('user-42');
    expect(client.getExperimentFlag).toHaveBeenCalledWith('search_ranking', 'user-42');
  });

  it.each(['control', 'hybrid'] as const)('serves the enrolled variation "%s" as an exposure', async (v) => {
    const { experiment } = setup(flag(v));
    expect(await experiment.assign('u')).toEqual({ variant: v, exposed: true, source: 'flagsmith' });
  });

  it('serves the flag value but marks NOT exposed when identity is outside the experiment', async () => {
    const { experiment } = setup(flag('hybrid', { inExperiment: false }));
    expect(await experiment.assign('u')).toEqual({ variant: 'hybrid', exposed: false, source: 'flagsmith' });
  });

  const fallback = { variant: 'control', exposed: false, source: 'fallback' };

  it('falls back to control and warns when Flagsmith throws', async () => {
    const { experiment, log } = setup(new Error('timeout'));
    expect(await experiment.assign('u')).toEqual(fallback);
    expect(log.warn).toHaveBeenCalled();
  });

  it('falls back to control for a default flag (feature not found)', async () => {
    const { experiment, log } = setup(new DefaultFlag('hybrid', true));
    expect(await experiment.assign('u')).toEqual(fallback);
    expect(log.warn).toHaveBeenCalled();
  });

  it('falls back to control when the feature is disabled', async () => {
    const { experiment } = setup(flag('hybrid', { enabled: false }));
    expect(await experiment.assign('u')).toEqual(fallback);
  });

  it('falls back to control for an unknown variation value', async () => {
    const { experiment, log } = setup(flag('Hybrid')); // wrong case = unknown
    expect(await experiment.assign('u')).toEqual(fallback);
    expect(log.warn).toHaveBeenCalled();
  });
});

describe('experiment.trackClick', () => {
  it('sends result_clicked with the same identifier', () => {
    const { client, experiment } = setup(flag('control'));
    experiment.trackClick('user-42');
    expect(CONVERSION_EVENT).toBe('result_clicked');
    expect(client.trackEvent).toHaveBeenCalledWith('result_clicked', { identifier: 'user-42' });
  });

  it('never throws if the SDK throws', () => {
    const { client, experiment, log } = setup(flag('control'));
    client.trackEvent.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(() => experiment.trackClick('u')).not.toThrow();
    expect(log.warn).toHaveBeenCalled();
  });
});
