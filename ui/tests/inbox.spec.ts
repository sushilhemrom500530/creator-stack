import { test, expect, type Page } from '@playwright/test';
import { signIn, testUser } from './session';

const workspaceId = '111111111111111111111111';
const pageId = '222222222222222222222222';
const janeId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const omarId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const conversation = (id: string, name: string, over = {}) => ({
    _id: id, socialAccountId: pageId, platform: 'facebook', participantId: id, participantName: name, participantAvatarUrl: null,
    lastMessageText: 'Do you deliver on Saturdays?', lastMessageAt: ago(4), lastMessageDirection: 'inbound', lastInboundAt: ago(4),
    unreadCount: 0, canReply: true, account: { _id: pageId, accountName: 'Run Fun', platform: 'facebook', status: 'active' }, ...over,
});
const message = (n: number, direction: string, text: string, minutes: number, over = {}) => ({
    _id: `m${n}`, conversationId: janeId, direction, text, attachments: [], status: direction === 'outbound' ? 'read' : 'received', sentAt: ago(minutes), ...over,
});

/** Every API call is answered here: the tests never reach a real backend or Facebook. */
async function mockApi(page: Page, { failFirstSend = false } = {}) {
    const calls: { sent: Record<string, string>[]; typing: boolean[]; uploads: number; unread: boolean } = { sent: [], typing: [], uploads: 0, unread: false };
    const jane = conversation(janeId, 'Jane Cooper', { unreadCount: 2 });
    const omar = conversation(omarId, 'Omar Haddad', { lastInboundAt: ago(3000), lastMessageAt: ago(3000), canReply: false, lastMessageText: 'Thank you!' });
    const messages = [
        message(1, 'inbound', 'Hi! I saw your post about the weekend run.', 1500),
        message(2, 'outbound', 'Hi Jane, thanks for getting in touch! How can we help?', 1496),
        message(3, 'inbound', 'Do you deliver race packs?', 5),
        message(4, 'inbound', 'Details are at https://example.com/packs. Do you deliver on Saturdays?', 4),
    ];
    await signIn(page);
    await page.addInitScript(([ws]) => {
        localStorage.setItem('active_workspace_id', ws);
    }, [workspaceId]);
    await page.route(/fonts\.(googleapis|gstatic)\.com|example\.invalid/, (route) => route.abort());
    await page.route((url) => /\/(api\/v1|inbox\/|notifications|uploads|users|workspaces|social-accounts)/.test(url.pathname) && !url.pathname.startsWith('/user/') && !url.pathname.startsWith('/_next'), async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const reply = (data: unknown, status = 200) => route.fulfill({ status, json: status < 400 ? { success: true, data } : data });
        if (url.pathname.endsWith('/users/me')) return reply(testUser);
        if (url.pathname.endsWith('/events')) return route.fulfill({ status: 503, body: '' });
        if (url.pathname.endsWith('/typing')) { calls.typing.push(request.postDataJSON().typing); return reply({ success: true }); }
        if (url.pathname.endsWith('/read')) { jane.unreadCount = 0; return reply({ success: true }); }
        if (url.pathname.endsWith('/sync')) return reply({ conversationsSynced: 0, messagesImported: 0 });
        if (url.pathname.endsWith('/uploads')) { calls.uploads++; return reply({ _id: 'cccccccccccccccccccccccc', secureUrl: 'https://example.invalid/menu.png' }); }
        if (url.pathname.endsWith('/messages') && request.method() === 'POST') {
            const body = request.postDataJSON();
            calls.sent.push(body);
            if (failFirstSend && calls.sent.length === 1) return reply({ message: 'Facebook did not respond in time. Please try again.' }, 400);
            const saved = message(100 + calls.sent.length, 'outbound', body.text || '', 0, { status: 'sent', attachments: body.mediaId ? [{ type: 'file', url: 'https://example.invalid/menu.png', name: 'menu.png' }] : [] });
            messages.push(saved);
            return reply(saved);
        }
        if (url.pathname.endsWith('/messages')) {
            const mine = url.pathname.includes(janeId);
            return reply({ conversation: mine ? jane : omar, data: mine ? messages : [], hasMore: false });
        }
        if (url.pathname.endsWith('/conversations')) {
            const unread = url.searchParams.get('unread') === 'true';
            calls.unread ||= unread;
            const data = [jane, omar].filter((c) => !unread || c.unreadCount > 0);
            return reply({ data, meta: { total: data.length, page: 1, limit: 50, totalPages: 1 }, accounts: [{ _id: pageId, connectionType: 'page', accountName: 'Run Fun', platform: 'facebook', status: 'active', messagingEnabled: true, messagingIssue: null }] });
        }
        return reply({ unreadCount: 0 });
    });
    return calls;
}

const open = async (page: Page, name = /Jane Cooper/) => {
    await page.goto('/user/inbox', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name }).click();
};

test('groups the conversation, links URLs and shows Seen once', async ({ page }) => {
    await mockApi(page);
    await open(page);
    const thread = page.getByRole('list', { name: 'Messages' });
    await expect(thread.getByRole('listitem')).toHaveCount(4);
    await expect(thread.getByText('Seen', { exact: true })).toHaveCount(1);
    await expect(thread.getByRole('link', { name: 'https://example.com/packs' })).toHaveAttribute('href', 'https://example.com/packs');
    await page.screenshot({ path: '.tmp/inbox-light.png' });
});

