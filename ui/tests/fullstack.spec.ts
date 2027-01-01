import { expect, test, type Page } from '@playwright/test';

/** Runs the pages against the real API started by `api/test/serve-test-app.ts`. */
const apiUrl = process.env.TEST_API_URL;
test.skip(!apiUrl, 'Set TEST_API_URL to run the full-stack tests.');

const shots = '.tmp/fullstack';

async function login(page: Page, name: string) {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error' && /Warning|antd|hydrat|key|Content Security Policy/i.test(message.text())) problems.push(message.text().slice(0, 300)); });
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
    await page.route('**/api/v1/**', async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/events')) return route.fulfill({ status: 503, body: '' });
        const response = await route.fetch({ url: `${apiUrl}${url.pathname}${url.search}`, headers: { ...route.request().headers(), origin: 'http://localhost:3000' } }).catch(() => null);
        return response ? route.fulfill({ response }) : route.abort();
    });
    const response = await page.request.post(`${apiUrl}/api/v1/auth/login`, { data: { email: `${name}@example.test`, password: 'Correct-horse-1' } });
    expect(response.ok()).toBe(true);
    const { data } = await response.json();
    const role = data.user.roles.includes('super_admin') ? 'admin' : 'user';
    await page.context().addCookies([{ name: 'cs_role', value: role, url: process.env.WORKSPACE_TEST_UI_URL || 'http://localhost:3000' }]);
    await page.addInitScript(([token, user]) => { localStorage.setItem('token', token); localStorage.setItem('user', user); }, [data.accessToken, JSON.stringify(data.user)]);
    return problems;
}
const noSideScroll = (page: Page) => expect.poll(() => page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= width + 1) return [];
    return [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > width + 1).slice(0, 5).map((e) => `${e.tagName}.${String(e.getAttribute('class')).slice(0, 80)}`);
}), { timeout: 5000 }).toEqual([]);

