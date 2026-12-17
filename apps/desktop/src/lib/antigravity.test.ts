import { describe, expect, it } from 'vitest';
import {
  averageAntigravityPrimaryRemaining,
  formatAntigravityBucketLabel,
  formatCompactAntigravityCountdown,
  groupAntigravityModels,
  quotaBucketUsedPercent,
  summarizeAntigravityPools,
} from './antigravity';
import type { AntigravityQuotaResponse } from './types';

const quota: AntigravityQuotaResponse = {
  ok: true,
  models: [
    { label: 'Gemini Flash', remainingFraction: 0.8 },
    { label: 'Claude Sonnet', remainingFraction: 0.7 },
    { label: 'GPT-OSS', remainingFraction: 0.6 },
    { label: 'Unknown Preview', remainingFraction: 0.5 },
  ],
  groups: [
    {
      displayName: 'Gemini Models',
      description: 'Models within this group: Gemini Flash, Gemini Pro',
      buckets: [
        { bucketId: 'gemini-weekly', displayName: 'Weekly Limit', window: 'weekly' },
        { bucketId: 'gemini-5h', displayName: '5h', window: '5h' },
      ],
    },
    {
      displayName: 'Claude and GPT models',
      description: 'Models within this group: Claude Opus, Claude Sonnet, GPT-OSS',
      buckets: [
        { bucketId: '3p-weekly', displayName: 'Weekly Limit', window: 'weekly' },
        { bucketId: '3p-5h', displayName: 'Five Hour Limit', window: '5h' },
      ],
    },
  ],
};

describe('groupAntigravityModels', () => {
  it('groups flat model rows under quota summary groups', () => {
    const groups = groupAntigravityModels(quota);

    expect(groups[0].group.displayName).toBe('Gemini Models');
    expect(groups[0].models.map((model) => model.label)).toEqual(['Gemini Flash']);
    expect(groups[1].group.displayName).toBe('Claude and GPT models');
    expect(groups[1].models.map((model) => model.label)).toEqual(['Claude Sonnet', 'GPT-OSS']);
  });

  it('keeps unmatched model rows visible', () => {
    const groups = groupAntigravityModels(quota);
    const otherGroup = groups[groups.length - 1];

    expect(otherGroup.group.displayName).toBe('Other models');
    expect(otherGroup.models.map((model) => model.label)).toEqual(['Unknown Preview']);
  });
});

describe('formatAntigravityBucketLabel', () => {
  it('formats five-hour and weekly bucket labels correctly', () => {
    expect(formatAntigravityBucketLabel('Five Hour Limit Remaining')).toBe('5h');
    expect(formatAntigravityBucketLabel('Five Hour Limit')).toBe('5h');
    expect(formatAntigravityBucketLabel('5h')).toBe('5h');
    expect(formatAntigravityBucketLabel('5h limit')).toBe('5h');
    expect(formatAntigravityBucketLabel('Weekly Limit Remaining')).toBe('weekly');
    expect(formatAntigravityBucketLabel('Weekly Limit')).toBe('weekly');
    expect(formatAntigravityBucketLabel('weekly')).toBe('weekly');
    expect(formatAntigravityBucketLabel('Custom Bucket')).toBe('Custom Bucket');
  });
});

describe('summarizeAntigravityPools', () => {
  it.each([
    [0, 0.9, false],
    [0.9, 0, false],
    [0.9, 0.8, true],
    [null, null, false],
    [0.9, null, true],
  ])('reports pool availability for 5h=%s and weekly=%s', (fiveHour, weekly, available) => {
    const [pool] = summarizeAntigravityPools({
      ok: true,
      models: [],
      groups: [
        {
          displayName: 'Gemini Models',
          buckets: [
            { displayName: '5h', window: '5h', remainingFraction: fiveHour },
            { displayName: 'Weekly', window: 'weekly', remainingFraction: weekly },
          ],
        },
      ],
    });
    expect(pool.hasAvailableQuota).toBe(available);
  });

  it('ignores disabled limit windows when reporting available quota', () => {
    const [pool] = summarizeAntigravityPools({
      ok: true,
      models: [],
      groups: [
        {
          displayName: 'Gemini Models',
          buckets: [
            { displayName: '5h', window: '5h', remainingFraction: 0.8 },
            { displayName: 'Weekly', window: 'weekly', remainingFraction: 0, disabled: true },
          ],
        },
      ],
    });
    expect(pool.windows.map((window) => window.label)).toEqual(['5h']);
    expect(pool.hasAvailableQuota).toBe(true);
  });

  it('does not assign another model group quota to unmatched models', () => {
    const groups = groupAntigravityModels(quota);
    expect(groups[groups.length - 1].group.buckets).toEqual([]);
    const pools = summarizeAntigravityPools(quota);
    const unmatched = pools[pools.length - 1];
    expect(unmatched.displayName).toBe('Unknown Preview');
    expect(unmatched.primary?.remainingPercent).toBe(50);
    expect(unmatched.hasAvailableQuota).toBe(true);
  });

  it('clamps quota percentages and treats non-finite readings as unknown', () => {
    const bucket = { displayName: '5h' };
    expect(quotaBucketUsedPercent({ ...bucket, remainingFraction: 1.2 })).toBe(0);
    expect(quotaBucketUsedPercent({ ...bucket, remainingFraction: -0.2 })).toBe(100);
    expect(quotaBucketUsedPercent({ ...bucket, remainingFraction: NaN })).toBeNull();
  });

  it('orders five-hour before weekly windows and computes average primary remaining', () => {
    const pools = summarizeAntigravityPools({
      ok: true,
      models: [{ label: 'Gemini Flash', remainingFraction: 0.9 }],
      groups: [
        {
          displayName: 'Gemini Models',
          buckets: [
            { displayName: 'Weekly Limit', window: 'weekly', remainingFraction: 0.94 },
            { displayName: '5h', window: '5h', remainingFraction: 1 },
          ],
        },
        {
          displayName: 'Claude and GPT models',
          buckets: [
            { displayName: 'Weekly Limit', window: 'weekly', remainingFraction: 0.6 },
            { displayName: 'Five Hour Limit', window: '5h', remainingFraction: 0.5 },
          ],
        },
      ],
    });

    expect(pools).toHaveLength(2);
    expect(pools[0].shortName).toBe('Gemini');
    expect(pools[0].windows.map((win) => win.label)).toEqual(['5h', 'weekly']);
    expect(pools[1].shortName).toBe('Claude/GPT');
    expect(averageAntigravityPrimaryRemaining(pools)).toBe(75);
  });

  it('formats compact countdown strings cleanly', () => {
    expect(formatCompactAntigravityCountdown(null)).toBe('No reset');
    expect(formatCompactAntigravityCountdown('2020-01-01T00:00:00Z')).toBe('Ready');
  });
});
