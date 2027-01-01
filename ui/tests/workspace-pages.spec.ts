import { test, expect } from '@playwright/test';
import { signIn, testUser } from './session';

const workspaceId = '111111111111111111111111';
const facebookId = '222222222222222222222222';
const instagramId = '333333333333333333333333';
const now = new Date();
const date = new Date(now.getFullYear(), now.getMonth(), 15, 9).toISOString();
const accounts = [
    { id: facebookId, platform: 'facebook', name: 'Creator Stack Page', followers: 1234, status: 'active', personal: false, published: 3, scheduled: 2, drafts: 1, failed: 0, unreadMessages: 4, conversations: 3 },
    { id: instagramId, platform: 'instagram', name: 'Studio Instagram', followers: 789, status: 'active', personal: false, published: 1, scheduled: 1, drafts: 0, failed: 0, unreadMessages: 0, conversations: 0 },
];

test('platform categories and account selection persist across all four pages', async ({ page }) => {
    await page.goto('/user/dashboard');
    await expect(page.getByRole('heading', { name: 'Workspace overview' })).toBeVisible();
    const category = page.waitForRequest(r => r.url().includes('/analytics/workspace-report?') && new URL(r.url()).searchParams.get('platform') === 'instagram');
    await page.getByRole('group', { name: 'Platform category' }).getByRole('button', { name: /Instagram/ }).click();
    await category;
    await expect(page.getByLabel('Connected account', { exact: true }).locator(`option[value="${facebookId}"]`)).toHaveCount(0);
    await page.getByLabel('Connected account', { exact: true }).selectOption(instagramId);
    for (const path of ['calendar', 'analytics', 'media-library']) {
        const endpoint = path === 'calendar' ? '/posts/calendar?' : path === 'analytics' ? '/analytics/workspace-report?' : '/uploads/gallery?';
        const request = page.waitForRequest(r => r.url().includes(endpoint) && new URL(r.url()).searchParams.get('accountId') === instagramId && new URL(r.url()).searchParams.get('platform') === 'instagram');
        await page.goto('/user/' + path);
        await request;
        await expect(page.getByLabel('Connected account', { exact: true })).toHaveValue(instagramId);
    }
});

test('account types control analytics columns and missing followers remain unavailable', async ({ page }) => {
    const personalId = '666666666666666666666666';
    const personal = { id: personalId, _id: personalId, name: 'Personal profile', accountName: 'Personal profile', platform: 'facebook', status: 'active', metadata: { connectionType: 'profile' }, personal: true, followers: 0, published: 0, scheduled: 0, drafts: 0, failed: 0, unreadMessages: 0, conversations: 0 };
    await page.route('**/social-accounts?**', route => route.fulfill({ json: { data: [...accounts.map(a => ({ ...a, _id: a.id, accountName: a.name })), personal] } }));
    await page.route('**/analytics/workspace-report?**', route => route.fulfill({ json: { data: { accounts: [...accounts, personal], generatedAt: now.toISOString(), timeline: [], recent: [], upcoming: [], activity: [], unreadNotifications: 0 } } }));
    await page.route('**/analytics/account-metrics?**', route => {
        const id = new URL(route.request().url()).searchParams.get('accountId');
        return route.fulfill({ json: { data: { followers: null, pageLikes: null, views: 42, likes: 0, comments: 2, shares: 1, engagements: 3, reach: 31, note: 'Some metrics unavailable', fetchedAt: now.toISOString(), supportedMetrics: id === personalId ? [] : id === facebookId ? ['followers', 'views', 'likes', 'engagements', 'pageLikes'] : ['followers', 'views', 'likes', 'comments', 'shares', 'engagements', 'reach'] } } });
    });
    await page.goto('/user/analytics');
    await page.getByLabel('Connected account', { exact: true }).selectOption(instagramId);
    const breakdown = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Engagement breakdown' }) });
    await expect(breakdown.getByRole('columnheader', { name: /Accounts reached/ })).toBeVisible();
    await expect(breakdown.getByRole('columnheader', { name: /Page likes/ })).toHaveCount(0);
    await expect(page.getByText('789', { exact: true })).toHaveCount(0);
    await page.getByLabel('Connected account', { exact: true }).selectOption(personalId);
    await expect(page.getByText(/This is a personal Facebook profile/)).toBeVisible();
    await expect(breakdown.getByRole('table')).toHaveCount(0);
});

