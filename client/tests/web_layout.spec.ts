import {test,expect} from '@playwright/test';
import {signupUser} from './helpers';
test('desktop rail, theme switching and compact tablet conversation',async({page,isMobile})=>{
 test.skip(isMobile);
 test.setTimeout(90000);
 const shot=async(name:string)=>{if (!process.env.PULSE_UI_SHOTS) return; await page.waitForTimeout(450); await page.screenshot({path:'node_modules/web-'+name+'.png',animations:'disabled',scale:'css'})};
 await page.setViewportSize({width:1280,height:800});
 await page.goto('/welcome');await page.locator('h1').first().waitFor();await shot("welcome");
 await page.goto('/login');await page.locator('input[type=text]').waitFor();await shot('login');
 await signupUser(page);await page.getByText('Saved Messages',{exact:true}).first().waitFor();
 const rail=page.getByRole('navigation',{name:'Activity Rail'});
 await expect(rail).toBeVisible();
 await shot('home');
 const separator = page.getByRole('separator', {name:'Conversation list width'});
 await separator.press('ArrowRight');
 await expect(separator).toHaveAttribute('aria-valuenow','380');
 await separator.press('Enter');
 await expect(separator).toHaveAttribute('aria-valuenow','360');
 await page.keyboard.press('Control+k');
 await expect(page.getByPlaceholder('Search or start new chat...')).toBeFocused();
 await page.keyboard.press('Escape');
 for (const [tab,title] of [['updates','Updates'],['groups','Groups'],['calls','Calls'],['chats','Chats']]){
   const control=rail.locator('[data-rail-tab="'+tab+'"]');
   await control.click();
   await expect(control).toHaveAttribute('aria-current','page');
   await expect(page.locator('.inbox-head h1')).toHaveText(title);
   await shot(tab);
 }
 await page.getByText('Saved Messages',{exact:true}).first().click();
 const box=page.getByRole('textbox',{name:'Message',exact:true});
 for(const msg of ['Weekend ideas','Try the new bakery on Lake Road and take a walk by the park.']){await box.fill(msg);await page.getByRole('button',{name:'Send message',exact:true}).click()}
 await shot('chat');
 await rail.getByRole('button',{name:'Settings',exact:true}).click();
 const settings=page.getByRole('dialog',{name:'Settings'});
 await settings.waitFor(); await shot('settings');
 await settings.getByRole('button',{name:/Arctic Daylight/}).click();
 await settings.getByRole('button',{name:'Done'}).click();
 await shot('light');
 for(const width of [1024,820,768]){
   await page.setViewportSize({width,height:720});
   await expect.poll(()=>box.evaluate(el=>el.clientWidth)).toBeGreaterThan(100);
   const last=page.getByTitle('Double-click to reply').last();
   await expect(last).toBeVisible();
   await expect.poll(()=>last.evaluate(el=>el.clientWidth)).toBeGreaterThan(140);
   expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
   if(width===820) await shot('tablet');
 }
 await page.getByTitle('Double-click to reply').last().click({button:'right'});await expect(page.getByRole('dialog',{name:'Message actions'})).toBeVisible(); await shot('actions');
});
