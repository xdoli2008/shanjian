import { File } from 'node:buffer';
import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { AppContext } from '../../../app/routeTypes';
import { testRepository } from '../../../../tests/helpers';
import { RepositoryError } from '@shanjian/core/ports/errors';
import * as serializer from '@shanjian/core/application/recovery/serializer';
import * as attachmentService from '@shanjian/core/application/recovery/attachmentService';
import { RecoveryPage } from '../RecoveryPage';
const closes: (() => Promise<void>)[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const close of closes.splice(0)) await close(); });
it.each(['export', 'attachment'] as const)('keeps a later %s failure visible after a bad recovery file', async operation => {
  const context = await testRepository(); closes.push(context.close); const app: AppContext = { locale: 'zh-CN', repository: context.repository, space: await context.repository.activeSpace(), profile: null, path: '/recovery', query: new URLSearchParams(), changeTick: 0, navigate: vi.fn(), reload: vi.fn(), drafts: new Map() };
  render(<RecoveryPage app={app} />); await screen.findByRole('button', { name: /^导出完整恢复包$/ });
  fireEvent.change(screen.getByLabelText('完整恢复文件（UTF-8 JSON，最大 256 MiB）'), { target: { files: [new File(['{"format":'], 'broken.json', { type: 'application/json' })] } });
  await screen.findByText('文件检查未通过，尚未写入'); const cause = new RepositoryError('QUOTA_EXCEEDED', `LATER_${operation.toUpperCase()}_FAILURE: retry with the original data retained.`, context.spaceId);
  if (operation === 'export') { vi.spyOn(serializer, 'exportRecoveryPackage').mockRejectedValue(cause); fireEvent.click(screen.getByRole('button', { name: /^导出完整恢复包$/ })); }
  else { vi.spyOn(attachmentService, 'saveAttachment').mockRejectedValue(cause); fireEvent.click(screen.getByText('本机附件库（可离线导出）')); fireEvent.change(screen.getByLabelText('选择有权保留的附件'), { target: { files: [new File(['bytes'], 'local.txt')] } }); fireEvent.click(screen.getByRole('button', { name: '保存附件到本机库' })); }
  await screen.findByText(new RegExp(`LATER_${operation.toUpperCase()}_FAILURE`)); expect(screen.getByText('文件检查未通过，尚未写入')).toBeTruthy(); expect(screen.getByText(`相关对象: ${context.spaceId}`)).toBeTruthy();
});
