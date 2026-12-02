const { test, expect } = require('@playwright/test');

test('project money formats use Indian groups and round across the crore threshold', async ({ page }) => {
  await page.goto('/panel/');
  const formatted = await page.evaluate(async () => {
    const { inr, pct } = await import('/panel/widgets/projects-kit.js');
    return {
      amounts: [0, 99999, 100000, 2237000, 9999999, 10000000, -1240, null].map((v) => inr(v)),
      long: inr(2237000, { compact: false }),
      rates: [0.923, -3.4, 18.43, null].map((v) => pct(v)),
    };
  });
  expect(formatted).toEqual({
    amounts: ['₹0', '₹99,999', '₹1.00 L', '₹22.37 L', '₹1.00 Cr', '₹1.00 Cr', '−₹1,240', '–'],
    long: '₹22,37,000',
    rates: ['+0.92%', '−3.40%', '+18.4%', '–'],
  });
});
