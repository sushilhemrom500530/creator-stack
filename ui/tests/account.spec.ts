import { expect, test, type Page } from '@playwright/test';
import { signIn, testUser } from './session';

const wsA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const wsB = 'bbbbbbbbbbbbbbbbbbbbbbbb';

async function mockApi(page: Page, overrides: (path: string, method: string, body: unknown, auth: string | undefined) => { status?: number; data: unknown } | undefined = () => undefined) {
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    const workspaces = [
        { _id: wsA, name: 'Acme Studio', slug: 'acme', ownerId: testUser._id, createdAt: '', members: [{ userId: testUser, role: 'owner', joinedAt: '' }, { userId: { _id: 'eeeeeeeeeeeeeeeeeeeeeeee', name: 'Nadia Khan', email: 'nadia@example.invalid' }, role: 'editor', joinedAt: '' }] },
        { _id: wsB, name: 'Client Two', slug: 'two', ownerId: 'ffffffffffffffffffffffff', createdAt: '', members: [{ userId: testUser, role: 'viewer', joinedAt: '' }] },
    ];
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
    await page.route('**/api/v1/**', async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname.replace('/api/v1', '');
        const body = request.postData() ? request.postDataJSON() : undefined;
        calls.push({ method: request.method(), path, body });
        const cors = { 'access-control-allow-origin': request.headers().origin || '*', 'access-control-allow-credentials': 'true' };
        const custom = overrides(path, request.method(), body, request.headers().authorization);
        if (custom) return route.fulfill({ status: custom.status || 200, headers: cors, json: (custom.status || 200) < 400 ? { success: true, data: custom.data } : custom.data });
        if (path === '/users/me') return route.fulfill({ headers: cors, json: { data: testUser } });
        if (path === '/workspaces') return route.fulfill({ headers: cors, json: { data: workspaces } });
        if (path.endsWith('/events')) return route.fulfill({ status: 503, headers: cors, body: '' });
        if (path === '/notifications') return route.fulfill({ headers: cors, json: { data: [], meta: { total: 0 } } });
        // Reports are objects; these tests do not need one.
        if (path.startsWith('/analytics')) return route.fulfill({ status: 503, headers: cors, json: { message: 'No report in this test.' } });
        return route.fulfill({ headers: cors, json: { data: [] } });
    });
    return calls;
}

test('signed-out visitors are sent to login and return to the page they wanted', async ({ page }) => {
    await mockApi(page, (path) => (path === '/auth/login' ? { data: { accessToken: 'new-token', user: { id: testUser._id, ...testUser } } } : undefined));
    await page.goto('/user/settings');
    await expect(page).toHaveURL(/\/auth\/login\?redirect=%2Fuser%2Fsettings/);
    await page.getByPlaceholder(/@/).first().fill('tester@example.invalid');
    await page.locator('input[type=password]').first().fill('Correct-horse-1');
    await page.locator('form button[type=submit]').first().click();
    await expect(page).toHaveURL(/\/user\/settings$/);
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
});

test('login ignores a redirect to another website', async ({ page }) => {
    await mockApi(page, (path) => (path === '/auth/login' ? { data: { accessToken: 'new-token', user: { id: testUser._id, ...testUser } } } : undefined));
    await page.goto('/auth/login?redirect=https%3A%2F%2Fevil.example');
    await page.getByPlaceholder(/@/).first().fill('tester@example.invalid');
    await page.locator('input[type=password]').first().fill('Correct-horse-1');
    await page.locator('form button[type=submit]').first().click();
    await expect(page).toHaveURL(/\/user\/dashboard$/);
});

test('normal users cannot open the admin area, even with an edited cookie', async ({ page, context }) => {
    await signIn(page); await mockApi(page);
    await page.goto('/admin/users');
    await expect(page).toHaveURL(/\/user\/dashboard$/);
    await context.addCookies([{ name: 'cs_role', value: 'admin', url: new URL(page.url()).origin }]);
    await page.goto('/admin/users');
    await expect(page).toHaveURL(/\/user\/dashboard$/);
});

