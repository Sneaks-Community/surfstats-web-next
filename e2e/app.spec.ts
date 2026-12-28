import type { Page } from '@playwright/test';
import { createClient } from 'redis';
import { test, expect } from './test';

// Fixture facts these cases rely on (tests/integration/fixtures.ts): surfer00 tops every board,
// surfer07, player06 and player05 tie at 62.5 s on surf_fixture (earliest run first), and bonus 2
// has 6 runs.

test.describe('navigation', () => {
  test('moves between sections from the header, without a Servers link when none are configured', async ({ page }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation').first();
    await expect(nav.getByRole('link', { name: 'Servers' })).toHaveCount(0);

    await nav.getByRole('link', { name: 'Maps', exact: true }).click();
    await expect(page).toHaveURL(/\/maps$/);
    await expect(page.getByRole('heading', { name: 'Maps', level: 1 })).toBeVisible();
  });

  test('opens the mobile menu and closes it with Escape, returning focus', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 740 });
    await page.goto('/');
    const button = page.getByRole('button', { name: 'Open menu' });

    await button.click();
    await expect(page.getByRole('button', { name: 'Close menu' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
  });
});

test.describe('players menu', () => {
  test('opens from the keyboard and closes with Escape or by leaving it', async ({ page }) => {
    await page.goto('/');
    const button = page.getByRole('button', { name: 'Players menu' });
    const countries = page.getByRole('link', { name: 'Countries', exact: true });

    await button.focus();
    await expect(countries).toBeHidden();
    await page.keyboard.press('Enter');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(countries).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(countries).toBeHidden();
    await expect(button).toBeFocused();

    await page.keyboard.press('Enter');
    for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
    await expect(countries).toBeHidden();
  });

  test.describe('on a wide touch screen', () => {
    test.use({ hasTouch: true, viewport: { width: 1180, height: 820 } });

    test('reaches Countries, and a tap elsewhere closes it', async ({ page }) => {
      await page.goto('/');
      const button = page.getByRole('button', { name: 'Players menu' });
      const countries = page.getByRole('link', { name: 'Countries', exact: true });

      await button.tap();
      await expect(countries).toBeVisible();
      // The heading's left edge: the open menu can cover its center.
      await page.getByRole('heading', { level: 1 }).tap({ position: { x: 5, y: 5 } });
      await expect(countries).toBeHidden();

      await button.tap();
      await countries.tap();
      await expect(page).toHaveURL(/\/players\/countries$/);
      await expect(countries).toBeHidden();
    });
  });
});

test.describe('search', () => {
  test('opens a player from the keyboard', async ({ page }) => {
    await page.goto('/');
    const box = page.getByRole('combobox', { name: 'Search players or maps' });

    await box.fill('surfer');
    await expect(page.getByRole('option', { name: /surfer00/ })).toBeVisible();
    await box.press('ArrowDown');
    await box.press('Enter');
    await expect(page).toHaveURL(/\/players\/STEAM_1:0:10000$/);
  });

  test('says when nothing matches, and closes on Escape', async ({ page }) => {
    await page.goto('/');
    const box = page.getByRole('combobox', { name: 'Search players or maps' });

    await box.fill('zzqq');
    await expect(page.getByText('No players or maps match “zzqq”')).toBeVisible();
    await box.press('Escape');
    await expect(page.locator('#search-dropdown')).toHaveCount(0);
  });

  test('opens a map from the results', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('combobox', { name: 'Search players or maps' }).fill('surf_fix');
    await page.getByRole('option', { name: /surf_fixture/ }).click();
    await expect(page).toHaveURL(/\/maps\/surf_fixture$/);
  });

  test('ends the results with a row for all of them, reachable by keyboard', async ({ page }) => {
    await page.goto('/');
    const box = page.getByRole('combobox', { name: 'Search players or maps' });
    await box.fill('surf_fix');
    await expect(page.getByRole('option').last()).toHaveText('All results for “surf_fix”');
    await box.press('ArrowDown');
    await box.press('ArrowDown');
    await box.press('Enter');
    await expect(page).toHaveURL(/\/search\?q=surf_fix$/);
  });
});

test.describe('addresses', () => {
  for (const id of ['STEAM_1:0:10000', 'STEAM_1%3A0%3A10000']) {
    test(`opens the profile at /players/${id}`, async ({ page }) => {
      await page.goto(`/players/${id}`);
      await expect(page.getByRole('heading', { name: 'surfer00', level: 1 })).toBeVisible();
    });
  }

  test('answers 404 for a malformed percent escape', async ({ request }) => {
    expect((await request.get('/players/%E0%A4%A')).status()).toBe(404);
  });
});

