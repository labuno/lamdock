import { useEffect, useRef, useState } from 'react';
import {
  authorizeAntigravityAccount,
  cancelAntigravityAuthorization,
  rememberCurrentAntigravityAccount,
} from '../lib/api';
import { formatError } from '../lib/format';
import type { AntigravityAccount } from '../lib/types';
import { IconDevice, IconGoogle, IconInfo } from './icons';
import { UIButton } from './ui-button';

type SaveState = { kind: 'idle' | 'authorizing' | 'saving' } | { kind: 'error'; message: string };

export function AntigravityAccountFlow({
  onSaved,
}: {
  onSaved: (account: AntigravityAccount) => void;
}) {
  const [state, setState] = useState<SaveState>({ kind: 'idle' });
  const pending = useRef<{ requestId?: string } | null>(null);
  const busy = state.kind === 'authorizing' || state.kind === 'saving';

  useEffect(
    () => () => {
      const request = pending.current;
      pending.current = null;
      if (request?.requestId) {
        void cancelAntigravityAuthorization(request.requestId).catch(console.error);
      }
    },
    [],
  );

  async function saveAccount(inBrowser: boolean) {
    if (pending.current) return;
    const request = { requestId: inBrowser ? crypto.randomUUID() : undefined };
    pending.current = request;
    setState({ kind: inBrowser ? 'authorizing' : 'saving' });
    try {
      const account = request.requestId
        ? await authorizeAntigravityAccount(request.requestId)
        : await rememberCurrentAntigravityAccount();
      if (pending.current !== request) return;
      pending.current = null;
      onSaved(account);
    } catch (error) {
      if (pending.current === request) setState({ kind: 'error', message: formatError(error) });
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }

  return (
    <div className="antigravityFlow">
      <p className="accountTypeIntro">
        Choose how to add an Antigravity account to your workspace.
      </p>
      <div className="antigravityMethodList">
        <div className="antigravityMethodCard antigravityMethodCard--recommended">
          <div className="antigravityMethodMain">
            <span className="accountTypeIconBadge accountTypeIconBadge--google" aria-hidden="true">
              <IconGoogle size={18} />
            </span>
            <div className="antigravityMethodCopy">
              <div className="antigravityMethodHeading">
                <strong>Sign in with Google</strong>
                <span className="antigravityRecommendedBadge">Recommended</span>
              </div>
              <p>Authorize in your browser without switching the current Agents session.</p>
            </div>
          </div>
          <UIButton
            type="button"
            variant="primary"
            size="sm"
            className="antigravityMethodAction"
            aria-label="Sign in with Google"
            disabled={busy}
            onClick={() => void saveAccount(true)}
          >
            {state.kind === 'authorizing' ? 'Signing in…' : 'Sign in'}
          </UIButton>
        </div>

        <div className="antigravityMethodCard">
          <div className="antigravityMethodMain">
            <span className="accountTypeIconBadge accountTypeIconBadge--neutral" aria-hidden="true">
              <IconDevice size={18} />
            </span>
            <div className="antigravityMethodCopy">
              <div className="antigravityMethodHeading">
                <strong>Save current account</strong>
              </div>
              <p>Import the Antigravity account currently signed in on this Mac.</p>
            </div>
          </div>
          <UIButton
            type="button"
            variant="default"
            size="sm"
            className="antigravityMethodAction"
            aria-label="Save current account"
            disabled={busy}
            onClick={() => void saveAccount(false)}
          >
            {state.kind === 'saving' ? 'Saving…' : 'Save current'}
          </UIButton>
        </div>
      </div>

      {state.kind === 'authorizing' ? (
        <p className="antigravityFeedback antigravityFeedback--status" role="status">
          <IconInfo size={15} />
          <span>Complete Google sign-in in your browser.</span>
        </p>
      ) : null}
      {state.kind === 'error' ? (
        <p className="antigravityFeedback antigravityFeedback--error" role="alert">
          <IconInfo size={15} />
          <span>{state.message}</span>
        </p>
      ) : null}
    </div>
  );
}
