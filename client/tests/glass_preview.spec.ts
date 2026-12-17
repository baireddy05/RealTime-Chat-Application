import {test,expect} from '@playwright/test';

test.use({serviceWorkers:'block'});

test("account screens and offline fallback keep the glass finish at narrow and wide widths", async ({ page, isMobile }) => {
  test.setTimeout(90000);
  await page.addInitScript(() => localStorage.setItem("pulse_custom_server_url", location.origin));
  await page.route("**/api/**", route => route.fulfill({ status: 401, json: {} }));
  for (const route of ["login", "signup", "forgot-password", "offline.html"]) {
    await page.goto("/" + route);
    const surface = page.locator(route === "offline.html" ? ".card" : ".account-panel");
    await expect(surface).toHaveCSS("background-image", /radial-gradient/);
    for (const width of isMobile ? [320, 768] : [1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await expect.poll(() => surface.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      if (process.env.PULSE_UI_SHOTS && route === "login") {
        await page.screenshot({ path: "node_modules/pulse-login-" + width + ".png", scale: "css", animations: "disabled" });
      }
    }
  }
});

test('glass previews with sample contacts', async ({page,isMobile,browserName})=>{
 test.skip(!process.env.PULSE_UI_SHOTS);
 test.setTimeout(110000);
 const variant=isMobile?(browserName==='webkit'?'phone-webkit':'phone'):'web';
 await page.setViewportSize(isMobile?{width:390,height:844}:{width:1376,height:850});
 const capture=async(name:string)=>{
   await page.waitForTimeout(570);
   await page.screenshot({path:'node_modules/pulse-'+name+'-'+variant+'.png',scale:'css',animations:'disabled'});
 };
 const contacts=['Ava Roy','Rohan Mehta','Isha Rao','Zara Khan','Nikhil Das','Kabir Singh','Mira Shah','Sam Wilson'];
 const latest=['Coffee after? My treat.','Just got the tickets!','Sending the playlist now','See you on Saturday','Did you get the prints?','That sounds perfect','Can we meet at four?','I’ll send it tonight.'];
 const people=contacts.map((username,i)=>({_id:(501+i).toString().padStart(24,'a'),username,unreadCount:i===1?2:i===4?1:0,lastMessage:{text:latest[i],createdAt:new Date(Date.now()-60000*(3+9*i)).toISOString(),senderId:(501+i).toString().padStart(24,'a')}}));
 const me = '000000000000000000000001';
 let signedIn = false;
 await page.addInitScript(() => localStorage.setItem('pulse_custom_server_url', location.origin));
 await page.route('**/api/**',route=>route.fulfill({json:[]}));
 await page.route('**/api/auth/check',route=>signedIn
   ? route.fulfill({json:{_id:me,username:'Maya Joshi'}})
   : route.fulfill({status:401,json:{}}));
 await page.route('**/api/friends',route=>route.fulfill({json:people}));
 await page.goto('/welcome');
 await page.locator('h1').first().waitFor();
 await capture('welcome');
 signedIn = true;
 await page.goto('/');
 await expect(page.getByText(contacts[0],{exact:true}).first()).toBeVisible();
 await page.evaluate(async()=>{
   const {useAuthStore}=await import('/src/store/useAuthStore.js');
   useAuthStore.setState({onlineUsers:['aaaaaaaaaaaaaaaaaaaaa501','aaaaaaaaaaaaaaaaaaaaa503']});
 });
 await capture('inbox');
 if (isMobile) {
   const chats = page.locator('[data-inbox-pages] > div').first();
   await chats.evaluate(el=>{el.scrollTop = el.scrollHeight;});
   const last = chats.locator('.inbox-row').last();
   await expect(last).toBeInViewport();
   const bar = await page.locator('.inbox-nav').boundingBox();
   expect(await last.evaluate(el=>el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(bar!.y);
   await chats.evaluate(el=>{el.scrollTop = 0;});
 }
 await page.getByTitle('More options',{exact:true}).click();
 await capture('options');
 await page.getByLabel('Close options').click();
 const lines=['Are you free tomorrow morning?', 'Yes! What’s the plan?', 'The lake trail is open again. I was thinking we could catch the sunrise.', 'Meet at the old bridge at six?', 'Perfect. Bring your camera!', 'Already packed it.', 'Coffee after? My treat.'];
 const history = [
   'Did you see the weather for this weekend?', 'Clear skies, finally!', 'I walked by the lake today.',
   'How was the trail?', 'Still a bit muddy by the bridge.', 'Good to know. I’ll wear boots.',
   'The trees look amazing right now.', 'You should bring the film camera.', 'I have a roll left from our last hike.',
   'The coffee shop opens early on Sundays.', 'Let’s stop there if we have time.', 'Can you send me the trail map?',
   'Just sent it.', 'Found it. Thanks!', 'There’s parking by the main entrance.',
   'I’ll check the bus times too.', 'The first one leaves at five thirty.', 'That should work.',
   'Can you bring a spare battery?', 'I have two in my bag.', 'Great, thanks!',
 ];
 const transcript = [...history, ...lines];
 const messages=transcript.map((text,i)=>({_id:(781+i).toString().padStart(24,'f'),text,senderId:i%2?people[0]._id:me,receiverId:i%2?me:people[0]._id,createdAt:new Date(Date.now()-60000*(2*(transcript.length-i))).toISOString(),readBy:[people[0]._id,me]}));
 await page.route('**/api/chat/'+people[0]._id+'?type=user',route=>route.fulfill({json:messages}));
 await page.getByText(contacts[0],{exact:true}).first().click();
 await expect(page.getByText(lines[2],{exact:true})).toBeVisible();
 if (!isMobile) await page.mouse.move(0,0);
 await capture('chat');
 const composer = page.locator('.composer-shell');
 const scrollArea = page.locator('[data-thread-scroll]');
 const lastBubble = page.locator('[data-bubble]').last();
 const composerTop = (await composer.boundingBox())!.y;
 const lastBubbleBottom = () => lastBubble.evaluate(el => el.getBoundingClientRect().bottom);
 expect(await lastBubbleBottom()).toBeLessThan(composerTop);
 const transcriptBounds = (await scrollArea.boundingBox())!;
 const headerBounds = (await page.locator('.thread-head').boundingBox())!;
 expect(transcriptBounds.y).toBeLessThan(headerBounds.y + headerBounds.height);
 expect(transcriptBounds.y + transcriptBounds.height).toBeGreaterThan(composerTop);
 await scrollArea.evaluate(el=>{el.scrollTop -= 48;});
 await expect.poll(lastBubbleBottom).toBeGreaterThan(composerTop);
 await capture('chat-scroll');
 await scrollArea.evaluate(el=>{el.scrollTop = el.scrollHeight;});
 if (isMobile) {
   for (const width of [320,354,390]) {
     await page.setViewportSize({width,height:844});
     const attach = await page.locator('#attach-button').boundingBox();
     const composer = await page.locator('.composer-shell').boundingBox();
     expect(attach!.x).toBeGreaterThanOrEqual(0);
     expect(attach!.x + attach!.width).toBeLessThan(composer!.x);
     expect(await page.locator('.thread-person h2').evaluate(el=>el.clientWidth)).toBeGreaterThan(48);
     await page.locator('#attach-button').click({trial:true});
   }
 }
 const themes=await page.evaluate(async()=>{
   const {UI_THEMES}=await import('/src/lib/uiThemes.js');
   return UI_THEMES.map(t=>t.id);
 });
 for (const id of themes) {
   await page.evaluate(async id=>{
     const {useThemeStore}=await import('/src/store/useThemeStore.js');
     useThemeStore.getState().setUiTheme(id);
   },id);
   await expect(page.locator('html')).toHaveAttribute('data-ui-theme',id);
   const bubble = page.locator('[data-bubble=out]').first();
   await expect(bubble).toBeVisible();
   const paint = await bubble.evaluate(el=>getComputedStyle(el,'::before').backgroundImage);
   expect(paint).toContain('linear-gradient');
   expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
   if(id !== 'midnight') await capture(id==='daylight'?'day':id);
 }
 await page.evaluate(async()=>{
   const {useThemeStore}=await import('/src/store/useThemeStore.js');
   useThemeStore.getState().setUiTheme('midnight');
   useThemeStore.getState().setCustomVars({'--accent-primary-rgb':'255 198 81','--accent-secondary-rgb':'255 119 78','--bubble-outgoing-gradient':'linear-gradient(118deg,#ffdd80,#ffaa66)'});
 });
 const outgoing = page.locator('[data-bubble=out]').first();
 await expect.poll(() => outgoing.evaluate(el=>getComputedStyle(el,'::before').backgroundImage)).toMatch(/255, 221, 128/);
 await expect(outgoing).toHaveCSS('opacity','1');
 await expect.poll(() => outgoing.evaluate(el=>getComputedStyle(el,'::before').opacity)).toBe('0.9');
 await capture('custom');
});
