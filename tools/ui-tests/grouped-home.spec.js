// The owner layout uses real panel widgets. Only the agent clock, CLI dispatch and native phone probes are simulated.
const {test, expect} = require('@playwright/test');

test.use({launchOptions:{args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']},
    permissions:['microphone']});

const ids = ['home','work','ai','procs','deck','music','track-it-cash-2','system','track-it-stocks-2',
  'home-alerts','home-server-health','ai-dev-platform','home-music','home-intercom','home-server','cadence','it-s-a-plan'];
const cfg = {
  pages:ids.map(id => ({id,title:id,enabled:true,widgets:id === 'home' ? [
    {id:'clock',type:'clock',x:0,y:0,w:4,h:6,options:{timeSource:true}},
    {id:'pages',type:'pagebuttons',x:4,y:0,w:8,h:6,options:{grouped:true,voiceControl:true}}
  ] : []})), shortcuts:[{id:'outlook',label:'Outlook'}],night:{enabled:false},display:{idleReturnSec:0}
};
const urls = Object.fromEntries(['control','assistant','intercom','dev','cadence','plan'].map(id => [id,'https://example.ts.net/']));
test('group navigation, reviewed voice targets, midpoint clock and server-only transition', async ({page}) => {
  await page.addInitScript(({cfg,urls}) => {
    localStorage.setItem('cfg',JSON.stringify(cfg));
    localStorage.setItem('pb-demo-config',JSON.stringify(cfg));
    localStorage.setItem('home-services',JSON.stringify(urls));
    window.Android = {probeHome(_key,g) { setTimeout(() => window.onHomeService(g,'control',200),20); },
      openHomeService(){}, canListen(){return true;},listen(){return 7;},cancelListening(){},stopListening(){}};
  },{cfg,urls});
  await page.goto('/panel/');
  const home = page.locator('.grouped-pages');
  await expect(home.locator('.home-key')).toHaveCount(9);
  await home.getByRole('button',{name:/Track-IT/}).click();
  await expect(page.locator('#homeNav [aria-current]')).toHaveText('track-it-stocks-2');
  await page.locator('#homeNav').getByText('track-it-cash-2').click();
  await expect(page.locator('#homeNav [aria-current]')).toHaveText('track-it-cash-2');
  await page.evaluate(async urls => {
    const orig = window.fetch;
    window.fetch = async (url,opts) => {
      const path = String(url);
      const json = x => new Response(JSON.stringify(x),{headers:{'Content-Type':'application/json'}});
      if (path.endsWith('/panel-home/time')) return json({unixMs:Date.now()+9100});
      if (path.endsWith('/panel-home/services')) return json(urls);
      if (path.endsWith('/panel-home/voice')) return json({clients:['codex','agy','claude'],workspaces:[{id:'project',name:'phonebox'}]});
      if (path.includes('/panel-home/voice?id=')) {window.sentTask=JSON.parse(opts.body);return json({opened:true});}
      return orig.call(window,url,opts);
    };
    const main = await import('/panel/main.js');
    main.setOnline(true); const module = await import('/panel/panel-home.js'); module.homeConnectionReset(); module.homePulse();
  },urls);
  await expect.poll(() => page.evaluate(async () => Math.round(((await import('/panel/panel-home.js')).displayNow()-Date.now())/1000))).toBe(9);
  await page.getByRole('button',{name:'Voice command',exact:true}).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Transcript').fill('Open Outlook');
  await expect(dialog.getByRole('button',{name:'Open Outlook'})).toBeEnabled();
  await dialog.getByLabel('Send to').selectOption('codex');
  await expect(dialog.getByLabel('Transcript')).toHaveValue('');
  await dialog.getByRole('button',{name:'Record'}).click();
  await page.evaluate(() => window.onAndroidSpeech('final','Summarize this project',7));
  await dialog.getByRole('button',{name:'Send to Codex'}).click();
  expect(await page.evaluate(() => window.sentTask)).toMatchObject({client:'codex',workspace:'project',prompt:'Summarize this project'});
  await page.evaluate(async () => (await import('/panel/main.js')).setOnline(false));
  await expect(page.getByText('Home server connected')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#homeNav')).toBeHidden();
  await expect(page.locator('.server-services button')).toHaveCount(6);
  await expect(page.locator('#serverHome')).toContainText('Phone time');
  await page.evaluate(async () => (await import('/panel/main.js')).setOnline(true));
  await expect(page.locator('#serverHome')).toHaveCount(0);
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
    await page.getByRole('button',{name:'Record',exact:true}).click();
    await expect(page.getByRole('status')).toContainText('1 / 30');
    await page.getByRole('button',{name:'Stop'}).click();
    await expect(page.locator('audio')).toBeVisible();
    expect(posts).toBe(0);
    await page.getByRole('button',{name:'Discard'}).click();
    await expect(page.locator('audio')).toBeHidden();
    await page.getByRole('button',{name:'Record',exact:true}).click();
    await expect(page.getByRole('status')).toContainText('1 / 30');
    await page.getByRole('button',{name:'Stop'}).click();
    await page.getByRole('button',{name:'Send to speaker'}).click();
    await expect(page.getByRole('status')).toHaveText('Voice message sent.');
    expect(posts).toBe(1);
  });
});
