import { useState, useEffect, useId, useMemo, useRef, type ReactNode } from 'react';
import { sessionDisplayName } from '../lib/format';
import {
  countAccountsWithAvailableQuota,
  countAccountsWithQuotaData,
  quotaColorState,
  resetCreditDisplay,
  quotaDisplayWindows,
} from '../lib/quota';
import { formatResetAt } from '../lib/reset';
import { authModeLabel, codexAppSwitchBlocker } from '../lib/auth';
import { appTargetLabel } from '../lib/app-target';
import {
  formatCompactAntigravityCountdown,
  summarizeAntigravityPools,
} from '../lib/antigravity';
import type {
  AccountNoteUpdate,
  AppTarget,
  UpdateAccountProxyRequest,
  CodexAccount,
  CodexSession,
  CodexLaunchPermissionPreset,
  SessionAgeFilter,
  SessionSort,
  SessionStorageSummary,
  DivergedSessionStrategy,
  HealthCheck,
  ProviderProfileViewV2,
  UsageQuotaSnapshot,
  AntigravityAccount,
  AntigravityAccountOverview,
  AntigravityQuotaResponse,
  TokenExpirationStatus,
  TerminalTarget,
} from '../lib/types';
import { AccountProxyActions, AccountProxyBadge } from '../components/account-proxy';
import { QuotaWindow } from '../components/quota-window';
import {
  IconCopy,
  MetricIcon,
  type MetricIconName,
  IconPlay,
  IconCloud,
  IconPencil,
  IconKey,
  IconSync,
  IconTrash,
  IconSliders,
  IconDevice,
  IconDots,
} from '../components/icons';
import { UIButton } from '../components/ui-button';
import { PlanTypeBadge } from '../components/plan-type-badge';
import { confirm as tauriConfirm } from '@tauri-apps/plugin-dialog';
import { checkProfileTokenExpiration, inTauri } from '../lib/api';

function shortenPath(path: string | null | undefined): string {
  if (!path) return '';
  return path
    .replace(/^\/Users\/[^/]+/, '~')
    .replace(/^\/home\/[^/]+/, '~')
    .replace(/^[a-zA-Z]:\\Users\\[^\\]+/, '~');
}

async function confirmResetQuota(displayName: string): Promise<boolean> {
  const message = `Reset quota for ${displayName}? This will consume one reset credit if one is available.`;
  if (inTauri()) {
    try {
      return await tauriConfirm(message, { title: 'Reset Quota', kind: 'warning' });
    } catch (err) {
      console.warn('Tauri confirm dialog failed; falling back to window.confirm', err);
    }
  }
  return window.confirm(message);
}

async function confirmSessionDelete(count: number): Promise<boolean> {
  const message = `Permanently delete ${count} selected session${count === 1 ? '' : 's'}? This cannot be undone.`;
  if (inTauri()) {
    try {
      return await tauriConfirm(message, { title: 'Delete Sessions', kind: 'warning' });
    } catch (err) {
      console.warn('Tauri confirm dialog failed; falling back to window.confirm', err);
    }
  }
  return window.confirm(message);
}

const getModelTileClass = (label: string) => {
  const l = label.toLowerCase();
  if (l.includes('gemini')) return 'antigravityModelTile--gemini';
  if (l.includes('claude')) return 'antigravityModelTile--claude';
  if (l.includes('gpt')) return 'antigravityModelTile--gpt';
  return '';
};

