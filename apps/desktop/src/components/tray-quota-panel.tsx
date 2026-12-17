import { version as appVersion } from '../../package.json';
import { useAntigravityQuota } from '../hooks/use-antigravity-quota';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import {
  hideQuotaPopover,
  listAccounts,
  listCachedAccounts,
  listCachedQuotas,
  listProfileProviderBindingsV2,
  listSessionsPage,
  openTerminalWithCommand,
  openTerminalWithResume,
  relayResumeSession,
  getProfileQuota,
  getAuthMode,
  getAppTarget,
  inTauri,
  listProvidersV2,
  restartChatgpt,
  setQuotaPopoverOpacity,
} from '../lib/api';
import {
  appTargetLabel,
  defaultAppTargetActions,
  switchAppToAccount,
  switchAppToProvider,
} from '../lib/app-target';
import {
  averagePrimaryRemainingPercent,
  countAccountsWithAvailableQuota,
  countAccountsWithQuotaData,
  mergeQuotaSnapshots,
  quotaDisplayWindows,
  quotaRefreshProfileIds,
  quotaRemainingPercent,
  resetCreditDisplay,
} from '../lib/quota';
import { formatResetCountdown } from '../lib/reset';
import { authModeLabel, codexAppSwitchBlocker } from '../lib/auth';
import {
  averageAntigravityPrimaryRemaining,
  formatCompactAntigravityCountdown,
  summarizeAntigravityPools,
} from '../lib/antigravity';
import { scheduleTrayPopoverWindowSize } from '../lib/tray-popover-size';
import type { ThemeMode } from '../lib/theme';
import { TRAY_POPOVER_OPACITY_PERCENT } from '../lib/tray-popover-prefs';
import type {
  AppTarget,
  CodexAccount,
  CodexSession,
  DivergedSessionStrategy,
  ProfileProviderBindingViewV2,
  UsageQuotaSnapshot,
  AntigravityQuotaResponse,
} from '../lib/types';
import {
  IconClock,
  IconClose,
  IconCopy,
  IconExternalLink,
  IconLogo,
  IconRefresh,
  IconSun,
  IconMoon,
} from './icons';
import { UIButton } from './ui-button';
import { PlanTypeBadge } from './plan-type-badge';

type ProviderGroup = {
  id: string;
  title: string;
  meta: string;
  accounts: CodexAccount[];
};

function formatError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function resolveThemeMode(): ThemeMode {
  const saved = localStorage.getItem('lam-theme');
  return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
}

function readDivergedStrategy(): DivergedSessionStrategy {
  const saved = localStorage.getItem('lam-diverged-session-strategy');
  if (
    saved === 'stop_and_ask' ||
    saved === 'summarize_fork_with_target_account' ||
    saved === 'timeline_merge_to_fork' ||
    saved === 'prefer_source' ||
    saved === 'prefer_target'
  ) {
    return saved;
  }
  return 'summarize_fork_with_target_account';
}

function sortByLatestActivity(accounts: CodexAccount[]) {
  return [...accounts].sort((a, b) => {
    const aLatest = a.latestSessionModifiedAt ?? 0;
    const bLatest = b.latestSessionModifiedAt ?? 0;
    const latestDiff = bLatest - aLatest;
    if (latestDiff !== 0) return latestDiff;
    const sessionDiff = b.sessionCount - a.sessionCount;
    if (sessionDiff !== 0) return sessionDiff;
    return a.displayName.localeCompare(b.displayName);
  });
}

function readResolvedTheme(): 'light' | 'dark' {
  const mode = resolveThemeMode();
  if (mode === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return mode;
}

const ACCOUNT_THEMES = [
  {
    // Orange/Amber
    light: { color: '#d97706', glow: 'rgba(217, 119, 6, 0.3)' },
    dark: { color: '#fbbf24', glow: 'rgba(251, 191, 36, 0.4)' },
  },
  {
    // Blue
    light: { color: '#0284c7', glow: 'rgba(2, 132, 199, 0.3)' },
    dark: { color: '#38bdf8', glow: 'rgba(56, 189, 248, 0.4)' },
  },
  {
    // Pink/Rose
    light: { color: '#db2777', glow: 'rgba(219, 39, 119, 0.3)' },
    dark: { color: '#f472b6', glow: 'rgba(244, 114, 182, 0.4)' },
  },
  {
    // Purple/Violet
    light: { color: '#7c3aed', glow: 'rgba(124, 58, 237, 0.3)' },
    dark: { color: '#a78bfa', glow: 'rgba(167, 139, 250, 0.4)' },
  },
  {
    // Green/Emerald
    light: { color: '#059669', glow: 'rgba(5, 150, 105, 0.3)' },
    dark: { color: '#34d399', glow: 'rgba(52, 211, 153, 0.4)' },
  },
];

function getAccountTheme(accountName: string, index: number, isDark: boolean) {
  let themeIndex = index;
  if (accountName) {
    let hash = 0;
    for (let i = 0; i < accountName.length; i++) {
      hash = accountName.charCodeAt(i) + ((hash << 5) - hash);
    }
    themeIndex = Math.abs(hash);
  }
  const theme = ACCOUNT_THEMES[themeIndex % ACCOUNT_THEMES.length];
  return isDark ? theme.dark : theme.light;
}

const STATE_THEMES = {
  safe: {
    light: { color: '#16a34a', glow: 'rgba(22, 163, 74, 0.3)' },
    dark: { color: '#34d399', glow: 'rgba(52, 211, 153, 0.4)' },
  },
  warn: {
    light: { color: '#d97706', glow: 'rgba(217, 119, 6, 0.3)' },
    dark: { color: '#fbbf24', glow: 'rgba(251, 191, 36, 0.4)' },
  },
  danger: {
    light: { color: '#dc2626', glow: 'rgba(220, 38, 38, 0.3)' },
    dark: { color: '#f87171', glow: 'rgba(248, 113, 113, 0.4)' },
  },
  empty: {
    light: { color: '#dc2626', glow: 'rgba(220, 38, 38, 0.3)' },
    dark: { color: '#f87171', glow: 'rgba(248, 113, 113, 0.4)' },
  },
  na: {
    light: { color: '#94a3b8', glow: 'rgba(148, 163, 184, 0.2)' },
    dark: { color: '#64748b', glow: 'rgba(100, 116, 139, 0.2)' },
  },
};

function getQuotaStateTheme(percent: number | null, isDark: boolean) {
  let state: keyof typeof STATE_THEMES = 'na';
  if (percent !== null) {
    if (percent === 0) {
      state = 'empty';
    } else if (percent < 25) {
      state = 'danger';
    } else if (percent < 70) {
      state = 'warn';
    } else {
      state = 'safe';
    }
  }
  const theme = STATE_THEMES[state];
  return isDark ? theme.dark : theme.light;
}

interface CircularProgressRingProps {
  percent: number | null;
  size?: number;
  strokeWidth?: number;
  themeColor: string;
  themeGlow: string;
}

function CircularProgressRing({
  percent,
  size = 50,
  strokeWidth = 4.5,
  themeColor,
  themeGlow,
}: CircularProgressRingProps) {
  const val = percent === null ? 0 : percent;
  const radius = (size - strokeWidth) / 2;
  const circumference = radius * 2 * Math.PI;
  const strokeDashoffset = circumference - (val / 100) * circumference;

  return (
    <div className="circularProgressWrapper" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="circularProgressSvg"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          className="circularProgressTrack"
          strokeWidth={strokeWidth}
        />
        {percent !== null && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            className="circularProgressIndicator"
            strokeWidth={strokeWidth}
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            stroke={themeColor}
            style={{
              filter: `drop-shadow(0 0 2.5px ${themeGlow})`,
            }}
          />
        )}
      </svg>
      <div className="circularProgressText" style={{ color: themeColor }}>
        <strong>{percent === null ? 'N/A' : `${percent}%`}</strong>
      </div>
    </div>
  );
}

