import { expect, test } from '@playwright/test';
test('cancels pending capability probes and aborts them when leaving the settings component', async ({ page }) => {
  const errors: string[] = []; let requests = 0; let aborted = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => { if (request.url().endsWith('/test-provider/v1/chat/completions')) aborted += 1; });
  // 拦截并挂起本机测试请求；不连接任何外部服务，也不把本用例当作真实联调。
  await page.route('**/test-provider/v1/chat/completions', () => { requests += 1; });
  await page.goto('/welcome'); await page.getByRole('button', { name: '建立本地空间' }).click(); await expect(page.getByRole('status').filter({ hasText: '已存本机' })).toBeVisible();
  await page.goto('/ai'); await page.getByLabel('服务地址（到 /v1，支持 CORS）').fill('http://127.0.0.1:5173/test-provider/v1'); await page.getByLabel('模型标识').fill('intercepted-test'); await page.getByLabel('本次会话密钥').fill('synthetic-browser-credential');
  await page.getByRole('button', { name: '保存连接设置', exact: true }).click(); await expect(page.getByText('会话密钥已绑定当前空间与服务', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '检测文本与结构化能力' }).click(); await expect.poll(() => requests).toBe(2);
  await page.getByRole('button', { name: '取消检测', exact: true }).click(); await expect(page.getByTestId('ai-capability-text')).toContainText('cancelled'); await expect(page.getByTestId('ai-capability-structured')).toContainText('cancelled'); await expect.poll(() => aborted).toBe(2);
  await page.getByRole('button', { name: '检测文本与结构化能力' }).click(); await expect.poll(() => requests).toBe(4);
  await page.getByRole('link', { name: /不用 AI，继续整理菜谱/ }).click(); await expect(page).toHaveURL('http://127.0.0.1:5173/recipes'); await expect.poll(() => aborted).toBe(4); expect(errors).toEqual([]);
});
test('edits a future goal and exposes unconfigured AI without pretending to connect', async ({ page }) => {
  await page.goto('/welcome'); await page.getByRole('button', { name: '建立本地空间' }).click(); await expect(page.getByRole('status').filter({ hasText: '已存本机' })).toBeVisible();
  await page.goto('/goals/new'); await page.getByLabel('生效日期').fill('2027-01-01'); await page.getByLabel('依据 / 来源').fill('自行选定参考'); await page.getByLabel('修改原因').fill('未来阶段'); await page.getByLabel('下限', { exact: true }).fill('1200'); await page.getByLabel('上限', { exact: true }).fill('1800'); await page.getByRole('button', { name: '保存目标新版本' }).click();
  await page.getByLabel('查看日期').fill('2026-12-31'); await expect(page.getByRole('heading', { name: '这一天尚无目标' })).toBeVisible(); await page.getByLabel('查看日期').fill('2027-01-01'); await expect(page.getByRole('heading', { name: '这一天采用的目标' })).toBeVisible();
  await page.goto('/ai'); await expect(page.getByTestId('ai-capability-text')).toContainText('unverified'); await expect(page.getByTestId('ai-capability-structured')).toContainText('unverified'); await expect(page.getByTestId('ai-cost-unknown')).toBeVisible();
  await page.getByLabel('待发送文字').fill('不要外发这段未同意的内容'); await page.getByRole('button', { name: '生成待核对草稿' }).click(); await expect(page.getByRole('alert')).toContainText('CONSENT_REJECTED'); await expect(page.getByLabel('待发送文字')).toHaveValue('不要外发这段未同意的内容');
});
