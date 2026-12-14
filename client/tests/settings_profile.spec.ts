import { test, expect } from '@playwright/test';
import { signupUser } from './helpers';

test.describe('Settings & Profile', () => {
  test.beforeEach(async ({ page, browserName }) => {
    // WebKit can exceed 30s during signup, theme transitions and a full reload.
    if (browserName === 'webkit') test.setTimeout(60000);
    await signupUser(page);
  });

  test('opens profile and switches settings categories', async ({ page, isMobile }) => {
    await expect(page.getByPlaceholder('Search or start new chat...')).toBeVisible();
    const profileButton = isMobile ? page.getByTitle('Open Profile & Status', { exact: true })
      : page.getByRole('navigation', { name: 'Activity Rail' }).getByRole('button', { name: 'My Profile' });
    await profileButton.click();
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

  test('inbox menu and interactive theme preview', async ({ page, isMobile, browserName }) => {
    // Optional full-page captures can take tens of seconds each on Windows WebKit.
    if (browserName === 'webkit' && process.env.PULSE_UI_SHOTS) test.slow();
    const capture = async (name: string) => {
      if (!process.env.PULSE_UI_SHOTS) return;
      await page.waitForTimeout(400);
      await page.screenshot({path: 'node_modules/glass-' + name + (isMobile ? '-phone' : '-web') + '.png', scale:'css', animations:'disabled'});
    };
    await page.setViewportSize(isMobile ? {width:390,height:844} : {width:1360,height:800});
    const options = page.getByTitle('More options', { exact: true });
    await options.click();
    const menu = page.getByRole('dialog', {name:'Inbox options'});
    await expect(menu).toBeVisible();
    expect(await menu.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await capture('menu');
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await options.click();
    await menu.getByText('Settings', { exact: true }).click();
    if (isMobile) await page.getByRole('button', {name:'Open preview'}).click();
    const panel = page.locator('.preview-panel:visible');
    await expect(panel).toBeVisible();
    await capture('preview');
    await panel.getByLabel('Preview message').fill('Bring some coffee too');
    await panel.getByTitle('Send preview').click();
    await expect(panel.getByText('Bring some coffee too')).toBeVisible();
    await panel.getByRole('button', { name:'Colors', exact:true }).click();
    await expect(panel.getByText('Backgrounds', {exact:true})).toBeVisible();
    await capture('colors');
    expect(await panel.locator('.preview-colors').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await panel.getByRole('button', {name:'Chat', exact:true}).click();
    if (!isMobile) {
      await panel.getByTitle('Dock preview on the left').click();
      await expect(panel.getByTitle('Dock preview on the left')).toHaveAttribute('aria-pressed', 'true');
    }
    await panel.getByTitle(isMobile ? 'Close preview' : 'Hide preview').click();
    await expect(panel).toBeHidden();
  });

  test('ambient pulse honors the switch, reloads and reduced motion', async ({page, isMobile}) => {
    const wave = page.locator('.inbox .pulse-band');
    const animation = () => wave.evaluate(el => getComputedStyle(el, '::before').animationName);
    await expect.poll(animation).toBe('pulse-cross');
    await page.getByTitle('More options',{exact:true}).click();
    await page.locator('[data-inbox-menu]').getByText('Settings',{exact:true}).click();
    const toggle = page.getByRole('switch', {name:'Ambient pulse'});
    await toggle.click();
    await expect.poll(animation).toBe('none');
    await page.reload();
    await expect.poll(animation).toBe('none');
    await page.getByTitle('More options',{exact:true}).click();
    await page.locator('[data-inbox-menu]').getByText('Settings',{exact:true}).click();
    await expect(toggle).toHaveAttribute('aria-checked','false');
    await toggle.click();
    await expect.poll(animation).toBe('pulse-cross');
    await page.emulateMedia({reducedMotion:'reduce'});
    await expect.poll(animation).toBe('none');
    if (!isMobile) await expect(page.locator('.preview-panel .pulse-band')).toBeVisible();
  });
});
