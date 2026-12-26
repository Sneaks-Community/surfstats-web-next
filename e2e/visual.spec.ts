import { test, expect } from './test';

// Fonts differ between machines, so these compare only in the Playwright image (CI, or locally
// with E2E_SCREENSHOTS=1; README "Tests"). Charts are masked: Chart.js draws them asynchronously.
test.skip(!process.env.CI && !process.env.E2E_SCREENSHOTS, 'screenshots compare only in the Playwright image');

const PAGES = [['home', '/'], ['maps', '/maps'], ['players', '/players'], ['map', '/maps/surf_fixture']] as const;

for (const theme of ['light', 'dark'] as const) {
  for (const [name, path] of PAGES) {
    test(`${name} in the ${theme} theme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await expect(page).toHaveScreenshot(`${name}-${theme}.png`, { mask: [page.locator('canvas')] });
    });
  }
}
