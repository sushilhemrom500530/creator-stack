import { defineConfig } from '@playwright/test';

export default defineConfig({
    testDir: './tests', testMatch: ['workspace-pages.spec.ts', 'inbox.spec.ts', 'account.spec.ts', 'fullstack.spec.ts', 'security.spec.ts', 'public-pages.spec.ts'], timeout: 120000,
    workers: 1, reporter: 'list', outputDir: '.tmp/workspace-browser',
    expect: { timeout: 30000 },
    use: { actionTimeout: 15000, baseURL: process.env.WORKSPACE_TEST_UI_URL || 'http://localhost:3000', channel: 'chrome', headless: true, viewport: { width: 1440, height: 1000 }, screenshot: 'only-on-failure' },
});
