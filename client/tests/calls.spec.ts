import { expect, test, type Page } from '@playwright/test';
import { signupUser } from './helpers';

test.skip(({ browserName }) => browserName !== 'chromium', 'Uses Chromium virtual media devices');
test.setTimeout(90000);
test.use({ launchOptions: { args: [
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  '--autoplay-policy=no-user-gesture-required', '--disable-gpu', '--disable-accelerated-video-encode', '--disable-accelerated-video-decode',
] } });

async function prepare(page: Page) {
  await page.addInitScript(() => {
    // A synthetic camera avoids sharing one capture device between both callers.
    const media = navigator.mediaDevices;
    if (media) {
      const getMedia = media.getUserMedia.bind(media);
      media.getUserMedia = async constraints => {
        if (!constraints?.video) return getMedia(constraints);
        const stream = constraints.audio ? await getMedia({ audio: constraints.audio }) : new MediaStream();
        // Write frames directly so background-tab canvas capture throttling cannot stall either peer.
        const canvas = new OffscreenCanvas(160, 120);
        const ctx = canvas.getContext('2d')!;
        const track = new MediaStreamTrackGenerator({ kind: 'video' });
        const writer = track.writable.getWriter();
        const timer = setInterval(async () => {
          if (track.readyState === 'ended') return clearInterval(timer);
          if (!writer.desiredSize) return;
          ctx.fillStyle = 'hsl(' + Date.now() % 360 + ',70%,40%)';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          const frame = new VideoFrame(canvas, {timestamp: Math.round(performance.now() * 1000)});
          try {
            await writer.write(frame);
          } catch (err) {
            clearInterval(timer);
            if (track.readyState !== 'ended') throw err;
          } finally {
            frame.close();
          }
        }, 100);
        stream.addTrack(track);
        return stream;
      };
    }
    // Exercise actual peer connections locally without public STUN/TURN dependencies.
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor() { super({ iceServers: [] }); }
    };
  });
  await signupUser(page);
  await expect(page.getByPlaceholder('Search or start new chat...')).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    const { useCallStore } = await import('/src/store/useCallStore.js');
    return useCallStore.getState().activeSocket?.connected;
  })).toBe(true);
  return page.evaluate(async () => (await import('/src/store/useAuthStore.js')).useAuthStore.getState().authUser._id);
}

async function packets(page: Page, kind: string, group = false) {
  return page.evaluate(async ({kind, group}) => {
    const { useCallStore } = await import('/src/store/useCallStore.js');
    const { useGroupCallStore } = await import('/src/store/useGroupCallStore.js');
    const connections = group ? Object.values(useGroupCallStore.getState().peers) : [useCallStore.getState().peerConnection];
    let total = 0;
    for (const pc of connections as RTCPeerConnection[]) {
      if (!pc) continue;
      (await pc.getStats()).forEach(s => {
        if (s.type === 'inbound-rtp' && s.kind === kind) total += s.bytesReceived || 0;
      });
    }
    return total;
  }, {kind, group});
}

async function dial(page: Page, id: string, callType = 'audio') {
  await page.evaluate(async ({id, callType}) => {
    const { useCallStore } = await import('/src/store/useCallStore.js');
    await useCallStore.getState().startCall({ targetUser: {_id: id, username: 'Peer'}, callType });
  }, {id, callType});
}

