import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { RepositoryError } from '@shanjian/core/ports/errors';
import { StorageStatusCard } from '../StorageStatusCard';

it('does not announce a committed save while the transaction is still pending', () => {
  const view = render(<StorageStatusCard state="saving" locale="zh-CN" />);
  expect(screen.queryByText('已存本机')).toBeNull();
  view.rerender(<StorageStatusCard state="failed" locale="zh-CN" error={new RepositoryError('QUOTA_EXCEEDED', 'QuotaExceededError: full', 'profile')} />);
  expect(screen.getByRole('alert').textContent).toContain('输入已保留');
  expect(screen.getByRole('alert').textContent).toContain('QuotaExceededError: full');
  expect(screen.queryByText('已存本机')).toBeNull();
  view.rerender(<StorageStatusCard state="saved" locale="en" />);
  expect(screen.getByRole('status').textContent).toContain('Saved on this device');
});
