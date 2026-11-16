import { expect, test } from '@playwright/test';
test('captures, reviews and scales a recipe in the actual application', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/welcome'); await page.getByLabel('本地空间名称').fill('菜谱验收');
  await page.getByRole('button', { name: '建立本地空间' }).click(); await expect(page.getByRole('status').filter({ hasText: '已存本机' })).toBeVisible();
  await page.goto('/recipes/capture'); await page.getByLabel('原文', { exact: true }).fill('菜名：番茄炒蛋\n份数：4\n食材：\n番茄 | 400 g | raw\n盐 | 适量 | unspecified\n做法：\n炒熟。');
  await page.getByRole('button', { name: '保存材料并核对' }).click(); await expect(page.getByRole('heading', { name: '核对这道菜' })).toBeVisible();
  await expect(page.getByLabel('菜名', { exact: true })).toHaveValue('番茄炒蛋');
  await page.getByRole('button', { name: '确认入库', exact: true }).click(); await expect(page.getByRole('heading', { name: '番茄炒蛋', exact: true })).toBeVisible();
  await page.getByLabel('本次份数（只预览）').fill('1'); await expect(page.locator('.ingredient-list')).toContainText('100 g'); await expect(page.locator('.ingredient-list')).toContainText('适量');
  await page.reload(); await expect(page.getByRole('heading', { name: '番茄炒蛋', exact: true })).toBeVisible(); expect(errors).toEqual([]);
});