test('an expired access token is refreshed once and the page keeps working', async ({ page }) => {
    await signIn(page);
    const calls = await mockApi(page, (path, _method, _body, auth) => {
        if (path === '/auth/refresh') return { data: { accessToken: 'renewed' } };
        if (auth !== 'Bearer renewed') return { status: 401, data: { message: 'expired' } };
    });
    await page.goto('/user/settings');
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    expect(calls.filter((c) => c.path === '/auth/refresh')).toHaveLength(1);
});

test('a server that never answers shows an error with a retry instead of loading forever', async ({ page }) => {
    await signIn(page);
    await mockApi(page);
    let stuck = true;
    await page.route('**/api/v1/users/me', (route) => (stuck ? undefined : route.fallback()));
    await page.goto('/user/settings');
    await expect(page.getByText('The server is taking too long to answer. Please try again.')).toBeVisible();
    stuck = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
});

test('login becomes usable again when the server does not answer', async ({ page }) => {
    await mockApi(page);
    await page.route('**/api/v1/auth/login', () => undefined);
    await page.goto('/auth/login');
    await page.getByPlaceholder(/@/).first().fill('tester@example.invalid');
    await page.locator('input[type=password]').first().fill('Correct-horse-1');
    await page.locator('form button[type=submit]').first().click();
    await expect(page.getByText('The server is taking too long to answer. Please try again.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in to Dashboard' })).toBeEnabled();
});

for (const remember of [true, false]) {
    test(`a sign-in ${remember ? 'stays after' : 'ends with'} closing the browser when that is chosen`, async ({ page, context }) => {
        const calls = await mockApi(page, (path) => (path === '/auth/login' ? { data: { accessToken: 'new-token', user: { id: testUser._id, ...testUser } } } : undefined));
        await page.goto('/auth/login?redirect=/user/settings');
        await page.getByPlaceholder(/@/).first().fill('tester@example.invalid');
        await page.locator('input[type=password]').first().fill('Correct-horse-1');
        await page.getByLabel('Keep me signed in on this device').setChecked(remember);
        await page.locator('form button[type=submit]').first().click();
        await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
        expect(calls.find((c) => c.path === '/auth/login')?.body).toMatchObject({ remember });
        // Browsers drop cookies without an expiry on closing, and pages without this one lead to login.
        const cookie = (await context.cookies()).find((c) => c.name === 'cs_role');
        expect(cookie!.expires === -1).toBe(!remember);
        if (cookie!.expires === -1) await context.clearCookies({ name: 'cs_role' });
        await page.goto('/user/settings');
        await expect(page).toHaveURL(remember ? /\/user\/settings$/ : /\/auth\/login/);
        await expect.poll(() => page.evaluate(() => localStorage.getItem('token'))).toBe(remember ? 'new-token' : null);
    });
}

test('an ended session goes to login and leaves nothing behind', async ({ page }) => {
    await signIn(page);
    await mockApi(page, (path) => ({ status: 401, data: { message: `ended ${path}` } }));
    await page.goto('/user/settings');
    await expect(page).toHaveURL(/\/auth\/login\?expired=true/);
    expect(await page.evaluate(() => [localStorage.getItem('token'), localStorage.getItem('user')])).toEqual([null, null]);
});

/** Opens the account menu and waits until it has settled above its button; it is first laid out elsewhere. */
async function openAccountMenu(page: Page) {
    const button = page.getByRole('button', { name: /tester@example\.invalid/ });
    await button.click();
    const item = page.getByRole('menuitem', { name: 'Log Out' });
    await expect.poll(async () => {
        const [menu, anchor] = [await item.boundingBox(), await button.boundingBox()];
        return menu && anchor ? anchor.y - (menu.y + menu.height) : -1;
    }).toBeLessThan(40);
    await expect(page.locator('.ant-slide-up-enter, .ant-slide-up-appear, .ant-slide-down-enter, .ant-slide-down-appear')).toHaveCount(0);
    return item;
}