test.describe('missing map', () => {
  test('keeps the 404 status, names the map and links the nearest one', async ({ page }) => {
    const response = await page.goto('/maps/surf_fixtrue');
    expect(response?.status()).toBe(404);
    await expect(page.getByText('There is no map called surf_fixtrue here.')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Search maps' })).toHaveValue('surf_fixtrue');
    await page.locator('main').getByRole('link', { name: /surf_fixture/ }).click();
    await expect(page.getByRole('heading', { name: 'surf_fixture', level: 1 })).toBeVisible();
  });
});

test.describe('maps list', () => {
  test('sorts from the URL, and Back and the nav link undo a filter', async ({ page }) => {
    await page.goto('/maps?sort=tier');
    const sort = page.getByRole('combobox', { name: 'Sort maps' });
    const search = page.getByRole('textbox', { name: 'Search maps' });
    await expect(sort).toHaveValue('tier');

    await search.fill('other');
    await expect(page).toHaveURL(/\?q=other&sort=tier$/);
    await page.goBack();
    await expect(search).toHaveValue('');
    await expect(sort).toHaveValue('tier');
    await page.waitForTimeout(500); // past the filter debounce, which must not push the filter back
    await expect(page).toHaveURL(/\/maps\?sort=tier$/);

    await page.getByRole('navigation').first().getByRole('link', { name: 'Maps', exact: true }).click();
    await expect(sort).toHaveValue('name');
    await expect(page).toHaveURL(/\/maps$/);
  });

  test('filters by name and by tier', async ({ page }) => {
    await page.goto('/maps');
    const cards = page.locator('main a[href^="/maps/surf_"]');
    await expect(cards).toHaveCount(2);

    await page.getByRole('textbox', { name: 'Search maps' }).fill('other');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toHaveAttribute('href', '/maps/surf_other');

    await page.getByRole('textbox', { name: 'Search maps' }).fill('');
    await page.getByRole('button', { name: 'More Filters' }).click();
    const tier3 = page.getByRole('button', { name: /^T3\b/ });
    await tier3.click();
    await expect(tier3).toHaveAttribute('aria-pressed', 'true');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toHaveAttribute('href', '/maps/surf_fixture');
  });
});

// Fields used while the scripts are still loading, when React hears no events.
test.describe('before hydration', () => {
  /** Opens a page with its scripts held back; call the result to let them run. */
  const openWithoutScripts = async (page: Page, path: string) => {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/_next/static/**/*.js', async (route) => {
      await released;
      await route.continue();
    });
    await page.goto(path, { waitUntil: 'commit' });
    return release;
  };

  test('the maps filter applies text and a sort entered early', async ({ page }) => {
    const release = await openWithoutScripts(page, '/maps');
    await page.getByRole('textbox', { name: 'Search maps' }).fill('other');
    await page.getByRole('combobox', { name: 'Sort maps' }).selectOption('tier');
    release();

    await expect(page).toHaveURL(/\/maps\?q=other&sort=tier$/);
    await expect(page.locator('main a[href^="/maps/surf_"]')).toHaveCount(1);
    await expect(page.getByRole('textbox', { name: 'Search maps' })).toHaveValue('other');
  });

  test('the header search shows results for text typed early', async ({ page }) => {
    const release = await openWithoutScripts(page, '/');
    await page.getByRole('combobox', { name: 'Search players or maps' }).fill('surf_fix');
    release();

    await expect(page.getByRole('option', { name: /surf_fixture/ })).toBeVisible();
  });

  test('the page jump works for a number typed early, with or without scripts', async ({ page }) => {
    const release = await openWithoutScripts(page, '/players?q=player');
    const jump = page.getByRole('spinbutton', { name: /Jump to page/ });
    await jump.fill('2');
    await jump.press('Enter'); // no scripts yet: the browser submits the form itself
    await expect(page).toHaveURL(/\/players\?q=player&page=2$/);

    await page.getByRole('spinbutton', { name: /Jump to page/ }).fill('3');
    release();
    await page.waitForFunction(() => Object.keys(document.querySelector('input[type=number]') ?? {}).some((k) => k.startsWith('__reactProps')));
    await page.getByRole('button', { name: 'Go', exact: true }).click();
    await expect(page).toHaveURL(/[?&]page=3\b/);
  });
});

