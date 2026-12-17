import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { BottomNav, Modal } from './shell';

it('renders all five routes as integrated vector controls and marks the active page', () => {
  const setRoute = vi.fn();
  render(<BottomNav route="sessions" setRoute={setRoute} />);
  const nav = screen.getByRole('navigation', { name: 'Primary' });
  expect(within(nav).getAllByRole('button')).toHaveLength(5);
  for (const name of ['Overview', 'Sessions', 'Providers', 'Monitor', 'Settings']) {
    const button = within(nav).getByRole('button', { name });
    expect(button.querySelector('svg')).toBeTruthy();
    expect(button.querySelector('img')).toBeNull();
  }
  expect(within(nav).getByRole('button', { name: 'Sessions' }).getAttribute('aria-current')).toBe(
    'page',
  );
  expect(nav.querySelector('.bottomNavSelectionDot')).toBeTruthy();
  expect(within(nav).queryByRole('button', { name: 'Usage' })).toBeNull();
  fireEvent.click(within(nav).getByRole('button', { name: 'Providers' }));
  expect(setRoute).toHaveBeenCalledWith('providers');
});

it('supports headerLeading, icon-only close button, and full-bleed footer in Modal', () => {
  const onClose = vi.fn();
  const onBack = vi.fn();
  const { container } = render(
    <Modal
      title="Add Antigravity Account"
      close={onClose}
      closeIcon
      headerLeading={
        <button type="button" aria-label="Choose account type" onClick={onBack}>
          Back
        </button>
      }
      footer={<button type="button">Cancel</button>}
    >
      <p>Body content</p>
    </Modal>,
  );

  const head = container.querySelector('.modalHead')!;
  expect(
    within(head as HTMLElement).getByRole('heading', { name: 'Add Antigravity Account' }),
  ).toBeTruthy();
  fireEvent.click(within(head as HTMLElement).getByRole('button', { name: 'Choose account type' }));
  expect(onBack).toHaveBeenCalledTimes(1);

  const closeBtn = within(head as HTMLElement).getByRole('button', { name: 'Close' });
  expect(closeBtn.textContent?.trim()).toBe('');
  expect(closeBtn.querySelector('svg')).toBeTruthy();
  fireEvent.click(closeBtn);
  expect(onClose).toHaveBeenCalledTimes(1);

  const modal = container.querySelector('section.modal')!;
  const body = container.querySelector('.modalBody')!;
  const foot = container.querySelector('.modalFoot')!;
  expect(foot.parentElement).toBe(modal);
  expect(body.contains(foot)).toBe(false);
});
