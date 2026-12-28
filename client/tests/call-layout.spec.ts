import { test, expect } from '@playwright/test';
import { signupUser } from './helpers';

test('phone call layouts keep controls in reach and secondary actions dismissible', async ({page, isMobile}) => {
  test.skip(!isMobile);
  test.setTimeout(100000);
  await signupUser(page);
  await expect(page.getByPlaceholder('Search or start new chat...')).toBeVisible();
  await page.evaluate(async () => {
    const {useCallStore} = await import('/src/store/useCallStore.js');
    useCallStore.setState({callState:'incoming',callType:'video',peerUser:{name:'Aarav Mehta'}});
  });
  const incoming = page.getByTestId('incoming-call-modal');
  const direct = page.getByTestId('call-modal');
  const group = page.getByTestId('group-call-modal');
  const layouts = [[390,844],[320,568],[740,360],[820,1024],[1024,768]];
  async function inspect(mode: string, controls: string) {
    for (const [width,height] of layouts) {
      await page.setViewportSize({width, height});
      await page.evaluate(w => document.documentElement.setAttribute('data-ui-theme', w===320 ? 'daylight':'midnight'),width);
      await page.locator(controls).first().evaluate(async button => {
        const animations = button.parentElement!.getAnimations({ subtree: true });
        await Promise.allSettled(animations.filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished));
      });
      const boxes = await page.locator(controls).evaluateAll(buttons => buttons.map(el => {
        const {width,height,left,top,right,bottom} = el.getBoundingClientRect();
        return {width,height,left,top,right,bottom};
      }));
      expect(boxes.length).toBeGreaterThan(2);
      for(const [i,b] of boxes.entries()) {
        expect(b.width).toBeGreaterThanOrEqual(48);
        expect(b.height).toBeGreaterThanOrEqual(48);
        expect(b.left).toBeGreaterThanOrEqual(0);
        expect(b.right).toBeLessThanOrEqual(width);
        expect(b.top).toBeGreaterThanOrEqual(0);
        expect(b.bottom).toBeLessThanOrEqual(height);
        if(i) expect(b.left - boxes[i-1].right).toBeGreaterThanOrEqual(7.9);
      }
      if (mode === 'group') {
        const grid = page.locator('.pc-grid');
        expect(await grid.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      }
      if(process.env.PULSE_UI_SHOTS) await page.screenshot({path:'node_modules/' + mode + width + '.png',scale:'css'});
    }
    await page.setViewportSize({width:390,height:844});
  }
  await expect(incoming).toBeVisible();
  await inspect('incoming','.pc-answer-actions button');
  await page.getByRole('button',{name:'Reply with message'}).click();
  await expect(page.getByRole('heading',{name:'Decline with a message'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('call-sheet')).toBeHidden();
  await expect(incoming).toBeVisible();
  await page.evaluate(async () => {
    const {useCallStore} = await import('/src/store/useCallStore.js');
    useCallStore.setState({callState:'connected',callType:'audio',callDuration:127,isVideoOff:true,remoteStream:null});
  });
  await expect(direct).toBeVisible();
  await inspect('voice','.pc-dock button');
  await page.getByTitle('More call options').click();
  await expect(page.getByTestId('call-sheet')).toBeVisible();
  await page.getByRole('button',{name:'Close', exact:true}).click();
  await page.evaluate(async () => {
    const {useCallStore} = await import('/src/store/useCallStore.js');
    function camera(colors: string[]) {
      const canvas = document.createElement('canvas');
      // WebKit on Windows has no captureStream. Supply only the active video
      // track required by this layout test. The media tests use real streams.
      if (!canvas.captureStream) {
        // This engine also rejects non-native streams in the media setter.
        Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { writable: true, configurable: true });
        const track = { readyState: "live", stop() {} };
        return { getVideoTracks: () => [track], getTracks: () => [track] };
      }
      canvas.width=320;
      canvas.height=480;
      const ctx=canvas.getContext('2d')!;
      const gradient=ctx.createLinearGradient(0,0,320,480);
      colors.forEach((c,i)=>gradient.addColorStop(i,c));
      const stream=canvas.captureStream(10);
      ctx.fillStyle=gradient;
      ctx.fillRect(0,0,320,480);
      return stream;
    }
    useCallStore.setState({callType:'video',hasMultipleCameras:true,isVideoOff:false,isPeerVideoOff:false,
      remoteStream:camera(['#83abce','#414255']), localStream:camera(['#f0d2a7','#ba6a67'])});
  });
  await expect(page.getByTitle('Flip Camera')).toBeVisible();
  const preview = page.getByTitle('Swap Video');
  await preview.click();
  await expect(preview).toHaveAccessibleName('Swap video with Aarav Mehta');
  await page.getByRole('button',{name:'Hide call controls'}).click();
  await expect(page.getByTestId('call-end-btn')).toBeHidden();
  await page.getByRole('button',{name:'Show call controls'}).click();
  await expect(page.getByTestId('call-end-btn')).toBeVisible();
  await page.getByRole('button',{name:'Hide call controls'}).click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('call-end-btn')).toBeVisible();
  await page.getByTitle('More call options').click();
  await page.getByText('Move preview').click();
  await expect(preview).toHaveAttribute('data-corner','bl');
  await inspect('video','.pc-dock button');
  await expect(page.locator('.pc-main-video video')).toHaveAttribute('data-fit','true');
  await page.getByTitle('More call options').click();
  await page.getByText('Fill screen').click();
  await expect(page.locator('.pc-main-video video')).toHaveAttribute('data-fit','false');
  await page.getByTitle('More call options').click();
  await page.getByText('Fit video to screen').click();
  await expect(page.locator('.pc-main-video video')).toHaveAttribute('data-fit','true');
  await page.evaluate(async () => {
    const {useCallStore} = await import('/src/store/useCallStore.js');
    const {localStream,remoteStream}=useCallStore.getState();
    for(const stream of [localStream,remoteStream]) stream.getTracks().forEach(t=>t.stop());
  });
  await page.evaluate(async () => {
    const {useCallStore} = await import('/src/store/useCallStore.js');
    useCallStore.setState({callState:'idle'});
    const {useGroupCallStore} = await import('/src/store/useGroupCallStore.js');
    const names=['Maya Singh','Nikhil Rao','Amara Ali'];
    useGroupCallStore.setState({roomName:'Design team',groupCallState:'connected',isVideoOff:true,callDuration:341,
      participants:Object.fromEntries(names.map((username,i)=>[i,{username,isMuted:i===1,isVideoOff:true}])),
      remoteStreams:Object.fromEntries(names.map((_,i)=>[i,null]))});
  });
  await expect(group).toBeVisible();
  await inspect('group','.pc-dock button');
  await page.getByRole('button',{name:'Pin Maya Singh'}).click();
  await page.getByRole('button',{name:'Unpin Maya Singh'}).click();
  await page.getByTitle('Minimize Group Call').click();
  await page.getByTitle('Expand Group Call').click();
  await expect(group).toBeVisible();
});