test('quick reply is personal and editable, emoji inserts, typing is signalled, Enter sends', async ({ page }) => {
    const calls = await mockApi(page);
    await open(page);
    const input = page.getByLabel('Reply message');
    await page.getByRole('button', { name: 'Quick replies' }).click();
    await page.getByRole('button', { name: /Greeting/ }).click();
    await expect(input).toHaveValue('Hi Jane, thanks for getting in touch! How can we help?');
    await input.fill('Yes, we deliver on Saturdays ');
    await page.getByRole('button', { name: 'Emoji', exact: true }).click();
    await page.screenshot({ path: '.tmp/inbox-emoji.png' });
    await page.getByRole('button', { name: 'Insert 👍' }).click();
    await input.press('Enter');
    await expect(page.getByRole('list', { name: 'Messages' }).getByText('Yes, we deliver on Saturdays 👍')).toBeVisible();
    await expect(input).toHaveValue('');
    expect(calls.sent).toEqual([{ text: 'Yes, we deliver on Saturdays 👍' }]);
    expect(calls.typing).toEqual([true]);
});

test('sends the file first, then the text, and rejects unsupported files', async ({ page }) => {
    const calls = await mockApi(page);
    await open(page);
    const picker = page.locator('input[type=file]');
    await picker.setInputFiles({ name: 'photo.webp', mimeType: 'image/webp', buffer: png });
    await expect(page.getByText(/supports JPG, PNG and GIF/)).toBeVisible();
    await picker.setInputFiles({ name: 'menu.png', mimeType: 'image/png', buffer: png });
    await expect(page.getByRole('list', { name: 'Files to send' }).getByRole('listitem')).toHaveCount(1);
    await page.getByLabel('Reply message').fill('Here is the menu');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect.poll(() => calls.sent).toEqual([{ mediaId: 'cccccccccccccccccccccccc' }, { text: 'Here is the menu' }]);
    await expect(page.getByRole('list', { name: 'Files to send' })).toHaveCount(0);
});

test('a failed message stays in the chat and can be retried without uploading again', async ({ page }) => {
    const calls = await mockApi(page, { failFirstSend: true });
    await open(page);
    await page.locator('input[type=file]').setInputFiles({ name: 'menu.png', mimeType: 'image/png', buffer: png });
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText(/Facebook did not respond in time/)).toBeVisible();
    await page.screenshot({ path: '.tmp/inbox-failed.png' });
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText(/Facebook did not respond in time/)).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'menu.png' })).toBeVisible();
    expect(calls.uploads).toBe(1);
    expect(calls.sent).toHaveLength(2);
});

test('unread filter, closed reply window and drafts per conversation', async ({ page }) => {
    const calls = await mockApi(page);
    await page.goto('/user/inbox', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: /Omar Haddad/ })).toBeVisible();
    await page.getByRole('button', { name: 'Unread', exact: true }).click();
    await expect(page.getByRole('button', { name: /Omar Haddad/ })).toHaveCount(0);
    await expect.poll(() => calls.unread).toBe(true);
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await page.getByRole('button', { name: /Jane Cooper/ }).click();
    await page.getByLabel('Reply message').fill('Half written');
    await page.getByRole('button', { name: /Omar Haddad/ }).click();
    await expect(page.getByText(/You can write to Omar again/)).toBeVisible();
    await expect(page.getByLabel('Reply message')).toHaveCount(0);
    await page.getByRole('button', { name: /Jane Cooper/ }).click();
    await expect(page.getByLabel('Reply message')).toHaveValue('Half written');
});

test('typing that starts while the conversation is loading is kept', async ({ page }) => {
    await mockApi(page);
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(/\/inbox\/conversations\/[^/]+\/messages/, async (route) => { await held; await route.fallback(); });
    await page.goto('/user/inbox', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /Jane Cooper/ }).click();
    const box = page.getByLabel('Reply message');
    await box.pressSequentially('Hello ');
    release();
    await expect(page.getByText(/^Messaging /)).toBeVisible();
    await expect(box).toBeFocused();
    await page.keyboard.type('Jane');
    await expect(box).toHaveValue('Hello Jane');
});

test('works on a phone and in dark mode without sideways scrolling', async ({ page }) => {
    await mockApi(page);
    await page.addInitScript(() => localStorage.setItem('home-theme', 'dark'));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await open(page);
    await expect(page.getByText('Seen', { exact: true })).toBeVisible();
    await page.screenshot({ path: '.tmp/inbox-dark.png' });
    await page.setViewportSize({ width: 375, height: 760 });
    await expect(page.getByRole('button', { name: 'Back to conversations' })).toBeVisible();
    // The sidebar slides away after the resize, so wait for the layout to settle.
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const send = await page.getByRole('button', { name: 'Send', exact: true }).boundingBox();
    expect(send!.x + send!.width).toBeLessThanOrEqual(375);
    expect(send!.y + send!.height).toBeLessThanOrEqual(760);
    await page.screenshot({ path: '.tmp/inbox-mobile.png' });
});
