import { mkdirSync } from 'fs';
import { resolve } from 'path';
import { chromium, expect as uiExpect, Browser, BrowserContext, Page } from '../../ui/node_modules/@playwright/test';
import { createNotificationFixture, NotificationFixture } from './notifications.fixture';

jest.setTimeout(120000);

describe('Notifications: browser against real test API and MongoDB', () => {
  let f: NotificationFixture;
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let apiOrigin: string;
  let listFailure = false;
  let readDelay = 0;
  let streamUnavailable = false;
  const clientErrors: string[] = [];
  const frontend = process.env.NOTIFICATIONS_TEST_UI_URL || 'http://127.0.0.1:3000';
  const screenshotDir = resolve(__dirname, '../.tmp/notification-browser');

  beforeAll(async () => {
    f = await createNotificationFixture();
    await f.app.listen(0, '127.0.0.1');
    apiOrigin = await f.app.getUrl();
    browser = await chromium.launch({ channel: process.env.NOTIFICATIONS_TEST_BROWSER || 'chrome', headless: true });
    mkdirSync(screenshotDir, { recursive: true });
  });
  beforeEach(async () => {
    await f.reset();
    clientErrors.length = 0;
    listFailure = false;
    readDelay = 0;
    streamUnavailable = false;
    context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(token => {
      localStorage.setItem('token', token);
      localStorage.setItem('home-theme', 'light');
    }, f.token);
    // The dashboard opens only for a confirmed account; the isolated API has no account endpoints.
    await context.addCookies([{ name: 'cs_role', value: 'user', url: frontend }]);
    await context.route(/\/users\/me$/, route => route.fulfill({ json: { success: true, data: { _id: String(f.ownerId), name: 'Test person', email: 'person@example.test', roles: ['user'] } } }));
    page = await context.newPage();
    page.on('pageerror', error => clientErrors.push(error.message));
    // Redirect only notification API requests to the isolated real API. No response fixtures.
    await context.route(/\/notifications(?:\/|\?|$)/, async route => {
      if (!['fetch', 'xhr'].includes(route.request().resourceType())) return route.continue();
      const requested = new URL(route.request().url());
      if (listFailure && /\/notifications$/.test(requested.pathname)) {
        return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'Test connection interrupted' }) });
      }
      if (readDelay && requested.pathname.endsWith('/read')) await new Promise(resolve => setTimeout(resolve, readDelay));
      const suffix = requested.pathname.slice(requested.pathname.indexOf('/notifications')) + requested.search;
      // Continue the actual network stream: route.fetch would buffer it until closure.
      if (requested.pathname.endsWith('/notifications/events')) {
        if (streamUnavailable) return route.fulfill({ status: 503, body: 'Stream temporarily unavailable' });
        return route.continue({ url: `${apiOrigin}/api/v1${suffix}` });
      }
      const response = await route.fetch({ url: `${apiOrigin}/api/v1${suffix}` });
      await route.fulfill({ response });
    });
  });
  afterEach(async () => {
    // Live updates can start REST reads just before teardown; let those route handlers finish.
    await context?.unrouteAll({ behavior: 'wait' });
    await context?.close();
    expect(clientErrors).toEqual([]);
  });
  afterAll(async () => {
    await browser?.close();
    await f?.close();
  });

  const add = (title: string, platforms = ['facebook'], category: 'engagement' | 'inbox' | 'publishing' = 'engagement') => f.service.sendNotification({
    userId: f.ownerId.toString(), title, message: 'Exact activity details <script>not executable</script>',
    platforms, category, accountName: 'Test Page', link: '/user/posts/view/test-post',
  });
  const open = async () => {
    await page.goto(`${frontend}/user/notifications`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await uiExpect(page.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible();
    await uiExpect(page.getByText('Loading notifications…')).toHaveCount(0, { timeout: 30000 });
  };

  it('pushes new activity to the list and bell through one stream without periodic REST polling', async () => {
    let streams = 0;
    let snapshots = 0;
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (path.endsWith('/notifications/events')) streams++;
      if (path.endsWith('/notifications') && request.resourceType() === 'fetch') snapshots++;
    });
    await open();
    await uiExpect(page.getByText('Live updates', { exact: true })).toBeVisible({ timeout: 15000 });
    await add('Pushed Facebook comment');
    await uiExpect(page.getByRole('heading', { name: 'Pushed Facebook comment' })).toBeVisible({ timeout: 5000 });
    await uiExpect(page.getByRole('link', { name: 'Notifications, 1 unread', exact: true })).toBeVisible();
    await page.waitForTimeout(500);
    const before = snapshots;
    await page.waitForTimeout(16000);
    expect(snapshots).toBe(before);
    expect(streams).toBe(1);
  });

  it('recovers missed activity after an offline connection and synchronizes read state across tabs', async () => {
    await open();
    await uiExpect(page.getByText('Live updates', { exact: true })).toBeVisible({ timeout: 15000 });
    await context.setOffline(true);
    await add('Arrived while offline');
    await context.setOffline(false);
    await uiExpect(page.getByRole('heading', { name: 'Arrived while offline' })).toBeVisible({ timeout: 15000 });
    const second = await context.newPage();
    await second.goto(`${frontend}/user/notifications`, { waitUntil: 'domcontentloaded' });
    await uiExpect(second.getByText('Live updates', { exact: true })).toBeVisible({ timeout: 15000 });
    await uiExpect(second.getByRole('link', { name: 'Notifications, 1 unread', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Mark as read', exact: true }).click();
    await uiExpect(second.getByRole('link', { name: 'Notifications, 0 unread', exact: true })).toBeVisible({ timeout: 5000 });
    await uiExpect(second.getByRole('button', { name: 'Mark as read', exact: true })).toHaveCount(0);
    await second.close();
  });

  it('uses fallback refresh while streaming is unavailable and returns to live delivery', async () => {
    streamUnavailable = true;
    await open();
    await uiExpect(page.getByText('No notifications here yet')).toBeVisible();
    await add('Fallback notification');
    await uiExpect(page.getByRole('heading', { name: 'Fallback notification' })).toBeVisible({ timeout: 40000 });
    streamUnavailable = false;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await uiExpect(page.getByText('Live updates', { exact: true })).toBeVisible({ timeout: 15000 });
    await add('Streaming restored');
    await uiExpect(page.getByRole('heading', { name: 'Streaming restored' })).toBeVisible({ timeout: 5000 });
  });

  it('renders real notifications, filters by platform and category, and persists read/dismiss counts', async () => {
    await add('Facebook comment');
    await add('Messenger message', ['facebook'], 'inbox');
    await add('LinkedIn publication', ['linkedin'], 'publishing');
    await open();
    await uiExpect(page.locator('article')).toHaveCount(3);
    await uiExpect(page.getByRole('link', { name: 'Notifications, 3 unread', exact: true })).toBeVisible();
    await page.getByRole('combobox', { name: 'Platform' }).selectOption('facebook');
    await uiExpect(page.locator('article')).toHaveCount(2);
    await page.getByRole('button', { name: 'Messages', exact: true }).click();
    await uiExpect(page.locator('article')).toHaveCount(1);
    await uiExpect(page.getByRole('heading', { name: 'Messenger message' })).toBeVisible();
    await page.getByRole('button', { name: 'Mark as read', exact: true }).click();
    await uiExpect(page.getByRole('link', { name: 'Notifications, 2 unread', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Dismiss notification: Messenger message', exact: true }).click();
    await uiExpect(page.locator('article')).toHaveCount(0);
    await page.reload();
    await uiExpect(page.locator('article')).toHaveCount(2);
    await page.getByRole('button', { name: 'Mark all read', exact: true }).click();
    await uiExpect(page.getByRole('link', { name: 'Notifications, 0 unread', exact: true })).toBeVisible();
    await page.screenshot({ path: resolve(screenshotDir, 'desktop-light.png'), fullPage: true, animations: 'disabled' });
  });

  it('shows older pages and returns to a valid page after dismissing the last item', async () => {
    await f.models.Notification.insertMany(Array.from({ length: 21 }, (_, i) => ({ userId: f.ownerId, title: `Event ${i}`, message: 'Pagination test', platforms: ['facebook'] })));
    await open();
    await uiExpect(page.locator('article')).toHaveCount(20);
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await uiExpect(page.locator('article')).toHaveCount(1);
    await page.getByRole('button', { name: /^Dismiss notification:/ }).click();
    await uiExpect(page.locator('article')).toHaveCount(20);
    await uiExpect(page.getByRole('button', { name: 'Next', exact: true })).toHaveCount(0);
  });

  it('recovers from an API failure without presenting old results under a different filter', async () => {
    await add('Facebook only');
    await open();
    await uiExpect(page.locator('article')).toHaveCount(1);
    listFailure = true;
    await page.getByRole('combobox', { name: 'Platform' }).selectOption('instagram');
    await uiExpect(page.getByRole('main').getByRole('alert')).toContainText('Test connection interrupted');
    await uiExpect(page.locator('article')).toHaveCount(0);
    listFailure = false;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await uiExpect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
    await uiExpect(page.getByText('No notifications here yet')).toBeVisible();
  });

  it('keeps filter results correct while a read request is pending', async () => {
    await add('Facebook pending');
    await add('Instagram pending', ['instagram']);
    await open();
    readDelay = 1000;
    await page.getByRole('button', { name: 'Mark as read', exact: true }).first().click();
    const platform = page.getByRole('combobox', { name: 'Platform' });
    if (await platform.isEnabled()) await platform.selectOption('facebook');
    await uiExpect(page.getByRole('link', { name: 'Notifications, 1 unread', exact: true })).toBeVisible();
    await platform.selectOption('facebook');
    await uiExpect(page.locator('article')).toHaveCount(1);
    await uiExpect(page.getByRole('heading', { name: 'Facebook pending' })).toBeVisible();
  });

  it('refreshes on return to the tab and keeps the mobile dark layout usable', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open();
    await add('New activity while away');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await uiExpect(page.getByRole('heading', { name: 'New activity while away' })).toBeVisible();
    await page.getByRole('button', { name: 'Toggle Light and Dark Mode' }).click();
    await uiExpect(page.locator('html')).toHaveClass(/dark/);
    await uiExpect(page.locator('.card').first()).toHaveCSS('background-color', 'rgb(26, 29, 33)');
    // Convert modern CSS color formats through canvas before checking contrast.
    const contrast = await page.locator('article h2').evaluate(element => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext('2d')!;
      const luminance = (color: string) => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const rgb = Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3).map(channel => {
          const c = channel / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
      };
      return (luminance(getComputedStyle(element).color) + 0.05) / (luminance(getComputedStyle(element.closest('.card')!).backgroundColor) + 0.05);
    });
    expect(contrast).toBeGreaterThan(7);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: resolve(screenshotDir, 'mobile-dark.png'), fullPage: true, animations: 'disabled' });
    await page.getByRole('button', { name: 'Mark all read', exact: true }).click();
    await uiExpect(page.getByRole('link', { name: 'Notifications, 0 unread', exact: true })).toBeVisible();
  });
});