interface TrayQuotaRowContentProps {
  primaryLabel: string;
  primarySubLabel: string;
  primaryRemaining: number | null;
  primaryTheme: { color: string; glow: string };
  secondaryLabel?: string | null;
  secondaryRemaining?: number | null;
  secondarySubLabel?: string | null;
  secondaryTheme?: { color: string; glow: string } | null;
  hiddenOriginalLabels?: { primary?: string; secondary?: string };
}

function TrayQuotaRowContent({
  primaryLabel,
  primarySubLabel,
  primaryRemaining,
  primaryTheme,
  secondaryLabel,
  secondaryRemaining,
  secondarySubLabel,
  secondaryTheme,
  hiddenOriginalLabels,
}: TrayQuotaRowContentProps) {
  return (
    <div className="trayAccountRowContent">
      <div className="trayAccountRowContentLeft">
        <div className="trayAccountRowContentLeftText">
          <strong>
            {primaryLabel}
            {primaryLabel === '5h' && <span style={{ display: 'none' }}>Five Hour Limit</span>}
            {hiddenOriginalLabels?.primary && (
              <span style={{ display: 'none' }}>{hiddenOriginalLabels.primary}</span>
            )}
          </strong>
          <span>{primarySubLabel}</span>
        </div>
        <CircularProgressRing
          percent={primaryRemaining}
          themeColor={primaryTheme.color}
          themeGlow={primaryTheme.glow}
        />
      </div>

      {secondaryLabel && secondaryTheme && (
        <div className="trayAccountRowContentRight">
          <div className="trayAccountRowContentRightLabel">
            <strong style={{ color: secondaryTheme.color }}>
              {secondaryRemaining === null ? 'N/A' : `${secondaryRemaining}%`}
            </strong>
            <span>
              {secondaryLabel}
              {secondaryLabel === 'weekly' && <span style={{ display: 'none' }}>Weekly Limit</span>}
              {hiddenOriginalLabels?.secondary && (
                <span style={{ display: 'none' }}>{hiddenOriginalLabels.secondary}</span>
              )}
            </span>
          </div>
          <div className="trayQuotaTrack">
            <i
              style={{
                width: `${secondaryRemaining ?? 0}%`,
                background: secondaryTheme.color,
                boxShadow: `0 0 4px ${secondaryTheme.glow}`,
              }}
            />
          </div>
          {secondarySubLabel && (
            <span className="trayResetSub" style={{ textAlign: 'right' }}>
              {secondarySubLabel}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

interface TrayPopoverHeaderProps {
  status: string;
  refreshing: boolean;
  onRefresh: () => void;
  onClose: () => void;
  accountsWithQuotaData: number;
  totalAccounts: number;
  avg5hRemaining: number | null;
  availableQuotaAccounts: number;
  activeAccountDisplayName?: string;
  antigravityCached?: boolean;
  activeSessionId?: string;
  activeSummaryText?: string;
  resolvedTheme: 'light' | 'dark';
  onToggleTheme: () => void;
  activeProviderId?: string;
  codexAppLabel?: string | null;
}

function TrayPopoverHeader({
  status,
  refreshing,
  onRefresh,
  onClose,
  accountsWithQuotaData,
  totalAccounts,
  avg5hRemaining,
  availableQuotaAccounts,
  activeAccountDisplayName,
  antigravityCached,
  activeSessionId,
  activeSummaryText,
  resolvedTheme,
  onToggleTheme,
  activeProviderId,
  codexAppLabel,
}: TrayPopoverHeaderProps) {
  const handleCopy = () => {
    if (activeSessionId) {
      void navigator.clipboard.writeText(activeSessionId);
    }
  };

  const handleHeaderMouseDown = (event: React.MouseEvent<HTMLElement>) => {
    if (event.button !== 0 || !inTauri()) return;
    const target = event.target as HTMLElement | null;
    if (!target || target.closest('button, a, input, select, textarea, [role="button"]')) return;
    if (!target.hasAttribute('data-tauri-drag-region')) {
      void getCurrentWebviewWindow().startDragging();
    }
  };

  const isAntigravity = activeProviderId === 'antigravity';

  return (
    <section className="trayPopoverFixedHead" aria-label="Quota header">
      <header
        className="trayPopoverHead"
        data-tauri-drag-region
        onMouseDown={handleHeaderMouseDown}
      >
        <div className="trayBrand">
          <span className="trayBrandMark" aria-hidden>
            <IconLogo size={24} />
          </span>
          <div>
            <div className="trayBrandTitle">
              <h2>LamDock</h2>
              <span className="trayVersion">v{appVersion}</span>
            </div>
            <p>
              <IconClock size={12} /> {status}
            </p>
          </div>
        </div>
        <div className="trayPopoverHeadActions">
          <button
            type="button"
            className="trayPopoverIconBtn trayThemeToggleButton"
            aria-label={
              resolvedTheme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'
            }
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onToggleTheme();
            }}
          >
            {resolvedTheme === 'light' ? <IconMoon size={14} /> : <IconSun size={14} />}
          </button>
          <button
            type="button"
            className={`trayPopoverIconBtn trayRefreshButton ${refreshing ? 'isRefreshing' : ''}`}
            aria-label={refreshing ? 'Refreshing quotas' : 'Refresh quotas'}
            aria-busy={refreshing}
            disabled={refreshing}
            onClick={onRefresh}
          >
            <IconRefresh size={14} />
          </button>
          <button
            type="button"
            className="trayPopoverIconBtn trayDismissButton"
            aria-label="Close panel"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }}
          >
            <IconClose size={14} />
          </button>
        </div>
      </header>

      <section className="trayStats" aria-label="Quota summary">
        <div>
          <span>Accounts</span>
          <strong>
            {accountsWithQuotaData}/{totalAccounts}
          </strong>
        </div>
        <div>
          <span>5h avg</span>
          <strong>{avg5hRemaining === null ? 'N/A' : `${avg5hRemaining}%`}</strong>
        </div>
        <div>
          <span>{isAntigravity ? 'Pools' : 'Usable'}</span>
          <strong>{availableQuotaAccounts}</strong>
        </div>
      </section>

      {codexAppLabel ? (
        <p className="trayCodexAppTarget" aria-label="Codex App target" title={codexAppLabel}>
          Codex App: <strong>{codexAppLabel}</strong>
        </p>
      ) : null}

      <section
        className="trayActiveSource"
        aria-label={antigravityCached ? 'Last source session' : 'Active source session'}
      >
        <div className="trayActiveSourceBar">
          {!antigravityCached && <span className="activeDot" />}
          <span className="activeLabel">{antigravityCached ? 'Cached' : 'Active'}</span>
          <strong className="activeAccount" title={activeAccountDisplayName}>
            {activeAccountDisplayName ?? 'No session'}
          </strong>
          <span className="activeSessionId">
            {activeSummaryText ?? activeSessionId ?? 'No active session'}
          </span>
          {!isAntigravity && activeSessionId && (
            <button
              type="button"
              className="trayActiveSourceCopyBtn"
              title="Copy session ID"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleCopy();
              }}
            >
              <IconCopy size={12} />
            </button>
          )}
        </div>
      </section>
    </section>
  );
}