test('voice, mute, minimize, two-way camera upgrade and hang-up', async ({ page, browser }) => {
  const peer = await browser.newPage();
  try {
    const [, id] = await Promise.all([prepare(page), prepare(peer)]);
    await dial(page, id);
    await peer.getByTestId('incoming-accept-btn').click();
    for (const side of [page, peer]) await expect.poll(() => packets(side, 'audio')).toBeGreaterThan(0);
    await page.getByTestId('call-mute-btn').click();
    await expect.poll(() => peer.evaluate(async () =>
      (await import('/src/store/useCallStore.js')).useCallStore.getState().isPeerMuted)).toBe(true);
    await page.getByTestId('call-mute-btn').click();
    await page.getByTestId('call-minimize-btn').click();
    await page.getByTitle('Expand call', {exact: true}).click();
    await page.getByTestId('call-video-btn').click();
    await expect.poll(() => page.evaluate(async () => (await import('/src/store/useCallStore.js')).useCallStore.getState().isVideoOff)).toBe(false);
    await expect.poll(() => packets(peer, 'video')).toBeGreaterThan(0);
    await peer.getByTestId('call-video-btn').click();
    await expect(peer.getByTestId('call-video-btn')).toHaveAttribute('title', /Turn Camera Off/);
    await expect.poll(() => packets(page, 'video')).toBeGreaterThan(0);
    for (const side of [page, peer]) {
      await expect.poll(() => side.evaluate(async () => {
        const { remoteStream } = (await import('/src/store/useCallStore.js')).useCallStore.getState();
        const remote = remoteStream.getVideoTracks()[0];
        return [...document.querySelectorAll('video')].some(video =>
          video.videoWidth > 0 && !video.paused && (video.srcObject as MediaStream)?.getVideoTracks().includes(remote));
      })).toBe(true);
    }
    await peer.getByTestId('call-end-btn').click();
    for (const side of [page, peer]) await expect(side.getByTestId('call-modal')).toBeHidden();
  } finally { await peer.close(); }
});

test('a suspended recipient can reopen, answer a video call with voice, and enable video', async ({page, browser}) => {
  const peer = await browser.newPage();
  try {
    const [, id] = await Promise.all([prepare(page), prepare(peer)]);
    await dial(page, id, 'video');
    await expect(peer.getByTestId('incoming-call-modal')).toBeVisible();
    await peer.reload();
    await peer.getByTestId('incoming-audio-only-btn').click();
    await expect.poll(() => packets(page, 'audio')).toBeGreaterThan(0);
    await expect.poll(() => packets(peer, 'video')).toBeGreaterThan(0);
    await expect(peer.getByTestId('call-video-btn')).toHaveAttribute('title', /Turn Camera On/);
    await peer.getByTestId('call-video-btn').click();
    await expect.poll(() => packets(page, 'video')).toBeGreaterThan(0);
    await page.getByTestId('call-end-btn').click();
    await expect(peer.getByTestId('call-modal')).toBeHidden();
    await expect.poll(() => peer.evaluate(async () =>
      (await import('/src/store/useCallStore.js')).useCallStore.getState().localStream)).toBeNull();
  } finally { await peer.close(); }
});

test('group participants exchange audio and video and can leave', async ({page, browser}) => {
  const peer = await browser.newPage();
  try {
    const [, id] = await Promise.all([prepare(page), prepare(peer)]);
    const room = await page.evaluate(async id => {
      const { useChatStore } = await import('/src/store/useChatStore.js');
      return (await useChatStore.getState().createRoom({ name: 'Call test ' + id, memberIds: [id] })).room._id;
    }, id);
    for (const side of [page, peer]) {
      await side.evaluate(async room => {
        const { useGroupCallStore } = await import('/src/store/useGroupCallStore.js');
        await useGroupCallStore.getState().joinGroupCall(room, {callType:'video'});
      }, room);
      await expect(side.getByTestId('group-call-modal')).toBeVisible();
    }
    for (const side of [page, peer]) {
      await expect.poll(() => packets(side, 'audio', true)).toBeGreaterThan(0);
      await expect.poll(() => packets(side, 'video', true)).toBeGreaterThan(0);
    }
    await peer.getByTitle('Mute', {exact:true}).click();
    await expect.poll(() => page.evaluate(async () => {
      const store = (await import('/src/store/useGroupCallStore.js')).useGroupCallStore.getState();
      return Object.values(store.participants).some(p => p.isMuted);
    })).toBe(true);
    await peer.evaluate(async () => {
      const socket = (await import('/src/store/useAuthStore.js')).useAuthStore.getState().socket;
      socket.io.engine.close();
      await new Promise(resolve => socket.once('connect', resolve));
    });
    await expect.poll(() => packets(page, 'video', true)).toBeGreaterThan(0);
    await expect(peer.getByTitle('Unmute', {exact:true})).toBeVisible();
    await peer.getByTitle('Leave Group Call').click();
    await expect.poll(() => page.evaluate(async () =>
      Object.keys((await import('/src/store/useGroupCallStore.js')).useGroupCallStore.getState().peers).length)).toBe(0);
    await page.getByTitle('Leave Group Call').click();
  } finally { await peer.close(); }
});