test('the account menu works with the keyboard', async ({ page }) => {
    await signIn(page);
    await mockApi(page);
    await page.goto('/user/settings');
    const logout = await openAccountMenu(page);
    await logout.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/auth\/login$/);
});

test('header shows the real user and logout ends the session', async ({ page }) => {
    await signIn(page);
    const calls = await mockApi(page);
    await page.goto('/user/settings');
    await expect(page.getByRole('link', { name: 'Your profile' })).toContainText('Workspace tester');
    await (await openAccountMenu(page)).click();
    await expect(page).toHaveURL(/\/auth\/login$/);
    expect(calls.some((c) => c.method === 'POST' && c.path === '/auth/logout')).toBe(true);
    expect(await page.evaluate(() => localStorage.getItem('token'))).toBeNull();
});

test('logout works even when the server does not answer', async ({ page }) => {
    await signIn(page);
    await mockApi(page);
    await page.route('**/api/v1/auth/logout', () => undefined);
    await page.goto('/user/settings');
    // The very edge of the item, which used to do nothing.
    await (await openAccountMenu(page)).click({ position: { x: 3, y: 3 } });
    await expect(page).toHaveURL(/\/auth\/login$/, { timeout: 10_000 });
    expect(await page.evaluate(() => localStorage.getItem('token'))).toBeNull();
});

test('password reset passes on the verified token', async ({ page }) => {
    const calls = await mockApi(page, (path) => {
        if (path === '/auth/forgot-password') return { data: { resetToken: 'first' } };
        if (path === '/auth/verify-forgot-otp') return { data: { resetToken: 'verified' } };
        if (path === '/auth/reset-password') return { data: {} };
    });
    await page.goto('/auth/login');
    await page.getByText(/forgot/i).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('input').first().fill('tester@example.invalid');
    await dialog.getByRole('button', { name: 'Send Reset Code' }).click();
    await expect.poll(() => calls.some((c) => c.path === '/auth/forgot-password')).toBe(true);
    await dialog.locator('input').first().fill('123456');
    await dialog.getByRole('button', { name: 'Verify Code' }).click();
    await expect.poll(() => calls.some((c) => c.path === '/auth/verify-forgot-otp')).toBe(true);
    await dialog.locator('input').first().fill('Brand-new-pass-1');
    await dialog.getByRole('button', { name: 'Set New Password' }).click();
    await expect.poll(() => calls.find((c) => c.path === '/auth/reset-password')?.body).toEqual({ resetToken: 'verified', newPassword: 'Brand-new-pass-1' });
});

test('owner invites a teammate; a viewer sees no management controls; switching reloads', async ({ page }) => {
    await signIn(page);
    const calls = await mockApi(page);
    await page.goto('/user/workspaces');
    const members = page.getByRole('region', { name: 'Members' });
    await members.getByLabel('Email').fill('new@example.invalid');
    await members.getByRole('button', { name: 'Invite' }).click();
    await expect.poll(() => calls.find((c) => c.method === 'POST' && c.path === `/workspaces/${wsA}/members`)?.body).toEqual({ email: 'new@example.invalid', role: 'editor' });
    await expect(members.getByRole('button', { name: 'Remove' })).toHaveCount(1);
    await page.screenshot({ path: '.tmp/workspace-browser/workspaces.png', fullPage: true });

    await page.getByRole('button', { name: /Client Two/ }).click();
    await expect(members.getByRole('button', { name: 'Invite' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Delete workspace' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Switch to this workspace' }).click();
    await expect(page).toHaveURL(/\/user\/dashboard$/);
    expect(await page.evaluate(() => localStorage.getItem('active_workspace_id'))).toBe(wsB);
    await expect(page.getByRole('button', { name: 'Switch workspace' })).toContainText('Client Two');
});