interface TrayPopoverFooterProps {
  onClose: () => void;
  onOpen: () => void;
}

function TrayPopoverFooter({ onClose: _onClose, onOpen }: TrayPopoverFooterProps) {
  return (
    <footer className="trayPopoverFoot">
      <div className="trayPopoverActions">
        <UIButton
          size="sm"
          variant="ghost"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void invoke('quit_app');
          }}
        >
          <IconClose size={13} />
          Quit
        </UIButton>

        <UIButton
          size="sm"
          variant="primary"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onOpen();
          }}
        >
          <IconExternalLink size={13} />
          Open
        </UIButton>
      </div>
    </footer>
  );
}

interface TrayAntigravityModelListProps {
  quota: AntigravityQuotaResponse | null;
  isDark: boolean;
  refreshing: boolean;
  onRefresh: () => void;
}

function TrayAntigravityModelList({
  quota,
  isDark,
  refreshing,
  onRefresh,
}: TrayAntigravityModelListProps) {
  const [_, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      setTick((t) => t + 1);
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  if (!quota) {
    return (
      <div className="trayProviderRows">
        <p className="trayPopoverEmpty">Loading Antigravity status...</p>
      </div>
    );
  }

  if (!quota.ok) {
    return (
      <div className="trayProviderRows">
        <div className="trayPopoverEmpty" style={{ padding: '24px 16px', textAlign: 'center' }}>
          <div style={{ fontSize: '24px', marginBottom: '8px' }}>🔌</div>
          <p style={{ margin: 0, fontSize: '13px', fontWeight: 500, color: 'var(--text-muted)' }}>
            Antigravity Offline
          </p>
          <p
            style={{
              margin: '4px 0 0 0',
              fontSize: '11px',
              color: 'var(--text-muted)',
              opacity: 0.8,
            }}
          >
            {quota.error || 'Server is not running'}
          </p>
        </div>
      </div>
    );
  }

  const cached = quota.cachedAt !== undefined;
  const pools = summarizeAntigravityPools(quota);
  if (pools.length === 0) {
    return (
      <div className="trayProviderRows">
        <p className="trayPopoverEmpty">No Antigravity models found.</p>
      </div>
    );
  }

  return (
    <div className="trayProviderRows">
      <div
        className="trayAccountRow trayAntigravityAccountRow"
        role="article"
        aria-label="Antigravity account"
        data-active={!cached}
      >
        <div className="trayAccountRowTop">
          <div className="trayAccountMain">
            <span className={`trayAccountStatusDot${cached ? '' : ' isActive'}`} />
            <div className="trayAccountNameWrap">
              <strong title="Antigravity">Antigravity</strong>
              <span className="badge badge--authMode">{cached ? 'Cached' : 'Live'}</span>
              <span className="badge badge--antigravityPlan">LOCAL</span>
            </div>
          </div>
          <div className="trayAccountActions">
            <button
              type="button"
              className={`trayAccountRefreshButton ${refreshing ? 'isRefreshing' : ''}`}
              aria-label="Refresh Antigravity quota"
              title="Refresh Antigravity quota"
              disabled={refreshing}
              onClick={onRefresh}
            >
              <IconRefresh size={12} />
            </button>
            {!cached && <span className="trayAgyActivePill">Active</span>}
          </div>
        </div>

        <div className="trayAgyPools">
          {pools.map((pool) => (
            <div
              className={`trayAgyPoolRow ${pool.windows.length === 1 ? 'trayAgyPoolRow--single' : ''}`}
              key={pool.id}
            >
              <div className="trayAgyPoolLabel" title={pool.displayName}>
                <span
                  className={`trayAgyPoolDot trayAgyPoolDot--${pool.tone}`}
                  aria-hidden="true"
                />
                <span>{pool.shortName}</span>
                {pool.displayName !== pool.shortName ? (
                  <span style={{ display: 'none' }}>{pool.displayName}</span>
                ) : null}
              </div>

              {pool.windows.map((win) => {
                const stateTheme = getQuotaStateTheme(win.remainingPercent, isDark);
                const resetLabel =
                  win.remainingPercent !== null
                    ? formatCompactAntigravityCountdown(win.resetAt)
                    : 'No data';
                return (
                  <div className="trayAgyPoolMetric" key={win.key}>
                    <div className="trayAgyPoolMetricHead">
                      <span>
                        {win.shortLabel}
                        {win.originalLabel !== win.shortLabel ? (
                          <span style={{ display: 'none' }}>{win.originalLabel}</span>
                        ) : null}
                      </span>
                      <strong style={{ color: stateTheme.color }}>
                        {win.remainingPercent === null ? 'N/A' : `${win.remainingPercent}%`}
                      </strong>
                    </div>
                    <div className="trayQuotaTrack">
                      <i
                        style={{
                          width: `${win.remainingPercent ?? 0}%`,
                          background: stateTheme.color,
                          boxShadow: `0 0 4px ${stateTheme.glow}`,
                        }}
                      />
                    </div>
                    <span className="trayAgyPoolReset" title={win.resetAt ?? undefined}>
                      {resetLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

interface TrayAccountListProps {
  providerGroups: ProviderGroup[];
  activeProviderId: string;
  setActiveProviderId: (id: string) => void;
  authMode: 'oauth' | 'pat';
  quotas: UsageQuotaSnapshot[];
  activeSession?: CodexSession;
  relayingAccountId: string;
  refreshingQuotaIds: string[];
  apiAccountIds: string[];
  onRefreshAccount: (account: CodexAccount) => void;
  onRelayTo: (account: CodexAccount) => void;
  onSwitchTo: (account: CodexAccount) => void;
  onAttachToCodexApp: (account: CodexAccount) => void;
  appTarget: AppTarget | null;
  bindings: ProfileProviderBindingViewV2[];
  isDark: boolean;
  antigravityQuota: AntigravityQuotaResponse | null;
  antigravityAccountCount: number;
  refreshingAntigravity: boolean;
  onRefreshAntigravity: () => void;
}

function TrayAccountList({
  providerGroups,
  activeProviderId,
  setActiveProviderId,
  authMode,
  quotas,
  activeSession,
  relayingAccountId,
  refreshingQuotaIds,
  apiAccountIds,
  onRefreshAccount,
  onRelayTo,
  onSwitchTo,
  onAttachToCodexApp,
  appTarget,
  bindings,
  isDark,
  antigravityQuota,
  antigravityAccountCount,
  refreshingAntigravity,
  onRefreshAntigravity,
}: TrayAccountListProps) {
  const activeGroup =
    providerGroups.find((group) => group.id === activeProviderId) ?? providerGroups[0];
  const showProviderTabs = providerGroups.length > 1;

  if (!activeGroup) {
    return (
      <section className="trayAccountList" aria-label="Accounts">
        <p className="trayPopoverEmpty">No profiles found.</p>
      </section>
    );
  }

  return (
    <section className="trayAccountList" aria-label="Accounts">
      {showProviderTabs ? (
        <div className="trayProviderTabsStickyWrapper">
          <div className="trayProviderTabs" role="tablist" aria-label="Provider groups">
            {providerGroups.map((group) => (
              <button
                key={group.id}
                type="button"
                role="tab"
                id={`tray-tab-${group.id}`}
                aria-selected={group.id === activeGroup.id}
                aria-controls={`tray-panel-${group.id}`}
                className={`trayProviderTab ${group.id === activeGroup.id ? 'isActive' : ''}`}
                onClick={() => setActiveProviderId(group.id)}
              >
                {group.title}
                {group.id === 'codex' && <em>{group.accounts.length}</em>}
                {group.id === 'antigravity' && antigravityQuota?.ok && (
                  <em>{antigravityAccountCount}</em>
                )}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div
        className="trayProviderPanel"
        role="tabpanel"
        id={`tray-panel-${activeGroup.id}`}
        aria-labelledby={showProviderTabs ? `tray-tab-${activeGroup.id}` : undefined}
      >
        {showProviderTabs ? (
          <div className="trayProviderPanelMeta">
            <span>{activeGroup.meta}</span>
          </div>
        ) : null}

        {activeGroup.id === 'antigravity' ? (
          <TrayAntigravityModelList
            quota={antigravityQuota}
            isDark={isDark}
            refreshing={refreshingAntigravity}
            onRefresh={onRefreshAntigravity}
          />
        ) : activeGroup.accounts.length === 0 ? (
          <div className="trayProviderRows">
            <p className="trayPopoverEmpty">No Codex profiles found.</p>
          </div>
        ) : (
          <div className="trayProviderRows">
            {activeGroup.accounts.map((account, index) => {
              const quota = quotas.find((q) => q.profileId === account.id);
              const resetCredits = resetCreditDisplay(quota);
              const title = account.displayName.trim() || account.id;
              const isActiveAccount =
                authMode === 'pat'
                  ? account.isActiveAuth === true
                  : activeSession?.accountId === account.id;
              const isRefreshingQuota = refreshingQuotaIds.includes(account.id);
              const isApiAccount = apiAccountIds.includes(account.id);
              const authTag = authModeLabel(account.authMode);
              const switchBlocker = codexAppSwitchBlocker(account, {
                isActive: isActiveAccount,
                isApiAccount,
                appTarget,
              });
              const codexAppUsesProvider =
                appTarget?.kind === 'provider' &&
                bindings.some(
                  (binding) =>
                    binding.profileId === account.id && binding.providerId === appTarget.providerId,
                );

              const accountTheme = getAccountTheme(account.id, index, isDark);
              const quotaWindows = quotaDisplayWindows(quota);
              const primaryWindow = quotaWindows[0] ?? null;
              const secondaryWindow = quotaWindows[1] ?? null;
              const monthlyOnly =
                (primaryWindow?.variant === 'monthly' || primaryWindow?.variant === 'weekly') &&
                !secondaryWindow;
              const primaryRemaining = quotaRemainingPercent(primaryWindow?.usedPercent);
              const secondaryRemaining = quotaRemainingPercent(secondaryWindow?.usedPercent);

              const primaryStateTheme = getQuotaStateTheme(primaryRemaining, isDark);
              const secondaryStateTheme = getQuotaStateTheme(secondaryRemaining, isDark);

              const cardStyle = {
                borderColor: accountTheme.color + '22',
              } as CSSProperties;

              const btnStyle = {
                '--btn-bg': accountTheme.color + '14',
                '--btn-text': accountTheme.color,
                '--btn-border': accountTheme.color + '22',
              } as CSSProperties;

              return (
                <div
                  className={`trayAccountRow ${monthlyOnly ? 'trayAccountRow--monthlyOnly' : ''}`}
                  role="article"
                  aria-label={`${title} account`}
                  data-active={isActiveAccount}
                  key={account.id}
                  style={cardStyle}
                >
                  <div className="trayAccountRowTop">
                    <div className="trayAccountMain">
                      <span
                        className={`trayAccountStatusDot ${isActiveAccount ? 'isActive' : ''}`}
                      />
                      <div className="trayAccountNameWrap">
                        <strong title={title}>{title}</strong>
                        {isApiAccount ? (
                          <span className="badge badge--auth" title="External API account">
                            External API
                          </span>
                        ) : null}
                        {!isApiAccount && authTag ? (
                          <span className="badge badge--authMode" title={`Auth mode: ${authTag}`}>
                            {authTag}
                          </span>
                        ) : null}
                        {!isApiAccount ? <PlanTypeBadge planType={quota?.planType} /> : null}
                      </div>
                    </div>
                    <div className="trayAccountActions">
                      {!isApiAccount && account.hasAuth ? (
                        <button
                          type="button"
                          className={`trayAccountRefreshButton ${isRefreshingQuota ? 'isRefreshing' : ''}`}
                          aria-label={`Refresh ${title} quota`}
                          title={`Refresh ${title} quota`}
                          disabled={isRefreshingQuota}
                          onClick={() => onRefreshAccount(account)}
                        >
                          <IconRefresh size={12} />
                        </button>
                      ) : null}
                      {authMode === 'pat' && isApiAccount ? (
                        <button
                          type="button"
                          className="trayRelayButton"
                          style={btnStyle}
                          aria-label="Use in Codex App"
                          disabled={codexAppUsesProvider || relayingAccountId === account.id}
                          title={
                            codexAppUsesProvider
                              ? 'Codex App already uses this connection'
                              : 'Let the Codex App use this connection'
                          }
                          onClick={() => onAttachToCodexApp(account)}
                        >
                          {codexAppUsesProvider ? 'In use' : 'Use in App'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="trayRelayButton"
                          style={btnStyle}
                          disabled={
                            authMode === 'pat'
                              ? switchBlocker !== null || relayingAccountId === account.id
                              : !activeSession || relayingAccountId === account.id
                          }
                          title={authMode === 'pat' ? (switchBlocker ?? undefined) : undefined}
                          onClick={() =>
                            authMode === 'pat' ? onSwitchTo(account) : onRelayTo(account)
                          }
                        >
                          {authMode === 'pat'
                            ? isActiveAccount
                              ? 'Active'
                              : 'Switch'
                            : activeSession?.accountId === account.id
                              ? 'Resume'
                              : 'Relay'}
                        </button>
                      )}
                    </div>
                  </div>

                  {resetCredits ? (
                    <div className="trayAccountResetRow">
                      <span className="resetCreditBadge" aria-label={resetCredits.title}>
                        <span className="resetCreditDots">
                          {resetCredits.dots.map((dot) => (
                            <span
                              key={dot.key}
                              className={`resetCreditDot resetCreditDot--${dot.color}`}
                              data-tooltip={dot.title}
                              aria-label={dot.title}
                              tabIndex={0}
                            />
                          ))}
                          {resetCredits.overflow > 0 ? (
                            <span className="resetCreditMore">+{resetCredits.overflow}</span>
                          ) : null}
                        </span>
                        <span className="resetCreditText">{resetCredits.summary}</span>
                        {resetCredits.nearestExpiry ? (
                          <span className="resetCreditExpiry">{resetCredits.nearestExpiry}</span>
                        ) : null}
                      </span>
                    </div>
                  ) : null}

                  {isApiAccount ? (
                    <p className="trayAccountApiNote">External API · no quota tracking</p>
                  ) : (
                    <TrayQuotaRowContent
                      primaryLabel={primaryWindow?.shortLabel ?? 'N/A'}
                      primarySubLabel={
                        primaryWindow
                          ? formatResetCountdown(primaryWindow.resetAt, primaryWindow.variant)
                          : 'unknown'
                      }
                      primaryRemaining={primaryRemaining}
                      primaryTheme={primaryStateTheme}
                      secondaryLabel={secondaryWindow?.shortLabel ?? null}
                      secondaryRemaining={secondaryRemaining}
                      secondarySubLabel={
                        secondaryWindow?.resetAt
                          ? formatResetCountdown(secondaryWindow.resetAt, secondaryWindow.variant)
                          : null
                      }
                      secondaryTheme={secondaryStateTheme}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

export function TrayQuotaPanel() {
  const [accounts, setAccounts] = useState<CodexAccount[]>([]);
  const [quotas, setQuotas] = useState<UsageQuotaSnapshot[]>([]);
  const [activeSession, setActiveSession] = useState<CodexSession | undefined>(undefined);
  const [status, setStatus] = useState('Loading…');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshingQuotaIds, setRefreshingQuotaIds] = useState<string[]>([]);
  const [relayingAccountId, setRelayingAccountId] = useState<string>('');
  const [apiAccountIds, setApiAccountIds] = useState<string[]>([]);
  const [bindings, setBindings] = useState<ProfileProviderBindingViewV2[]>([]);
  const [appTarget, setAppTarget] = useState<AppTarget | null>(null);
  const [providerNames, setProviderNames] = useState<Array<{ id: string; name: string }>>([]);
  const [activeProviderId, setActiveProviderId] = useState('codex');
  const [authMode, setAuthMode] = useState<'oauth' | 'pat'>('oauth');
  const {
    quota: antigravityQuota,
    refreshing: refreshingAntigravity,
    load: loadAntigravity,
  } = useAntigravityQuota();
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(() => readResolvedTheme());
  const panelRef = useRef<HTMLDivElement>(null);

  const applyTheme = useCallback(() => {
    const resolved = readResolvedTheme();
    setResolvedTheme(resolved);
    document.documentElement.dataset.theme = resolved;
  }, []);

  const handleToggleTheme = useCallback(() => {
    const nextTheme = resolvedTheme === 'light' ? 'dark' : 'light';
    localStorage.setItem('lam-theme', nextTheme);
    setResolvedTheme(nextTheme);
    document.documentElement.dataset.theme = nextTheme;
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'lam-theme',
        newValue: nextTheme,
      }),
    );
  }, [resolvedTheme]);

  /* eslint-disable react-hooks/set-state-in-effect -- syncing with external media query */
  useEffect(() => {
    document.documentElement.dataset.trayPopover = '1';
    applyTheme();
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme();
    media.addEventListener('change', onChange);
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'lam-theme') applyTheme();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      delete document.documentElement.dataset.trayPopover;
      media.removeEventListener('change', onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, [applyTheme]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (inTauri()) {
      void setQuotaPopoverOpacity(TRAY_POPOVER_OPACITY_PERCENT);
    }
  }, []);

  const loadActiveSession = useCallback(async (accountData: CodexAccount[]) => {
    const results = await Promise.allSettled(
      accountData.map((account) => listSessionsPage(account.id, { limit: 1 })),
    );
    const allSessions = results.flatMap((result) =>
      result.status === 'fulfilled' ? result.value.items : [],
    );
    setActiveSession(allSessions.sort((a, b) => b.modifiedAt - a.modifiedAt)[0]);
  }, []);

  const load = useCallback(
    async (forceRefresh = false) => {
      if (!inTauri()) {
        setStatus('Tray panel requires the desktop app.');
        return;
      }
      if (forceRefresh) {
        setRefreshing(true);
        setStatus('Refreshing…');
      }
      try {
        if (!forceRefresh) {
          try {
            const cached = await listCachedAccounts();
            if (cached.length) {
              setAccounts(cached);
              void loadActiveSession(cached);
              const cachedIds = cached.map((a) => a.id);
              const cachedQuotas = await listCachedQuotas(cachedIds.length ? cachedIds : undefined);
              setQuotas(cachedQuotas);
              setStatus(
                `Cached · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
              );
            }
          } catch {
            /* cache miss is fine */
          }
        }

        const accountData = await listAccounts();
        const mode = await getAuthMode();
        setAuthMode(mode === 'pat' ? 'pat' : 'oauth');
        setAccounts(accountData);
        void loadActiveSession(accountData);
        let apiIds: string[] = [];
        try {
          const bindingData = await listProfileProviderBindingsV2();
          apiIds = bindingData.map((binding) => binding.profileId);
          setApiAccountIds(apiIds);
          setBindings(bindingData);
        } catch {
          /* provider hub is optional; treat as no External API accounts */
        }
        if (mode === 'pat') {
          try {
            setAppTarget(await getAppTarget());
            const { providers } = await listProvidersV2();
            setProviderNames(providers.map(({ id, name }) => ({ id, name })));
          } catch {
            /* an unknown target leaves switching to the backend guard */
          }
        }
        const ids = accountData.map((a) => a.id);
        const quotaIds = quotaRefreshProfileIds(accountData, apiIds);
        if (forceRefresh && quotaIds.length) {
          let completed = 0;
          let unavailable = 0;
          await Promise.all(
            quotaIds.map(async (profileId) => {
              try {
                const snapshot = await getProfileQuota(profileId, true);
                setQuotas((current) => mergeQuotaSnapshots(current, snapshot));
                completed += 1;
                if (snapshot.staleness !== 'fresh') unavailable += 1;
              } catch (err) {
                unavailable += 1;
                setStatus(`${profileId}: ${formatError(err)}`);
              }
            }),
          );
          const suffix = unavailable ? ` · ${unavailable} unavailable` : '';
          setStatus(
            `Updated ${completed}/${quotaIds.length}${suffix} · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
          );
        } else {
          const cached = await listCachedQuotas(ids.length ? ids : undefined);
          setQuotas(cached);
          setStatus(
            `Cached · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
          );
        }
      } catch (err) {
        setStatus(formatError(err));
      } finally {
        setRefreshing(false);
        scheduleTrayPopoverWindowSize(panelRef.current);
      }
    },
    [loadActiveSession],
  );

  const handleRefreshAll = useCallback(async () => {
    setRefreshing(true);
    setStatus('Refreshing…');
    try {
      await Promise.all([load(true), loadAntigravity(true)]);
    } finally {
      setRefreshing(false);
    }
  }, [load, loadAntigravity]);

  /* eslint-disable react-hooks/set-state-in-effect -- async data fetch on mount + interval */
  useEffect(() => {
    void load(false);
    const timer = window.setInterval(() => {
      void load(true);
    }, 2 * 60_000);
    const unlisten = listen('quota-popover-refresh', () => {
      void load(false);
      void loadAntigravity(false);
    });
    return () => {
      window.clearInterval(timer);
      void unlisten.then((fn) => fn());
    };
  }, [load, loadAntigravity]);
  /* eslint-enable react-hooks/set-state-in-effect */

  async function closePopover() {
    if (inTauri()) {
      await hideQuotaPopover();
      return;
    }
    await getCurrentWebviewWindow().hide();
  }

  async function openMain() {
    await invoke('show_main_window');
    await closePopover();
  }

  async function refreshAccountQuota(account: CodexAccount) {
    if (apiAccountIds.includes(account.id)) return;
    if (!account.hasAuth) {
      setStatus(`${account.displayName} needs login to refresh quota`);
      return;
    }
    setRefreshingQuotaIds((ids) => Array.from(new Set([...ids, account.id])));
    setStatus(`Refreshing ${account.displayName}...`);
    try {
      const snapshot = await getProfileQuota(account.id, true);
      setQuotas((current) => mergeQuotaSnapshots(current, snapshot));
      const suffix = snapshot.staleness === 'fresh' ? '' : ` · ${snapshot.staleness}`;
      setStatus(
        `Updated ${account.displayName}${suffix} · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      );
    } catch (err) {
      setStatus(`${account.id}: ${formatError(err)}`);
    } finally {
      setRefreshingQuotaIds((ids) => ids.filter((id) => id !== account.id));
      scheduleTrayPopoverWindowSize(panelRef.current);
    }
  }

  async function relayTo(account: CodexAccount) {
    if (!activeSession) {
      setStatus('No active session found.');
      return;
    }
    setRelayingAccountId(account.id);
    try {
      if (account.id !== activeSession.accountId) {
        const result = await relayResumeSession({
          fromProfileId: activeSession.accountId,
          toProfileId: account.id,
          sessionId: activeSession.id,
          cwd: activeSession.cwd,
          divergedStrategy: readDivergedStrategy(),
        });
        await openTerminalWithCommand(result.resume.command);
      } else {
        await openTerminalWithResume({
          profileId: account.id,
          sessionId: activeSession.id,
          cwd: activeSession.cwd,
        });
      }
      setStatus(`Resume ${activeSession.id} on ${account.id}`);
      await loadActiveSession(accounts);
    } catch (err) {
      setStatus(formatError(err));
    } finally {
      setRelayingAccountId('');
    }
  }

  async function switchTo(account: CodexAccount) {
    setRelayingAccountId(account.id);
    setStatus(`Switching to ${account.displayName}...`);
    try {
      const connectionName =
        providerNames.find((provider) => provider.id === appTarget?.providerId)?.name ??
        appTarget?.providerId ??
        '';
      const switched = await switchAppToAccount(
        appTarget,
        account,
        connectionName,
        defaultAppTargetActions(),
      );
      if (!switched) {
        setStatus('Switch cancelled');
        return;
      }
      await load(false);
      await refreshAccountQuota(accounts.find((a) => a.id === 'main') ?? account);
      setStatus(`Codex App now uses ${account.displayName}. Restarting ChatGPT…`);
      await restartChatgpt();
    } catch (err) {
      setStatus(formatError(err));
      void load(false);
    } finally {
      setRelayingAccountId('');
    }
  }

  async function attachToCodexApp(account: CodexAccount) {
    const binding = bindings.find((item) => item.profileId === account.id);
    if (!binding) return;
    const name =
      providerNames.find((provider) => provider.id === binding.providerId)?.name ??
      account.displayName;
    setRelayingAccountId(account.id);
    try {
      const switched = await switchAppToProvider(
        appTarget,
        { providerId: binding.providerId, model: binding.selectedModel, name },
        defaultAppTargetActions(),
      );
      if (!switched) return;
      await load(false);
      setStatus(`Codex App now uses ${name}. Restarting ChatGPT…`);
      await restartChatgpt();
    } catch (err) {
      setStatus(formatError(err));
      void load(false);
    } finally {
      setRelayingAccountId('');
    }
  }

  const isAntigravityActive = activeProviderId === 'antigravity';

  const accountsWithQuotaData = countAccountsWithQuotaData(accounts, quotas);
  const availableQuotaAccounts = countAccountsWithAvailableQuota(accounts, quotas);
  const avg5hRemaining = averagePrimaryRemainingPercent(quotas);

  const antigravityPools = useMemo(
    () => summarizeAntigravityPools(antigravityQuota),
    [antigravityQuota],
  );
  const antigravityCached = antigravityQuota?.cachedAt !== undefined;
  const antigravityAccountCount = !antigravityCached && antigravityPools.length > 0 ? 1 : 0;
  const antigravityUsablePools = antigravityPools.filter((pool) => pool.hasAvailableQuota).length;
  const antigravityAvgRemaining = useMemo(
    () => averageAntigravityPrimaryRemaining(antigravityPools),
    [antigravityPools],
  );
  const antigravityActiveSummary =
    antigravityPools.length > 0
      ? `${antigravityPools.length} quota pool${antigravityPools.length === 1 ? '' : 's'}`
      : 'Antigravity offline';

  const activeAccount =
    authMode === 'pat'
      ? accounts.find((account) => account.isActiveAuth)
      : activeSession
        ? accounts.find((account) => account.id === activeSession.accountId)
        : undefined;
  const orderedAccounts = sortByLatestActivity(accounts);

  const providerGroups = useMemo<ProviderGroup[]>(() => {
    return [
      {
        id: 'codex',
        title: 'Codex',
        meta: 'CLI',
        accounts: orderedAccounts,
      },
      {
        id: 'antigravity',
        title: 'Antigravity',
        meta: 'Quota',
        accounts: [],
      },
    ];
  }, [orderedAccounts]);

  const activeGroup =
    providerGroups.find((group) => group.id === activeProviderId) ?? providerGroups[0];

  /* eslint-disable react-hooks/set-state-in-effect -- derived state fallback */
  useEffect(() => {
    if (!providerGroups.some((group) => group.id === activeProviderId)) {
      setActiveProviderId(providerGroups[0]?.id ?? 'codex');
    }
  }, [activeProviderId, providerGroups]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (!inTauri()) return;
    const panel = panelRef.current;
    if (!panel) return;

    const sync = () => scheduleTrayPopoverWindowSize(panel);
    sync();

    const observer = new ResizeObserver(sync);
    observer.observe(panel);

    const unlistenRefresh = listen('quota-popover-refresh', sync);
    const unlistenShow = getCurrentWebviewWindow().listen('tauri://focus', sync);
    const unlistenBlur = getCurrentWebviewWindow().listen('tauri://blur', () => {
      if (inTauri()) {
        void hideQuotaPopover();
      } else {
        void getCurrentWebviewWindow().hide();
      }
    });

    return () => {
      observer.disconnect();
      void unlistenRefresh.then((fn) => fn());
      void unlistenShow.then((fn) => fn());
      void unlistenBlur.then((fn) => fn());
    };
  }, [accounts.length, providerGroups.length, activeSession?.id, status]);

  useEffect(() => {
    scheduleTrayPopoverWindowSize(panelRef.current);
  }, [
    accounts.length,
    quotas.length,
    activeGroup?.accounts.length,
    antigravityQuota?.models.length,
    antigravityQuota?.groups?.length,
  ]);

  return (
    <div ref={panelRef} className="trayPopoverPanel" data-theme={resolvedTheme}>
      <TrayPopoverHeader
        status={status}
        refreshing={refreshing || refreshingAntigravity}
        onRefresh={() => void handleRefreshAll()}
        onClose={() => void closePopover()}
        accountsWithQuotaData={
          isAntigravityActive ? antigravityAccountCount : accountsWithQuotaData
        }
        totalAccounts={isAntigravityActive ? antigravityAccountCount : accounts.length || 0}
        avg5hRemaining={isAntigravityActive ? antigravityAvgRemaining : avg5hRemaining}
        availableQuotaAccounts={
          isAntigravityActive ? antigravityUsablePools : availableQuotaAccounts
        }
        activeAccountDisplayName={
          isAntigravityActive
            ? antigravityCached || antigravityAccountCount > 0
              ? 'Antigravity'
              : antigravityQuota
                ? 'Offline'
                : 'Checking'
            : (activeAccount?.displayName ?? activeSession?.accountId)
        }
        antigravityCached={isAntigravityActive && antigravityCached}
        activeSessionId={isAntigravityActive ? undefined : activeSession?.id}
        activeSummaryText={isAntigravityActive ? antigravityActiveSummary : undefined}
        resolvedTheme={resolvedTheme}
        onToggleTheme={handleToggleTheme}
        activeProviderId={activeProviderId}
        codexAppLabel={
          authMode === 'pat' && !isAntigravityActive
            ? appTargetLabel(appTarget, accounts, providerNames)
            : null
        }
      />

      <TrayAccountList
        providerGroups={providerGroups}
        activeProviderId={activeProviderId}
        setActiveProviderId={setActiveProviderId}
        authMode={authMode}
        quotas={quotas}
        activeSession={activeSession}
        relayingAccountId={relayingAccountId}
        refreshingQuotaIds={refreshingQuotaIds}
        apiAccountIds={apiAccountIds}
        onRefreshAccount={(account) => void refreshAccountQuota(account)}
        onRelayTo={(account) => void relayTo(account)}
        onSwitchTo={(account) => void switchTo(account)}
        onAttachToCodexApp={(account) => void attachToCodexApp(account)}
        appTarget={appTarget}
        bindings={bindings}
        isDark={resolvedTheme === 'dark'}
        antigravityQuota={antigravityQuota}
        antigravityAccountCount={antigravityAccountCount}
        refreshingAntigravity={refreshingAntigravity}
        onRefreshAntigravity={() => void loadAntigravity(true)}
      />

      <TrayPopoverFooter onClose={() => void closePopover()} onOpen={() => void openMain()} />
    </div>
  );
}