const adminPages: Array<[string, RegExp]> = [
    ['dashboard', /Summer sale starts today/], ['users', /customer@example\.test/], ['workspaces', /customer's Workspace/], ['connected-platforms', /Acme Page/],
    ['posts', /Weekly tip|Summer sale/], ['analytics', /Deliveries by platform/], ['ai-management', /gemini-helium/], ['subscription-plans', /Creator Plus/],
    ['subscribers', /Customer since/], ['transactions', /\$29/], ['reports', /Spam workspace/], ['support', /Calendar looks empty/], ['settings', /Maintenance mode/],
];
const userPages: Array<[string, RegExp]> = [
    ['dashboard', /Acme Page|Weekly tip/], ['create-post', /Acme Page/], ['posts', /Weekly tip/], ['calendar', /Weekly tip|published/i], ['analytics', /Acme Page/], ['media-library', /media/i],
    ['ai-assistant', /100,000/], ['inbox', /inbox|conversation/i], ['connected-accounts', /Acme Page/], ['notifications', /notification/i], ['workspaces', /customer's Workspace/], ['settings', /Signed-in devices/],
];
const allPages = [...adminPages.map((p) => ['admin', ...p] as const), ...userPages.map((p) => ['user', ...p] as const)];
for (const [area, path, text] of allPages) {
    test(`${area} ${path} shows real data, in dark mode and on a phone`, async ({ page }) => {
        const problems = await login(page, area === 'admin' ? 'boss' : 'customer');
        await page.goto(`/${area}/${path}`);
        await expect(page.locator('main').getByText(text).filter({ visible: true }).first()).toBeVisible();
        if (area === 'admin' && ['analytics', 'ai-management'].includes(path)) await expect(page.locator('.apexcharts-svg').first()).toBeVisible();
        await page.screenshot({ path: `${shots}/${area}-${path}.png`, fullPage: true });
        await page.getByRole('button', { name: 'Toggle Light and Dark Mode' }).click();
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${shots}/${area}-${path}-other-theme.png`, fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await noSideScroll(page);
        expect(problems).toEqual([]);
    });
}

test('an admin adds, suspends and gives a plan to a user', async ({ page }) => {
    await login(page, 'boss');
    await page.goto('/admin/users');
    await page.getByRole('button', { name: 'Add user' }).click();
    const dialog = page.getByRole('dialog');
    const email = `new${Date.now()}@example.test`;
    await dialog.getByLabel('Name').fill('New Person');
    await dialog.getByLabel('Email').fill(email);
    await dialog.getByLabel('Temporary password').fill('Temporary-1');
    await dialog.getByRole('button', { name: 'Add user' }).click();
    await expect(page.getByText('User added')).toBeVisible();

    await page.getByLabel('Search name or email').fill(email);
    await expect(page.getByRole('row').filter({ hasText: '@example.test' })).toHaveCount(1);
    await page.getByRole('button', { name: 'Actions for New Person' }).click();
    await page.getByRole('menuitem', { name: 'Suspend' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Suspend' }).click();
    await expect(page.getByRole('row').filter({ hasText: email }).getByText('Suspended')).toBeVisible();

    await page.getByRole('button', { name: /New Person/ }).first().click();
    const drawer = page.getByRole('dialog', { name: 'User details' });
    await expect(drawer.getByText('Free plan')).toBeVisible();
    await drawer.getByRole('combobox', { name: 'Give a plan for free' }).click();
    await page.locator('.ant-select-item-option').filter({ hasText: 'Agency' }).click();
    await expect(drawer.getByText('Agency (granted by an admin)')).toBeVisible();
});

test('a new price and limit reach the public pricing page', async ({ page }) => {
    await login(page, 'boss');
    await page.goto('/admin/subscription-plans');
    await page.getByRole('article', { name: 'Agency' }).getByRole('button', { name: 'Edit' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Monthly price (USD)').fill('149.50');
    await dialog.getByLabel('Workspaces: unlimited').uncheck();
    await dialog.getByLabel('Workspaces', { exact: true }).fill('25');
    await dialog.getByRole('button', { name: 'Save plan' }).click();
    await expect(page.getByText('Plan saved')).toBeVisible();
    await page.goto('/pricing');
    await expect(page.getByText('$149.50').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('25 workspaces')).toBeVisible();
    await page.screenshot({ path: `${shots}/pricing.png`, fullPage: true });
});

test('a customer asks for help, staff reply, and an announcement appears', async ({ browser }) => {
    const customer = await (await browser.newContext()).newPage();
    const problems = await login(customer, 'customer');
    await customer.goto('/user/support');
    await customer.getByRole('button', { name: 'New request' }).click();
    const subject = `Question ${Date.now()}`;
    await customer.getByLabel('Subject').fill(subject);
    await customer.getByLabel('Message', { exact: true }).fill('How do I add a teammate?');
    await customer.getByRole('dialog').getByRole('button', { name: 'Send' }).click();
    await expect(customer.getByText('How do I add a teammate?')).toBeVisible();

    const staff = await (await browser.newContext()).newPage();
    await login(staff, 'boss');
    await staff.goto('/admin/support');
    await staff.getByRole('button', { name: new RegExp(subject) }).click();
    await staff.getByLabel('Reply').fill('Open Workspaces & Team.');
    await staff.getByRole('button', { name: 'Send reply' }).click();
    await expect(staff.getByText('Reply sent')).toBeVisible();
    await customer.reload();
    await expect(customer.getByText('Open Workspaces & Team.')).toBeVisible({ timeout: 30_000 });
    await expect(customer.getByText('Waiting for you')).toBeVisible();
    await customer.screenshot({ path: `${shots}/support-ticket.png`, fullPage: true });

    await staff.goto('/admin/settings');
    await staff.getByLabel('Announcement').fill('New: help requests');
    await staff.getByRole('button', { name: 'Save settings' }).click();
    await expect(staff.getByText('Settings saved')).toBeVisible();
    await customer.goto('/user/billing');
    await expect(customer.getByText('New: help requests')).toBeVisible({ timeout: 30_000 });
    await expect(customer.getByRole('heading', { name: 'Starter plan' })).toBeVisible();
    await expect(customer.getByText('5 of 3')).toBeVisible();
    await customer.screenshot({ path: `${shots}/billing.png`, fullPage: true });
    await customer.setViewportSize({ width: 390, height: 844 });
    await noSideScroll(customer);
    expect(problems).toEqual([]);
});

test('a Pin needs a photo and a board, then publishes to X and Pinterest together', async ({ page }) => {
    await login(page, 'customer');
    await page.route('**/api/v1/uploads', (route) => route.fulfill({ status: 201, json: { success: true, data: { secureUrl: 'https://res.cloudinary.com/demo/image/upload/a.jpg' } } }));
    await page.goto('/user/create-post');
    await page.getByRole('button', { name: /Acme Page/ }).click(); // pre-selected
    await page.getByRole('button', { name: 'Acme Pins' }).click();
    await page.getByLabel('Post Content').fill('New summer board');
    await expect(page.getByText('Pinterest needs at least one photo or video.')).toBeVisible();
    await page.locator('input[type=file]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
    await expect(page.getByText('Choose a Pinterest board.')).toBeVisible();
    const settings = page.getByRole('region', { name: 'Pinterest settings for Acme Pins' });
    await settings.getByLabel('Board').click();
    await page.getByTitle('Summer ideas').click();
    await expect(page.getByText('Choose a Pinterest board.')).toBeHidden();
    await page.screenshot({ path: `${shots}/composer-pinterest.png`, fullPage: true });
    await page.getByRole('button', { name: 'Acme Pins' }).click();
    await page.getByRole('button', { name: 'Acme on X' }).click();
    await expect(page.getByText('/ 280')).toBeVisible();
    await page.getByLabel('Post Content').fill('😀'.repeat(141));
    await expect(page.getByText(/Text is too long for X \(282\/280\)/)).toBeVisible();
    await page.getByLabel('Post Content').fill('New summer board');
    await page.getByRole('button', { name: 'Acme Pins' }).click();
    await expect(settings.getByText('Summer ideas')).toBeVisible(); // choices survive deselecting
    // The photo would have to come from Cloudinary for X, which tests cannot reach: that account fails, Pinterest does not.
    await page.getByRole('button', { name: 'Post', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: /^(Post|Publish)/ }).last().click();
    await expect(page.getByText('Acme Pins · Published')).toBeVisible();
    await expect(page.getByText('Acme on X · Failed')).toBeVisible();
    await expect(page.getByText(/could not be loaded from your library/)).toBeVisible();
});

test('connected accounts offers only platforms this installation has set up', async ({ page }) => {
    await login(page, 'customer');
    await page.goto('/user/connected-accounts');
    await expect(page.getByText('@').or(page.getByText('Acme on X')).first()).toBeVisible();
    await expect(page.getByText('Renews itself')).toHaveCount(2);
    for (const name of ['LinkedIn', 'TikTok']) await expect(page.getByRole('button', { name: `Connect ${name}` })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Connect Threads' })).toBeEnabled();
});

test('WhatsApp: a received photo opens, and a template answers after the reply window', async ({ page }) => {
    const problems = await login(page, 'customer');
    await page.goto('/user/inbox');
    await page.getByRole('button', { name: /Jo Park/ }).click();
    await expect(page.getByRole('list', { name: 'Messages' }).getByRole('img', { name: 'Photo' })).toBeVisible();
    await expect(page.getByText(/WhatsApp allows free-form replies within 24 hours/)).toBeVisible();
    await expect(page.getByLabel('Reply message')).toHaveCount(0);
    await page.getByRole('button', { name: 'Send a template' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Send' })).toBeDisabled();
    await dialog.getByLabel('Text blank 1').fill('Jo');
    await dialog.getByLabel('Text blank 2').fill('#12');
    await expect(dialog.getByRole('group', { name: 'Preview' })).toContainText('Hi Jo, your order #12 is ready to collect.');
    await page.screenshot({ path: `${shots}/whatsapp-template.png` });
    await dialog.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByRole('list', { name: 'Messages' }).getByText(/Hi Jo, your order #12/)).toBeVisible();
    expect(problems).toEqual([]);
});

test('a new WhatsApp message needs a full phone number and opens its conversation', async ({ page }) => {
    await login(page, 'customer');
    await page.goto('/user/inbox');
    await page.getByRole('button', { name: 'New WhatsApp message' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Text blank 1').fill('Ana');
    await dialog.getByLabel('Text blank 2').fill('#13');
    await expect(dialog.getByRole('button', { name: 'Send' })).toBeDisabled();
    await dialog.getByLabel('Phone number').fill('+1 555 010 7777');
    await dialog.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByText('· +15550107777')).toBeVisible();
});

test('Instagram messages can be answered, and unsent ones stay private', async ({ page }) => {
    await login(page, 'customer');
    await page.goto('/user/inbox');
    await page.getByRole('button', { name: /@maria/ }).click();
    await expect(page.getByText('This message was unsent.')).toBeVisible();
    await page.getByLabel('Reply message').fill('🎁'.repeat(300));
    await expect(page.getByText(/Too long for Instagram/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
    await page.getByLabel('Reply message').fill('Yes, come by any time');
    await page.getByLabel('Reply message').press('Enter');
    await expect(page.getByRole('list', { name: 'Messages' }).getByText('Yes, come by any time')).toBeVisible();
    await page.screenshot({ path: `${shots}/inbox-channels.png` });
});

test('comments: read, reply, hide and delete', async ({ page }) => {
    const problems = await login(page, 'customer');
    await page.goto('/user/inbox');
    await page.getByRole('button', { name: 'Comments', exact: true }).click();
    await page.getByRole('button', { name: /Weekly tip number 1\b/ }).first().click();
    const question = page.getByRole('listitem').filter({ hasText: 'Is this still available?' }).first();
    await question.getByRole('button', { name: 'Reply' }).click();
    await page.getByLabel('Reply to Lee Chen').fill('Yes, it is!');
    await page.getByRole('button', { name: 'Reply publicly' }).click();
    await expect(page.getByRole('list', { name: 'Replies to Lee Chen' }).getByText('Yes, it is!')).toBeVisible();
    const spam = page.getByRole('listitem').filter({ hasText: 'Cheap watches' });
    await spam.getByRole('button', { name: 'Hide' }).click();
    await expect(spam.getByText('Hidden', { exact: true })).toBeVisible();
    await page.screenshot({ path: `${shots}/comments.png` });
    await spam.getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('tooltip').getByRole('button', { name: 'Delete' }).click();
    await expect(spam).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('button', { name: 'Back to posts' })).toBeVisible();
    await noSideScroll(page);
    expect(problems).toEqual([]);
});

test('connecting a WhatsApp number explains mistakes', async ({ page }) => {
    await login(page, 'customer');
    await page.goto('/user/connected-accounts');
    await page.locator('div').filter({ hasText: /^WhatsApp Business/ }).first().waitFor();
    await page.getByRole('button', { name: 'Manage' }).nth(2).click();
    await page.getByRole('button', { name: 'Connect another WhatsApp account' }).click();
    const dialog = page.getByRole('dialog', { name: /Connect WhatsApp/ });
    // The dialog takes the focus when it has finished opening, which can interrupt instant typing.
    for (const [label, value] of [['Phone number ID', '+1 555'], ['WhatsApp Business Account ID', '99999'], ['Access token', 'token']]) {
        await expect(async () => {
            await dialog.getByLabel(label).fill(value);
            await expect(dialog.getByLabel(label)).toHaveValue(value, { timeout: 500 });
        }).toPass();
    }
    await dialog.getByRole('button', { name: 'Connect number' }).click();
    await expect(dialog.getByRole('alert')).toContainText('not the phone number itself');
    await page.screenshot({ path: `${shots}/whatsapp-connect.png` });
});

test('an editor asks for approval, changes are requested, and the post is approved', async ({ browser }) => {
    const writer = await (await browser.newContext()).newPage();
    const problems = await login(writer, 'writer');
    const text = `Spring menu ${Date.now()}`;
    await writer.goto('/user/workspaces');
    await writer.getByRole('button', { name: /Bright Agency/ }).first().click();
    await expect(writer.getByRole('switch', { name: 'Editors need approval to publish' })).toBeDisabled();
    await writer.goto('/user/create-post');
    await writer.getByRole('textbox').first().fill(text);
    await writer.getByRole('button', { name: 'Post', exact: true }).click();
    await writer.getByRole('dialog').getByRole('button', { name: 'Publish now', exact: true }).click();
    await expect(writer.getByText(/Sent for approval/)).toBeVisible();

    const agency = await (await browser.newContext()).newPage();
    problems.push(...await login(agency, 'agency'));
    await agency.goto('/user/posts');
    await agency.getByRole('button', { name: 'Show them' }).click();
    await agency.getByRole('link', { name: text }).click();
    await expect(agency.getByText('This post needs your decision')).toBeVisible();
    await agency.screenshot({ path: `${shots}/review.png` });
    await agency.getByRole('button', { name: 'Request changes' }).click();
    await agency.getByLabel('What should change?').fill('Mention the opening hours');
    await agency.getByRole('button', { name: 'Send back' }).click();
    await expect(agency.getByText('Mention the opening hours')).toBeVisible();

    await writer.goto(new URL(agency.url()).pathname);
    await expect(writer.getByText('Changes requested')).toBeVisible();
    await expect(writer.getByRole('button', { name: 'Approve' })).toHaveCount(0);
    await writer.goto('/user/posts');
    await writer.getByRole('row', { name: new RegExp(text) }).getByRole('button', { name: 'Publish now' }).click();
    await expect(writer.getByText(/Sent for approval/)).toBeVisible();
    await agency.reload();
    await agency.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(agency.getByText(/^Approved/)).toBeVisible();
    await expect(agency.getByText('This post needs your decision')).toHaveCount(0);
    expect(problems).toEqual([]);
});

test('a scheduled post moves by dragging and by picking a time', async ({ page }) => {
    await page.clock.setSystemTime(new Date());
    const problems = await login(page, 'customer');
    await page.goto('/user/calendar');
    const post = page.getByRole('button', { name: /Autumn preview/ });
    const key = (days: number) => { const d = new Date(Date.now() + days * 86_400_000); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-'); };
    await expect(page.locator(`[data-day="${key(3)}"]`).getByRole('button', { name: /Autumn preview/ })).toBeVisible();
    await post.dragTo(page.locator(`[data-day="${key(5)}"]`));
    await expect(page.getByText(/^Moved to/)).toBeVisible();
    await expect(page.locator(`[data-day="${key(5)}"]`).getByRole('button', { name: /Autumn preview/ })).toBeVisible();
    await page.screenshot({ path: `${shots}/calendar-drag.png`, fullPage: true });
    await page.reload();
    await expect(page.locator(`[data-day="${key(5)}"]`).getByRole('button', { name: /Autumn preview/ })).toBeVisible();
    if (key(-1).split('-')[1] === key(0).split('-')[1]) {
        await post.dragTo(page.locator(`[data-day="${key(-1)}"]`));
        await expect(page.getByText(/at least 1 minute|future/i)).toBeVisible();
        await expect(page.locator(`[data-day="${key(5)}"]`).getByRole('button', { name: /Autumn preview/ })).toBeVisible();
    }
    await post.click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Change time' })).toBeDisabled();
    expect(problems).toEqual([]);
});

test('analytics shows history, best times and honest gaps', async ({ page }) => {
    const problems = await login(page, 'customer');
    await page.goto('/user/analytics');
    const insights = page.getByRole('region', { name: 'Trends and audience' });
    await expect(insights.locator('.apexcharts-series path').first()).toBeVisible();
    await expect(insights.getByRole('heading', { name: 'Views per day' })).toBeVisible();
    await expect(insights.getByText(/We need at least|above usual|No time stands out/).first()).toBeVisible();
    await expect(insights.getByText(/No location data yet/)).toBeVisible();
    await insights.getByRole('button', { name: 'Analyse messages' }).click();
    await expect(page.getByText(/At least 5 received messages/)).toBeVisible();
    await insights.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}/analytics-insights.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await noSideScroll(page);
    expect(problems).toEqual([]);
});

test('signing in with Google returns to the page that was asked for', async ({ page, context }) => {
    // Plays Google's part here: routes do not see redirects, so a real one would leave for google.com.
    await context.route(/\/api\/v1\/auth\/google\//, async (route) => {
        const url = new URL(route.request().url());
        const response = await route.fetch({ url: `${apiUrl}${url.pathname}${url.search}`, maxRedirects: 0 });
        const next = new URL(response.headers().location);
        if (next.hostname !== 'accounts.google.com') return route.fulfill({ response });
        const back = `${next.searchParams.get('redirect_uri')}?code=ok&state=${next.searchParams.get('state')}`;
        return route.fulfill({ status: 200, contentType: 'text/html', headers: { 'set-cookie': response.headers()['set-cookie'] }, body: `<script>location.href=${JSON.stringify(back)}</script>` });
    });
    await context.route(/\/api\/v1\/(?!auth\/google)/, async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/events')) return route.fulfill({ status: 503, body: '' });
        route.fulfill({ response: await route.fetch({ url: `${apiUrl}${url.pathname}${url.search}`, headers: { ...route.request().headers(), origin: 'http://localhost:3000' } }) });
    });
    await page.goto('/user/settings');
    await expect(page.getByRole('button', { name: 'Continue with Facebook' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Continue with Google' }).click();
    await page.waitForURL('**/user/settings');
    await expect(page.getByText('Gina Google').first()).toBeVisible();
    await page.goto('/auth/login?problem=use_password');
    await expect(page.getByText(/already exists. Sign in with your email/)).toBeVisible();
});
