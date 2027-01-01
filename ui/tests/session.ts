import type { Page } from '@playwright/test';

export const testUser = { _id: 'dddddddddddddddddddddddd', name: 'Workspace tester', email: 'tester@example.invalid', roles: ['user'], status: 'active', createdAt: '2026-01-01T00:00:00Z' };

/** Signs the browser in the way the login page does. API calls still need mocking. */
export async function signIn(page: Page, user = testUser) {
    const baseURL = process.env.WORKSPACE_TEST_UI_URL || 'http://localhost:3000';
    await page.context().addCookies([{ name: 'cs_role', value: user.roles.includes('admin') ? 'admin' : 'user', url: baseURL }]);
    await page.addInitScript((stored) => {
        if (sessionStorage.getItem('signed-in')) return; // Do not undo a sign-out made by the test.
        sessionStorage.setItem('signed-in', '1');
        localStorage.setItem('token', 'browser-test-token');
        localStorage.setItem('user', JSON.stringify(stored));
    }, { id: user._id, name: user.name, email: user.email, roles: user.roles });
}
