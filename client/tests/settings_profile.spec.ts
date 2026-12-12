import { test, expect } from '@playwright/test';
import { signupUser } from './helpers';

test.describe('Settings & Profile', () => {
  test.beforeEach(async ({ page }) => {
    await signupUser(page);
  });

  test('opens profile and switches settings categories', async ({ page, isMobile }) => {
    await expect(page.getByPlaceholder('Search or start new chat...')).toBeVisible();
    await page.getByTitle(isMobile ? 'Open Profile & Status' : 'My Profile', { exact: true }).click();
    const profile = page.getByRole('dialog', { name: 'Profile' });
    await expect(profile.getByLabel('Display name')).toHaveValue(/^testuser_/);
    await profile.getByRole('button', { name: 'Cancel' }).click();

    await page.getByTitle('More options', { exact: true }).click();
    await page.locator('[data-inbox-menu]').getByText('Settings', { exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('button', { name: /Arctic Daylight/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-ui-theme', 'daylight');
    await settings.getByRole('button', { name: 'Privacy' }).click();
    await expect(settings.getByRole('switch', { name: 'Read receipts' })).toBeVisible();
    await expect(settings.getByLabel('Confirm PIN')).toBeVisible();
    await settings.getByRole('button', { name: 'Done' }).click();
    await expect(settings).toBeHidden();
  });
});
