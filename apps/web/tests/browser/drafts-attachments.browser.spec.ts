import { expect, test } from '@playwright/test';
test('resumes a saved meal draft with unknown portions and a linked file, then confirms once', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/welcome'); await page.getByRole('button', { name: '建立本地空间' }).click(); await expect(page.getByRole('status').filter({ hasText: '已存本机' })).toBeVisible();
  await page.goto('/meals/new'); await page.getByLabel('食物名称', { exact: true }).fill('原文保留的午餐'); await page.getByLabel('实际吃的数量 1', { exact: true }).fill('一顿，份量未知'); await page.getByLabel('原始备注', { exact: true }).fill('未确认前不计入实际。');
  await page.getByLabel('选择附件或照片').setInputFiles({ name: 'meal-notes.txt', mimeType: 'text/plain', buffer: Buffer.from('附件原始字节') }); await page.getByRole('button', { name: '保存附件并选中' }).click(); await expect(page.getByRole('checkbox', { name: /meal-notes\.txt/ })).toBeChecked();
  await page.getByRole('button', { name: '暂存这餐草稿' }).click(); await expect(page.locator('form > fieldset > div.full > .save-status').filter({ hasText: '已存本机' })).toBeVisible(); await page.goto('/meals'); await page.reload(); const resume = page.getByRole('link', { name: /原文保留的午餐.*继续核对/ }); await expect(resume).toBeVisible(); await expect(page.locator('.ledger-row')).toHaveCount(0); await resume.click(); const draftUrl = page.url();
  await expect(page.getByLabel('实际吃的数量 1', { exact: true })).toHaveValue('一顿，份量未知'); await expect(page.getByLabel('原始备注', { exact: true })).toHaveValue('未确认前不计入实际。'); await expect(page.getByRole('checkbox', { name: /meal-notes\.txt/ })).toBeChecked();
  await page.getByTestId('meal-confirm').click(); await expect(page).toHaveURL('http://127.0.0.1:5173/'); await page.goto('/meals'); await expect(page.getByRole('heading', { name: '待确认的草稿' })).toHaveCount(0); await expect(page.getByRole('heading', { name: '原文保留的午餐', exact: true })).toHaveCount(1); await expect(page.getByRole('link', { name: /meal-notes\.txt/ })).toBeVisible();
  await page.goto(draftUrl); await expect(page.getByRole('alert')).toContainText('草稿已确认或不存在'); expect(errors).toEqual([]);
});
