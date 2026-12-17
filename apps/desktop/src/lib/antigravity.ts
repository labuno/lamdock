import type {
  AntigravityModelQuota,
  AntigravityQuotaBucket,
  AntigravityQuotaGroup,
  AntigravityQuotaResponse,
} from './types';
import { formatOfficialCountdown } from './reset';

export type AntigravityGroupedModels = {
  group: AntigravityQuotaGroup;
  models: AntigravityModelQuota[];
};

export type AntigravityPoolTone = 'gemini' | 'claude' | 'default';

export type AntigravityPoolWindow = {
  key: string;
  label: string;
  shortLabel: string;
  originalLabel: string;
  usedPercent: number | null;
  remainingPercent: number | null;
  resetAt: string | null;
  variant: 'session' | 'weekly';
};

export type AntigravityPoolSummary = {
  id: string;
  displayName: string;
  shortName: string;
  description: string | null;
  tone: AntigravityPoolTone;
  windows: AntigravityPoolWindow[];
  primary: AntigravityPoolWindow | null;
  secondary: AntigravityPoolWindow | null;
  models: AntigravityModelQuota[];
  hasAvailableQuota: boolean;
};

const GROUP_KEYWORDS: Array<{ pattern: RegExp; terms: string[] }> = [
  { pattern: /gemini/i, terms: ['gemini'] },
  { pattern: /claude|gpt/i, terms: ['claude', 'gpt', 'gpt-oss', 'gpt oss'] },
];

export function groupAntigravityModels(
  quota: Pick<AntigravityQuotaResponse, 'groups' | 'models'>,
): AntigravityGroupedModels[] {
  const groups = quota.groups ?? [];
  if (groups.length === 0) return [];

  const grouped = groups.map((group) => ({ group, models: [] as AntigravityModelQuota[] }));
  const unmatched: AntigravityModelQuota[] = [];

  for (const model of quota.models) {
    const index = grouped.findIndex(({ group }) => modelMatchesGroup(model, group));
    if (index >= 0) {
      grouped[index].models.push(model);
    } else {
      unmatched.push(model);
    }
  }

  if (unmatched.length > 0) {
    grouped.push({
      group: {
        displayName: 'Other models',
        description: null,
        buckets: [],
      },
      models: unmatched,
    });
  }

  return grouped;
}

export function quotaBucketUsedPercent(bucket: AntigravityQuotaBucket): number | null {
  const remainingFraction = bucket.remainingFraction ?? null;
  if (remainingFraction === null || !Number.isFinite(remainingFraction)) return null;
  return 100 - Math.round(Math.max(0, Math.min(1, remainingFraction)) * 100);
}

export function quotaBucketVariant(bucket: AntigravityQuotaBucket): 'session' | 'weekly' {
  return bucket.window === 'weekly' ? 'weekly' : 'session';
}

export function formatAntigravityBucketLabel(displayName: string): string {
  const lower = displayName.toLowerCase().trim();
  if (lower.includes('five') || lower === '5h' || lower.startsWith('5h')) {
    return '5h';
  }
  if (lower.includes('week')) {
    return 'weekly';
  }
  return displayName;
}

export function antigravityPoolTone(displayName: string): AntigravityPoolTone {
  const lower = displayName.toLowerCase();
  if (lower.includes('gemini')) return 'gemini';
  if (lower.includes('claude') || lower.includes('gpt')) return 'claude';
  return 'default';
}

export function antigravityShortPoolName(displayName: string): string {
  const lower = displayName.toLowerCase();
  if (lower.includes('gemini')) return 'Gemini';
  if (lower.includes('claude') && lower.includes('gpt')) return 'Claude/GPT';
  if (lower.includes('claude')) return 'Claude';
  if (lower.includes('gpt')) return 'GPT';
  return displayName.replace(/\s+models?$/i, '').trim() || displayName;
}

export function formatCompactAntigravityCountdown(resetTime?: string | null): string {
  const official = formatOfficialCountdown(resetTime);
  if (official === 'now') return 'Ready';
  if (official === 'unknown') return 'No reset';
  return official
    .replace(/\bdays?\b/g, 'd')
    .replace(/\bhours?\b/g, 'h')
    .replace(/\bminutes?\b/g, 'm')
    .replace(/,\s*/g, ' ')
    .replace(/\s+([dhm])\b/g, '$1');
}

function isFiveHourBucket(bucket: AntigravityQuotaBucket): boolean {
  const lower = `${bucket.window ?? ''} ${bucket.displayName}`.toLowerCase();
  return lower.includes('five') || lower.includes('5h');
}

function isWeeklyBucket(bucket: AntigravityQuotaBucket): boolean {
  const lower = `${bucket.window ?? ''} ${bucket.displayName}`.toLowerCase();
  return lower.includes('week');
}

