const { test, expect } = require('@playwright/test');

for (const viewport of [{ width: 780, height: 360 }, { width: 360, height: 780 }]) {
  test(`all five work pages show their own cards at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/panel/work.html');
    const fixture = await page.locator('#work-demo').textContent();
    const { pages, values } = JSON.parse(fixture);
    await expect(page.locator('#dots .dot')).toHaveCount(5);
    for (const [index, project] of pages.entries()) {
      await page.locator('#dots .dot').nth(index).click();
      const section = page.locator(`.page[data-id="${project.id}"]`);
      await expect(section.locator('.lbl-t')).toBeInViewport();
      const cards = section.locator('.push-dashboard');
      await expect(cards).toHaveCount(5);
      for (const widget of project.widgets.filter((w) => w.type === 'push')) {
        const card = cards.filter({ has: page.locator('.w-title', { hasText: widget.options.title }) });
        const payload = values[widget.options.key];
        await expect(card).toBeInViewport();
        if (payload.items) await expect(card.locator('.pl-i')).toHaveCount(payload.items.length);
        else await expect(card.locator('.pv')).toHaveText(String(payload.value));
      }
    }
  });
}
