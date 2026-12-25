import { test, expect } from '@playwright/test';
import { signupUser } from './helpers';

test.use({ serviceWorkers: 'block' });

test('Android Back returns from password recovery and sign-in before exiting', async ({ page, isMobile }) => {
  test.skip(!isMobile);
  await page.goto('/welcome');
  const signIn = page.getByRole('link', { name: 'Sign In', exact: true });
  await expect(signIn).toBeVisible();
  await page.evaluate(() => { window.Capacitor.isNativePlatform = () => true; });
  const back = () => page.evaluate(async () => {
    const { backManager } = await import('/src/lib/backNavigation.js');
    const handler = backManager.stack.pop();
    handler?.onBack();
    return !!handler;
  });
  await signIn.click();
  await page.getByText('Forgot password?').click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByRole('heading', {name: 'Forgot Password?', exact: true})).toBeVisible();
  expect(await back()).toBe(true);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('link', {name: 'Forgot password?', exact: true})).toBeVisible();
  expect(await back()).toBe(true);
  await expect(signIn).toBeVisible();
});

test.describe('Mobile Navigation & Gestures', () => {
  // We explicitly run this test only on mobile projects
  test.skip(({ isMobile }) => !isMobile, 'This test is only relevant for mobile viewports');

  test.beforeEach(async ({ page }) => {
    await signupUser(page);
  });

  test('long press keeps the keyboard closed until Reply is chosen', async ({page}) => {
    await page.getByText('Saved Messages', { exact: true }).first().click();
    const input = page.getByRole('textbox', { name: 'Message', exact: true });
    await input.fill('Long press target');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    const bubble = page.getByTitle('Double-click to reply').filter({hasText:'Long press target'});
    await expect(bubble).toBeVisible();
    await input.fill('Unsent draft');
    await expect(input).toBeFocused();
    await bubble.dispatchEvent('touchstart', {touches:[{identifier:1,clientX:100,clientY:140}]});
    const reply = page.getByText('Reply', {exact:true});
    await expect(reply).toBeVisible();
    await expect(input).not.toBeFocused();
    // Android may fire its native context menu after the app's long-press timer.
    await bubble.dispatchEvent('contextmenu');
    await bubble.dispatchEvent('touchend');
    await expect(reply).toBeVisible();
    expect(await input.evaluate(el => el === document.activeElement)).toBe(false);
    await expect(input).toHaveValue('Unsent draft');
    await reply.click();
    await expect(reply).toBeHidden();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('Unsent draft');
  });

  test('long press tools fit small screens and cancel deletion safely', async ({page, browserName}) => {
    await page.getByText('Saved Messages', { exact: true }).first().click();
    const input = page.getByRole('textbox', { name: 'Message', exact: true });
    const text = 'Let’s meet at the station tomorrow morning';
    await input.fill(text);
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    const bubble = page.getByTitle('Double-click to reply').filter({hasText:text});
    await bubble.dispatchEvent('contextmenu');
    const actions = page.getByRole('dialog', {name:'Message actions'});
    await expect(actions).toBeVisible();
    const shot = async (name:string) => {
      if (process.env.PULSE_UI_SHOTS) await page.screenshot({path:'node_modules/'+name+'.png',scale:'css',animations:'disabled'});
    };
    const emoteAlts = await actions.locator('.message-emotes button img.emoji').evaluateAll(els =>
      els.map(el => el.getAttribute('alt'))
    );
    expect(emoteAlts).toEqual(['👍','❤️','😂','😮','😢','🙏']);
    // The dialog is portaled outside the non-selectable message bubble.
    const infoLabel = actions.getByText('Message info', {exact:true});
    await expect(infoLabel).toHaveCSS('user-select','none');
    if (browserName === 'chromium') {
      const session = await page.context().newCDPSession(page);
      const {x,y} = await infoLabel.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return {x:rect.left + 10, y:rect.top + rect.height/2};
      });
      try {
        await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
        // Hold beyond Android's normal long-press threshold.
        await page.waitForTimeout(850);
        expect(await page.evaluate(()=>window.getSelection()?.toString())).toBe('');
        await session.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
      } finally {
        await session.detach();
      }
    }
    await expect(actions.locator('.message-summary p')).toHaveCSS('user-select','none');
    await page.setViewportSize({width:354,height:792});
    const row = actions.locator('.message-emotes');
    expect(await row.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
    await page.setViewportSize({width:390,height:800});
    await shot('actions390');
    await actions.getByRole('button',{name:'More reactions'}).click();
    const picker = page.getByRole('dialog',{name:'React to message'});
    const search = picker.getByPlaceholder('Search all emojis...');
    await expect(search).toBeVisible();
    await expect(search).not.toBeFocused();
    await picker.getByRole('button',{name:'Close',exact:true}).click();
    await page.setViewportSize({width:320,height:520});
    await bubble.dispatchEvent('contextmenu');
    await expect(actions).toBeVisible();
    expect(await actions.locator('.message-emotes').evaluate(el=>el.clientHeight)).toBeGreaterThanOrEqual(48);
    expect(await row.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
    await shot('actions320');
    expect(await actions.locator('.message-sheet-body').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await actions.getByRole('button',{name:'Delete message',exact:true}).click();
    const confirm = page.getByRole('dialog',{name:'Delete message?'});
    await expect(confirm).toBeVisible();
    await shot('delete320');
    await confirm.getByRole('button',{name:'Cancel'}).click();
    await expect(bubble).toBeVisible();
    await expect(input).not.toBeFocused();
    await page.setViewportSize({width:390,height:800});
    await page.getByRole('button',{name:'Attach file or media'}).click();
    await expect(page.getByRole('button',{name:'Close attachments'})).toBeVisible();
    await shot('attachments390');
    await page.getByRole('button',{name:'Close attachments'}).click();
    await page.evaluate(()=>document.documentElement.dataset.uiTheme='daylight');
    await bubble.dispatchEvent('contextmenu');
    await expect(actions).toBeVisible();
    await shot('dayactions');
    await actions.getByRole('button',{name:'Forward',exact:true}).click();
    await expect(page.locator('[data-panel=Forward]')).toBeVisible();
    await shot('forward390');
  });

  test('closing attachments manually leaves no extra browser Back steps', async ({ page }) => {
    await page.getByText('Saved Messages', { exact: true }).first().click();
    const attach = page.getByRole('button', {name:'Attach file or media'});
    await expect(attach).toBeVisible();
    const depth = await page.evaluate(() => history.length);
    for (let i = 0; i < 2; i++) {
      await attach.click();
      const close = page.getByRole('button', {name:'Close attachments'});
      await close.click();
      await expect(close).toBeHidden();
    }
    await expect.poll(() => page.evaluate(() => history.length), {timeout: 2000}).toBe(depth);
    await page.evaluate(() => history.back());
    await expect(attach).toBeHidden();
    await expect(page.getByRole('navigation', {name:'Primary'})).toBeVisible();
  });

  test('a single notification selects the conversation once', async ({ page }) => {
    const count = await page.evaluate(async () => {
      const { useChatStore } = await import('/src/store/useChatStore.js');
      const { useAuthStore } = await import('/src/store/useAuthStore.js');
      const { handlePushAction } = await import('/src/lib/push.js');
      let changes = 0;
      const unsubscribe = useChatStore.subscribe((next, prev) => {
        if (next.selectedChat !== prev.selectedChat) changes++;
      });
      handlePushAction({ chatId: useAuthStore.getState().authUser._id, chatType: 'user' });
      unsubscribe();
      return changes;
    });
    expect(count).toBe(1);
    await expect(page.getByText('Keep notes, links and files here for later.')).toBeVisible();
  });

  test('logout clears call history and ignores delayed results', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { useCallStore } = await import('/src/store/useCallStore.js');
      const { useAuthStore } = await import('/src/store/useAuthStore.js');
      const { axiosInstance } = await import('/src/lib/axios.js');
      useCallStore.setState({ callHistory: [{ _id: 'previous' }] });
      let requests = 0;
      let release;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const original = axiosInstance.get;
      axiosInstance.get = async (url, ...args) => {
        if (!url.startsWith('/calls')) return original(url, ...args);
        requests++;
        await gate;
        return { data: [{ _id: 'delayed' }] };
      };
      const pending = useCallStore.getState().getCallHistory();
      await useAuthStore.getState().logout();
      const before = useCallStore.getState().callHistory.length;
      release();
      await pending;
      await useCallStore.getState().getCallHistory();
      return { before, after: useCallStore.getState().callHistory.length, requests };
    });
    expect(result).toEqual({ before: 0, after: 0, requests: 1 });
  });

  test('switches primary tabs and returns from Saved Messages', async ({ page }) => {
    const nav = page.getByRole('navigation', { name: 'Primary' });
    for (const name of ['Groups', 'Calls', 'Updates', 'Chats']) {
      const tab = nav.getByRole('button', { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-current', 'page');
      await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    }

    const search = page.getByPlaceholder('Search or start new chat...');
    const saved = page.getByText('Saved Messages', { exact: true }).first();
    await search.fill('unmatched name');
    await expect(saved).toBeHidden();
    await search.clear();
    await saved.click();
    await expect(page.getByText('Keep notes, links and files here for later.')).toBeVisible();
    await page.getByRole('button', { name: 'Back to conversations' }).click();
    await expect(search).toBeVisible();
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  });

  test('opens both group actions on a small screen', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Groups' }).click();
    await page.getByRole('button', { name: 'New group', exact: true }).click();
    const group = page.getByRole('dialog', { name: 'Create Group' });
    await group.getByLabel('Group name').fill('Weekend plans');
    await expect(group.getByRole('button', { name: 'Create Group' })).toBeEnabled();
    await group.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Join with code' }).click();
    await expect(page.getByLabel('Invite code')).toBeVisible();
  });

  test('filters recent calls and shows both redial actions in history', async ({ page }) => {
    await page.route('**/api/calls?*', route => route.fulfill({ json: [
      { _id: 'a', callerId: { _id: 'one', username: 'Maya' }, status: 'missed', callType: 'video', startedAt: Date.now() },
      { _id: 'b', callerId: { _id: 'two', username: 'Sam' }, status: 'completed', callType: 'audio', startedAt: Date.now() }
    ] }));
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Calls' }).click();
    const sam = page.getByRole('button', { name: 'Voice call with Sam' });
    await expect(sam).toBeVisible();
    await page.getByRole('button', { name: 'Missed', exact: true }).click();
    await expect(sam).toBeHidden();
    await page.getByText('View all', { exact: true }).click();
    const history = page.getByRole('dialog', { name: 'Calls' });
    await history.getByLabel('Search call history').fill('Maya');
    await expect(history.getByRole('button', { name: 'Video call with Maya' })).toBeVisible();
    await expect(history.getByRole('button', { name: 'Voice call with Maya' })).toBeVisible();
    await expect(history.getByText('Sam', { exact: true })).toBeHidden();
  });
});
