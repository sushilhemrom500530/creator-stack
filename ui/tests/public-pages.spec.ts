import { expect, test, type Page } from '@playwright/test';

const pages = ['/', '/about-us', '/blogs', '/blogs/view/featured', '/pricing', '/privacy-policy', '/resources', '/resources/view/1525', '/solutions', '/terms', '/auth/login', '/auth/register'];

async function open(page: Page, path: string) {
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
    await page.route('**/api/v1/**', (route) => route.fulfill({ json: { data: [] } }));
    await page.goto(path);
    await page.waitForLoadState('load');
}

for (const path of pages) {
    test(`every link and button on ${path} leads somewhere`, async ({ page, request }) => {
        await open(page, path);
        const links = await page.locator('a').evaluateAll((all) => all.map((a) => a.getAttribute('href') || ''));
        expect(links.filter((href) => !href || href === '#')).toEqual([]);
        for (const href of new Set(links.filter((l) => l.startsWith('/')).map((l) => l.split('#')[0]))) {
            expect((await request.get(href)).status(), href).toBeLessThan(400);
        }
        // React keeps an element's handlers under a "__reactProps" key.
        const idle = () => page.locator('button').evaluateAll((all) => all.filter((b) => {
            const key = Object.keys(b).find((k) => k.startsWith('__reactProps'));
            return !b.closest('a, form') && !(key && (b as unknown as Record<string, { onClick?: unknown }>)[key].onClick);
        }).map((b) => b.textContent?.trim() || b.getAttribute('aria-label')));
        await expect.poll(idle).toEqual([]);
    });
}

test('links to a part of a page point to a part that exists', async ({ page }) => {
    for (const [path, id] of [['/', 'how-it-works'], ['/resources', 'case-studies'], ['/privacy-policy', 'security-encryption']]) {
        await open(page, path);
        await expect(page.locator(`#${id}`)).toHaveCount(1);
    }
});

for (const path of ['/resources', '/blogs/view/featured']) {
    test(`the newsletter form on ${path} sends the address and shows problems`, async ({ page }) => {
        await open(page, path);
        const sent: unknown[] = [];
        let fail = true;
        await page.route('**/api/v1/newsletter/subscribe', (route) => {
            sent.push(route.request().postDataJSON());
            return fail ? route.fulfill({ status: 500, json: {} }) : route.fulfill({ json: { data: { message: 'Thank you for subscribing.' } } });
        });
        const email = page.getByRole('textbox', { name: 'Email address' });
        await email.fill('reader@example.test');
        await page.getByRole('button', { name: 'Subscribe' }).click();
        await expect(page.getByText('Something went wrong on our side. Please try again.')).toBeVisible();
        await expect(email).toHaveValue('reader@example.test');
        fail = false;
        await page.getByRole('button', { name: 'Subscribe' }).click();
        await expect(page.getByText('Thank you for subscribing.')).toBeVisible();
        await expect(email).toHaveValue('');
        expect(sent).toEqual([{ email: 'reader@example.test' }, { email: 'reader@example.test' }]);
    });
}