test('exhausted connection retries release both sides', async ({page, browser}) => {
  const peer = await browser.newPage();
  try {
    const [, id] = await Promise.all([prepare(page), prepare(peer)]);
    await dial(page, id);
    await peer.getByTestId('incoming-accept-btn').click();
    await expect.poll(() => packets(page, 'audio')).toBeGreaterThan(0);
    await page.evaluate(async () => {
      const { useCallStore } = await import('/src/store/useCallStore.js');
      useCallStore.setState({ _iceRestarts: 3 });
      const pc = useCallStore.getState().peerConnection;
      Object.defineProperty(pc, 'iceConnectionState', { value: 'failed' });
      pc.dispatchEvent(new Event('iceconnectionstatechange'));
    });
    await expect.poll(() => peer.evaluate(async () =>
      (await import('/src/store/useCallStore.js')).useCallStore.getState().localStream), {timeout: 5500}).toBeNull();
  } finally { await peer.close(); }
});

test('a disconnected phone stops ringing, then can decline a replayed call', async ({page, browser}) => {
  const peer = await browser.newPage();
  try {
    const [, id] = await Promise.all([prepare(page), prepare(peer)]);
    await dial(page, id);
    const incoming = peer.getByTestId('incoming-call-modal');
    await expect(incoming).toBeVisible();
    await peer.evaluate(async () => {
      (await import('/src/store/useAuthStore.js')).useAuthStore.getState().socket.disconnect();
    });
    await expect(incoming).toBeHidden({timeout: 3000});
    await peer.evaluate(async () => {
      (await import('/src/store/useAuthStore.js')).useAuthStore.getState().socket.connect();
    });
    await peer.getByTestId('incoming-decline-btn').click();
    await expect(incoming).toBeHidden();
    await expect(page.getByTestId('call-modal')).toBeHidden();
  } finally { await peer.close(); }
});


test('Android audio picker follows route changes and Read aloud uses the native bridge', async ({page, browser}) => {
  // Stub the platform boundary only. WebRTC still runs between two local users.
  await page.route('**/src/lib/backgroundSync.js', route => route.fulfill({
    contentType:'application/javascript',
    body: `
      export * from "/src/lib/backgroundSync.js?original";
      const audio = {route:'bluetooth',routes:['speaker','earpiece','bluetooth']};
      export const PulseBackground = {
        async getCallAudio(){ return audio; },
        async addListener(event, fn){
          if(event==='callAudioChanged') window.reportAudio = fn;
          return {remove:()=>{}};
        },
        async selectCallAudio({route}){
          audio.route=route;
          window.reportAudio({...audio});
        },
        async speakMessage({text}){ window.spokenText=text; },
        async stopSpeech(){}
      };
    `
  }));
  const peer = await browser.newPage();
  try {
    const [,id] = await Promise.all([prepare(page), prepare(peer)]);
    await page.getByText('Saved Messages',{exact:true}).first().click();
    await page.getByRole('textbox',{name:'Message',exact:true}).fill('Test speech');
    await page.getByRole('button',{name:'Send message',exact:true}).click();
    await page.getByTitle('Double-click to reply').filter({hasText:'Test speech'}).dispatchEvent('contextmenu');
    await page.getByRole('button',{name:'Read aloud',exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>window.spokenText)).toBe('Test speech');
    await dial(page, id);
    await peer.getByTestId('incoming-accept-btn').click();
    const output = page.getByTestId('call-speaker-btn');
    await expect(output).toHaveText('Bluetooth');
    await output.click();
    const picker = page.getByRole('dialog',{name:'Call audio'});
    await picker.getByText('Speaker',{exact:true}).click();
    await expect(output).toHaveText('Speaker');
    await picker.getByText('Bluetooth',{exact:true}).click();
    await expect(output).toHaveText('Bluetooth');
    if (process.env.PULSE_UI_SHOTS) await page.screenshot({path:'node_modules/audio-picker.png',scale:'css',animations:'disabled'});
    await page.evaluate(()=>window.reportAudio({route:'earpiece',routes:['speaker','earpiece']}));
    await expect(picker.getByText('Bluetooth',{exact:true})).toHaveCount(0);
    await picker.getByRole('button',{name:'Close',exact:true}).click();
    await expect(output).toHaveText('Earpiece');
    await page.getByTestId('call-end-btn').click();
  } finally { await peer.close(); }
});