function toPoolWindow(bucket: AntigravityQuotaBucket): AntigravityPoolWindow {
  const usedPercent = quotaBucketUsedPercent(bucket);
  const remainingPercent = usedPercent === null ? null : Math.max(0, 100 - usedPercent);
  const label = formatAntigravityBucketLabel(bucket.displayName);
  const shortLabel = label === 'weekly' ? 'wk' : label;
  return {
    key: bucket.bucketId ?? bucket.displayName,
    label,
    shortLabel,
    originalLabel: bucket.displayName,
    usedPercent,
    remainingPercent,
    resetAt: bucket.resetTime ?? null,
    variant: quotaBucketVariant(bucket),
  };
}

export function summarizeAntigravityPools(
  quota: AntigravityQuotaResponse | null | undefined,
): AntigravityPoolSummary[] {
  if (!quota || !quota.ok) return [];

  const grouped = groupAntigravityModels(quota);
  if (grouped.length > 0) {
    return grouped.flatMap(({ group, models }) => {
      if (group.buckets.length === 0 && models.length > 0) {
        return models.map(summarizeModelQuota);
      }
      const sortedBuckets = group.buckets
        .filter((bucket) => !bucket.disabled)
        .sort((a, b) => {
          const aScore = isFiveHourBucket(a) ? 0 : isWeeklyBucket(a) ? 1 : 2;
          const bScore = isFiveHourBucket(b) ? 0 : isWeeklyBucket(b) ? 1 : 2;
          return aScore - bScore;
        });
      const windows = sortedBuckets.map(toPoolWindow);
      const primary = windows.find((win) => win.label === '5h') ?? windows[0] ?? null;
      const secondary =
        windows.find((win) => win.label === 'weekly' && win.key !== primary?.key) ??
        windows.find((win) => win.key !== primary?.key) ??
        null;
      const knownWindows = windows.filter((win) => win.remainingPercent !== null);
      const hasAvailableQuota =
        knownWindows.length > 0 && knownWindows.every((win) => (win.remainingPercent ?? 0) > 0);
      return [
        {
          id: group.displayName,
          displayName: group.displayName,
          shortName: antigravityShortPoolName(group.displayName),
          description: group.description ?? null,
          tone: antigravityPoolTone(group.displayName),
          windows,
          primary,
          secondary,
          models,
          hasAvailableQuota,
        },
      ];
    });
  }

  return quota.models.map(summarizeModelQuota);
}

function summarizeModelQuota(model: AntigravityModelQuota): AntigravityPoolSummary {
  const remainingPercent =
    model.remainingFraction === null ||
    model.remainingFraction === undefined ||
    !Number.isFinite(model.remainingFraction)
      ? null
      : Math.max(0, Math.min(100, Math.round(model.remainingFraction * 100)));
  const usedPercent = remainingPercent === null ? null : 100 - remainingPercent;
  const window: AntigravityPoolWindow = {
    key: `${model.label}-quota`,
    label: 'Quota',
    shortLabel: 'Quota',
    originalLabel: 'Quota',
    usedPercent,
    remainingPercent,
    resetAt: model.resetTime ?? null,
    variant: 'session',
  };
  return {
    id: model.label,
    displayName: model.label,
    shortName: antigravityShortPoolName(model.label),
    description: null,
    tone: antigravityPoolTone(model.label),
    windows: [window],
    primary: window,
    secondary: null,
    models: [model],
    hasAvailableQuota: (remainingPercent ?? 0) > 0,
  };
}

export function averageAntigravityPrimaryRemaining(pools: AntigravityPoolSummary[]): number | null {
  const values = pools
    .map((pool) => pool.primary?.remainingPercent ?? null)
    .filter((value): value is number => value !== null);
  if (values.length === 0) return null;
  const total = values.reduce((sum, value) => sum + value, 0);
  return Math.round(total / values.length);
}

function modelMatchesGroup(model: AntigravityModelQuota, group: AntigravityQuotaGroup): boolean {
  const modelLabel = normalize(model.label);
  return groupTerms(group).some((term) => modelLabel.includes(term));
}

function groupTerms(group: AntigravityQuotaGroup): string[] {
  const source = `${group.displayName} ${group.description ?? ''}`;
  const terms = new Set<string>();

  for (const { pattern, terms: knownTerms } of GROUP_KEYWORDS) {
    if (pattern.test(source)) {
      knownTerms.forEach((term) => terms.add(normalize(term)));
    }
  }

  extractDescriptionModels(group.description).forEach((term) => terms.add(normalize(term)));
  return Array.from(terms).filter(Boolean);
}

function extractDescriptionModels(description?: string | null): string[] {
  if (!description) return [];
  const [, modelList = ''] = description.split(':');
  return modelList
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}