export function AntigravityModels({
  quota,
  refreshing,
  onRefresh,
  accountEmail,
  savedAccount,
  deleteBusy,
  menuOpen = false,
  onToggleMenu,
  onDelete,
}: {
  quota: AntigravityQuotaResponse | null;
  refreshing: boolean;
  onRefresh: () => void;
  accountEmail?: string | null;
  savedAccount?: AntigravityAccount;
  deleteBusy?: boolean;
  menuOpen?: boolean;
  onToggleMenu?: () => void;
  onDelete?: (account: AntigravityAccount) => void;
}) {
  const accountMenu =
    savedAccount && onDelete && onToggleMenu ? (
      <AntigravityAccountMenu
        account={savedAccount}
        open={menuOpen}
        busy={deleteBusy}
        onToggle={onToggleMenu}
        onDelete={onDelete}
      />
    ) : null;

  if (!quota || (accountEmail && quota.cachedAt !== undefined)) {
    return antigravityQuotaStatus(
      accountEmail,
      <div className="emptyBox">Loading Antigravity status...</div>,
      accountMenu,
    );
  }

  if (!quota.ok) {
    return antigravityQuotaStatus(
      accountEmail,
      <div className="panel pagePanel" style={{ padding: '40px 24px', textAlign: 'center' }}>
        <div style={{ fontSize: '48px', marginBottom: '16px' }}>🔌</div>
        <h3 style={{ fontSize: '18px', margin: '0 0 8px 0', fontWeight: 600 }}>
          Antigravity Offline
        </h3>
        <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-muted)' }}>
          {quota.error || 'Server is not running'}
        </p>
        <UIButton
          variant="primary"
          size="sm"
          style={{ marginTop: '16px' }}
          onClick={onRefresh}
          disabled={refreshing}
        >
          Retry Connection
        </UIButton>
      </div>,
      accountMenu,
    );
  }

  const cached = quota.cachedAt !== undefined;
  const pools = summarizeAntigravityPools(quota);
  if (pools.length === 0) {
    return antigravityQuotaStatus(
      accountEmail,
      <div className="emptyBox">No Antigravity models found.</div>,
      accountMenu,
    );
  }

  const modelCount = quota.models.length;
  const usablePools = pools.filter((pool) => pool.hasAvailableQuota).length;
  const metaParts = [
    `${pools.length} quota pool${pools.length === 1 ? '' : 's'}`,
    modelCount > 0 ? `${modelCount} model${modelCount === 1 ? '' : 's'}` : null,
    `${usablePools}/${pools.length} usable`,
  ].filter(Boolean);
  const metaText = metaParts.join(' · ');

  const card = (
    <article
      className={`card accountCard antigravityAccountCard${cached ? '' : ' accountCard--active'}`}
      aria-label={accountEmail ?? 'Antigravity account'}
    >
      <div className="cardHead">
        <div className="cardTitleRow">
          <h3>{accountEmail || 'Antigravity'}</h3>
        </div>
        <div className="cardHeadActions">
          <UIButton
            variant="icon"
            size="sm"
            className={`iconCircleBtn ${refreshing ? 'isSpinning' : ''}`}
            title="Refresh Antigravity quota"
            aria-label="Refresh Antigravity quota"
            disabled={refreshing}
            onClick={onRefresh}
          >
            ↻
          </UIButton>
          {accountMenu}
        </div>
      </div>

      <div className="cardTagsRow">
        <span className="badge badge--antigravityPlan">ANTIGRAVITY</span>
        {!cached && (
          <span className="accountActiveBadge" aria-label="Active Antigravity account">
            Active
          </span>
        )}
        <span className="badge badge--authMode">{cached ? 'Cached' : 'Live'}</span>
      </div>

      <div className="accountIdentityBlock">
        <p className="cardPath mono">Local Antigravity session</p>
        <p className="cardMeta" title={metaText}>
          {metaText}
        </p>
      </div>

      <div className="antigravityPools">
        {pools.map((pool) => (
          <div className="antigravityPool" key={pool.id}>
            <div className="antigravityPoolHead">
              <span className="antigravityPoolTitle">
                <span
                  className={`antigravityPoolDot antigravityPoolDot--${pool.tone}`}
                  aria-hidden="true"
                />
                <h4>{pool.displayName}</h4>
              </span>
              {pool.models.length > 0 ? (
                <span className="antigravityPoolCount">
                  {pool.models.length} model{pool.models.length === 1 ? '' : 's'}
                </span>
              ) : null}
            </div>

            <div
              className={`antigravityPoolWindows ${pool.windows.length === 1 ? 'antigravityPoolWindows--single' : ''}`}
            >
              {pool.windows.map((win) => {
                const hasData = win.usedPercent !== null;
                const state = quotaColorState(win.usedPercent);
                const fillWidth =
                  hasData && state !== 'empty' ? Math.max(4, win.remainingPercent ?? 0) : 0;
                const pctLabel =
                  win.remainingPercent === null ? 'N/A' : `${win.remainingPercent}%`;
                const resetCompact = hasData
                  ? formatCompactAntigravityCountdown(win.resetAt)
                  : 'No data';
                const absoluteReset = formatResetAt(win.resetAt, win.variant);

                return (
                  <div className="antigravityPoolWindow" key={win.key}>
                    <div className="antigravityPoolWindowHead">
                      <span>
                        {win.label}
                        {win.originalLabel && win.originalLabel !== win.label ? (
                          <span style={{ display: 'none' }}>{win.originalLabel}</span>
                        ) : null}
                      </span>
                      <strong className={`antigravityPoolPct--${state}`}>{pctLabel}</strong>
                    </div>
                    <div
                      className={`quotaBar quotaBar--${win.variant} quotaBar--${state}`}
                      data-quota-state={state}
                    >
                      <i style={{ width: `${fillWidth}%` }} />
                    </div>
                    <div
                      className="antigravityPoolReset"
                      title={
                        absoluteReset !== 'unknown' ? `Reset time: ${absoluteReset}` : undefined
                      }
                    >
                      {resetCompact}
                    </div>
                  </div>
                );
              })}
            </div>

            {pool.models.length > 0 ? (
              <div className="antigravityPoolModels" aria-label={`${pool.displayName} models`}>
                {pool.models.map((model) => (
                  <span
                    className={`antigravityPoolModelChip ${getModelTileClass(model.label)}`}
                    key={model.label}
                  >
                    {model.label}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </div>

      <div className="accountActions">
        <UIButton
          variant="default"
          size="sm"
          className="accountActionBtn accountActionBtn--secondary"
          onClick={onRefresh}
          disabled={refreshing}
        >
          {refreshing ? 'Refreshing...' : 'Refresh Quota'}
        </UIButton>
      </div>
    </article>
  );
  if (accountEmail) return card;
  return (
    <section className="overviewAccountsPanel">
      <div className="activeSessionBanner">
        <span>{cached ? 'Last session' : 'Active account'}</span>
        <strong>Antigravity</strong>
        <em className="mono">{metaText}</em>
      </div>
      <div className="cardGrid accountCardGrid">{card}</div>
    </section>
  );
}

function antigravityQuotaStatus(
  email: string | null | undefined,
  status: ReactNode,
  accountMenu?: ReactNode,
) {
  if (!email) return status;
  return (
    <article className="card accountCard antigravityAccountCard accountCard--active" aria-label={email}>
      <div className="cardHead">
        <div className="cardTitleRow">
          <h3>{email}</h3>
        </div>
        {accountMenu ? <div className="cardHeadActions">{accountMenu}</div> : null}
      </div>
      <div className="cardTagsRow">
        <span className="accountActiveBadge">Active</span>
      </div>
      {status}
    </article>
  );
}

export function Overview({
  accounts,
  quotas,
  providers,
  select,
  rename,
  deleteAccount,
  editApiAccount = () => {},
  switchModel = () => {},
  apiAccountIds = [],
  login,
  switchAccount,
  attachToCodexApp = () => {},
  appTarget = null,
  exportCpa,
  openHandoff,
  relayLatest,
  currentSession,
  refreshAccountQuota,
  resetAccountQuota = async () => {},
  refreshingQuotaIds,
  resettingQuotaIds = [],
  antigravityQuota,
  antigravityAccountOverview,
  refreshingAntigravity,
  switchingAntigravity,
  deletingAntigravity,
  antigravitySwitchNotice,
  onSwitchAntigravity,
  onDeleteAntigravity,
  onRefreshAntigravity,
  onSaveAccountNote,
  onSaveAccountProxy,
  authMode,
  compactButtons,
  setCompactButtons = () => {},
}: {
  accounts: CodexAccount[];
  quotas: UsageQuotaSnapshot[];
  providers: ProviderProfileViewV2[];
  select: (id: string) => void;
  rename: (account: CodexAccount) => void;
  deleteAccount: (account: CodexAccount) => void;
  editApiAccount?: (account: CodexAccount) => void;
  switchModel?: (account: CodexAccount) => void;
  apiAccountIds?: string[];
  login: (account: CodexAccount) => void;
  switchAccount: (account: CodexAccount) => void;
  attachToCodexApp?: (account: CodexAccount) => void;
  appTarget?: AppTarget | null;
  exportCpa: (account: CodexAccount) => void;
  openHandoff: (targetAccount: CodexAccount) => void;
  relayLatest: (targetAccount: CodexAccount) => void;
  currentSession?: CodexSession;
  refreshAccountQuota: (profileId: string) => void;
  resetAccountQuota?: (profileId: string) => Promise<void>;
  refreshingQuotaIds: string[];
  resettingQuotaIds?: string[];
  antigravityQuota: AntigravityQuotaResponse | null;
  antigravityAccountOverview?: AntigravityAccountOverview | null;
  refreshingAntigravity: boolean;
  switchingAntigravity?: boolean;
  deletingAntigravity?: boolean;
  antigravitySwitchNotice?: { kind: 'status' | 'error'; text: string } | null;
  onSwitchAntigravity?: (accountId: string) => void;
  onDeleteAntigravity?: (account: AntigravityAccount) => void;
  onRefreshAntigravity: () => void;
  onSaveAccountNote: (req: AccountNoteUpdate) => Promise<void> | void;
  onSaveAccountProxy?: (req: UpdateAccountProxyRequest) => Promise<void>;
  authMode?: 'oauth' | 'pat';
  compactButtons?: boolean;
  setCompactButtons?: (compact: boolean) => void;
}) {
  const [activeTab, setActiveTab] = useState<'codex' | 'antigravity'>('codex');
  const [activeAntigravityMenuId, setActiveAntigravityMenuId] = useState<string | null>(null);

  useEffect(() => {
    if (activeAntigravityMenuId === null) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.cardMenuDropdown') && !target.closest('.cardMenuBtn')) {
        setActiveAntigravityMenuId(null);
      }
    };
    window.addEventListener('click', handleOutsideClick);
    return () => window.removeEventListener('click', handleOutsideClick);
  }, [activeAntigravityMenuId]);

  const isAntigravity = activeTab === 'antigravity';
  const antigravityPools = summarizeAntigravityPools(antigravityQuota);
  const antigravityCached = antigravityQuota?.cachedAt !== undefined;
  const hasLiveQuota = !antigravityCached && antigravityPools.length > 0;
  const savedAccounts = antigravityAccountOverview?.accounts ?? [];
  const currentEmail = antigravityAccountOverview?.currentEmail;
  const localSavedAccount = savedAccounts.find(
    (account) => account.email.toLowerCase() === currentEmail?.toLowerCase(),
  );
  const accountCount = savedAccounts.length + Number(Boolean(currentEmail && !localSavedAccount));
  const antigravityAccountCount = Math.max(accountCount, Number(hasLiveQuota));
  const findingAccounts = antigravityAccountOverview === null && antigravityAccountCount === 0;
  const antigravityPoolCount = antigravityPools.length;
  const antigravityUsablePoolCount = antigravityPools.filter(
    (pool) => pool.hasAvailableQuota,
  ).length;
  const antigravityPoolCountLabel = `${antigravityPoolCount} quota pool${antigravityPoolCount === 1 ? '' : 's'}`;
  const antigravityCountLabel = [
    currentEmail && !localSavedAccount && savedAccounts.length > 0 && `${accountCount} accounts`,
    savedAccounts.length > 0 && `${savedAccounts.length} saved`,
    currentEmail && '1 local account',
    findingAccounts && 'Checking accounts…',
    antigravityCached && `Cached · ${antigravityPoolCountLabel}`,
    hasLiveQuota && `1 active · ${antigravityPoolCountLabel}`,
  ].find(Boolean) || '0 accounts';

  const accountsWithQuotaData = isAntigravity
    ? Number(hasLiveQuota)
    : countAccountsWithQuotaData(accounts, quotas);

  const availableQuotaAccounts = isAntigravity
    ? antigravityUsablePoolCount
    : countAccountsWithAvailableQuota(accounts, quotas);

  const sessionTotal = isAntigravity
    ? 0
    : accounts.reduce((sum, account) => sum + account.sessionCount, 0);

  const totalCount = isAntigravity ? antigravityAccountCount : accounts.length;

  const providersCount = isAntigravity ? 1 : providers.length;
  const codexAppLabel =
    authMode === 'pat' && !isAntigravity ? appTargetLabel(appTarget, accounts, providers) : null;
  return (
    <div className="overviewPage">
      <div className="metricGrid">
        <Metric
          icon="accounts"
          label="Accounts"
          value={`${accountsWithQuotaData}/${totalCount}`}
          detail={
            totalCount
              ? `${Math.round((accountsWithQuotaData / totalCount) * 100)}% with data`
              : isAntigravity
                ? antigravityCached
                  ? 'Showing last quota'
                  : antigravityQuota
                    ? 'No active account reported'
                    : 'Checking Antigravity'
                : 'No profiles yet'
          }
          footnote={
            isAntigravity ? 'Active local Antigravity account' : 'Primary-window quota coverage'
          }
        />
        <Metric
          icon="sessions"
          label={isAntigravity ? 'Quota pools' : 'Sessions'}
          value={isAntigravity ? antigravityPoolCount : sessionTotal}
          detail={isAntigravity ? 'Shared model pools' : 'Local sessions'}
          footnote={isAntigravity ? 'Gemini and Claude/GPT limits' : 'Across your scanned Codex profiles'}
        />
        <Metric
          icon="providers"
          label="Providers"
          value={providersCount}
          detail={isAntigravity ? 'Local integration' : 'Configured connections'}
          footnote={
            isAntigravity ? 'Antigravity quota source' : 'Responses direct and Chat gateway'
          }
        />
        <Metric
          icon="quota"
          label={isAntigravity ? 'Pools usable' : 'Quota usable'}
          value={availableQuotaAccounts}
          detail={isAntigravity ? 'Pools with quota' : 'Accounts with quota'}
          footnote="Based on the latest quota snapshots"
        />
      </div>

      <div className="overviewFleetHeading">
        <h2>{isAntigravity ? 'Antigravity Accounts' : 'Accounts Fleet'}</h2>
        <span className="workspaceCount">
          {isAntigravity ? antigravityCountLabel : `${totalCount} total`}
        </span>
        {codexAppLabel ? (
          <span className="workspaceCount" aria-label="Codex App target">
            Codex App: <strong>{codexAppLabel}</strong>
          </span>
        ) : null}
        <div className="overviewFleetControls">
          <div className="overviewTabs" role="tablist" aria-label="Integrations">
            <button
              type="button"
              role="tab"
              aria-selected={!isAntigravity}
              aria-label={`Codex ${accounts.length}`}
              className={`overviewTab ${!isAntigravity ? 'active' : ''}`}
              onClick={() => setActiveTab('codex')}
            >
              Codex <span>{accounts.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isAntigravity}
              aria-label={findingAccounts ? 'Antigravity' : `Antigravity ${antigravityAccountCount}`}
              className={`overviewTab ${isAntigravity ? 'active' : ''}`}
              onClick={() => setActiveTab('antigravity')}
            >
              Antigravity <span>{findingAccounts ? '…' : antigravityAccountCount}</span>
            </button>
          </div>
          {!isAntigravity ? (
            <UIButton
              variant="icon"
              size="sm"
              className="accountLayoutToggle"
              aria-label={compactButtons ? 'Show all account actions' : 'Collapse account actions'}
              aria-pressed={!compactButtons}
              onClick={() => setCompactButtons(!compactButtons)}
            >
              <IconSliders size={16} />
            </UIButton>
          ) : null}
        </div>
      </div>

      {activeTab === 'codex' ? (
        <Accounts
          accounts={accounts}
          quotas={quotas}
          select={select}
          rename={rename}
          deleteAccount={deleteAccount}
          editApiAccount={editApiAccount}
          switchModel={switchModel}
          apiAccountIds={apiAccountIds}
          login={login}
          switchAccount={switchAccount}
          attachToCodexApp={attachToCodexApp}
          appTarget={appTarget}
          exportCpa={exportCpa}
          openHandoff={openHandoff}
          relayLatest={relayLatest}
          currentSession={currentSession}
          refreshAccountQuota={refreshAccountQuota}
          resetAccountQuota={resetAccountQuota}
          refreshingQuotaIds={refreshingQuotaIds}
          resettingQuotaIds={resettingQuotaIds}
          onSaveAccountNote={onSaveAccountNote}
          onSaveAccountProxy={onSaveAccountProxy}
          variant="overview"
          authMode={authMode}
          compactButtons={compactButtons}
          setCompactButtons={setCompactButtons}
        />
      ) : (
        <>
          {(currentEmail || savedAccounts.length > 0) && (
            <section
              className="cardGrid accountCardGrid antigravityAccountsGrid"
              aria-label="Antigravity accounts"
            >
              {currentEmail && (
                <AntigravityModels
                  accountEmail={currentEmail}
                  quota={antigravityQuota}
                  refreshing={refreshingAntigravity}
                  onRefresh={onRefreshAntigravity}
                  savedAccount={localSavedAccount}
                  deleteBusy={switchingAntigravity || deletingAntigravity}
                  menuOpen={Boolean(
                    localSavedAccount && activeAntigravityMenuId === localSavedAccount.id,
                  )}
                  onToggleMenu={
                    localSavedAccount
                      ? () =>
                          setActiveAntigravityMenuId((current) =>
                            current === localSavedAccount.id ? null : localSavedAccount.id,
                          )
                      : undefined
                  }
                  onDelete={onDeleteAntigravity}
                />
              )}
              <AntigravitySavedAccounts
                accounts={savedAccounts.filter((account) => account.id !== localSavedAccount?.id)}
                busy={switchingAntigravity || deletingAntigravity}
                activeMenuId={activeAntigravityMenuId}
                onToggleMenu={(accountId) =>
                  setActiveAntigravityMenuId((current) => (current === accountId ? null : accountId))
                }
                onSwitch={onSwitchAntigravity}
                onDelete={onDeleteAntigravity}
              />
            </section>
          )}
          {switchingAntigravity && <p role="status">Switching accounts and restarting Agents…</p>}
          {antigravitySwitchNotice && (
            <p role={antigravitySwitchNotice.kind === 'error' ? 'alert' : 'status'}>
              {antigravitySwitchNotice.text}
            </p>
          )}
          {!currentEmail && (
            <AntigravityModels
              quota={antigravityQuota}
              refreshing={refreshingAntigravity}
              onRefresh={onRefreshAntigravity}
            />
          )}
        </>
      )}
    </div>
  );
}

function AntigravityAccountMenu({
  account,
  open,
  busy,
  onToggle,
  onDelete,
}: {
  account: AntigravityAccount;
  open: boolean;
  busy?: boolean;
  onToggle: () => void;
  onDelete: (account: AntigravityAccount) => void;
}) {
  return (
    <div className="cardMenuContainer">
      <UIButton
        variant="icon"
        size="sm"
        className="iconCircleBtn cardMenuBtn"
        title="More options"
        aria-label="More options"
        aria-expanded={open}
        disabled={busy}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
      >
        <IconDots size={14} />
      </UIButton>
      {open ? (
        <div className="cardMenuDropdown" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="cardMenuDropdownItem cardMenuDropdownItem--danger"
            disabled={busy}
            aria-label={`Delete ${account.email}`}
            onClick={() => {
              onToggle();
              onDelete(account);
            }}
          >
            <IconTrash size={13} />
            <span>Delete</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function AntigravitySavedAccounts({
  accounts,
  busy,
  activeMenuId,
  onToggleMenu,
  onSwitch,
  onDelete,
}: {
  accounts: AntigravityAccount[];
  busy?: boolean;
  activeMenuId?: string | null;
  onToggleMenu?: (accountId: string) => void;
  onSwitch?: (accountId: string) => void;
  onDelete?: (account: AntigravityAccount) => void;
}) {
  return accounts.map((account) => (
    <article
      key={account.id}
      className="card accountCard antigravityAccountCard antigravitySavedCard"
      aria-label={account.email}
    >
      <div className="cardHead">
        <div className="cardTitleRow">
          <h3>{account.email}</h3>
        </div>
        {onDelete && onToggleMenu ? (
          <div className="cardHeadActions">
            <AntigravityAccountMenu
              account={account}
              open={activeMenuId === account.id}
              busy={busy}
              onToggle={() => onToggleMenu(account.id)}
              onDelete={onDelete}
            />
          </div>
        ) : null}
      </div>
      <p className="cardMeta">Switch to this account to view its quota.</p>
      <div className="accountActions">
        <UIButton size="sm" disabled={busy || !onSwitch} onClick={() => onSwitch?.(account.id)}>
          Switch and restart
        </UIButton>
      </div>
    </article>
  ));
}

function AuthModeBadge({ authMode }: { authMode?: string | null }) {
  const label = authModeLabel(authMode);
  if (!label) return null;

  return (
    <span className="badge badge--authMode" title={`Auth mode: ${label}`}>
      {label}
    </span>
  );
}

function TokenExpirationBadge({
  status,
}: {
  status?: { isExpired: boolean; daysUntilExpiration?: number | null; warningLevel: string } | null;
}) {
  if (!status) return null;

  const { isExpired, daysUntilExpiration, warningLevel } = status;

  if (warningLevel === 'ok') return null; // Don't show badge when >30 days

  let badgeClass = 'badge';
  let label = '';

  if (isExpired) {
    badgeClass += ' badge--expired';
    label = 'Token expired';
  } else if (warningLevel === 'critical') {
    badgeClass += ' badge--critical';
    label = `Expires in ${daysUntilExpiration}d`;
  } else if (warningLevel === 'warning') {
    badgeClass += ' badge--warning';
    label = `Expires in ${daysUntilExpiration}d`;
  }

  return (
    <span className={badgeClass} title="PAT token expiration">
      {label}
    </span>
  );
}
export function Accounts({
  accounts,
  quotas,
  select,
  rename,
  deleteAccount,
  editApiAccount = () => {},
  switchModel = () => {},
  apiAccountIds = [],
  login,
  switchAccount,
  attachToCodexApp = () => {},
  appTarget = null,
  exportCpa,
  openHandoff,
  relayLatest,
  currentSession,
  refreshAccountQuota,
  resetAccountQuota = async () => {},
  refreshingQuotaIds,
  resettingQuotaIds = [],
  onSaveAccountNote,
  onSaveAccountProxy,
  variant = 'default',
  authMode = 'oauth',
  compactButtons = true,
  setCompactButtons = () => {},
}: {
  accounts: CodexAccount[];
  quotas: UsageQuotaSnapshot[];
  select: (id: string) => void;
  rename: (account: CodexAccount) => void;
  deleteAccount: (account: CodexAccount) => void;
  editApiAccount?: (account: CodexAccount) => void;
  switchModel?: (account: CodexAccount) => void;
  apiAccountIds?: string[];
  login: (account: CodexAccount) => void;
  switchAccount: (account: CodexAccount) => void;
  attachToCodexApp?: (account: CodexAccount) => void;
  appTarget?: AppTarget | null;
  exportCpa: (account: CodexAccount) => void;
  openHandoff: (targetAccount: CodexAccount) => void;
  relayLatest: (targetAccount: CodexAccount) => void;
  currentSession?: CodexSession;
  refreshAccountQuota: (profileId: string) => void;
  resetAccountQuota?: (profileId: string) => Promise<void>;
  refreshingQuotaIds: string[];
  resettingQuotaIds?: string[];
  onSaveAccountNote: (req: AccountNoteUpdate) => Promise<void> | void;
  onSaveAccountProxy?: (req: UpdateAccountProxyRequest) => Promise<void>;
  variant?: 'default' | 'overview';
  authMode?: 'oauth' | 'pat';
  compactButtons?: boolean;
  setCompactButtons?: (compact: boolean) => void;
}) {
  const [tokenStatuses, setTokenStatuses] = useState<Record<string, TokenExpirationStatus>>({});
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (activeMenuId !== null) {
        const target = e.target as HTMLElement;
        if (!target.closest('.cardMenuDropdown') && !target.closest('.cardMenuBtn')) {
          setActiveMenuId(null);
        }
      }
    };
    window.addEventListener('click', handleOutsideClick);
    return () => window.removeEventListener('click', handleOutsideClick);
  }, [activeMenuId]);

  useEffect(() => {
    const fetchTokenStatuses = async () => {
      const patAccounts = accounts.filter(
        (acc) => acc.authMode === 'personal_token' || acc.authMode === 'uploaded',
      );

      for (const account of patAccounts) {
        try {
          const status = await checkProfileTokenExpiration(account.id);
          setTokenStatuses((prev) => ({ ...prev, [account.id]: status }));
        } catch (err) {
          // Silently ignore errors - badge won't show if fetch fails
          console.warn(`Failed to fetch token status for ${account.id}:`, err);
        }
      }
    };

    if (accounts.length > 0) {
      fetchTokenStatuses();
    }
  }, [accounts]);
  if (!accounts.length) return <div className="emptyBox">No Codex profiles found.</div>;
  const activeAccount =
    authMode === 'pat'
      ? accounts.find((account) => account.isActiveAuth)
      : currentSession
        ? accounts.find((account) => account.id === currentSession.accountId)
        : undefined;
  const orderedAccounts = [...accounts].sort((a, b) => {
    const latestDiff = (b.latestSessionModifiedAt ?? 0) - (a.latestSessionModifiedAt ?? 0);
    if (latestDiff !== 0) return latestDiff;
    return b.sessionCount - a.sessionCount;
  });
  return (
    <section className={variant === 'overview' ? 'overviewAccountsPanel' : 'panel pagePanel'}>
      {variant !== 'overview' ? (
        <div className="panelHead">
          <div className="accountSectionTitleRow">
            <h3 className="sectionTitle">Accounts</h3>
            <UIButton
              variant="icon"
              size="sm"
              className="accountLayoutToggle"
              aria-label={compactButtons ? 'Show all account actions' : 'Collapse account actions'}
              aria-pressed={!compactButtons}
              title={compactButtons ? 'Show all account actions' : 'Collapse account actions'}
              onClick={() => setCompactButtons(!compactButtons)}
            >
              <IconSliders size={14} />
            </UIButton>
          </div>
        </div>
      ) : null}
      <div className="activeSessionBanner">
        <span>{authMode === 'pat' ? 'Active auth' : 'Active source'}</span>
        <strong>
          {activeAccount?.displayName ??
            (authMode === 'pat'
              ? 'Unrecognized'
              : (currentSession?.accountId ?? 'No active session'))}
        </strong>
        <em className="mono">
          {authMode === 'pat'
            ? (activeAccount?.codexHome ?? 'No unique tokens.account_id match')
            : (currentSession?.id ?? 'No session found')}
        </em>
      </div>
      <div className="cardGrid accountCardGrid">
        {orderedAccounts.map((account) => {
          const isRefreshing = refreshingQuotaIds.includes(account.id);
          const isResetting = resettingQuotaIds.includes(account.id);
          const isApiAccount = apiAccountIds.includes(account.id);
          const quota = quotas.find((item) => item.profileId === account.id);
          const resetCredits = isApiAccount ? null : resetCreditDisplay(quota);
          const canResetQuota = (quota?.resetCreditCount ?? 0) > 0 && !isResetting;
          const modelLabel = account.model ?? 'unknown';
          const hasProvider = account.providerId && account.providerId !== 'unknown';
          const providerPart = hasProvider ? `Provider: ${account.providerId}` : '';
          const metaText = [`${account.sessionCount} sessions`, providerPart]
            .filter(Boolean)
            .join(' · ');
          const isActiveAccount =
            authMode === 'pat'
              ? account.isActiveAuth === true
              : currentSession?.accountId === account.id;
          const switchBlocker = codexAppSwitchBlocker(account, {
            isActive: isActiveAccount,
            isApiAccount,
            appTarget,
          });
          const codexAppUsesProvider =
            isApiAccount &&
            appTarget?.kind === 'provider' &&
            appTarget.providerId === account.providerId;
          const primaryBtnClass = compactButtons
            ? 'accountActionBtn accountActionBtn--primary'
            : 'accountActionBtn';
          const secondaryBtnClass = compactButtons
            ? 'accountActionBtn accountActionBtn--secondary'
            : 'accountActionBtn';
          return (
            <article
              className={`card accountCard ${isActiveAccount ? 'accountCard--active' : ''} ${isApiAccount ? 'accountCard--api' : ''}`}
              aria-label={`${account.displayName} account`}
              key={account.id}
              onClick={() => select(account.id)}
            >
              <div className="cardHead">
                <div className="cardTitleRow">
                  <AccountNoteTitle account={account} onSave={onSaveAccountNote} />
                </div>
                <div className="cardHeadActions">
                  {!isApiAccount && account.hasAuth ? (
                    <UIButton
                      variant="icon"
                      size="sm"
                      className={`iconCircleBtn ${isRefreshing ? 'isSpinning' : ''}`}
                      title={`Refresh ${account.displayName} quota`}
                      aria-label={`Refresh ${account.displayName} quota`}
                      disabled={isRefreshing}
                      onClick={(e) => {
                        e.stopPropagation();
                        refreshAccountQuota(account.id);
                      }}
                    >
                      ↻
                    </UIButton>
                  ) : null}
                  {compactButtons ? (
                    <div className="cardMenuContainer">
                      <UIButton
                        variant="icon"
                        size="sm"
                        className="iconCircleBtn cardMenuBtn"
                        title="More options"
                        aria-label="More options"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveMenuId(activeMenuId === account.id ? null : account.id);
                        }}
                      >
                        <IconDots size={14} />
                      </UIButton>
                      {activeMenuId === account.id || (!isApiAccount && onSaveAccountProxy) ? (
                        <div
                          className="cardMenuDropdown"
                          style={{ display: activeMenuId === account.id ? undefined : 'none' }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {!isApiAccount && onSaveAccountProxy ? (
                            <AccountProxyActions
                              account={account}
                              onSave={onSaveAccountProxy}
                              onMenuClose={() => setActiveMenuId(null)}
                            />
                          ) : null}
                          {authMode === 'oauth' ? (
                            <>
                              {!isApiAccount ? (
                                <button
                                  type="button"
                                  className="cardMenuDropdownItem"
                                  disabled={!canResetQuota}
                                  title={
                                    quota?.resetCreditCount
                                      ? `Reset ${account.displayName} quota`
                                      : 'No reset credits available'
                                  }
                                  onClick={async () => {
                                    setActiveMenuId(null);
                                    if (await confirmResetQuota(account.displayName)) {
                                      void resetAccountQuota(account.id);
                                    }
                                  }}
                                >
                                  <IconPlay size={13} />
                                  <span>{isResetting ? 'Resetting...' : 'Reset Quota'}</span>
                                </button>
                              ) : null}
                              {isApiAccount ? (
                                <button
                                  type="button"
                                  className="cardMenuDropdownItem"
                                  onClick={() => {
                                    setActiveMenuId(null);
                                    editApiAccount(account);
                                  }}
                                >
                                  <IconPencil size={13} />
                                  <span>View&amp;Edit</span>
                                </button>
                              ) : account.hasAuth ? (
                                <button
                                  type="button"
                                  className="cardMenuDropdownItem"
                                  aria-label="Login"
                                  onClick={() => {
                                    setActiveMenuId(null);
                                    login(account);
                                  }}
                                >
                                  <IconKey size={13} />
                                  <span>Login</span>
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="cardMenuDropdownItem"
                                disabled={account.id === 'main'}
                                onClick={() => {
                                  setActiveMenuId(null);
                                  rename(account);
                                }}
                              >
                                <IconPencil size={13} />
                                <span>Rename</span>
                              </button>
                              {isApiAccount ? (
                                <button
                                  type="button"
                                  className="cardMenuDropdownItem"
                                  onClick={() => {
                                    setActiveMenuId(null);
                                    switchModel(account);
                                  }}
                                >
                                  <IconPlay size={13} />
                                  <span>Switch model...</span>
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="cardMenuDropdownItem cardMenuDropdownItem--danger"
                                disabled={account.id === 'main'}
                                aria-label={`Delete ${account.displayName}`}
                                onClick={() => {
                                  setActiveMenuId(null);
                                  deleteAccount(account);
                                }}
                              >
                                <IconTrash size={13} />
                                <span>Delete</span>
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="cardMenuDropdownItem"
                                onClick={() => {
                                  setActiveMenuId(null);
                                  exportCpa(account);
                                }}
                              >
                                <IconCloud size={13} />
                                <span>Export CPA</span>
                              </button>
                              {!isApiAccount ? (
                                <button
                                  type="button"
                                  className="cardMenuDropdownItem"
                                  disabled={!canResetQuota}
                                  title={
                                    quota?.resetCreditCount
                                      ? `Reset ${account.displayName} quota`
                                      : 'No reset credits available'
                                  }
                                  onClick={async () => {
                                    setActiveMenuId(null);
                                    if (await confirmResetQuota(account.displayName)) {
                                      void resetAccountQuota(account.id);
                                    }
                                  }}
                                >
                                  <IconPlay size={13} />
                                  <span>{isResetting ? 'Resetting...' : 'Reset Quota'}</span>
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="cardMenuDropdownItem"
                                disabled={account.id === 'main' || isActiveAccount}
                                onClick={() => {
                                  setActiveMenuId(null);
                                  rename(account);
                                }}
                              >
                                <IconPencil size={13} />
                                <span>Rename</span>
                              </button>
                            </>
                          )}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
              <div className="cardTagsRow">
                {!isApiAccount ? <PlanTypeBadge planType={quota?.planType} /> : null}
                {isActiveAccount ? (
                  <span className="accountActiveBadge" aria-label="Active session account">
                    Active
                  </span>
                ) : account.hasAuth ? (
                  <span className="badge badge--auth" aria-label="Logged in account">
                    Logged in
                  </span>
                ) : !isApiAccount ? (
                  <span className="badge warn" aria-label="Login needed account">
                    Login needed
                  </span>
                ) : null}
                {isApiAccount ? (
                  <span className="badge badge--auth" aria-label="External API account">
                    External API
                  </span>
                ) : null}
                {!isApiAccount ? <AuthModeBadge authMode={account.authMode} /> : null}
                <TokenExpirationBadge status={tokenStatuses[account.id]} />
                {!isApiAccount ? <AccountProxyBadge proxy={account.proxy} /> : null}
              </div>
              <div className="accountIdentityBlock">
                <p className="cardPath mono" title={account.codexHome}>
                  {shortenPath(account.codexHome)}
                </p>
                <p className="cardMeta" title={metaText}>
                  {metaText}
                </p>
                <p className="accountModelLabel" title={modelLabel}>
                  Model: {modelLabel}
                </p>
                {resetCredits ? (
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
                    {resetCredits.nearestExpiry ? (
                      <span className="resetCreditExpiry">{resetCredits.nearestExpiry}</span>
                    ) : null}
                  </span>
                ) : null}
              </div>
              {!isApiAccount ? (
                <div className="accountQuota">
                  {quotaDisplayWindows(quota).map((window) => (
                    <QuotaWindow
                      key={window.key}
                      label={window.label}
                      usedPercent={window.usedPercent}
                      resetAt={window.resetAt}
                      variant={window.variant}
                    />
                  ))}
                </div>
              ) : (
                <div className="apiQuotaNote">
                  <IconCloud size={22} />
                  <strong>External API connection</strong>
                  <p>Quota is managed by your provider.</p>
                </div>
              )}
              <div
                className={compactButtons ? 'cardActions cardActions--singleRow' : 'cardActions'}
              >
                {isApiAccount ? (
                  <>
                    <UIButton
                      size="sm"
                      variant="primary"
                      className="accountActionBtn accountActionBtn--primary"
                      onClick={(event) => {
                        event.stopPropagation();
                        switchModel(account);
                      }}
                    >
                      Switch Model
                    </UIButton>
                    <UIButton
                      size="sm"
                      variant="default"
                      className="accountActionBtn accountActionBtn--secondary"
                      disabled={accounts.length < 2}
                      onClick={(event) => {
                        event.stopPropagation();
                        openHandoff(account);
                      }}
                    >
                      <IconPlay size={13} /> Handoff
                    </UIButton>
                    {authMode === 'pat' ? (
                      <UIButton
                        size="sm"
                        variant="default"
                        className="accountActionBtn accountActionBtn--secondary"
                        aria-label="Use in Codex App"
                        disabled={codexAppUsesProvider}
                        title={
                          codexAppUsesProvider
                            ? 'Codex App already uses this connection'
                            : 'Let the Codex App use this connection'
                        }
                        onClick={(event) => {
                          event.stopPropagation();
                          attachToCodexApp(account);
                        }}
                      >
                        {codexAppUsesProvider ? 'In use' : 'Use in App'}
                      </UIButton>
                    ) : null}
                    {!compactButtons ? (
                      <>
                        <UIButton
                          size="sm"
                          variant="default"
                          className="accountActionBtn"
                          onClick={(event) => {
                            event.stopPropagation();
                            editApiAccount(account);
                          }}
                        >
                          <IconPencil size={13} /> View&amp;Edit
                        </UIButton>
                        <UIButton
                          size="sm"
                          variant="default"
                          className="accountActionBtn"
                          disabled={account.id === 'main'}
                          onClick={(event) => {
                            event.stopPropagation();
                            rename(account);
                          }}
                        >
                          <IconPencil size={13} /> Rename
                        </UIButton>
                        <UIButton
                          size="sm"
                          variant="danger"
                          className="accountActionBtn"
                          disabled={account.id === 'main'}
                          aria-label={`Delete ${account.displayName}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            deleteAccount(account);
                          }}
                        >
                          <IconTrash size={13} /> Delete
                        </UIButton>
                      </>
                    ) : null}
                  </>
                ) : authMode === 'oauth' ? (
                  account.hasAuth ? (
                    <>
                      <UIButton
                        size="sm"
                        variant="primary"
                        className={primaryBtnClass}
                        disabled={!currentSession}
                        aria-label="Relay Latest"
                        title={
                          currentSession
                            ? `Relay latest active session ${currentSession.id} with ${account.displayName}`
                            : 'No active session found'
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          relayLatest(account);
                        }}
                      >
                        <IconPlay size={13} />
                        Relay Latest
                      </UIButton>
                      <UIButton
                        size="sm"
                        variant="default"
                        className={secondaryBtnClass}
                        disabled={accounts.length < 2}
                        aria-label="Handoff"
                        title={`Choose a session to continue with ${account.displayName}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          openHandoff(account);
                        }}
                      >
                        <IconPlay size={13} />
                        Handoff
                      </UIButton>
                      {!compactButtons && (
                        <>
                          <UIButton
                            size="sm"
                            variant="default"
                            className="accountActionBtn"
                            disabled={!canResetQuota}
                            title={
                              quota?.resetCreditCount
                                ? `Reset ${account.displayName} quota`
                                : 'No reset credits available'
                            }
                            onClick={async (e) => {
                              e.stopPropagation();
                              if (await confirmResetQuota(account.displayName)) {
                                void resetAccountQuota(account.id);
                              }
                            }}
                          >
                            <IconPlay size={13} />
                            {isResetting ? 'Resetting' : 'Reset Quota'}
                          </UIButton>
                          <UIButton
                            size="sm"
                            variant="default"
                            className="accountActionBtn"
                            onClick={(event) => {
                              event.stopPropagation();
                              login(account);
                            }}
                          >
                            <IconKey size={13} /> Login
                          </UIButton>
                          <UIButton
                            size="sm"
                            variant="default"
                            className="accountActionBtn"
                            disabled={account.id === 'main'}
                            onClick={(event) => {
                              event.stopPropagation();
                              rename(account);
                            }}
                          >
                            <IconPencil size={13} /> Rename
                          </UIButton>
                          <UIButton
                            size="sm"
                            variant="danger"
                            className="accountActionBtn"
                            disabled={account.id === 'main'}
                            aria-label={`Delete ${account.displayName}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              deleteAccount(account);
                            }}
                          >
                            <IconTrash size={13} /> Delete
                          </UIButton>
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      <UIButton
                        size="sm"
                        variant="primary"
                        className="accountActionBtn accountActionBtn--full"
                        title="Login to this account"
                        onClick={(e) => {
                          e.stopPropagation();
                          login(account);
                        }}
                      >
                        <IconKey size={13} />
                        Login
                      </UIButton>
                      {!compactButtons ? (
                        <>
                          <UIButton
                            size="sm"
                            variant="default"
                            className="accountActionBtn"
                            disabled={account.id === 'main'}
                            onClick={(event) => {
                              event.stopPropagation();
                              rename(account);
                            }}
                          >
                            <IconPencil size={13} /> Rename
                          </UIButton>
                          <UIButton
                            size="sm"
                            variant="danger"
                            className="accountActionBtn"
                            disabled={account.id === 'main'}
                            aria-label={`Delete ${account.displayName}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              deleteAccount(account);
                            }}
                          >
                            <IconTrash size={13} /> Delete
                          </UIButton>
                        </>
                      ) : null}
                    </>
                  )
                ) : (
                  // PAT mode
                  <>
                    {isActiveAccount && compactButtons ? (
                      <UIButton
                        size="sm"
                        variant="primary"
                        className={primaryBtnClass}
                        disabled={!canResetQuota}
                        aria-label={`Reset ${account.displayName} quota`}
                        title={
                          quota?.resetCreditCount
                            ? `Reset ${account.displayName} quota`
                            : 'No reset credits available'
                        }
                        onClick={async (e) => {
                          e.stopPropagation();
                          if (await confirmResetQuota(account.displayName)) {
                            void resetAccountQuota(account.id);
                          }
                        }}
                      >
                        <IconPlay size={13} />
                        {isResetting ? 'Resetting' : 'Reset Quota'}
                      </UIButton>
                    ) : (
                      <UIButton
                        size="sm"
                        variant="primary"
                        className={primaryBtnClass}
                        disabled={switchBlocker !== null}
                        aria-label="Switch to this account"
                        title={switchBlocker ?? 'Switch to this account'}
                        onClick={(e) => {
                          e.stopPropagation();
                          switchAccount(account);
                        }}
                      >
                        <IconSync size={13} />
                        Switch
                      </UIButton>
                    )}
                    <UIButton
                      size="sm"
                      variant="default"
                      className={secondaryBtnClass}
                      title={
                        account.hasPersonalAccessToken
                          ? 'Update session auth JSON'
                          : 'Login to this account'
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        login(account);
                      }}
                    >
                      <IconKey size={13} />
                      {account.hasPersonalAccessToken ? 'Update' : 'Login'}
                    </UIButton>
                    {!compactButtons && (
                      <>
                        <UIButton
                          size="sm"
                          variant="default"
                          className="accountActionBtn"
                          title="Export CPA auth JSON"
                          onClick={(e) => {
                            e.stopPropagation();
                            exportCpa(account);
                          }}
                        >
                          <IconCloud size={13} />
                          Export CPA
                        </UIButton>
                        <UIButton
                          size="sm"
                          variant="default"
                          className="accountActionBtn"
                          disabled={!canResetQuota}
                          title={
                            quota?.resetCreditCount
                              ? `Reset ${account.displayName} quota`
                              : 'No reset credits available'
                          }
                          onClick={async (e) => {
                            e.stopPropagation();
                            if (await confirmResetQuota(account.displayName)) {
                              void resetAccountQuota(account.id);
                            }
                          }}
                        >
                          <IconPlay size={13} />
                          {isResetting ? 'Resetting' : 'Reset Quota'}
                        </UIButton>
                        <UIButton
                          size="sm"
                          variant="default"
                          className="accountActionBtn"
                          disabled={account.id === 'main' || isActiveAccount}
                          title={
                            account.id === 'main'
                              ? 'Main profile cannot be renamed'
                              : isActiveAccount
                                ? 'Active profile cannot be renamed'
                                : `Rename ${account.displayName}`
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            rename(account);
                          }}
                        >
                          <IconPencil size={13} />
                          Rename
                        </UIButton>
                      </>
                    )}
                  </>
                )}
              </div>
              {!compactButtons && !isApiAccount && onSaveAccountProxy ? (
                <div className="cardActions" onClick={(event) => event.stopPropagation()}>
                  <AccountProxyActions account={account} onSave={onSaveAccountProxy} expanded />
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function AccountNoteTitle({
  account,
  onSave,
}: {
  account: CodexAccount;
  onSave: (req: AccountNoteUpdate) => Promise<void> | void;
}) {
  const [editing, setEditing] = useState(false);
  const [renewalDate, setRenewalDate] = useState(account.renewalDate ?? '');
  const [note, setNote] = useState(account.note ?? '');
  const [saving, setSaving] = useState(false);
  const tooltipId = useId();

  function startEditing() {
    setRenewalDate(account.renewalDate ?? '');
    setNote(account.note ?? '');
    setEditing(true);
  }

  async function save() {
    setSaving(true);
    try {
      await onSave({
        profileId: account.id,
        renewalDate: renewalDate || null,
        note: note || null,
      });
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  const hasNotes = !!(account.renewalDate || account.note);
  return (
    <div className={`accountTitleNote ${editing ? 'isEditing' : ''}`}>
      <h3 aria-label={account.displayName}>
        <button
          type="button"
          className="accountTitleButton"
          aria-label={`Edit renewal information for ${account.displayName}`}
          aria-describedby={editing ? undefined : tooltipId}
          onClick={(event) => {
            event.stopPropagation();
            startEditing();
          }}
        >
          {account.displayName}
        </button>
      </h3>
      {editing ? (
        <form
          className="accountNoteForm accountNotePopover"
          onClick={(event) => event.stopPropagation()}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label>
            <span>Renewal date</span>
            <input
              type="date"
              value={renewalDate}
              onChange={(event) => setRenewalDate(event.target.value)}
            />
          </label>
          <label>
            <span>Account note</span>
            <textarea
              value={note}
              maxLength={500}
              rows={3}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <div className="accountNoteActions">
            <UIButton size="sm" variant="primary" type="submit" disabled={saving}>
              Save
            </UIButton>
            <UIButton size="sm" type="button" onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </UIButton>
          </div>
        </form>
      ) : (
        <div id={tooltipId} role="tooltip" className="accountNoteTooltip">
          {hasNotes ? (
            <>
              {account.renewalDate && <strong>Renews {account.renewalDate}</strong>}
              {account.note && <span>{account.note}</span>}
              <em>Click to edit</em>
            </>
          ) : (
            <>
              <span>No renewal information or note</span>
              <em>Click to add</em>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function formatStorageBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = units[0];
  for (let index = 1; index < units.length && value >= 1024; index += 1) {
    value /= 1024;
    unit = units[index];
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${unit}`;
}

const sessionLastActiveFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function formatSessionLastActive(modifiedAt: number): string {
  return sessionLastActiveFormatter.format(new Date(modifiedAt * 1000));
}

export function Sessions({
  sessions,
  storageSummary = null,
  accounts,
  selectedAccountId,
  setSelectedAccountId,
  query,
  setQuery,
  copy,
  open,
  details,
  openHandoff,
  hasMore = false,
  loading = false,
  loadMore = () => {},
  mutationRunning = false,
  sort = 'newest',
  setSort = () => {},
  ageFilter = 'all',
  deletableOnly = false,
  setDeletableOnly = () => {},
  setAgeFilter = () => {},
  selectAllFiltered = async () => [],
  deleteSelected = () => {},
}: {
  sessions: CodexSession[];
  storageSummary?: SessionStorageSummary | null;
  accounts: CodexAccount[];
  selectedAccountId: string;
  setSelectedAccountId: (id: string) => void;
  query: string;
  setQuery: (q: string) => void;
  copy: (session: CodexSession) => void;
  open: (session: CodexSession) => void;
  details: (session: CodexSession) => void;
  openHandoff: (session: CodexSession) => void;
  hasMore?: boolean;
  loading?: boolean;
  loadMore?: () => void;
  mutationRunning?: boolean;
  sort?: SessionSort;
  setSort?: (sort: SessionSort) => void;
  ageFilter?: SessionAgeFilter;
  deletableOnly?: boolean;
  setDeletableOnly?: (value: boolean) => void;
  setAgeFilter?: (age: SessionAgeFilter) => void;
  selectAllFiltered?: () => Promise<string[]>;
  deleteSelected?: (paths: string[]) => void;
}) {
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [allFilteredSelected, setAllFilteredSelected] = useState(false);
  const [selectionLoading, setSelectionLoading] = useState(false);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const visibleSessions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return sessions;
    return sessions.filter((session) =>
      [session.id, session.threadName, session.cwd, session.summary, session.path, session.model]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(needle),
    );
  }, [query, sessions]);

  function changeAccount(accountId: string) {
    setSelectedPaths([]);
    setAllFilteredSelected(false);
    setSelectedAccountId(accountId);
  }

  function isArchivable(session: CodexSession): boolean {
    return session.deletable === true;
  }

  function toggleSelected(path: string) {
    setAllFilteredSelected(false);
    setSelectedPaths((current) =>
      current.includes(path) ? current.filter((item) => item !== path) : [...current, path],
    );
  }

  const eligibleLoadedPaths = visibleSessions
    .filter((session) => isArchivable(session))
    .map((session) => session.path);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = selectedPaths.length > 0 && !allFilteredSelected;
    }
  }, [allFilteredSelected, selectedPaths.length]);

  async function toggleAllFiltered() {
    if (allFilteredSelected) {
      setSelectedPaths([]);
      setAllFilteredSelected(false);
      return;
    }
    setSelectionLoading(true);
    try {
      const paths = await selectAllFiltered();
      setSelectedPaths(paths);
      setAllFilteredSelected(paths.length > 0);
    } finally {
      setSelectionLoading(false);
    }
  }

  return (
    <section className="panel pagePanel sessionsWorkspace">
      <div className="panelHead panelHead--stack">
        <h3 className="sectionTitle">Sessions</h3>
        <div className="sessionsTools">
          <select
            value={selectedAccountId}
            onChange={(e) => changeAccount(e.target.value)}
            aria-label="Filter by account"
          >
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.displayName}
              </option>
            ))}
          </select>
          <input
            placeholder="Search loaded sessions"
            value={query}
            onChange={(e) => {
              setSelectedPaths([]);
              setAllFilteredSelected(false);
              setQuery(e.target.value);
            }}
          />
        </div>
      </div>

      <div className="sessionStorageBar">
        <div className="sessionStorageStats">
          <strong>
            {storageSummary
              ? `${storageSummary.activeCount} active · ${formatStorageBytes(storageSummary.activeBytes)}`
              : 'Calculating active storage...'}
          </strong>
          <span>
            {storageSummary
              ? `${storageSummary.eligibleCount} deletable · ${formatStorageBytes(storageSummary.eligibleBytes)}`
              : 'Safe delete candidates pending'}
          </span>
        </div>
        <div className="usageScopeTabs usageScopeTabs--segmented sessionScopeTabs">
          {(
            [
              ['all', 'All time'],
              ['last7Days', 'Last 7 days'],
              ['last30Days', 'Last 30 days'],
              ['olderThan30Days', 'Older than 30 days'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`usageScopeTab ${ageFilter === value ? 'usageScopeTab--active' : ''}`}
              onClick={() => {
                setSelectedPaths([]);
                setAllFilteredSelected(false);
                setAgeFilter(value);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="sessionArchiveActions">
          <span>
            Latest {storageSummary?.retainedRecentCount ?? 20} and last{' '}
            {storageSummary?.minimumAgeDays ?? 7} days are protected.
          </span>
          <div className="sessionArchiveButtons">
            <label className="sessionDeletableFilter">
              <input
                type="checkbox"
                checked={deletableOnly}
                aria-label="Show deletable sessions only"
                onChange={(event) => {
                  setSelectedPaths([]);
                  setAllFilteredSelected(false);
                  setDeletableOnly(event.target.checked);
                }}
              />
              Deletable only
            </label>
            <select
              aria-label="Sort sessions"
              value={sort}
              onChange={(event) => {
                setSelectedPaths([]);
                setAllFilteredSelected(false);
                setSort(event.target.value as SessionSort);
              }}
            >
              <option value="newest">Newest first</option>
              <option value="largest">Largest first</option>
              <option value="smallest">Smallest first</option>
            </select>
            <UIButton
              type="button"
              variant="ghost"
              size="sm"
              disabled={!eligibleLoadedPaths.length || mutationRunning}
              onClick={() => {
                setSelectedPaths(eligibleLoadedPaths);
                setAllFilteredSelected(false);
              }}
            >
              Select deletable loaded
            </UIButton>
            <UIButton
              type="button"
              variant="danger"
              size="sm"
              disabled={!selectedPaths.length || mutationRunning}
              onClick={async () => {
                if (!(await confirmSessionDelete(selectedPaths.length))) return;
                deleteSelected(selectedPaths);
                setSelectedPaths([]);
                setAllFilteredSelected(false);
              }}
            >
              Delete selected ({selectedPaths.length})
            </UIButton>
          </div>
        </div>
      </div>

      {!deletableOnly && !eligibleLoadedPaths.length && (storageSummary?.eligibleCount ?? 0) > 0 ? (
        <p className="sessionProtectedHint">
          The loaded sessions are protected. Enable “Deletable only” to select older records.
        </p>
      ) : null}
      <div className="sessionResultsMeta">
        <span>
          {storageSummary && ageFilter === 'all' && !deletableOnly
            ? `Showing ${sessions.length} of ${storageSummary.activeCount} sessions`
            : `Showing ${sessions.length} loaded sessions`}
        </span>
        <span>
          {hasMore ? 'More matching sessions are available.' : 'All matching sessions are loaded.'}
        </span>
      </div>

      {visibleSessions.length ? (
        <div className="tableWrap">
          <table className="sessionsTable">
            <colgroup>
              <col className="sessionColSession" />
              <col className="sessionColCwd" />
              <col className="sessionColProvider" />
              <col className="sessionColSize" />
              <col className="sessionColLastActive" />
              <col className="sessionColActions" />
            </colgroup>
            <thead>
              <tr>
                <th>
                  <span className="sessionHeaderSelect">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      aria-label="Select all filtered deletable sessions"
                      checked={allFilteredSelected && selectedPaths.length > 0}
                      disabled={mutationRunning || selectionLoading}
                      onChange={() => void toggleAllFiltered()}
                    />
                    Session
                  </span>
                </th>
                <th>cwd</th>
                <th>Provider</th>
                <th>Size</th>
                <th>Last active</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleSessions.map((session) => {
                const displayName = sessionDisplayName(session);
                const archivable = isArchivable(session);
                return (
                  <tr key={`${session.accountId}-${session.path}`} onClick={() => details(session)}>
                    <td>
                      <div className="sessionIdCell">
                        <input
                          type="checkbox"
                          aria-label={`Select ${session.id}`}
                          checked={selectedPaths.includes(session.path)}
                          disabled={!archivable || mutationRunning}
                          title={
                            archivable
                              ? 'Select for permanent deletion'
                              : (session.deletionProtectionReason ??
                                'Protected by recent-session retention policy')
                          }
                          onClick={(event) => event.stopPropagation()}
                          onChange={() => toggleSelected(session.path)}
                        />
                        <strong className="cellTrunc" title={displayName}>
                          {displayName}
                        </strong>
                        <button
                          type="button"
                          className="iconGhostBtn"
                          title="Copy resume command"
                          aria-label="Copy resume command"
                          onClick={(e) => {
                            e.stopPropagation();
                            copy(session);
                          }}
                        >
                          <IconCopy size={14} />
                        </button>
                      </div>
                      {displayName !== session.id ? (
                        <div className="cellSub mono cellTrunc" title={session.id}>
                          {session.id}
                        </div>
                      ) : null}
                      <span
                        className={`sessionRetentionBadge ${archivable ? 'isDeletable' : 'isProtected'}`}
                      >
                        {archivable ? 'Deletable' : 'Protected'}
                      </span>
                      {session.providerMismatch ? (
                        <span className="badge warn">provider mismatch</span>
                      ) : null}
                    </td>
                    <td>
                      <span className="mono cellTrunc" title={session.cwd ?? 'unknown'}>
                        {session.cwd ?? 'unknown'}
                      </span>
                    </td>
                    <td>
                      <strong
                        className="cellTrunc"
                        title={session.currentProviderId ?? session.model ?? 'unknown'}
                      >
                        {session.currentProviderId ?? session.model ?? 'unknown'}
                      </strong>
                      <div
                        className="cellSub mono cellTrunc"
                        title={session.currentModel ?? session.model ?? 'unknown'}
                      >
                        {session.currentModel ?? session.model ?? 'unknown'}
                      </div>
                    </td>
                    <td className="mono">{formatStorageBytes(session.sizeBytes)}</td>
                    <td>
                      <time
                        className="sessionLastActive"
                        dateTime={new Date(session.modifiedAt * 1000).toISOString()}
                        title={new Date(session.modifiedAt * 1000).toLocaleString()}
                      >
                        {formatSessionLastActive(session.modifiedAt)}
                      </time>
                    </td>
                    <td>
                      <div className="rowActions">
                        <>
                          <UIButton
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              copy(session);
                            }}
                          >
                            Copy
                          </UIButton>
                          <UIButton
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              open(session);
                            }}
                          >
                            &gt;_ Terminal
                          </UIButton>
                          <UIButton
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              openHandoff(session);
                            }}
                          >
                            Relay To...
                          </UIButton>
                          <UIButton
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              details(session);
                            }}
                          >
                            ⓘ Details
                          </UIButton>
                        </>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="emptyBox">No sessions match this query.</div>
      )}
      {hasMore ? (
        <div className="sessionsPageActions">
          <UIButton type="button" onClick={loadMore} disabled={loading}>
            {loading ? 'Loading...' : 'Load more sessions'}
          </UIButton>
        </div>
      ) : null}
    </section>
  );
}

export function Settings({
  health,
  themeMode: _themeMode,
  resolvedTheme: _resolvedTheme,
  divergedStrategy,
  setDivergedStrategy,
  hideDockIcon,
  setHideDockIcon,
  terminalTargets,
  terminalTargetId,
  setTerminalTargetId,
  codexLaunchPermissionPreset,
  setCodexLaunchPermissionPreset,
  modeAvailability,
  setModeAvailability,
  compactButtons,
  setCompactButtons,
  gatewayFirstResponseTimeoutSeconds,
  setGatewayFirstResponseTimeoutSeconds,
  gatewayRequestTimeoutSeconds,
  setGatewayRequestTimeoutSeconds,
  antigravityPort,
  setAntigravityPort,
}: {
  health: HealthCheck | null;
  themeMode: 'system' | 'light' | 'dark';
  resolvedTheme: 'light' | 'dark';
  divergedStrategy: DivergedSessionStrategy;
  setDivergedStrategy: (strategy: DivergedSessionStrategy) => void;
  hideDockIcon: boolean;
  setHideDockIcon: (hide: boolean) => void;
  terminalTargets: TerminalTarget[];
  terminalTargetId: string;
  setTerminalTargetId: (targetId: string) => void;
  codexLaunchPermissionPreset: CodexLaunchPermissionPreset;
  setCodexLaunchPermissionPreset: (preset: CodexLaunchPermissionPreset) => void;
  modeAvailability: 'profile' | 'pat' | 'both';
  setModeAvailability: (availability: 'profile' | 'pat' | 'both') => void;
  compactButtons: boolean;
  setCompactButtons: (compact: boolean) => void;
  gatewayFirstResponseTimeoutSeconds: number;
  setGatewayFirstResponseTimeoutSeconds: (seconds: number) => void;
  gatewayRequestTimeoutSeconds: number;
  setGatewayRequestTimeoutSeconds: (seconds: number) => void;
  antigravityPort: number | null;
  setAntigravityPort: (port: number | null) => void;
}) {
  const [activeTab, setActiveTab] = useState<'general' | 'advanced' | 'system'>('general');
  const [copiedHomeRoot, setCopiedHomeRoot] = useState(false);
  const [gatewayTimeoutEdit, setGatewayTimeoutEdit] = useState({
    source: gatewayFirstResponseTimeoutSeconds,
    draft: String(gatewayFirstResponseTimeoutSeconds),
  });
  const gatewayTimeoutDraft =
    gatewayTimeoutEdit.source === gatewayFirstResponseTimeoutSeconds
      ? gatewayTimeoutEdit.draft
      : String(gatewayFirstResponseTimeoutSeconds);
  const [gatewayRequestTimeoutEdit, setGatewayRequestTimeoutEdit] = useState({
    source: gatewayRequestTimeoutSeconds,
    draft: String(gatewayRequestTimeoutSeconds),
  });
  const gatewayRequestTimeoutDraft =
    gatewayRequestTimeoutEdit.source === gatewayRequestTimeoutSeconds
      ? gatewayRequestTimeoutEdit.draft
      : String(gatewayRequestTimeoutSeconds);
  const [antigravityPortEdit, setAntigravityPortEdit] = useState({
    source: antigravityPort,
    draft: antigravityPort === null ? '' : String(antigravityPort),
  });
  const antigravityPortDraft =
    antigravityPortEdit.source === antigravityPort
      ? antigravityPortEdit.draft
      : antigravityPort === null
        ? ''
        : String(antigravityPort);
  const antigravityPortCommit = useRef<string | null>(null);
  const antigravityPortBadInput = useRef(false);

  const commitGatewayTimeout = () => {
    const seconds = Number(gatewayTimeoutDraft);
    if (!Number.isInteger(seconds) || seconds < 10 || seconds > 600) {
      setGatewayTimeoutEdit({
        source: gatewayFirstResponseTimeoutSeconds,
        draft: String(gatewayFirstResponseTimeoutSeconds),
      });
      return;
    }
    setGatewayFirstResponseTimeoutSeconds(seconds);
  };

  const commitGatewayRequestTimeout = () => {
    const seconds = Number(gatewayRequestTimeoutDraft);
    if (!Number.isInteger(seconds) || seconds < 300 || seconds > 3600) {
      setGatewayRequestTimeoutEdit({
        source: gatewayRequestTimeoutSeconds,
        draft: String(gatewayRequestTimeoutSeconds),
      });
      return;
    }
    setGatewayRequestTimeoutSeconds(seconds);
  };

  const commitAntigravityPort = () => {
    const draft = antigravityPortDraft.trim();
    if (antigravityPortBadInput.current) {
      antigravityPortBadInput.current = false;
      setAntigravityPortEdit({
        source: antigravityPort,
        draft: antigravityPort === null ? '' : String(antigravityPort),
      });
      return;
    }
    if (antigravityPortCommit.current === draft) return;
    if (draft === '') {
      antigravityPortCommit.current = draft;
      setAntigravityPort(null);
      return;
    }
    const port = Number(draft);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setAntigravityPortEdit({
        source: antigravityPort,
        draft: antigravityPort === null ? '' : String(antigravityPort),
      });
      return;
    }
    antigravityPortCommit.current = draft;
    setAntigravityPort(port);
  };

  const installedTerminalTargets = terminalTargets.filter((target) => target.installed);

  const handleCopyHomeRoot = () => {
    if (health?.homeRoot) {
      navigator.clipboard.writeText(health.homeRoot);
      setCopiedHomeRoot(true);
      setTimeout(() => setCopiedHomeRoot(false), 2000);
    }
  };

  return (
    <section className="panel pagePanel settingsPagePanel">
      <div className="settingsLayout">
        {/* Left Sidebar */}
        <aside className="settingsSidebar">
          <nav className="settingsSidebarNav" aria-label="Settings Categories">
            <div className="settingsSidebarSectionHeader">App Settings</div>
            <button
              type="button"
              className={`settingsSidebarBtn ${activeTab === 'general' ? 'active' : ''}`}
              onClick={() => setActiveTab('general')}
            >
              <IconSliders size={16} />
              <span>General</span>
            </button>
            <button
              type="button"
              className={`settingsSidebarBtn ${activeTab === 'advanced' ? 'active' : ''}`}
              onClick={() => setActiveTab('advanced')}
            >
              <IconKey size={16} />
              <span>Advanced</span>
            </button>

            <div className="settingsSidebarSectionHeader">Integrations</div>
            <button
              type="button"
              className={`settingsSidebarBtn ${activeTab === 'system' ? 'active' : ''}`}
              onClick={() => setActiveTab('system')}
            >
              <IconDevice size={16} />
              <span>System & Desktop</span>
            </button>
          </nav>
          <div className="settingsSidebarFooter">
            <div className="settingsSidebarFooterRow">
              <span className="settingsSidebarFooterLabel">Status</span>
              <span
                className={`settingsSidebarFooterValue ${health?.ok ? 'status--ok' : 'status--error'}`}
              >
                <span className="statusDot" />
                {health?.ok ? 'Connected' : 'Disconnected'}
              </span>
            </div>
            <div className="settingsSidebarFooterRow">
              <span className="settingsSidebarFooterLabel">Version</span>
              <span className="settingsSidebarFooterValue">{health?.version ?? '0.1.1'}</span>
            </div>
            {health?.homeRoot && (
              <div
                className="settingsSidebarFooterRow settingsSidebarFooterRow--path"
                onClick={handleCopyHomeRoot}
                title="Click to copy Home Root path"
              >
                <span className="settingsSidebarFooterLabel">Home Root</span>
                <span className="settingsSidebarFooterValue pathValue">
                  {health.homeRoot}
                  {copiedHomeRoot ? (
                    <span className="copiedHint">Copied!</span>
                  ) : (
                    <IconCopy size={11} className="copyIcon" />
                  )}
                </span>
              </div>
            )}
          </div>
        </aside>

        {/* Right Content Pane */}
        <div className="settingsContent">
          {activeTab === 'general' && (
            <div className="settingsTabContent">
              <div className="settingsContentHeader">
                <h4>General Settings</h4>
                <p>Configure core application parameters and system details.</p>
              </div>

              {/* App Preferences */}
              <div className="settingsSectionTitle">App Preferences</div>
              <div className="settingsGroupCard">
                <div className="settingsRowLayout">
                  <div className="settingsRowInfo">
                    <label htmlFor="modeAvailabilitySelect" className="settingsRowTitle">
                      Mode availability
                    </label>
                    <p className="settingsRowDesc">
                      Controls which account mode information and titlebar controls are shown.
                    </p>
                  </div>
                  <div className="settingsRowControl">
                    <select
                      id="modeAvailabilitySelect"
                      value={modeAvailability}
                      onChange={(event) =>
                        setModeAvailability(event.target.value as 'profile' | 'pat' | 'both')
                      }
                    >
                      <option value="profile">Profile Only</option>
                      <option value="pat">PAT Only</option>
                      <option value="both">Profile & PAT</option>
                    </select>
                  </div>
                </div>

                <div className="settingsRowLayout">
                  <div className="settingsRowInfo">
                    <label htmlFor="codexLaunchPermissionSelect" className="settingsRowTitle">
                      Codex launch permissions
                    </label>
                    <p className="settingsRowDesc">
                      Applied to Codex sessions started, resumed, or relayed by LamDock.
                    </p>
                    {codexLaunchPermissionPreset === 'fullAccess' ? (
                      <p className="settingsDangerText">
                        Full Access bypasses approvals and sandboxing. Codex can access the network
                        and edit files outside the workspace.
                      </p>
                    ) : null}
                  </div>
                  <div className="settingsRowControl">
                    <select
                      id="codexLaunchPermissionSelect"
                      value={codexLaunchPermissionPreset}
                      onChange={(event) =>
                        setCodexLaunchPermissionPreset(
                          event.target.value as CodexLaunchPermissionPreset,
                        )
                      }
                    >
                      <option value="askForApproval">Ask for approval</option>
                      <option value="approveForMe">Approve for me</option>
                      <option value="fullAccess">Full Access</option>
                    </select>
                  </div>
                </div>

                <div className="settingsRowLayout">
                  <div className="settingsRowInfo">
                    <label htmlFor="terminalTargetSelect" className="settingsRowTitle">
                      Handoff terminal
                    </label>
                    <p className="settingsRowDesc">
                      Terminal app used by profile relay, resume, and login commands.
                    </p>
                  </div>
                  <div className="settingsRowControl">
                    <select
                      id="terminalTargetSelect"
                      value={terminalTargetId}
                      onChange={(event) => setTerminalTargetId(event.target.value)}
                    >
                      {(installedTerminalTargets.length
                        ? installedTerminalTargets
                        : [
                            {
                              id: 'terminal',
                              displayName: 'Terminal.app',
                              kind: 'terminal',
                              installed: true,
                            },
                          ]
                      ).map((target) => (
                        <option key={target.id} value={target.id}>
                          {target.displayName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="settingsRowLayout">
                  <div className="settingsRowInfo">
                    <label htmlFor="compactButtonsSelect" className="settingsRowTitle">
                      Compact card actions
                    </label>
                    <p className="settingsRowDesc">
                      Use a compact 2-button layout on account cards. Disable to display more
                      actions directly.
                    </p>
                  </div>
                  <div className="settingsRowControl">
                    <select
                      id="compactButtonsSelect"
                      value={compactButtons ? 'true' : 'false'}
                      onChange={(event) => setCompactButtons(event.target.value === 'true')}
                    >
                      <option value="true">Enabled (Compact)</option>
                      <option value="false">Disabled (Show all actions)</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'advanced' && (
            <div className="settingsTabContent">
              <div className="settingsContentHeader">
                <h4>Advanced Settings</h4>
                <p>Configure conflict strategies, statistics tracking, and background processes.</p>
              </div>

              {/* Session Strategy */}
              <div className="settingsSectionTitle">Session Conflict Resolution</div>
              <div className="settingsGroupCard">
                <div className="settingsRowLayout">
                  <div className="settingsRowInfo">
                    <label htmlFor="divergedStrategySelect" className="settingsRowTitle">
                      Diverged session strategy
                    </label>
                    <p className="settingsRowDesc">
                      Strategy used when both local and remote accounts continued the same session
                      differently.
                    </p>
                  </div>
                  <div className="settingsRowControl">
                    <select
                      id="divergedStrategySelect"
                      value={divergedStrategy}
                      onChange={(event) =>
                        setDivergedStrategy(event.target.value as DivergedSessionStrategy)
                      }
                    >
                      <option value="summarize_fork_with_target_account">
                        Summarize fork with target account
                      </option>
                      <option value="stop_and_ask">Stop and ask</option>
                      <option value="timeline_merge_to_fork">Timeline merge to fork</option>
                      <option value="prefer_source">Prefer source with backup</option>
                      <option value="prefer_target">Prefer target and save source fork</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="settingsSectionTitle">Gateway Timeouts</div>
              <div className="settingsGroupCard">
                <div className="settingsRowLayout">
                  <div className="settingsRowInfo">
                    <label htmlFor="gatewayFirstResponseTimeout" className="settingsRowTitle">
                      Gateway first response timeout
                    </label>
                    <p className="settingsRowDesc">
                      Maximum seconds to wait for upstream response headers. Valid range: 10–600.
                      Changes apply on the next Gateway launch; LamDock will not restart it
                      automatically.
                    </p>
                  </div>
                  <div className="settingsRowControl">
                    <input
                      id="gatewayFirstResponseTimeout"
                      type="number"
                      min={10}
                      max={600}
                      step={1}
                      value={gatewayTimeoutDraft}
                      onChange={(event) =>
                        setGatewayTimeoutEdit({
                          source: gatewayFirstResponseTimeoutSeconds,
                          draft: event.target.value,
                        })
                      }
                      onBlur={commitGatewayTimeout}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') commitGatewayTimeout();
                      }}
                    />
                    <span className="settingsUnit">seconds</span>
                  </div>
                </div>

                <div className="settingsRowLayout">
                  <div className="settingsRowInfo">
                    <label htmlFor="gatewayRequestTimeout" className="settingsRowTitle">
                      Gateway request timeout
                    </label>
                    <p className="settingsRowDesc">
                      Maximum seconds for a single proxied request (queue + upstream + stream). A
                      long coding task is many requests, so this only bounds one call. Valid range:
                      300–3600. Changes apply on the next Gateway launch; LamDock will not restart
                      it automatically.
                    </p>
                  </div>
                  <div className="settingsRowControl">
                    <input
                      id="gatewayRequestTimeout"
                      type="number"
                      min={300}
                      max={3600}
                      step={60}
                      value={gatewayRequestTimeoutDraft}
                      onChange={(event) =>
                        setGatewayRequestTimeoutEdit({
                          source: gatewayRequestTimeoutSeconds,
                          draft: event.target.value,
                        })
                      }
                      onBlur={commitGatewayRequestTimeout}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') commitGatewayRequestTimeout();
                      }}
                    />
                    <span className="settingsUnit">seconds</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'system' && (
            <div className="settingsTabContent">
              <div className="settingsContentHeader">
                <h4>System & Desktop Integration</h4>
                <p>Configure macOS system integration, Dock behaviour, and tray sync schedules.</p>
              </div>

              {/* Desktop Integration */}
              <div className="settingsSectionTitle">macOS System Integration</div>
              <div className="settingsGroupCard">
                <div className="settingsRowLayout">
                  <div className="settingsRowInfo">
                    <label htmlFor="hideDockIconSelect" className="settingsRowTitle">
                      Dock icon behavior
                    </label>
                    <p className="settingsRowDesc">
                      Hide Dock icon on macOS while maintaining the status bar menu tray (Accessory
                      mode).
                    </p>
                  </div>
                  <div className="settingsRowControl">
                    <select
                      id="hideDockIconSelect"
                      value={hideDockIcon ? 'true' : 'false'}
                      onChange={(event) => setHideDockIcon(event.target.value === 'true')}
                    >
                      <option value="false">Show Dock icon</option>
                      <option value="true">Hide Dock icon (Accessory mode)</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="settingsSectionTitle">Antigravity Integration</div>
              <div className="settingsGroupCard">
                <div className="settingsRowLayout">
                  <div className="settingsRowInfo">
                    <label htmlFor="antigravityPort" className="settingsRowTitle">
                      Antigravity port
                    </label>
                    <p className="settingsRowDesc">
                      LamDock automatically detects the listening port when Antigravity is running.
                      Leave this blank for automatic detection, or enter a port to override it.
                    </p>
                  </div>
                  <div className="settingsRowControl">
                    <input
                      id="antigravityPort"
                      placeholder="Automatic"
                      type="number"
                      min={1}
                      max={65535}
                      step={1}
                      value={antigravityPortDraft}
                      onChange={(event) => {
                        antigravityPortCommit.current = null;
                        antigravityPortBadInput.current = event.currentTarget.validity.badInput;
                        setAntigravityPortEdit({
                          source: antigravityPort,
                          draft: event.target.value,
                        });
                      }}
                      onBlur={commitAntigravityPort}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') event.currentTarget.blur();
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export { PlanView } from '../components/plan-view';

function Metric({
  icon,
  label,
  value,
  detail,
  footnote,
}: {
  icon: MetricIconName;
  label: string;
  value: number | string;
  detail?: string;
  footnote?: string;
}) {
  return (
    <article className="metricCard" aria-label={label}>
      <div className="metricCardHeading">
        <span className="metricLabel">{label}</span>
        <div className={`metricIcon metricIcon--${icon}`} aria-hidden>
          <MetricIcon name={icon} size={20} />
        </div>
      </div>
      <div className="metricValueRow">
        <strong>{value}</strong>
        <span className="metricDetail">{detail}</span>
      </div>
      {footnote ? (
        <div className="metricFootnote">
          <span className="metricFootnoteDot" aria-hidden />
          {footnote}
        </div>
      ) : null}
    </article>
  );
}
