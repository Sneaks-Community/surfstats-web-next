import { test as base, expect } from '@playwright/test';

/** Every map image 404s, so pages show the placeholders instead of depending on the image host. */
export const test = base.extend<{ noMapImages: undefined }>({
  noMapImages: [async ({ page }, use) => {
    await page.route('**/*.jpg', (route) => route.fulfill({ status: 404 }));
    await use(undefined);
  }, { auto: true }],
});

export { expect };
