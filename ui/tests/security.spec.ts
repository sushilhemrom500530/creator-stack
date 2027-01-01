import { expect, test, type Page } from '@playwright/test';
import { signIn, testUser } from './session';

const API = '**/api/v1/**';
const reply = (data: unknown, status = 200, message?: string) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: status < 400, data, message }) });

/** Collects requests to the "finish connection" endpoint; everything else gets an empty answer. */
async function mockApi(page: Page, finish: { status?: number; data?: unknown; message?: string } = {}) {
    const finished: Array<{ url: string; body: unknown }> = [];
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
    await page.route(API, async (route) => {
        const url = route.request().url();
        if (url.includes('/complete')) {
            finished.push({ url, body: route.request().postDataJSON() });
            return route.fulfill(reply(finish.data ?? { platform: 'x', accountId: '1', accountName: 'Acme', connectionType: '', pagesConnected: 0 }, finish.status, finish.message));
        }
        if (url.endsWith('/users/me')) return route.fulfill(reply(testUser));
        if (url.endsWith('/workspaces')) return route.fulfill(reply([{ _id: 'a'.repeat(24), name: 'Team', ownerId: testUser._id, members: [] }]));
        return route.fulfill(reply([]));
    });
    return finished;
}

for (const path of ['/', '/auth/login', '/pricing', '/oauth/complete']) {
    test(`${path} is protected by security headers and still works`, async ({ page }) => {
        const violations: string[] = [];
        page.on('console', (message) => { if (/Content Security Policy/i.test(message.text())) violations.push(message.text()); });
        await mockApi(page);
        const response = await page.goto(path);
        const headers = response!.headers();
        const policy = headers['content-security-policy'];
        expect(policy).toMatch(/script-src 'self' 'nonce-[^']{20,}' 'strict-dynamic';/);
        expect(policy).not.toContain('unsafe-eval');
        expect(policy).toContain("frame-ancestors 'none'");
        expect(headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'strict-origin-when-cross-origin' });
        expect(headers['x-powered-by']).toBeUndefined();
        // React started, so Next's own scripts were allowed.
        await expect.poll(() => page.evaluate(() => Object.keys(document.body.firstElementChild || {}).some((key) => key.startsWith('__react')) || Object.keys(document.body).some((key) => key.startsWith('__react')))).toBe(true);
        expect(violations).toEqual([]);

        // Each visit gets its own nonce.
        const again = (await page.request.get(path)).headers()['content-security-policy'];
        expect(again).not.toBe(policy);
    });
}

test('injected markup cannot run scripts', async ({ page }) => {
    await mockApi(page);
    await page.goto('/auth/login');
    await page.evaluate(() => {
        const box = document.createElement('div');
        box.innerHTML = '<img src="/missing.png" onerror="window.hacked = true"><a id="bad" href="javascript:window.hacked = true">x</a>';
        document.body.append(box);
    });
    await page.evaluate(() => document.getElementById('bad')!.click());
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => (window as unknown as { hacked?: boolean }).hacked)).toBeUndefined();
});

for (const target of ['/user/..//evil.example', '//evil.example/user/', 'https://evil.example/user/', '/user/../..//evil.example/x', '/\\evil.example', 'javascript:alert(1)']) {
    test(`login never leaves the site for ${target}`, async ({ page }) => {
        await mockApi(page);
        await page.route('**/auth/login', (route) => (route.request().method() === 'POST' && route.request().url().includes('/api/v1/')
            ? route.fulfill(reply({ accessToken: 'browser-test-token', user: { id: testUser._id, name: testUser.name, email: testUser.email, roles: ['user'] } })) : route.fallback()));
        await page.goto(`/auth/login?redirect=${encodeURIComponent(target)}`);
        await page.locator('input[type="email"], input[name="email"]').first().fill('tester@example.invalid');
        await page.locator('input[type="password"]').first().fill('Correct-horse-1');
        await page.locator('button[type="submit"]').first().click();
        await expect(page).toHaveURL(/\/user\/dashboard/);
    });
}

test.describe('finishing an account connection', () => {
    const back = (values: Record<string, string>) => `/oauth/complete#${new URLSearchParams(values)}`;

    test('sends the code as the signed-in person, hides it, and shows the result', async ({ page }) => {
        await signIn(page);
        const finished = await mockApi(page);
        await page.goto(back({ platform: 'x', display: 'page', code: 'the-code', state: 'the-state' }));
        await expect(page).toHaveURL(/\/user\/connected-accounts$/);
        await expect(page.getByText('Acme is connected and ready to publish.')).toBeVisible();
        expect(finished).toHaveLength(1);
        expect(finished[0].url).toContain('/social-accounts/oauth/x/complete');
        expect(finished[0].body).toEqual({ code: 'the-code', state: 'the-state' });
        await page.goBack().catch(() => null);
        expect(page.url()).not.toContain('the-code');
    });

    test('shows the refusal when the link was made by somebody else', async ({ page }) => {
        await signIn(page);
        await mockApi(page, { status: 403, message: 'This connection was started from another CreatorStack account.' });
        await page.goto(back({ platform: 'x', display: 'page', code: 'c', state: 's' }));
        await expect(page.getByText(/started from another CreatorStack account/)).toBeVisible();
    });

    test('does nothing for a visitor who is not signed in', async ({ page }) => {
        const finished = await mockApi(page);
        await page.goto(back({ platform: 'x', display: 'popup', code: 'c', state: 's' }));
        await expect(page.getByText(/You are signed out/)).toBeVisible();
        expect(finished).toHaveLength(0);
    });

    test('a popup reports to the page that opened it and closes', async ({ page }) => {
        await signIn(page);
        await mockApi(page);
        await page.context().route(API, (route) => route.fulfill(reply(route.request().url().includes('/complete') ? { platform: 'x', accountId: '1', accountName: 'Acme' } : [])));
        await page.goto('/user/connected-accounts');
        const result = page.evaluate(() => new Promise((resolve) => { new BroadcastChannel('creator-stack:social-oauth').onmessage = (e) => resolve(e.data); }));
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.evaluate((url) => { window.open(url, 'p', 'popup=yes,width=500,height=500'); }, back({ platform: 'x', display: 'popup', code: 'c', state: 's' }))]);
        expect(await result).toMatchObject({ status: 'success', accountName: 'Acme' });
        await expect.poll(() => popup.isClosed()).toBe(true);
    });

    test('text in the address is never shown as a message', async ({ page }) => {
        await signIn(page);
        await mockApi(page);
        await page.goto('/user/connected-accounts?status=error&platform=x&message=Call+0800-SCAM+now');
        await expect(page.getByRole('heading').first()).toBeVisible();
        await page.waitForTimeout(800);
        await expect(page.getByText(/SCAM/)).toHaveCount(0);
    });
});

test('text from the AI assistant reaches the composer once', async ({ page }) => {
    await signIn(page);
    await mockApi(page);
    await page.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); sessionStorage.setItem('creator_composer_draft', 'Written by the assistant'); } });
    await page.goto('/user/create-post');
    await expect(page.locator('textarea').first()).toHaveValue('Written by the assistant');
    await page.reload();
    await expect(page.locator('textarea').first()).toHaveValue('');
});
