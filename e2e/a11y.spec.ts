import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './test';

const PAGES = ['/', '/maps', '/players', '/maps/surf_fixture', '/players/STEAM_1:0:10000', '/players/countries'];

for (const width of [320, 375, 768]) {
  for (const path of PAGES) {
    test(`${path} at ${width}px: no horizontal overflow or WCAG A/AA violations`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(path);
      await page.waitForLoadState('networkidle');

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, 'page wider than the viewport').toBeLessThanOrEqual(0);

      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} node(s), e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
    });
  }
}