test.describe('map leaderboard', () => {
  const rows = (page: Page) => page.locator('[role="tabpanel"] tbody tr');

  test('ranks tied runs by the earlier run, and sorting keeps global ranks', async ({ page }) => {
    await page.goto('/maps/surf_fixture');
    await page.getByRole('tab', { name: 'Times' }).click();
    await expect(rows(page)).toHaveCount(20); // first page of 35
    await expect(rows(page).nth(0)).toContainText('surfer00');
    await expect(rows(page).nth(5)).toContainText('surfer07');
    await expect(rows(page).nth(6)).toContainText('player06');
    await expect(rows(page).nth(7)).toContainText('player05');

    // Time, then again for slowest first: the slowest run keeps rank 35.
    await page.getByRole('button', { name: 'Time' }).click();
    await page.getByRole('button', { name: 'Time' }).click();
    await expect(rows(page).nth(0)).toContainText('35');
  });

  test('shows only the chosen bonus', async ({ page }) => {
    await page.goto('/maps/surf_fixture');
    await page.getByRole('tab', { name: 'Times' }).click();
    await page.getByRole('tab', { name: 'Bonus' }).click();
    await page.getByRole('button', { name: 'Bonus 2' }).click();
    await expect(rows(page)).toHaveCount(6);
    await expect(rows(page).nth(0)).toContainText('player10');
  });

  // 'Unknown' stands for a missing name, and sorts as the word the table shows.
  for (const [board, query, names] of [
    ['a stage', 'tab=stages', ['player01', 'player02', 'player03', 'surfer00', 'Unknown']],
    ['a map search', 'q=1003', ['player30', 'player31', 'player32', 'player34', 'Unknown']],
    ['a bonus search', 'tab=bonus&bonus=2&bq=1001', ['player10', 'player12', 'player13', 'player15', 'surfer14', 'Unknown']],
  ] as const) {
    test(`sorts ${board} by player with an unnamed player in it`, async ({ page }) => {
      await page.goto(`/maps/surf_fixture?${query}`);
      await page.getByRole('tab', { name: 'Times' }).click();
      const shownNames = rows(page).locator('td:nth-child(2)');
      await expect(shownNames).toHaveCount(names.length);

      const player = page.getByRole('columnheader', { name: 'Player' }).getByRole('button');
      await player.click();
      await expect(shownNames).toHaveText([...names]);
      await player.click();
      await expect(shownNames).toHaveText([...names].reverse());
    });
  }

  test('never says a stage is empty before its times arrive', async ({ page }) => {
    await page.goto('/maps/surf_fixture?tab=stages');
    // Records the message even if it shows for a single frame.
    await page.evaluate(() => {
      new MutationObserver(() => {
        if (document.body.textContent.includes('No stage completions')) document.body.dataset.flashed = 'true';
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await page.getByRole('tab', { name: 'Times' }).click();
    await expect(rows(page).nth(0)).toContainText('surfer00');
    await expect(page.locator('body')).not.toHaveAttribute('data-flashed');
  });

  test('recovers from a failed load with Try again', async ({ page }) => {
    let failed = false;
    await page.route('**/api/maps/surf_fixture/records**', async (route) => {
      if (failed) return route.continue();
      failed = true;
      await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Service temporarily unavailable"}' });
    });
    await page.goto('/maps/surf_fixture');
    await page.getByRole('tab', { name: 'Times' }).click();

    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(rows(page)).toHaveCount(20);
  });

  test('clearing a failed search brings the leaderboard back', async ({ page }) => {
    await page.route('**/api/maps/surf_fixture/records?q=**', (route) =>
      route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Service temporarily unavailable"}' }));
    await page.goto('/maps/surf_fixture');
    await page.getByRole('tab', { name: 'Times' }).click();
    await page.getByPlaceholder('Search players...').fill('surfer');
    await expect(page.getByText(/Couldn.t load records/)).toBeVisible();

    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(rows(page)).toHaveCount(20);
  });

  test('a search answered after it was cleared changes nothing', async ({ page }) => {
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    await page.route('**/api/maps/surf_fixture/records?q=**', async (route) => {
      await answered;
      await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Service temporarily unavailable"}' }).catch(() => undefined);
    });
    await page.goto('/maps/surf_fixture');
    await page.getByRole('tab', { name: 'Times' }).click();
    const search = page.waitForRequest(/records\?q=surfer/);
    await page.getByPlaceholder('Search players...').fill('surfer');
    await search;

    await page.getByRole('button', { name: 'Clear search' }).click();
    answer();
    await expect(rows(page)).toHaveCount(20);
    await page.waitForTimeout(600); // past the 400 ms typing delay
    await expect(rows(page)).toHaveCount(20);
  });

  test('typing a cleared search again shows its players', async ({ page }) => {
    await page.goto('/maps/surf_fixture');
    await page.getByRole('tab', { name: 'Times' }).click();
    const box = page.getByPlaceholder('Search players...');
    await box.fill('surfer');
    await expect(rows(page)).toHaveCount(5);

    await box.fill('');
    await box.fill('surfer');
    await expect(rows(page)).toHaveCount(5);
  });

  test('Back returns to the page the player was opened from', async ({ page }) => {
    await page.goto('/maps/surf_fixture');
    await page.getByRole('tab', { name: 'Times' }).click();
    await page.getByRole('button', { name: '2', exact: true }).click();
    await expect(rows(page)).toHaveCount(15); // the rest of 35
    await rows(page).getByRole('link').first().click();
    await expect(page).toHaveURL(/\/players\//);

    await page.goBack();
    await page.getByRole('tab', { name: 'Times' }).click();
    await expect(rows(page)).toHaveCount(15);
    await expect(page.getByRole('button', { name: '2', exact: true })).toHaveAttribute('aria-current', 'page');
  });

  for (const asked of [2, 99]) {
    test(`opens page 2 of 2 from ?page=${asked}`, async ({ page }) => {
      await page.goto(`/maps/surf_fixture?page=${asked}`);
      await page.getByRole('tab', { name: 'Times' }).click();
      await expect(rows(page)).toHaveCount(15);
      await expect(page.getByRole('button', { name: '2', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(page).toHaveURL(/[?&]page=2&/);
    });
  }

  test('another map starts on its own page 1', async ({ page }) => {
    await page.goto('/maps/surf_fixture');
    await page.getByRole('tab', { name: 'Times' }).click();
    await page.getByRole('button', { name: '2', exact: true }).click();
    await expect(page).toHaveURL(/[?&]page=2&/);

    const search = page.getByRole('combobox', { name: 'Search players or maps' });
    await search.fill('surf_other');
    await page.getByRole('option', { name: /^surf_other/ }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('surf_other');
    await page.getByRole('tab', { name: 'Times' }).click();
    await expect(rows(page)).toHaveCount(3);
    await expect(page).toHaveURL(/surf_other\?.*[?&]page=1&/);
  });
});

test.describe('counts', () => {
  for (const [path, text] of [
    ['/players', 'Browse and search all 70 ranked players'],
    ['/players?q=surfer07', '1 player matches “surfer07”'],
    ['/players?q=player', /^\d+ players match “player”$/],
    ['/players?q=50%25', '0 players match “50%”'],
    ['/maps', 'Browse 2 surf maps'],
    ['/maps?q=other', '1 of 2 surf maps matches'],
    ['/maps?q=zzzz', '0 of 2 surf maps match'],
    ['/search?q=player', 'Top 10'],
    ['/search?q=surfer07', '1 result'],
  ] as const) {
    test(`${path} reads "${String(text)}"`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('main').getByText(text, { exact: true }).first()).toBeVisible();
    });
  }
});

test.describe('charts', () => {
  for (const path of ['/maps/surf_fixture', '/players/STEAM_1:0:10000', '/players/countries']) {
    test(`each chart on ${path} describes its data, not just its title`, async ({ page }) => {
      await page.goto(path);
      const charts = page.locator('main canvas');
      await expect(charts.first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      for (const chart of await charts.all()) {
        await expect(chart).toHaveRole('img');
        await expect(chart).toHaveAccessibleName(/^[A-Z][^:]+: .*\d.*\.$/);
        await expect(chart).not.toHaveAccessibleName(/NaN|undefined|null|Invalid/);
      }
    });
  }
});

test.describe('players list', () => {
  // Six players share 4100 points across the page 1/2 boundary: one rank on both pages.
  test('keeps a tie on one rank across the page boundary', async ({ page }) => {
    const rankCells = async (p: number) => {
      await page.goto(`/players?page=${p}`);
      return page.locator('main .divide-y > div > div:first-child').allTextContents();
    };

    const one = await rankCells(1);
    const two = await rankCells(2);
    expect(one).toHaveLength(20);
    expect(one.slice(-3)).toEqual(['18', '18', '18']);
    expect(two.slice(0, 3)).toEqual(['18', '18', '18']);
  });

  test('a page past the last match shows the last matches', async ({ page }) => {
    const players = page.locator('main .divide-y > div');
    await page.goto('/players?q=surfer07&page=2');
    await expect(players).toHaveCount(1);
    await expect(players).toContainText('surfer07');

    await page.goto('/players?q=player&page=4');
    await expect(page.getByRole('link', { name: '3', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(players.last()).toContainText('player');
  });
});

test.describe('theme', () => {
  test('switches theme and keeps it across a reload', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Select theme' }).click();
    await page.getByRole('option', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);

    await page.reload();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await page.getByRole('button', { name: 'Select theme' }).click();
    await page.getByRole('option', { name: 'Light' }).click();
    await expect(page.locator('html')).toHaveClass(/\blight\b/);
  });
});

test('the page light blends from a map\'s own picture into the newest record\'s', async ({ page }) => {
  await page.unroute('**/*.jpg');
  await page.route('**/*.jpg', (route) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"/>' }));
  const light = page.locator('.page-light');
  const picture = light.locator('img').first();

  await page.goto('/maps/surf_other');
  await expect(picture).toHaveAttribute('src', /\/surf_other\.jpg$/);

  // The old light goes only after the new one has faded in over it.
  await page.getByRole('navigation').getByRole('link', { name: 'Maps', exact: true }).click();
  await expect(light).toHaveCount(2);
  await expect(light).toHaveCount(1);
  await expect(picture).toHaveAttribute('src', /\/surf_fixture\.jpg$/);
});

test.describe('a player with a Steam avatar', () => {
  // The app has no Steam key here, so the avatar comes from its cache. No other test shows this player.
  const PLAYER = 'STEAM_1:0:10050';
  const AVATAR = 'https://avatars.example/player50.jpg';
  const picture = { contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"/>' };
  const light = '.page-light[data-ready] img';

  test.beforeAll(async () => {
    const cache = createClient({ url: process.env.E2E_VALKEY_URL ?? 'redis://127.0.0.1:6379' });
    await cache.connect();
    await cache.set(`surfstats:steam:avatar:${PLAYER}`, JSON.stringify({ avatar: AVATAR, avatarmedium: AVATAR, avatarfull: AVATAR }), { expiration: { type: 'EX', value: 600 } });
    await cache.close();
  });

  test('lights the page and the banner', async ({ page }) => {
    await page.route(AVATAR, (route) => route.fulfill(picture));

    await page.goto(`/players/${PLAYER}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('player50');
    await expect(page.locator(light).first()).toHaveAttribute('src', AVATAR);
    await expect(page.locator('main .art-light img').first()).toHaveAttribute('src', AVATAR);
  });

  test('gets the newest record\'s light when the avatar fails', async ({ page }) => {
    await page.route(AVATAR, (route) => route.fulfill({ status: 404 }));
    await page.unroute('**/*.jpg');
    await page.route('**/surf_fixture.jpg', (route) => route.fulfill(picture));

    await page.goto(`/players/${PLAYER}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('player50');
    await expect(page.locator(light).first()).toHaveAttribute('src', /\/surf_fixture\.jpg$/);
    await expect(page.locator('.page-light')).toHaveCount(1);
  });
});

test.describe('the page light without the map\'s own picture', () => {
  const light = '.page-light[data-ready]';

  test('takes the newest record\'s', async ({ page }) => {
    await page.unroute('**/*.jpg');
    await page.route('**/*.jpg', (route) => route.request().url().endsWith('/surf_fixture.jpg')
      ? route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"/>' })
      : route.fulfill({ status: 404 }));

    await page.goto('/maps/surf_other');
    await expect(page.locator(light).locator('img').first()).toHaveAttribute('src', /\/surf_fixture\.jpg$/);
    await expect(page.locator('.page-light')).toHaveCount(1);
  });

  // The newest record is on surf_fixture, so there both lights are the same missing picture.
  for (const map of ['surf_other', 'surf_fixture']) {
    test(`is neutral on ${map} when the newest record has none either`, async ({ page }) => {
      await page.goto(`/maps/${map}`);
      await expect(page.locator(light)).toHaveCount(1);
      await expect(page.locator('.page-light')).toHaveCount(1);
      await expect(page.locator('.page-light img')).toHaveCount(0);
    });
  }
});
