import { test, expect } from '@playwright/test';
import { signupUser } from './helpers';

test.describe('Media, Files & Rich Content', () => {
  test.beforeEach(async ({ page }) => {
    await signupUser(page);
  });

  test('opens photo and document options in Saved Messages', async ({ page }) => {
    await page.getByText('Saved Messages', {exact:true}).first().click();
    await page.getByRole('button', {name:'Attach file or media'}).click();
    const menu = page.locator('#attach-menu-popover');
    await expect(menu.getByRole('button', {name:'Photos', exact:true})).toBeVisible();
    await expect(menu.getByRole('button', {name:'Document', exact:true})).toBeVisible();
  });
});
