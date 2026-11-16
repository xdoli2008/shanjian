import { expect, test } from '@playwright/test';

test('creates a real local profile, retains edits across language/navigation, and reloads committed data', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('/welcome');
  await page.getByLabel('本地空间名称').fill('P0 本地餐桌');
  await page.getByLabel('称呼（可选）').fill('小笺');
  await page.getByRole('button', { name: '建立本地空间' }).click();
  await expect(page.getByRole('status').filter({ hasText: '已存本机' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('称呼（可选）')).toHaveValue('小笺');
  await page.getByLabel('称呼（可选）').fill('待保存的原文');
  await page.getByLabel('界面语言').selectOption('en');
  await expect(page.getByLabel('Name (optional)')).toHaveValue('待保存的原文');
  await expect(page.getByLabel('Currency', { exact: true })).toHaveValue('CNY');
  await page.goto('/profile');
  // goto 是一次新文档加载，未提交草稿不应冒充已存本机。
  await expect(page.getByLabel('Name (optional)')).toHaveValue('小笺');
  await page.getByLabel('Name (optional)').fill('返回仍在的草稿');
  await page.locator('.sidebar').getByRole('link', { name: 'Recipes', exact: true }).click();
  await page.getByRole('banner').getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings', exact: true }).getByRole('link', { name: 'My profile', exact: true }).click();
  await expect(page.getByLabel('Name (optional)')).toHaveValue('返回仍在的草稿');
  expect(pageErrors).toEqual([]);
});

test('a stale browser tab reports a conflict and preserves its input', async ({ page, context }) => {
  await page.goto('/welcome');
  await page.getByLabel('本地空间名称').fill('并发餐桌');
  await page.getByLabel('称呼（可选）').fill('起始值');
  await page.getByRole('button', { name: '建立本地空间' }).click();
  await expect(page.getByRole('status').filter({ hasText: '已存本机' })).toBeVisible();
  const other = await context.newPage();
  await other.goto('/profile');
  await expect(other.getByLabel('称呼（可选）')).toHaveValue('起始值');
  await other.getByLabel('称呼（可选）').fill('保留这份草稿');
  await page.getByLabel('称呼（可选）').fill('另一页已提交');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '已存本机' })).toBeVisible();
  await other.getByRole('button', { name: '保存', exact: true }).click();
  await expect(other.getByRole('alert')).toContainText('REVISION_CONFLICT');
  await expect(other.getByLabel('称呼（可选）')).toHaveValue('保留这份草稿');
  await other.reload();
  await expect(other.getByLabel('称呼（可选）')).toHaveValue('另一页已提交');
  await other.close();
});