test('removed accounts recover to all accounts and refresh the selector', async ({ page }) => {
    await page.goto('/user/calendar');
    await page.getByLabel('Connected account', { exact: true }).selectOption(instagramId);
    await page.route('**/social-accounts?**', route => route.fulfill({ json: { data: [{ ...accounts[0], _id: facebookId, accountName: accounts[0].name }] } }));
    await page.getByRole('button', { name: 'Refresh connected accounts' }).click();
    await expect(page.getByLabel('Connected account', { exact: true })).toHaveValue('');
    await expect(page.getByText(/previous account selection is no longer available/)).toBeVisible();
    await expect(page.getByLabel('Connected account', { exact: true }).locator(`option[value="${instagramId}"]`)).toHaveCount(0);
});

test('calendar preview uses only the selected account copy, media and target status', async ({ page }) => {
    await page.route('**/posts/scheduled-1', route => route.fulfill({ json: { data: {
        _id: 'scheduled-1', baseContent: 'Shared copy', status: 'partially_published', createdAt: date,
        mediaUrls: ['https://example.invalid/shared.jpg'], targets: [
            { accountId: facebookId, platform: 'facebook', status: 'pending', platformContent: 'Selected Page copy', mediaOverrides: ['https://example.invalid/page.jpg'] },
            { accountId: instagramId, platform: 'instagram', status: 'published', platformContent: 'Other account copy', externalPostUrl: 'https://example.invalid/other-post' },
        ],
    } } }));
    await page.goto('/user/calendar');
    await page.getByLabel('Connected account', { exact: true }).selectOption(facebookId);
    await page.getByRole('button', { name: /Launch day announcement/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Selected Page copy', { exact: true }).first()).toBeVisible();
    await expect(dialog.getByText('Other account copy', { exact: true })).toHaveCount(0);
    await expect(dialog.getByText('Shared copy', { exact: true })).toHaveCount(0);
    await expect(dialog.getByRole('link', { name: 'Attachment 1' })).toHaveAttribute('href', 'https://example.invalid/page.jpg');
    await expect(dialog.getByRole('link', { name: 'View published post' })).toHaveCount(0);
});

test.beforeEach(async ({ page }) => {
    await signIn(page);
    await page.addInitScript(({ workspaceId }) => {
        localStorage.setItem('active_workspace_id', workspaceId);
        localStorage.setItem('home-theme', 'light');
    }, { workspaceId });
    await page.route('**/api/**', async (route) => {
        const url = new URL(route.request().url());
        const path = url.pathname;
        const json = (data: unknown) => route.fulfill({ json: { success: true, data } });
        if (path.endsWith('/analytics/workspace-report')) {
            const id = url.searchParams.get('accountId');
            const selected = accounts.filter((a) => (!id || a.id === id) && (!url.searchParams.get('platform') || a.platform === url.searchParams.get('platform')));
            const count = selected.reduce((n, a) => n + a.published, 0);
            return json({ accounts, timeframe: url.searchParams.get('timeframe'), generatedAt: now.toISOString(), start: now.toISOString(), end: now.toISOString(),
                timeline: [{ date: '2026-12-01', published: count }, { date: '2026-12-02', published: 0 }], unreadNotifications: 2,
                recent: [{ _id: 'post-1', baseContent: id === instagramId ? 'Instagram studio launch' : 'Our next chapter starts here', status: 'published', publishedAt: now.toISOString(), targets: [{ platform: selected[0].platform }] }],
                upcoming: [], activity: [] });
        }
        if (path.endsWith('/analytics/account-metrics')) return json({ followers: url.searchParams.get('accountId') === facebookId ? 1234 : 789, pageLikes: 800, views: 930, likes: 45, comments: 12, shares: 8, engagements: 65, clicks: null, reach: null, fetchedAt: now.toISOString(), note: '' });
        if (path.endsWith('/analytics/best-times')) return json({ analyzedPosts: 2, neededPosts: 10, times: [] });
        if (path.endsWith('/analytics/audience')) return json({ countries: [], note: 'No location data yet.' });
        if (path.endsWith('/analytics/sentiment')) return json({ report: null });
        if (path.endsWith('/social-accounts')) return json(accounts.map((a) => ({ ...a, _id: a.id, accountName: a.name })));
        if (path.endsWith('/posts/calendar')) return json({ entries: [
            { _id: 'scheduled-1', calendarAt: date, preview: 'Launch day announcement', status: 'scheduled', platforms: ['facebook'], accountIds: [facebookId], userId: null, isMine: true },
            { _id: 'scheduled-2', calendarAt: date, preview: 'Behind the scenes', status: 'scheduled', platforms: ['instagram'], accountIds: [instagramId], userId: null, isMine: true },
        ].filter((p) => (!url.searchParams.get('accountId') || p.accountIds.includes(url.searchParams.get('accountId')!)) && (!url.searchParams.get('platform') || p.platforms.includes(url.searchParams.get('platform')!))), nextCursor: null });
        if (path.endsWith('/notifications/events')) return route.fulfill({ status: 503, body: '' });
        if (path.endsWith('/notifications/unread-count')) return json({ unreadCount: 0 });
        if (path.endsWith('/notifications')) return route.fulfill({ json: { data: [], meta: { total: 0 } } });
        if (path.endsWith('/users/me')) return json(testUser);
        return json([]);
    });
});

test('dashboard switches account content, analytics exports, layouts fit mobile', async ({ page }) => {
    const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/user/dashboard');
    await expect(page.getByRole('heading', { name: 'Workspace overview' })).toBeVisible();
    await expect(page.getByText('Our next chapter starts here')).toBeVisible();
    await page.getByLabel('Connected account', { exact: true }).selectOption(instagramId);
    await expect(page.getByText('Instagram studio launch')).toBeVisible();
    await expect(page.getByText('Our next chapter starts here')).toHaveCount(0);
    await page.screenshot({ path: '.tmp/workspace-browser/dashboard-desktop.png', fullPage: true });
    await page.goto('/user/analytics');
    await expect(page.getByRole('heading', { name: 'Engagement breakdown' })).toBeVisible();
    await page.getByLabel('Reporting period').selectOption('7d');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    expect((await download).suggestedFilename()).toContain('7d');
    await page.screenshot({ path: '.tmp/workspace-browser/analytics-desktop.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('main')).toHaveCSS('width', '390px');
    await page.screenshot({ path: '.tmp/workspace-browser/analytics-mobile.png', fullPage: true, animations: 'disabled' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Toggle Light and Dark Mode' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.screenshot({ path: '.tmp/workspace-browser/analytics-mobile-dark.png', fullPage: true, animations: 'disabled' });
    expect(errors).toEqual([]);
});

test('calendar displays daily counts and filters by connected account', async ({ page }) => {
    await page.goto('/user/calendar');
    await expect(page.getByRole('heading', { name: 'Content calendar' })).toBeVisible();
    await expect(page.getByRole('button', { name: '2 posts', exact: true })).toBeVisible();
    const scopedRequest = page.waitForRequest((r) => r.url().includes('/posts/calendar') && new URL(r.url()).searchParams.get('accountId') === facebookId);
    await page.getByLabel('Connected account', { exact: true }).selectOption(facebookId);
    await scopedRequest;
    await expect(page.getByText('Behind the scenes', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '1 post', exact: true }).click();
    const link = page.getByRole('link', { name: 'Create post for this day' });
    await expect(link).toHaveAttribute('href', /create-post\?date=\d{4}-\d{2}-15/);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.screenshot({ path: '.tmp/workspace-browser/calendar-desktop.png', fullPage: true });
});

test('reports hide previous account data on failure and recover without losing filters', async ({ page }) => {
    await page.goto('/user/dashboard');
    await expect(page.getByText('Our next chapter starts here')).toBeVisible();
    await page.route('**/analytics/workspace-report?**', async (route) => {
        if (new URL(route.request().url()).searchParams.get('accountId') === instagramId) {
            return route.fulfill({ status: 503, json: { message: 'Account report temporarily unavailable' } });
        }
        return route.fallback();
    });
    await page.getByLabel('Connected account', { exact: true }).selectOption(instagramId);
    await expect(page.getByRole('main').getByRole('alert')).toContainText('Account report temporarily unavailable');
    await expect(page.getByText('Our next chapter starts here')).toHaveCount(0);
    await expect(page.getByLabel('Connected account', { exact: true })).toHaveValue(instagramId);
    await page.unroute('**/analytics/workspace-report?**');
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByText('Instagram studio launch')).toBeVisible();
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
});

test('report refresh updates platform metrics for the selected account', async ({ page }) => {
    let metricRequests = 0;
    let reportRequests = 0;
    await page.route('**/analytics/workspace-report?**', async (route) => {
        reportRequests++;
        return route.fulfill({ json: { data: { accounts, timeframe: '30d', generatedAt: new Date(now.getTime() + reportRequests * 1000).toISOString(),
            start: now.toISOString(), end: now.toISOString(), timeline: [], recent: [], upcoming: [], activity: [], unreadNotifications: 0 } } });
    });
    await page.route('**/analytics/account-metrics?**', async (route) => {
        metricRequests++;
        return route.fulfill({ json: { data: { followers: 1500, pageLikes: null, views: metricRequests * 100,
            likes: 0, comments: 0, shares: 0, engagements: 0, clicks: null, reach: null,
            fetchedAt: new Date().toISOString(), note: '' } } });
    });
    await page.goto('/user/analytics');
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeEnabled();
    await page.getByLabel('Connected account', { exact: true }).selectOption(instagramId);
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeEnabled();
    const before = metricRequests;
    const nextMetric = page.waitForRequest((request) => request.url().includes('/analytics/account-metrics?') && new URL(request.url()).searchParams.get('accountId') === instagramId);
    // Focus refreshes the report without changing the manual revision counter.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await nextMetric;
    await expect.poll(() => metricRequests).toBeGreaterThan(before);
    await expect(page.getByLabel('Connected account', { exact: true })).toHaveValue(instagramId);
    await expect(page.getByRole('heading', { name: 'Engagement breakdown' })).toBeVisible();
});

test('media deletion requires confirmation, preserves failed deletions, and filters files', async ({ page }) => {
    let files = [{ _id: '444444444444444444444444', originalName: 'Launch guide.pdf', mimeType: 'application/pdf', resourceType: 'image', secureUrl: 'https://example.invalid/guide.pdf', url: 'https://example.invalid/guide.pdf', size: 1024, createdAt: now.toISOString() }];
    let deletes = 0;
    await page.route('**/api/**/uploads/**', async (route) => {
        const url = new URL(route.request().url());
        if (route.request().method() === 'DELETE') {
            deletes++;
            if (deletes === 1) return route.fulfill({ status: 503, json: { message: 'Storage unavailable. Try again.' } });
            files = []; return route.fulfill({ json: { data: { message: 'Deleted' } } });
        }
        if (url.pathname.endsWith('/summary')) return route.fulfill({ json: { data: { total: files.length, bytes: files.length * 1024, images: 0, videos: 0, documents: files.length } } });
        const filtered = files.filter((f) => f.originalName.toLowerCase().includes((url.searchParams.get('search') || '').toLowerCase()));
        return route.fulfill({ json: { data: filtered, meta: { total: filtered.length, page: 1, limit: 24, totalPages: 1 } } });
    });
    await page.goto('/user/media-library');
    await expect(page.getByRole('heading', { name: 'Launch guide.pdf' })).toBeVisible();
    await page.screenshot({ path: '.tmp/workspace-browser/media-desktop.png', fullPage: true });
    await page.getByRole('searchbox', { name: 'Search media' }).fill('missing-file');
    await expect(page.getByRole('heading', { name: 'No matching files' })).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search media' }).fill('');
    await expect(page.getByRole('heading', { name: 'Launch guide.pdf' })).toBeVisible();
    await page.getByRole('button', { name: 'Delete Launch guide.pdf' }).click();
    await page.getByRole('button', { name: 'Keep file' }).click();
    expect(deletes).toBe(0);
    await page.getByRole('button', { name: 'Delete Launch guide.pdf' }).click();
    await page.getByRole('button', { name: 'Delete permanently' }).click();
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Storage unavailable');
    await expect(page.getByRole('heading', { name: 'Launch guide.pdf' })).toBeVisible();
    await page.getByRole('button', { name: 'Delete permanently' }).click();
    await expect(page.getByRole('heading', { name: 'Your library starts here' })).toBeVisible();
    expect(deletes).toBe(2);
});

test('media account filter scopes gallery and totals while keeping shared uploads accessible', async ({ page }) => {
    const files = [
        { _id: '444444444444444444444444', originalName: 'Page attachment.pdf', mimeType: 'application/pdf', secureUrl: 'https://example.invalid/page.pdf', size: 1024, createdAt: now.toISOString() },
        { _id: '555555555555555555555555', originalName: 'Shared brief.pdf', mimeType: 'application/pdf', secureUrl: 'https://example.invalid/shared.pdf', size: 2048, createdAt: now.toISOString() },
    ];
    await page.route('**/api/**/uploads/**', async (route) => {
        const url = new URL(route.request().url());
        const accountId = url.searchParams.get('accountId');
        const selected = accountId === facebookId ? files.slice(0, 1) : accountId ? [] : files;
        if (url.pathname.endsWith('/summary')) return route.fulfill({ json: { data: { total: selected.length, bytes: selected.reduce((total, file) => total + file.size, 0), images: 0, videos: 0, documents: selected.length } } });
        return route.fulfill({ json: { data: selected, meta: { total: selected.length, page: 1, limit: 24, totalPages: 1 } } });
    });
    await page.goto('/user/media-library');
    await expect(page.getByRole('heading', { name: 'Shared brief.pdf' })).toBeVisible();
    const summaryRequest = page.waitForRequest((request) => request.url().includes('/uploads/summary?') && new URL(request.url()).searchParams.get('accountId') === facebookId);
    await page.getByLabel('Connected account', { exact: true }).selectOption(facebookId);
    await summaryRequest;
    await expect(page.getByRole('heading', { name: 'Page attachment.pdf' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Shared brief.pdf' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Upload media', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'View all workspace media' }).click();
    await expect(page.getByRole('heading', { name: 'Shared brief.pdf' })).toBeVisible();
});
