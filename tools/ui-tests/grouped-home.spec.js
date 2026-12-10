// The owner layout uses real panel widgets. Only the agent clock, CLI dispatch and native phone probes are simulated.
const {test, expect} = require('@playwright/test');

test.use({launchOptions:{args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']},
    permissions:['microphone']});

const ids = ['home','work','ai','procs','deck','music','track-it-cash-2','system','track-it-stocks-2',
  'home-alerts','home-server-health','ai-dev-platform','home-music','home-intercom','home-server','cadence','it-s-a-plan'];
const widgets = {
  home:[{id:'clock',type:'clock',x:0,y:0,w:4,h:6,options:{timeSource:true}},
    {id:'pages',type:'pagebuttons',x:4,y:0,w:8,h:6,options:{grouped:true,voiceControl:true}}],
  'home-intercom':[{id:'bank',type:'shortcuts',x:0,y:0,w:6,h:6,options:{ids:['outlook'],columns:3,recordVoice:true}}],
};
const cfg = {
  pages:ids.map(id => ({id,title:id,enabled:true,widgets:widgets[id] || []})),
  shortcuts:[{id:'outlook',label:'Outlook'}],night:{enabled:false},display:{idleReturnSec:0}
};
const urls = Object.fromEntries(['control','assistant','intercom','dev','cadence','plan'].map(id => [id,'https://example.ts.net/']));

test('group navigation, reviewed voice commands, midpoint clock and server-only transition', async ({page}) => {
  await page.addInitScript(({cfg,urls}) => {
    localStorage.setItem('cfg',JSON.stringify(cfg));
    localStorage.setItem('pb-demo-config',JSON.stringify(cfg));
    localStorage.setItem('home-services',JSON.stringify(urls));
    window.Android = {probeHome(_key,g) { setTimeout(() => window.onHomeService(g,'control',window.phoneRouteDown ? 0 : 200),20); },
      openHomeService(){}, canListen(){return true;},listen(){return 7;},cancelListening(){},stopListening(){}};
  },{cfg,urls});
  await page.goto('/panel/');
  const home = page.locator('.grouped-pages');
  const nav = page.locator('#homeNav'), slides = page.locator('#homeSlides');
  await expect(home.locator('.home-key')).toHaveCount(9);
  await expect(nav.locator('.home-crumb')).toHaveText('Home');
  await expect(slides).toHaveCount(0);

  // A group opens on its first page; the bottom bar names its pages and steps only inside the group.
  await home.getByRole('button',{name:/Track-IT/}).click();
  await expect(nav.locator('.home-crumb')).toHaveText('Track-IT');
  await expect(slides.locator('[aria-current]')).toHaveText('track-it-stocks-2');
  await expect(slides.locator('.home-stepper')).toContainText('1 / 2');
  await expect(slides.getByRole('button',{name:'Previous page'})).toBeDisabled();
  await slides.getByRole('button',{name:'Next page'}).click();
  await expect(slides.locator('[aria-current]')).toHaveText('track-it-cash-2');
  await expect(slides.getByRole('button',{name:'Next page'})).toBeDisabled();
  await slides.getByText('track-it-stocks-2').click();
  await expect(slides.locator('[aria-current]')).toHaveText('track-it-stocks-2');
  await nav.getByRole('button',{name:'Home'}).click();
  await expect(nav.locator('.home-crumb')).toHaveText('Home');
  await expect(slides).toHaveCount(0);

  await page.evaluate(async urls => {
    const orig = window.fetch;
    window.fetch = async (url,opts) => {
      if (window.laptopOff) throw new TypeError('Failed to fetch');
      const path = String(url);
      const json = x => new Response(JSON.stringify(x),{headers:{'Content-Type':'application/json'}});
      if (path.endsWith('/panel-home/time')) return json({unixMs:Date.now()+9100});
      if (path.endsWith('/panel-home/service-status')) return json({control:401});
      if (path.endsWith('/panel-home/services')) return json(urls);
      if (path.endsWith('/panel-home/voice')) return json({clients:['codex','agy','claude'],workspaces:[{id:'project',name:'phonebox'}]});
      if (path.includes('/panel-home/voice?id=')) {window.sentTask=JSON.parse(opts.body);return json({opened:true});}
      if (path.includes('/api/run/')) {window.ran=path;return json({ok:true});}
      return orig.call(window,url,opts);
    };
    const main = await import('/panel/main.js');
    main.setOnline(true); const module = await import('/panel/panel-home.js'); module.homeConnectionReset(); module.homePulse();
  },urls);
  await expect.poll(() => page.evaluate(async () => Math.round(((await import('/panel/panel-home.js')).displayNow()-Date.now())/1000))).toBe(9);
  await expect(nav.locator('.home-reference')).toHaveText('Laptop time');

  // Voice command, laptop action: the phrase must match an action before it runs.
  await nav.getByRole('button',{name:'Voice command',exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'Voice command'});
  await expect(dialog.getByRole('button',{name:'Laptop action'})).toHaveAttribute('aria-pressed','true');
  const command = dialog.getByLabel('Your command');
  await command.fill('Open the moon');
  await expect(dialog.getByRole('button',{name:'Run action'})).toBeDisabled();
  await command.fill('Open Outlook');
  await expect(dialog.locator('.home-feedback')).toHaveText('Runs your Outlook shortcut on the laptop.');
  await dialog.getByRole('button',{name:'Run action'}).click();
  await expect(dialog.getByRole('status')).toHaveText('Sent to the laptop: Open Outlook.');
  expect(await page.evaluate(() => window.ran)).toContain('/run/outlook');

  // Voice command, new AI task: the words come from speech recognition, then the client and folder are reviewed.
  await dialog.getByRole('button',{name:'Another command'}).click();
  await dialog.getByRole('button',{name:'New AI task'}).click();
  await dialog.getByLabel('Client').selectOption('codex');
  await expect(dialog.getByLabel('Start in')).toHaveValue('project');
  await dialog.getByRole('button',{name:'Record'}).click();
  // the recognizer starts once the listen sound has ended
  await expect.poll(() => page.evaluate(async () => (await import('/panel/widgets/dictate.js')).speechHandlers.has(7))).toBe(true);
  await page.evaluate(() => window.onAndroidSpeech('final','Summarize this project',7));
  await expect(command).toHaveValue('Summarize this project');
  await dialog.getByRole('button',{name:'Start with Codex'}).click();
  await expect(dialog.getByRole('status')).toContainText('Codex is starting in a terminal on the laptop, in phonebox.');
  expect(await page.evaluate(() => window.sentTask)).toMatchObject({client:'codex',workspace:'project',prompt:'Summarize this project'});
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // The Home Server pages open the connections view on request; Back returns to the dashboard.
  await home.getByRole('button',{name:/Home Server/}).click();
  await page.evaluate(() => { window.phoneRouteDown = true; });
  await nav.getByRole('button',{name:'Connections'}).click();
  await expect(page.locator('#serverStatus')).toHaveText('Connected via laptop');
  await expect(page.locator('#home-service-control')).toHaveAccessibleName('Control Center, Laptop only');
  await expect(page.locator('#home-service-control')).toBeDisabled();
  await page.evaluate(() => { window.phoneRouteDown = false; });
  await page.locator('#serverHome').getByRole('button',{name:'Dashboard'}).click();
  await expect(page.locator('#serverHome')).toHaveCount(0);

  // The laptop goes away (every request to it fails): only the home server view is left.
  await page.evaluate(async () => { window.laptopOff = true; (await import('/panel/main.js')).setOnline(false); });
  await expect(page.getByText('Home server connected')).toBeVisible();
  await expect(page.locator('#homeNav')).toBeHidden();
  await expect(page.locator('.server-services button')).toHaveCount(6);
  await expect(page.locator('#serverHome .server-clock')).toHaveAttribute('aria-label',/from the phone/);
  await expect(page.locator('#serverHome')).toContainText('Tailscale');
  await expect(page.locator('.server-tile > svg')).toHaveCount(6);
  await expect(page.locator('#home-service-control')).toHaveAttribute('aria-label','Control Center, Reachable');
  await expect(page.locator('#serverHome').getByRole('button',{name:'Dashboard'})).toBeHidden();
  await page.evaluate(async () => { window.laptopOff = false; (await import('/panel/main.js')).setOnline(true); });
  await expect(page.locator('#serverHome')).toHaveCount(0);

  // The Intercom page keeps its announcement keys and adds one recorder key, which opens the recorder sheet.
  await home.getByRole('button',{name:/Home Assistant/}).click();
  await slides.getByText('home-intercom').click();
  const record = page.getByRole('button',{name:'Record voice'});
  await expect(record).toHaveAttribute('aria-haspopup','dialog');
  await record.click();
  const sheet = page.frameLocator('iframe.home-recorder-frame');
  await expect(sheet.getByRole('heading',{name:'Voice message'})).toBeVisible();
  await sheet.getByRole('button',{name:'Close'}).click();
  await expect(page.locator('iframe.home-recorder-frame')).toHaveCount(0);
});

test.describe('Intercom recorder', () => {
  test('records a clip, supports discard and review, and sends only after confirmation',async ({page}) => {
    let posts = 0;
    await page.route('**/agent/api/panel-home/intercom?*', async route => {
      posts++;
      expect(route.request().headers()['content-type']).toContain('audio/');
      expect(route.request().postDataBuffer().length).toBeGreaterThan(0);
      await route.fulfill({json:{announced:true}});
    });
    await page.goto('/panel/recorder.html');
    const time = page.locator('#time');
    await page.getByRole('button',{name:'Record',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Recording…'})).toBeVisible();
    await expect(time).toContainText('0:01 / 0:30');
    await page.getByRole('button',{name:'Stop'}).click();
    await expect(page.getByRole('heading',{name:'Review voice message'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Listen'})).toBeVisible();
    expect(posts).toBe(0);
    await page.getByRole('button',{name:'Discard'}).click();
    await expect(page.getByRole('status')).toHaveText('Recording discarded.');
    await expect(page.getByRole('button',{name:'Send'})).toBeHidden();
    await page.getByRole('button',{name:'Record',exact:true}).click();
    await expect(time).toContainText('0:01 / 0:30');
    await page.getByRole('button',{name:'Stop'}).click();
    await page.getByRole('button',{name:'Send'}).click();
    await expect(page.getByRole('status')).toHaveText('Voice message sent.');
    await expect(page.getByRole('heading',{name:'Sent to speaker'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Record again'})).toBeVisible();
    expect(posts).toBe(1);
  });

  test('a microphone that does not start says so without blaming another app',async ({page}) => {
    // Android's WebView answers NotReadableError whenever it cannot open a microphone: a missing permission (it needs
    // MODIFY_AUDIO_SETTINGS as well as RECORD_AUDIO), a busy or a broken device. It does not say which.
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Could not start audio source','NotReadableError'));
    });
    await page.goto('/panel/recorder.html');
    await page.getByRole('button',{name:'Record',exact:true}).click();
    await expect(page.getByRole('status')).toHaveText('The microphone did not start. Close any app that records sound, then try again.');
    await expect(page.getByRole('button',{name:'Record',exact:true})).toBeVisible();
  });
});
