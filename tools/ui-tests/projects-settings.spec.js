const { test, expect } = require('@playwright/test');

test('Project keys stay write-only and Export Invoice retains its disabled upright layout', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('pb-demo-config')) return;
    localStorage.setItem('pb-demo-config', JSON.stringify({
      pages: [{ id: 'home', title: 'Home', widgets: [] }],
      homeAssistant: { url: 'https://home-server.example.ts.net' },
      projects: { aiDev: { keySet: true, keyHint: '…9876' } },
    }));
  });
  await page.goto('/settings/#general');
  const address = page.locator('#project-aidev-url');
  const key = page.locator('#project-aidev-key');
  await expect(address).toHaveValue('https://home-server.example.ts.net:8443');
  await expect(key).toHaveValue('');
  await key.fill('fixture-key-1234');
  await expect(page.locator('#json')).not.toHaveValue(/fixture-key/);
  await page.locator('[data-project-connection="aidev"]').getByRole('button', { name: 'Test connection' }).click();
  await expect(page.locator('[data-project-connection="aidev"]').getByRole('status')).toHaveText('Connected');
  await page.locator('[data-project-page="export-invoice"]').click();
  await page.locator('#save').click();
  await expect(key).toHaveValue('');
  await expect(page.locator('[data-project-connection="aidev"]')).toContainText('…1234');
  const saved = await page.evaluate(async () => await (await fetch('/api/settings')).json());
  expect(saved.projects.aiDev).toMatchObject({ keySet: true, keyHint: '…1234' });
  expect(saved.projects.aiDev.key).toBeUndefined();
  const invoice = saved.pages.find((p) => p.title === 'Export Invoice');
  expect(invoice).toMatchObject({ enabled: false, upright: true });
  expect(invoice.widgets[0].upright).toEqual({ x: 0, y: 0, w: 6, h: 2 });
});

test('the general template picker also adds Export Invoice disabled', async ({ page }) => {
  await page.goto('/settings/#pages');
  await page.getByRole('button', { name: '＋ New page', exact: true }).click();
  await page.locator('.tpl').filter({ hasText: 'Export Invoice' }).click();
  await page.locator('#save').click();
  await expect(page.locator('#save')).toBeDisabled();
  const pages = await page.evaluate(async () => (await (await fetch('/api/settings')).json()).pages);
  expect(pages.filter((p) => p.title === 'Export Invoice')).toHaveLength(2);
  expect(pages.at(-1)).toMatchObject({ enabled: false, upright: true });
});
