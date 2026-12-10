// PhoneBox web demo: answers the panel's and the settings page's API calls in the browser with made-up data,
// so both run on a static site (GitHub Pages) without a phone or an agent. Load it before app.js / the settings script.
// The panel and the settings page talk through a BroadcastChannel: layout changes and test notifications show up live.
(() => {
  'use strict';
  const ROOT = new URL('.', document.currentScript.src).href;
  const VERSION = document.currentScript.dataset.version || 'demo'; // stamped by tools/pages/build.py from the agent's version
  const realFetch = window.fetch.bind(window);
  const bc = new BroadcastChannel('phonebox-demo');
  const START = Date.now();
  // made-up Steam games for the Steam library widget: [app id, name, played hours ago (null = never), state, progress, hue]
  const DEMO_GAMES = [['900010', 'Harbor Lights', 0, 'ready', null, 12], ['900020', 'Starfall Tactics', 26, 'ready', null, 42],
    ['900030', 'Moss Garden', 74, 'updating', 0.42, 120], ['900040', 'Deep Circuit', 300, 'ready', null, 210], ['900050', 'Paper Comet', 900, 'update', null, 190],
    ['900060', 'Lantern Keep', 1200, 'ready', null, 280], ['900070', 'Glass Orchard', 1500, 'paused', 0.7, 330], ['900080', 'Tidal Forge', 2000, 'ready', null, 160],
    ['900090', 'Quiet Summit', 2600, 'ready', null, 60], ['900100', 'Iron Meadow', null, 'ready', null, 95]];
  // made-up games found outside Steam (OtherGames): id, name, where they were found
  const DEMO_OTHERS = [['x:0a1b2c3d4e5f6071', 'Ember Road', 'epic'], ['x:1b2c3d4e5f607182', 'Old Fort', 'drive']];
  const now = () => Date.now();
  const rnd = (a, b) => a + Math.random() * (b - a);
  const wave = (period, lo, hi, phase = 0, noise = 0) =>
    lo + (hi - lo) * (0.5 + 0.5 * Math.sin((2 * Math.PI * (now() - START)) / 1000 / period + phase)) + rnd(-noise, noise);

  const SHORTCUTS = [
    ['terminal', 'Terminal', '⌨️', '#4b5563'], ['code', 'VS Code', '📝', '#2f80ed'], ['browser', 'Browser', '🌐', '#0ea5e9'],
    ['files', 'Files', '📁', '#e5b84b'], ['music', 'Spotify', '🎧', '#1db954'], ['chat', 'Discord', '💬', '#6366f1'],
    ['snip', 'Snip', '✂️', '#14b8a6'], ['taskmgr', 'Task Manager', '📊', '#22c55e'], ['mute', 'Mute', '🔇', '#f59e0b'],
    ['screenoff', 'Screen Off', '🌙', '#8b5cf6'], ['lock', 'Lock', '🔒', '#ef4444'], ['settings', 'Settings', '⚙️', '#94a3b8'],
  ].map(([id, label, icon, color]) => ({ id, label, icon, color, cmd: id === 'mute' ? 'builtin:mute' : 'demo', args: null, toggle: false }));
  const PAGES = ['home', 'dashboard', 'ai', 'work', 'system', 'procs', 'deck', 'music', 'status', 'ambient', 'world', 'daily', 'markets', 'feeds', 'focus', 'calm', 'clock', 'automation', 'planner', 'nightstand', 'weekend', 'focuswork',
    'codexbar', 'devops', 'audio-deck', 'stream-deck', 'meeting-deck', 'development-deck', 'music-deck', 'system-deck',
    'trackit-stocks', 'trackit-cash', 'aidev', 'cadence', 'itsaplan', 'home-assistant', 'home-music', 'home-intercom',
    'home-alerts', 'export-invoice', 'home-server', 'home-server-health'];
  const HA_PAGES = ['home-assistant', 'home-music', 'home-intercom', 'home-alerts'];

  const PROJECT_HA_PICKS = {
    'ha-people': ['person.asha', 'person.ravi'],
    'ha-climate': ['sensor.office_temperature', 'sensor.office_humidity', 'sensor.outdoor_temperature'],
    'ha-media': ['media_player.living_room'],
    'ha-player': ['media_player.living_room'],
    'ha-alerts': ['automation.backup_failed', 'automation.disk_space_low', 'automation.dinner_call'],
    'Lights and switches': ['light.desk', 'light.ceiling', 'switch.coffee'],
    Sensors: ['binary_sensor.front_door', 'sensor.window_battery'],
    Music: ['script.play_music', 'script.calm_music', 'script.music_for_an_hour', 'script.stop_music'],
    Podcasts: ['script.play_podcast', 'script.latest_episode'],
    Now: ['input_select.music_mode', 'timer.music_hour'],
    'Recent announcements': ['automation.dinner_call', 'automation.door_announcement'],
  };

  let catalog = null;
  async function loadCatalog() {
    if (catalog) return catalog;
    const [widgets, templates] = await Promise.all([realFetch(ROOT + 'widgets.json').then((r) => r.json()), realFetch(ROOT + 'templates.json').then((r) => r.json())]);
    return (catalog = { cols: 12, rows: 6, maxRows: 18, widgets, templates });
  }

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
  };

  async function loadConfig() {
    let c = store.get('pb-demo-config', null);
    if (c) return c;
    const { templates } = await loadCatalog();
    // A tab can save a layout while the first catalog request is still pending.
    c = store.get('pb-demo-config', null);
    if (c) return c;
    const byId = Object.fromEntries(templates.map((t) => [t.id, t]));
    const rule = (r) => ({ enabled: true, match: null, value: null, page: null, text: null, level: null, key: null, pushValue: null, whileActive: true, shortcut: null,
      priority: 5, forSec: 0, cooldownMin: 0, days: null, during: null, countdownSec: null, op: null, arg: null, ...r });
    const action = (id, label, kind, target, value = 0) => ({ id, label, kind, target, argument: null, value, device: null });
    // every section the agent serves, with its defaults (Config.cs), so the settings page shows what a real one does
    c = {
      codexBar: { providers: ['claude', 'codex', 'antigravity', 'grok'], rotate: true, pageSize: 2, rotateInterval: 8 },
      controls: { allowListening: false, allowPower: false, actions: [
        action('build', 'Build', 'task', 'npm run build'), action('tests', 'Run tests', 'task', 'npm test'),
        action('web', 'Web dev server', 'server', 'npm run dev'), action('api', 'API dev server', 'server', 'dotnet watch'),
        action('meet-mic', 'Mute in meeting', 'meeting', 'Ctrl+D'), action('meet-cam', 'Camera', 'meeting', 'Ctrl+E'), action('meet-hand', 'Raise hand', 'meeting', 'Ctrl+Alt+H'),
        action('chime', 'Chime', 'sound', 'chime.wav', 75), action('applause', 'Applause', 'sound', 'applause.wav', 75),
        action('plex-chill', 'Chill', 'plex-playlist', '12'), action('plex-focus', 'Focus', 'plex-playlist', '13'),
      ], profiles: [{ id: 'meeting', label: 'Meeting', levels: [], actions: [], output: null, input: null, defaults: {} },
        { id: 'music', label: 'Music', levels: [], actions: [], output: null, input: null, defaults: {} }],
        spotifyToken: null, spotifyDevice: null, mixerExecutable: null, mixerLibrary: null, spotifyClientId: null, spotifyRefreshToken: null,
        plexUrl: null, plexToken: null, plexPlayerUrl: 'http://127.0.0.1:32500' },
      deviceSerial: null, adbPath: null,
      weather: { city: 'Tallinn', lat: 59.437, lon: 24.745, unit: 'celsius', model: '' },
      night: { enabled: false, start: '00:30', end: '07:30', brightness: 0.02 },
      display: { appearance: null, showSeconds: true, hour12: false, idleReturnSec: 0, vibrate: true, volumeKeys: true, orientation: 'landscape', theme: 'default', accent: '#2dd4bf',
        pixelShift: false, idleDimMin: 0,
        artTint: true, autoBrightness: false, nightWhenDark: false, nightWhenUnreachable: false, unreachableNightDelayMin: 5, proximityWake: true, pin: false, homeScreen: false, keepAwake: true, openOnConnect: true, followComputerLock: false,
        homePage: null, switchCountdownSec: 3, touchGraceSec: 20, minDwellSec: 15, holdMaxMin: 30 },
      sounds: { on: true, volume: 70, vibration: 'strong',
        moments: Object.fromEntries(SOUND_MOMENTS.map((m) => [m, !SOUNDS_OFF_BY_DEFAULT.includes(m)])) },
      lan: { enabled: true, port: 8766, token: 'demo', webhookToken: 'demo-webhook-key' },
      updates: { auto: true, repo: 'ersinkoc/phonebox' },
      claude: { phoneApprovals: true, timeoutSec: 90, onlyWhenAway: false },
      antigravity: { sessions: false, shareSessionTitles: false },
      opencode: { phoneApprovals: false, sessions: false, timeoutSec: 90, onlyWhenAway: false, alwaysCountdownSec: 10, watchWsl: false, shareSessionTitles: false },
      pages: PAGES.filter((id) => byId[id]).map((id) => {
        const t = byId[id], seen = {};
        return { appearance: null, id, title: t.title, icon: t.icon, enabled: t.enabled !== false, upright: t.upright, idleSec: null, widgets: t.widgets.map((w) => {
          const n = (seen[w.type] = (seen[w.type] || 0) + 1);
          const control = w.type === 'docker' || /^obs(-|$)/.test(w.type) ? { control: true } : {};
          const items = HA_PAGES.includes(id) ? PROJECT_HA_PICKS[w.options?.title] || PROJECT_HA_PICKS[w.type] : null;
          return { ...w, id: n === 1 ? w.type : `${w.type}-${n}`, options: { ...(w.options || {}), ...control, ...(items ? { items: items.map((id) => ({ id, control: false })) } : {}) } };
        }) };
      }),
      shortcuts: SHORTCUTS,
      rules: [
        rule({ id: 'claude-needs-me', name: 'Claude needs me', when: 'session-waiting', then: 'goto', page: 'ai', priority: 8 }),
        rule({ id: 'music', name: 'Music', when: 'media-playing', match: 'Spotify', then: 'goto', page: 'music', priority: 2 }),
        rule({ id: 'in-a-meeting', name: 'In a meeting', when: 'calendar-event', then: 'push', key: 'onair', pushValue: '{detail}' }),
        rule({ id: 'review-requested', name: 'Review requested', when: 'review-requested', then: 'notify', text: '{detail}', whileActive: false, days: 'mon,tue,wed,thu,fri', during: '09:00-18:00' }),
        rule({ id: 'evenings', name: 'Evenings', when: 'time', match: '22:00-07:00', then: 'goto', page: 'calm', priority: 2 }),
      ],
      charge: { enabled: true, min: 50, max: 80, method: 'ha', entity: 'switch.phone_charger', onShortcut: null, offShortcut: null },
      phones: [], calendars: [],
      homeAssistant: { url: null, token: null },
      projects: { trackIt: { url: 'https://track-it-3-0.vercel.app/api/v1' }, aiDev: {}, cadence: {}, itsAPlan: {},
        invoice: { url: 'https://api.exportinvoice.in' }, homeServer: {} },
      obs: { enabled: true, url: 'ws://127.0.0.1:4455', password: null },
    };
    c = JSON.parse(JSON.stringify(c, (_, v) => v === null ? undefined : v)); // the agent leaves unset (null) settings out
    store.set('pb-demo-config', c);
    return c;
  }
  async function config() {
    const c = await loadConfig();
    muteKeys = (c.shortcuts || []).filter((x) => x.cmd === 'builtin:mute').map((x) => x.id);
    cycleLists = Object.fromEntries((c.shortcuts || []).filter((x) => x.cmd === 'builtin:cycle').map((x) => [x.id, JSON.stringify(x.cycle || [])]));
    return c;
  }
  const cfgVersion = () => store.get('pb-demo-version', 1);
  // every widget of the layout, Smart Stack children included (AgentConfig.Widgets)
  const widgets = (c) => (c.pages || []).flatMap((p) => p.widgets || []).flatMap((w) => [w, ...(w.type === 'stack' ? (w.options?.widgets || []).filter((x) => x.enabled !== false) : [])]);
  const allows = (c, test) => widgets(c).some((w) => test(w.type) && w.options?.control === true);
  const isObs = (type) => type === 'obs' || type.startsWith('obs-');
  // like AgentConfig.Widgets(enabledPagesOnly: true): what may control the computer comes from enabled pages only
  const shownWidgets = (c) => widgets({ ...c, pages: (c.pages || []).filter((p) => p.enabled !== false) });
  // like PhotoFrame.Shown: a photos widget on an enabled page, or a page with a photo background turned on
  const photosOn = (c) => shownWidgets(c).some((w) => w.type === 'photos') || (c.pages || []).some((p) => p.enabled !== false && p.photoBg?.enabled);
  // a saved config without a Discord section keeps the simulated connection; an explicit enabled: false turns it off
  const dcOn = (c) => c.discord?.enabled !== false;
  const dcControl = (c) => shownWidgets(c).some((w) => w.type === 'discord' && w.options?.control === true); // DiscordMonitor.WidgetControl
  const dcBar = (c) => shownWidgets(c).some((w) => w.type === 'discord-bar' && w.options?.control === true); // DiscordMonitor.BarControl
  // DiscordMonitor.ControlAllowed: the bar's own option allows only the actions it shows
  const dcVoice = (c, a) => c.discord?.allowControl === true || dcControl(c) || ((a == null || ['mute', 'deafen', 'leave'].includes(a)) && dcBar(c));
  const dcShare = (c) => dcOn(c) && c.discord?.screenShare === true && dcControl(c); // DiscordMonitor.ShareWanted
  const dcShareState = (c) => dcOn(c) && c.discord?.screenShare === true && (dcControl(c) || dcBar(c)); // DiscordMonitor.ShareStateWanted
  const dcChat = (c) => dcOn(c) && c.discord?.chat === true && shownWidgets(c).some((w) => w.type === 'discord'); // DiscordMonitor.ChatWanted
  const feedsCanOpen = (c) => shownWidgets(c).some((w) => w.type === 'feeds' && w.options?.open === true);

  // What the agent sends to a phone (AgentConfig.ToPublic): no commands, keys, tokens or what a rule matches on.
  const mqttListed = (w) => [...new Set(String(w.options?.actions || '').split(',').map((s) => s.trim()).filter(Boolean))];
  const mqttControls = (w) => w.type === 'mqtt' && w.options?.control === true;
  // a slider's range as the agent keeps it (ShortcutValues.Range): each bound within ±1e12 and at most 6 decimals, in
  // order, and a step that is a positive number (at least 0.000001) or 1
  const mqttBound = (x) => +Math.min(1e12, Math.max(-1e12, x)).toFixed(6);
  const mqttRange = (r) => {
    let min = Number.isFinite(+r?.min) ? mqttBound(+r.min) : 0, max = Number.isFinite(+r?.max) ? mqttBound(+r.max) : 100;
    if (max < min) [min, max] = [max, min];
    const step = Number.isFinite(+r?.step) && +r.step > 0 ? mqttBound(Math.max(+r.step, 1e-6)) : 1;
    return { min, max, step };
  };
  function mqttActionsFor(c) {
    const wanted = new Set(shownWidgets(c).filter(mqttControls).flatMap(mqttListed));
    const shown = (c.mqtt?.actions || []).filter((a) => a && wanted.has(a.id)).map((a) => ({ id: a.id, name: a.name || a.id, kind: a.kind || 'button',
      askFirst: a.askFirst !== false, stateKey: a.stateKey || null, range: a.range ? mqttRange(a.range) : null }));
    return shown.length ? shown : null;
  }
  // like SoundsConfig (Config.cs): the panel's sounds and vibration, normalized, with the old display switches for a
  // config saved before the section existed
  const SOUND_MOMENTS = ['listen', 'heard', 'done', 'approval', 'error', 'allow', 'deny', 'notify', 'timer', 'toggleOn', 'toggleOff', 'connect', 'disconnect', 'swipe', 'tap'];
  const SOUNDS_OFF_BY_DEFAULT = ['connect', 'disconnect', 'swipe', 'tap'];
  function soundsFor(c) {
    const s = c.sounds && typeof c.sounds === 'object' ? c.sounds
      : { volume: c.display?.finishSoundVolume ?? 70, vibration: c.display?.vibrate === false ? 'off' : 'strong' };
    const vibration = String(s.vibration ?? '').trim().toLowerCase();
    return {
      on: s.on !== false,
      volume: Math.max(10, Math.min(100, Math.round(Number(s.volume ?? 70)) || 10)),
      vibration: ['off', 'light', 'strong'].includes(vibration) ? vibration : 'strong',
      moments: Object.fromEntries(SOUND_MOMENTS.map((m) => [m, typeof s.moments?.[m] === 'boolean' ? s.moments[m] : !SOUNDS_OFF_BY_DEFAULT.includes(m)])),
    };
  }
  function publicConfig(c) {
    const options = (w) => w.type === 'command' ? Object.fromEntries(Object.entries(w.options || {}).filter(([k]) => k === 'title' || k === 'interval')) : w.options ?? null;
    return {
      weather: c.weather, codexBar: c.codexBar, night: c.night, display: c.display,
      sounds: soundsFor(c),
      // Match AssistantConfig.ForPhone when the demo panel refreshes its settings.
      assistant: {
        enabled: c.assistant?.enabled === true, wakeWord: c.assistant?.wakeWord === true,
        phrase: c.assistant?.phrase ?? 'dexter', sensitivity: c.assistant?.sensitivity ?? 'normal',
        mode: c.assistant?.mode ?? 'review', speakReplies: c.assistant?.speakReplies ?? true,
        followUpSeconds: c.assistant?.followUpSeconds ?? 120,
        voice: c.assistant?.voice === 'phone' ? 'phone' : 'laptop', laptopVoice: c.assistant?.laptopVoice ?? 'af_heart',
        laptopSpeed: c.assistant?.laptopSpeed ?? 1, phoneEngine: c.assistant?.phoneEngine ?? '', phoneVoice: c.assistant?.phoneVoice ?? '',
        phoneSpeed: c.assistant?.phoneSpeed ?? 1, phonePitch: c.assistant?.phonePitch ?? 1, wakeReply: c.assistant?.wakeReply ?? true,
        wakeReplies: Array.isArray(c.assistant?.wakeReplies) && c.assistant.wakeReplies.length ? c.assistant.wakeReplies : ['Yes?', 'Mm-hmm?', "I'm listening."],
      },
      // homePage: the agent sends a device's own home page (Settings › Phones); the demo has no devices, so a config
      // that sets it stands in for one (see device-panel.spec.js)
      homePage: c.homePage ?? null,
      // wallpaperRev: the agent sets it while a wallpaper is uploaded; the demo serves no picture, so a config that
      // sets it also needs /agent/api/wallpaper mocked (see wallpaper.spec.js)
      wallpaperRev: c.wallpaperRev ?? null,
      pages: (c.pages || []).map((p) => ({ id: p.id, title: p.title, icon: p.icon, enabled: p.enabled !== false, idleSec: p.idleSec ?? null, appearance: p.appearance ?? null,
        // like AgentConfig.ToPublic: the page's photo background options, without the folder (that stays with the agent)
        photoBg: p.photoBg && p.photoBg.enabled ? { enabled: true, dim: p.photoBg.dim ?? 45 } : null,
        // like AgentConfig.ToPublic: a page's own upright layout, and each widget's place on it
        upright: p.upright === true ? true : undefined,
        widgets: (p.widgets || []).map((w) => ({ id: w.id, type: w.type, x: w.x, y: w.y, w: w.w, h: w.h, appearance: w.appearance ?? null,
          landscapeHidden: w.landscapeHidden === true ? true : undefined,
          upright: p.upright === true && w.upright ? { ...w.upright } : undefined, options: options(w) })) })),
      // iconRev / iconUpload: the agent sets them when a shortcut has a picture (and when the user uploaded it). The demo
      // has no uploads and serves no /agent/api/shortcuts/icon, so a config that sets them also needs that image mocked
      // (see button-cover.spec.js); without one the key keeps its emoji.
      shortcuts: (c.shortcuts || []).map(({ id, label, icon, color, toggle, cmd, longPress, cycle, iconRev, iconUpload, iconSize }) => ({ id, label, icon, color, iconSize: typeof iconSize === 'string' && ['m', 'l', 'max'].includes(iconSize.trim().toLowerCase()) ? iconSize.trim().toLowerCase() : undefined, toggle: !!toggle || cmd === 'builtin:mute', cycle: cmd === 'builtin:cycle' && (cycle || []).length > 0, hold: !!longPress && longPress !== id && (c.shortcuts || []).some((x) => x.id === longPress), iconRev: iconRev ?? null, iconUpload: iconUpload === true })),
      rules: (c.rules || []).map(({ id, name, enabled, when }) => ({ id, name, enabled: enabled !== false, when })),
      charge: { enabled: !!c.charge?.enabled, min: c.charge?.min ?? 50, max: c.charge?.max ?? 80 },
      // like MqttActions.ForPhone: the actions an MQTT widget on an enabled page lists with its control option on, without
      // their topics, payloads, QoS or retain flags
      mqttActions: mqttActionsFor(c),
      // bridge: the agent says whether this computer has a phone bridge (macOS) and whether its switch is on; the demo has
      // none, so only a config that sets it carries it (see bridge-overview.spec.js)
      ...(c.bridge ? { bridge: { clipboard: !!c.bridge.clipboard, supported: c.bridge.supported === true } } : {}),
      // like the agent: the Home Assistant address (never the token), only while a page has a Home Assistant dashboard widget
      homeAssistant: (c.pages || []).some((p) => (p.widgets || []).some((w) => w.type === 'hadash' || (w.type === 'stack' && (w.options?.widgets || []).some((x) => x.type === 'hadash')))) ? // like the agent: also a Smart Stack card
        { url: c.homeAssistant?.url ?? null, alternatives: c.homeAssistant?.alternatives ?? [] } : null, // alternatives: what the agent finds for a .local name
    };
  }

  // ---- webhook-style events (notifications, page switches) shared between tabs
  const events = [];
  let seq = 0;
  function emit(kind, data, broadcast = true) {
    const e = { seq: ++seq, kind, data, at: now() };
    events.push(e);
    if (events.length > 50) events.shift();
    if (broadcast) bc.postMessage({ type: 'event', kind, data });
    return e;
  }
  // no prototype: "__proto__" is a valid key and must stay an ordinary entry, as in the agent's store
  const push = Object.assign(Object.create(null), {
    temperature: { data: 21.5, at: now() - 180e3, expiresAt: null },
    build: { data: { value: 'passed', sub: 'main · 3m 12s' }, at: now() - 240e3, expiresAt: null },
    deploy: { data: { value: 'running', sub: 'production' }, at: now() - 60e3, expiresAt: null },
    progress: { data: { value: 64 }, at: now() - 30e3, expiresAt: null },
    // what two MQTT subscriptions would have put here (an MQTT widget lists their keys)
    'hall-temp': { data: { value: 22.4, unit: '°C' }, at: now() - 40e3, expiresAt: null },
    'front-door': { data: 'closed', at: now() - 900e3, expiresAt: null },
    todo: { data: { items: [{ label: 'Try the layout editor', value: 'now', level: 'warn' }, { label: 'Widgets', value: 'done', level: 'ok' },
      { label: 'Webhooks', value: 'done', level: 'ok' }, 'Water the plants'] }, at: now() - 600e3, expiresAt: null },
  });
  let pushVersion = 1;
  let rulesPaused = 0;
  // the phone reports its battery through /api/phone/battery; /api/charge serves the last report
  let phoneBattery = { level: 72, plugged: true, temp: 29, at: now() - 20e3, source: 'usb', usb: 'configured' };
  let approvals = [];
  const SAMPLE_PROMPTS = [
    { tool: 'Run a command', detail: 'git push origin main --force-with-lease', description: 'Push the rebased branch', project: 'api-gateway', cwd: '/Users/me/work/api-gateway' },
    { tool: 'Edit a file', detail: 'src/routes/billing.ts\n\n  export const limit = rateLimit({ windowMs: 60_000, max: 120 })', description: '', project: 'docs-site' },
    { tool: 'Fetch a web page', detail: 'https://docs.github.com/en/rest/pulls', description: '', project: 'blog-engine' },
    { tool: 'Write a file', detail: 'src/config/quota.json\n\n{ "weeklyCap": 10_000 }', description: 'Rewrite the quota config', project: 'docs-site', highRisk: true },
    { tool: 'Use context7 › resolve-library-id', detail: 'library: react-router', description: 'Look up the library id', project: 'blog-engine', highRisk: true },
  ];
  function ask(sample, broadcast = true) {
    const s = sample || SAMPLE_PROMPTS[Math.floor(Math.random() * SAMPLE_PROMPTS.length)];
    const a = { id: Math.random().toString(16).slice(2, 10), source: 'Claude Code', session: 'demo', createdAt: now(), expiresAt: now() + 90e3, ...s };
    approvals.push(a);
    if (broadcast) bc.postMessage({ type: 'ask', sample: s, id: a.id });
    emit('approval', { id: a.id }, false);
    return a;
  }
  bc.onmessage = (m) => {
    const d = m.data || {};
    if (d.type === 'ask') { const a = ask(d.sample, false); a.id = d.id; }
    if (d.type === 'decided') { approvals = approvals.filter((x) => x.id !== d.id); emit('approval-done', { id: d.id }, false); }
    if (d.type === 'event') emit(d.kind, d.data, false);
    if (d.type === 'push') setPush(d.key, d.value, d.ttl);
  };
  function setPush(key, value, ttl = null) {
    const baseVersion = pushVersion;
    const item = { data: value, at: now(), expiresAt: ttl > 0 ? now() + ttl * 1000 : null };
    push[key] = item;
    pushVersion++;
    emit('push', { baseVersion, version: pushVersion, key, item }, false);
  }
  const livePush = () => {
    const expired = Object.keys(push).filter((k) => push[k].expiresAt && push[k].expiresAt <= now());
    if (expired.length) {
      const baseVersion = pushVersion;
      for (const k of expired) delete push[k];
      pushVersion++;
      emit('push', { baseVersion, version: pushVersion, remove: expired }, false);
    }
    return push;
  };

  // ---- made-up computer
  const audio = { volume: 42, muted: false, canControl: true };
  const TRACKS = [['Midnight Circuit', 'Neon Harbor', 'Low Tide Lights', 214000], ['Paper Lanterns', 'Neon Harbor', 'Low Tide Lights', 187000], ['Slow Orbit', 'Hollow Pines', 'Northern Rooms', 243000]];
  const player = { track: 0, playing: true, posMs: 61000, at: now() };
  const position = () => { const dur = TRACKS[player.track][3]; return player.playing ? (player.posMs + now() - player.at) % dur : Math.min(player.posMs, dur); };
  function mediaAction(action, ms) {
    const pos = position();
    if (action === 'playpause' || action === 'play' || action === 'pause') { player.posMs = pos; player.at = now(); player.playing = action === 'playpause' ? !player.playing : action === 'play'; }
    else if (action === 'next' || action === 'prev') { player.track = (player.track + (action === 'next' ? 1 : TRACKS.length - 1)) % TRACKS.length; player.posMs = 0; player.at = now(); }
    else if (action === 'seek' && ms != null && ms >= 0) { player.posMs = ms; player.at = now(); }
    else return false;
    return true;
  }
  function state(since) {
    const [title, artist, album, dur] = TRACKS[player.track];
    return {
      update: null, ts: now(), host: 'DESK-PC', os: window.__demoOs || 'windows', cfgVersion: cfgVersion(), pushVersion, evSeq: seq, rules: ['music'], rulesPaused: rulesPaused > now() ? rulesPaused : null,
      events: since == null ? [] : events.filter((e) => e.seq > since),
      pc: {
        cpu: Math.max(1, wave(37, 8, 46, 0, 6)), cpuName: 'AMD Ryzen 9 7950X 16-Core Processor', cpuTemp: wave(60, 52, 68), cpuPower: wave(41, 38, 96, 2, 4),
        ramUsedGb: wave(120, 21, 24), ramTotalGb: 64, netDownBps: Math.max(0, wave(23, 0.2e6, 9e6, 0, 1e6)), netUpBps: Math.max(0, wave(17, 40e3, 600e3, 1, 50e3)),
        uptimeSec: 3 * 86400 + 5 * 3600 + Math.floor((now() - START) / 1000), seq: Math.floor(now() / 1000),
        disks: [{ name: 'C:', usedGb: 612, totalGb: 1000 }, { name: 'D:', usedGb: 1450, totalGb: 2000 }, { name: 'E:', usedGb: 310, totalGb: 4000 }],
        ...(() => {
          const gpus = [
            { name: 'NVIDIA GeForce RTX 4080', util: Math.max(0, wave(29, 4, 38, 2, 4)), temp: wave(50, 46, 61), power: wave(29, 38, 140, 2),
              powerLimit: 320, clock: 2520, fan: 34, vramUsed: 5.8, vramTotal: 16, vendor: 'nvidia', source: 'nvidia-smi+windows', integrated: false,
              memClock: 11201, sharedUsed: 0.3, sharedTotal: 31.9, powerPct: null, fanRpm: 1180, tempMax: 90, driver: '596.36', hotSpot: null, memTemp: null },
            { name: 'AMD Radeon(TM) Graphics', util: Math.max(0, wave(41, 0, 6, 0, 1)), temp: wave(60, 50, 58), power: null, powerLimit: null,
              vramUsed: 0.1, vramTotal: 0.5, fan: null, clock: null, vendor: 'amd', source: 'windows', integrated: true, memClock: 2400,
              sharedUsed: 0.2, sharedTotal: 31.9, powerPct: wave(37, 6, 14), fanRpm: null, tempMax: null, driver: '32.0.21045.11001', hotSpot: null, memTemp: null },
          ];
          return { gpu: gpus[0], gpus };
        })(),
      },
      media: { app: 'Spotify', title, artist, album, durMs: dur, posMs: position(), playing: player.playing, canSeek: true, artId: player.track + 1 },
      audio: { ...audio },
      ping: { host: '1.1.1.1', ms: wave(13, 9, 16), avgMs: 12, lossPct: 0 },
      // the microphone is "in use" for 20 s of every minute, to show the On air widget
      privacy: (() => { const on = (now() / 1000) % 60 < 20; return { mic: on, camera: false, micApps: on ? ['Zoom'] : [], cameraApps: [] }; })(),
      obs: { streaming: !!obs.streamingSince, recording: !!obs.recordingSince, recordPaused: obs.paused },
      toggles: { ...toggles, ...Object.fromEntries(muteKeys.map((id) => [id, audio.muted])) },
      // a face counts only for the list it was made for (an edited list starts over)
      cycles: Object.fromEntries(Object.entries(cycles).filter(([id, v]) => cycleLists[id] === v.list).map(([id, v]) => [id, v.target])),
    };
  }

  const toggles = {};
  let cycleLists = {}; // cycle key id -> its list now, as JSON
  // ShortcutValues.Check in the agent, for the demo: why a number sent with a run is refused, or null. As exact as the
  // agent's decimals: numbers are compared as whole counts of 10^-12.
  function valueRefusal(sc, v, hold) {
    const r = sc.value, cmd = String(sc.cmd || '').trim(), args = String(sc.args || '');
    if (hold) return 'A long press takes no value.';
    if (!r || sc.toggle || !cmd || /^builtin:/i.test(cmd)) return 'This shortcut takes no value.';
    // an address (a scheme of two letters or more) takes the number only in place of {value} in the address; the demo
    // has no files, so any other command counts as a program found on the computer
    if (/^file:/i.test(cmd)) return 'This shortcut takes a number only when it starts a program or opens an address.';
    const address = /^[A-Za-z][A-Za-z0-9+.\-]+:/.test(cmd);
    if (address) { if (!cmd.includes('{value}')) return 'This shortcut opens an address, which takes no arguments.'; }
    else if (cmd.includes('{value}')) return '{value} goes in the arguments of a program, not in its name.';
    // where {value} stands in the arguments matters only for a program: an address takes the number in the address
    let quoted = false, embedded = false;
    for (let i = 0; !address && i < args.length; i++) {
      if (args[i] === '"') { let n = 0; for (let j = i - 1; j >= 0 && args[j] === '\\'; j--) n++; if (n % 2 === 0) quoted = !quoted; }
      else if (args.startsWith('{value}', i)) {
        const end = i + 7;
        if (quoted || (i > 0 && !/[ \t]/.test(args[i - 1])) || (end < args.length && !/[ \t]/.test(args[end]))) embedded = true;
        i = end - 1;
      }
    }
    if (embedded || quoted) return '{value} must be an argument of its own.';
    if (!/^-?[0-9]{1,15}(\.[0-9]{1,12})?$/.test(v)) return 'The value must be a plain number.';
    const scaled = (x) => { const [w, f = ''] = x.replace('-', '').split('.'); const n = BigInt(w + (f + '000000000000').slice(0, 12)); return x.startsWith('-') ? -n : n; };
    // the range as the agent saves it (ShortcutValues.Normalize): finite, within ±1e12, ordered, step >= 0.000001, and
    // rounded like .NET's Math.Round((decimal)x, 6): the double read as 15 significant digits, a tie to the even digit.
    // (Bounds of 16 or more digits, which the agent's double then rounds once more, are not copied.)
    const bound = (x) => {
      const d = Number.isFinite(+x) ? Math.min(Math.max(+x, -1e12), 1e12) : 0;
      if (d === 0) return 0n;
      const [m, e] = d.toExponential(14).split('e'), digits = BigInt(m.replace(/[-.]/g, '')), p = +e - 14 + 20;
      const n = p >= 0 ? digits * 10n ** BigInt(p) : digits / 10n ** BigInt(-p); // in 10^-20
      const unit = 10n ** 14n, r = n % unit;
      let q = n / unit;                                                              // in 10^-6
      if (2n * r > unit || (2n * r === unit && q % 2n === 1n)) q += 1n;
      return (m.startsWith('-') ? -q : q) * 1000000n;                                // in 10^-12, like scaled()
    };
    let min = bound(r.min ?? 0), max = bound(r.max ?? 100);
    if (max < min) [min, max] = [max, min];
    const s0 = +(r.step ?? 1), step = Number.isFinite(s0) && s0 > 0 ? bound(Math.max(s0, 0.000001)) : bound(1), n = scaled(v);
    if (n < min || n > max) return 'The value is outside the range.';
    if ((n - min) % step !== 0n) return 'The value is not on a step.';
    return null;
  }
  const cycles = {}, cyclePos = {}; // cycle keys: { target id, list } of the key that ran last, and its position in the list
  let muteKeys = ['mute']; // ids of the shortcuts whose command is builtin:mute; their state is the computer's

  // made-up OBS: streaming for a while, buttons and scenes work
  const dc = { muted: false, deaf: false, in: 'c1', sharing: null, chatIn: null, chatSeen: false, noteAt: now() - 60000 }; // a fixed time, as the agent's notifications have
  const obs = { streamingSince: now() - 754e3, recordingSince: 0, paused: false, scene: 'Desk', mic: false };
  function obsState() {
    return { enabled: true, control: true, snapshot: {
      connected: true, error: null, streaming: !!obs.streamingSince, streamMs: obs.streamingSince ? now() - obs.streamingSince : 0,
      recording: !!obs.recordingSince, recordPaused: obs.paused, recordMs: obs.recordingSince ? now() - obs.recordingSince : 0,
      scene: obs.scene, scenes: ['Desk', 'Camera', 'Screen share', 'BRB'], micMuted: obs.mic, micName: 'Mic/Aux' } };
  }

  // made-up Home Assistant entities; switching flips them
  const ha = {
    'light.desk': { name: 'Desk lamp', state: 'on' }, 'light.ceiling': { name: 'Ceiling', state: 'off' },
    'switch.coffee': { name: 'Coffee machine', state: 'off' }, 'sensor.office_temperature': { name: 'Office', state: '21.4', unit: '°C', deviceClass: 'temperature' },
    'sensor.office_humidity': { name: 'Humidity', state: '43', unit: '%', deviceClass: 'humidity' }, 'binary_sensor.front_door': { name: 'Front door', state: 'off', deviceClass: 'door' },
    'lock.front_door': { name: 'Door lock', state: 'locked' }, 'scene.movie': { name: 'Movie night', state: 'scening' },
    'person.asha': { name: 'Asha', state: 'home' }, 'person.ravi': { name: 'Ravi', state: 'not_home' },
    'sensor.outdoor_temperature': { name: 'Outside', state: '25.8', unit: '°C', deviceClass: 'temperature' },
    'sensor.window_battery': { name: 'Window sensor', state: '12', unit: '%', deviceClass: 'battery' },
    'media_player.living_room': { name: 'Living room', state: 'playing', media: { title: 'Night Drive', artist: 'Sam Rivera', volume: 0.28, previousTrack: true, nextTrack: true } },
    'script.play_music': { name: 'Play music', state: 'off' }, 'script.calm_music': { name: 'Calm music', state: 'off' },
    'script.music_for_an_hour': { name: 'Music for an hour', state: 'off' }, 'script.stop_music': { name: 'Stop music', state: 'off' },
    'script.play_podcast': { name: 'Play podcast', state: 'off' }, 'script.latest_episode': { name: 'Latest episode', state: 'off' },
    'input_select.music_mode': { name: 'Music mode', state: 'Calm' }, 'timer.music_hour': { name: 'Music timer', state: 'idle' },
    // when each automation last ran, as the agent sends it for an alerts card
    'automation.backup_failed': { name: 'Backup failed', state: 'on', fired: now() - 2 * 3600e3 },
    'automation.disk_space_low': { name: 'Disk space low', state: 'on', fired: now() - 3 * 86400e3 },
    'automation.dinner_call': { name: 'Dinner call', state: 'on' },
    'automation.door_announcement': { name: 'Someone at the door', state: 'on', fired: now() - 26 * 60e3 },
  };
  function haStates(ids) {
    const list = (ids.length ? ids : Object.keys(ha)).filter((id) => ha[id]).map((id) => ({ id, unit: null, deviceClass: null, icon: null, changed: now() - 6e5, ...ha[id] }));
    return { configured: true, error: null, entities: list };
  }
  function haToggle(id) {
    const e = ha[id];
    if (!e) return;
    if (id.startsWith('lock.')) e.state = e.state === 'locked' ? 'unlocked' : 'locked';
    else if (/^(light|switch)\./.test(id)) e.state = e.state === 'on' ? 'off' : 'on';
    else if (id.startsWith('media_player.')) e.state = e.state === 'playing' ? 'paused' : 'playing';
  }
  // the living room speaker's queue, for the Speaker card's track keys
  const haQueue = [['Night Drive', 'Sam Rivera'], ['Low Tide', 'Mira Okafor'], ['Paper Lanterns', 'The Quiet Hours']];
  function haSkip(id, next) {
    const media = ha[id]?.media;
    if (!media) return false;
    const at = Math.max(0, haQueue.findIndex(([title]) => title === media.title));
    [media.title, media.artist] = haQueue[(at + (next ? 1 : haQueue.length - 1)) % haQueue.length];
    return true;
  }

  const projectMode = new URLSearchParams(location.search).get('sample');
  const projectDay = (offset) => new Date(Date.UTC(2026, 11, 1 + offset)).toISOString().slice(0, 10);
  const projectMonths = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, i, 1)).toISOString().slice(0, 7));
  const holdings = [
    { ticker: 'TATAMOTORS', value: 261000, dayPct: 3.42, dayPnl: 6120, totalPct: 34.2 },
    { ticker: 'BEL', value: 137000, dayPct: 2.65, dayPnl: 2980, totalPct: 58.1 },
    { ticker: 'INFY', value: 218000, dayPct: -2.11, dayPnl: -3280, totalPct: -6.3 },
    { ticker: 'HDFCBANK', value: 296000, dayPct: 1.86, dayPnl: 4410, totalPct: 21.8 },
    { ticker: 'RELIANCE', value: 342000, dayPct: -.84, dayPnl: -1610, totalPct: 12.4 },
    { ticker: 'ITC', value: 194000, dayPct: 1.12, dayPnl: 1940, totalPct: 9.7 },
  ];
  const returns = [-1.8, 2.4, -4.2, 5.6, 1.2, -.6, 2.9, -2.3, 4.1, -1.1, 2.1].map((pct, i) =>
    ({ period: projectMonths[i + 1], pct, pnl: Math.round(pct * 20000), partial: i === 10 }));
  const agenda = (entries) => Array.from({ length: 7 }, (_, i) => ({
    date: projectDay(i), todos: entries[i]?.todos || [], due: entries[i]?.due || [],
  }));
  // the home server's control center, as the agent reads it (Projects/HomeServer.cs): names, states and numbers only
  const gib = 2 ** 30;
  const hsVitals = (r) => ({ cpuPct: null, cores: null, load1: null, cpuStatus: 'unknown', memPct: null, memUsed: null, memTotal: null,
    swapUsed: null, swapTotal: null, memStatus: 'unknown', tempC: null, tempWarn: null, tempStatus: 'unknown', rxBps: null, txBps: null,
    netStatus: 'unknown', uptimeSeconds: null, ...r });
  const PROJECT_SAMPLES = {
    'trackit-stocks': {
      value: 2237000, invested: 1785000, todayPnl: 20390, todayPct: .92, xirrPct: 18.4, totalPnl: 452000,
      totalPct: 25.3, lastMonth: returns[9], months: returns, marketOpen: true, asOfDate: projectDay(0),
      line: [179, 184, 181, 189, 182, 196, 201, 203, 210, 206, 219.5, 223.7].map((v, i) =>
        ({ period: projectMonths[i], value: v * 10000 })),
      movers: holdings, biggest: holdings.slice().sort((a, b) => b.value - a.value).slice(0, 5),
    },
    'trackit-cash': {
      today: 1240, week: 14960, month: 114780, categoryTotal: 114780,
      days: [1980, 2860, 1640, 3420, 1560, 2260, 1240].map((spent, i) => ({ date: projectDay(i - 6), spent })),
      categories: [['Rent', 38000, 33], ['Groceries', 17860, 16], ['EMI', 14800, 13], ['Dining out', 9920, 9],
        ['Fuel and travel', 7320, 6], ['Utilities', 5630, 5], ['Everything else', 21250, 18]].map(([name, total, pct]) => ({ name, total, pct })),
      categoriesThisMonth: [{ name: 'Groceries', total: 1240, pct: 100 }],
      recent: [['Groceries', 1240, 'expense', '••4821'], ['Fuel', 2000, 'expense', '••0937'], ['Dining out', 860, 'expense', '••4821'],
        ['Salary', 184000, 'income', '••4821'], ['Electricity', 2340, 'expense', '••4821'], ['Shopping', 3120, 'expense', '••0937']]
        .map(([category, amount, kind, account], i) => ({ date: projectDay(-Math.ceil(i / 2)), category, amount, kind, account })),
      balance: 632000, accounts: [{ name: 'Savings', last4: '4821', balance: 410000 }, { name: 'Current', last4: '0937', balance: 186000 },
        { name: 'Wallet', last4: null, balance: 36000 }],
      months: [121, 136, 109, 127, 148, 113].map((expense, i) =>
        ({ period: projectMonths[5 + i], income: (i === 3 ? 210 : 184) * 1000, expense: expense * 1000 })),
      savingPct: 38.6,
    },
    aidev: {
      projects: [{ project: 'phonebox', mode: 'running', now: 'Studio cards' }, { project: 'cadence', mode: 'running', now: 'Agenda rollover' },
        { project: 'export-invoice', mode: 'paused' }, { project: 'track-it', mode: 'draining', now: 'Holdings cache' }],
      waiting: [{ project: 'phonebox', title: 'Should Export Invoice start disabled?', overdue: true },
        { project: 'cadence', title: 'Carry unfinished todos into today?', dueAt: now() + 6e5, overdue: false }],
      running: [{ project: 'track-it', role: 'Builder', task: 'Track-IT ETag cache', account: 'claude-01', startedAt: now() - 84e4 },
        { project: 'cadence', role: 'Reviewer', task: 'Agenda rollover', account: 'codex-02', startedAt: now() - 18e4 }],
      slots: 3, queue: { ready: 4, blocked: 1, doneToday: 3, next: ['Spending categories', 'Monthly report export'] },
      shipped: [{ project: 'track-it', task: 'Holdings sort by day change', commit: '9f3c2a1', at: now() - 66e4 }],
      accounts: [{ label: 'Claude Max', fiveHourPct: 62, weekPct: 41, fiveHourResetAt: now() + 32e5, weekResetAt: now() + 86e6 },
        { label: 'Codex Pro', fiveHourPct: 92, fiveHourResetAt: now() + 16e5, weekPct: null }, { label: 'Gemini', runs24h: 6 }],
    },
    cadence: {
      top3: [{ title: 'Fix invoice footer', done: true, source: "It's a Plan" }, { title: 'Review monthly returns', source: 'Track-IT' },
        { title: 'Call the accountant', source: 'Cadence' }],
      today: { done: 3, total: 8, checkinDone: true, streak: 5 },
      week: agenda([{ todos: ['Book train tickets'], due: ['APP-338'] }, { todos: ['Dentist'] }, { due: ['Cycle ends'] }, {}, { todos: ['Weekly review'] }]),
      plate: [{ title: 'Pay the electricity bill', bucket: 'must' }, { title: 'Finish the agenda view', bucket: 'doing' },
        { title: 'Book the car service', bucket: 'leftover', moved: 4 }],
      goals: [{ title: 'Read six books', horizon: 'Quarter', progress: .33, pace: 'behind', paceTarget: .68 },
        { title: 'Ship Studio', horizon: 'Month', progress: .72, pace: 'ahead', paceTarget: .50 }],
      scorecard: [6.8, 7.1, 6.5, 7.4, 7.9, 7.2, 7.6, 7.4].map((average, i) => ({ week: 'W' + (42 + i), average })),
    },
    itsaplan: {
      counts: { late: 2, today: 3, urgent: 1, inProgress: 4, next7: 7 },
      today: [{ key: 'APP-212', title: 'Fix invoice PDF footer', priority: 3, bucket: 'late', due: projectDay(-2) },
        { key: 'TRK-90', title: 'Renew the API key', priority: 4, bucket: 'today', due: projectDay(0) },
        { key: 'APP-338', title: 'Finish the Cadence reader', priority: 2, bucket: 'doing', due: projectDay(2) }],
      cycle: { name: 'Cycle 14', daysLeft: 4, completed: 7, total: 12 },
      unread: 2, inbox: [{ kind: 'mention', text: 'Asha mentioned you on APP-212', at: now() - 720000, unread: true },
        { kind: 'comment', text: 'Ravi commented on APP-338', at: now() - 36e5, unread: true }],
      projects: [{ key: 'APP', name: 'Export Invoice', open: 12, late: 1 }, { key: 'TRK', name: 'Track-IT', open: 9, late: 1 }],
      initiatives: [{ name: 'GST e-invoicing', due: projectDay(9), health: 'at-risk', progress: 60 }],
    },
    ha: {
      climate: ['sensor.office_temperature', 'sensor.office_humidity', 'sensor.outdoor_temperature'].map((entity, i) =>
        ({ entity, hourly: Array.from({ length: 24 }, (_, hour) => [22, 44, 25][i] + Math.sin(hour / 4) * (i + 1)) })),
      attention: { updates: ['Home Assistant Core'], lowBattery: [{ name: 'Window sensor', pct: 12 }], unavailable: 1,
        unavailableNames: ['Porch light'], lastBackupAt: now() - 22 * 36e5 },
    },
    invoice: {
      monthTotal: 85000, fyTotal: 3935000, monthChangePct: (85 - 630) / 630 * 100, outstanding: 321500, outstandingCount: 7, overdue: 215500,
      overdueCount: 5, overdueBasis: 'due', currency: 'INR',
      ageing: [['CURRENT', 2, 106000], ['1-30', 1, 80000], ['31-60', 2, 94000], ['61-90', 1, 30000], ['90+', 1, 11500]]
        .map(([bucket, count, amount]) => ({ bucket, count, amount })),
      year: [360, 390, 430, 490, 470, 560, 520, 630, 85].map((total, i) =>
        ({ period: projectMonths[i + 3], gst: total * 425, export: total * 575 })),
      recent: [['0071', 'Nordlicht Trading', 84000, 'unpaid'], ['0070', 'Kiran Traders', 36500, 'part'], ['0069', 'Shree Exports', 52000, 'paid']]
        .map(([number, customer, amount, paid], i) => ({ number, customer, amount, paid, date: projectDay(-i - 1) })),
    },
    homeserver: {
      at: now() - 20000, status: 'critical',
      vitals: hsVitals({ cpuPct: 23.4, cores: 8, load1: 1.12, cpuStatus: 'healthy', memPct: 61.2, memUsed: 10 * gib, memTotal: 16 * gib,
        swapUsed: gib / 4, swapTotal: 8 * gib, memStatus: 'healthy', tempC: 78, tempWarn: 75, tempStatus: 'warning', rxBps: 182000,
        txBps: 64000, netStatus: 'healthy', uptimeSeconds: 14 * 86400 + 7 * 3600 }),
      storageStatus: 'warning',
      disks: [{ mount: '/', total: 500 * gib, used: 238 * gib, pct: 47.5, status: 'healthy', shared: false },
        { mount: '/home', total: null, used: null, pct: null, status: 'unknown', shared: true },
        { mount: '/srv/media', total: 3726 * gib, used: 3205 * gib, pct: 86, status: 'warning', shared: false }],
      servicesStatus: 'warning',
      services: [{ name: 'Notes API', status: 'warning', active: 'activating', result: 'exit-code', lastRun: now() - 120000, nextRun: null },
        { name: 'Forgejo', status: 'healthy', active: 'active', result: 'success', lastRun: now() - 3 * 864e5, nextRun: null },
        { name: 'Notes sync', status: 'healthy', active: 'active', result: 'success', lastRun: now() - 36e5, nextRun: now() + 18e5 },
        { name: 'Media scan', status: 'unknown', active: null, result: null, lastRun: null, nextRun: null }],
      containersStatus: 'critical', running: 3, stopped: 1, unhealthy: 1,
      containers: [{ name: 'ledger', status: 'critical', state: 'running', text: 'Up 2 hours (unhealthy)', required: true },
        { name: 'forgejo', status: 'healthy', state: 'running', text: 'Up 3 days (healthy)', required: true },
        { name: 'jellyfin', status: 'unknown', state: 'running', text: 'Up 3 days', required: true },
        { name: 'old-test', status: 'unknown', state: 'exited', text: 'Exited (0) 9 months ago', required: false }],
      missing: ['vault'],
      backupsStatus: 'critical',
      backups: [{ name: 'Photos backup', status: 'critical', lastSuccess: now() - 2 * 864e5, verified: null, result: 'failed' },
        { name: 'Notes backup', status: 'healthy', lastSuccess: now() - 5 * 36e5, verified: true, result: 'success' },
        { name: 'Forgejo dump', status: 'unknown', lastSuccess: null, verified: null, result: null }],
      apps: [{ name: 'Forgejo', icon: 'code', status: 'healthy' }, { name: 'Notes', icon: 'notes', status: 'warning' },
        { name: 'Jellyfin', icon: 'music', status: 'unknown' }, { name: 'Ledger', icon: 'ledger', status: 'critical' },
        { name: 'Vault', icon: 'home', status: 'critical' }, { name: 'System monitor', icon: 'cpu', status: 'unknown' }],
      problems: [['container', 'ledger', 'critical'], ['backup', 'Photos backup', 'critical'], ['missing', 'vault', 'critical'],
        ['storage', '/srv/media', 'warning'], ['service', 'Notes API', 'warning'], ['resource', 'Temperature', 'warning']]
        .map(([kind, name, status]) => ({ kind, name, status })),
    },
  };
  const PROJECT_EMPTY = {
    'trackit-stocks': { invested: 0, value: 0, months: [], movers: [], biggest: [] },
    'trackit-cash': { days: [], categories: [], categoriesThisMonth: [], recent: [], accounts: [], months: [] },
    aidev: { projects: [], waiting: [], running: [], queue: {}, shipped: [], accounts: [] },
    cadence: { top3: [], today: {}, week: agenda([]), plate: [], goals: [], scorecard: [] },
    itsaplan: { counts: {}, today: [], cycle: null, unread: 0, inbox: [], projects: [], initiatives: [] },
    ha: { climate: [], attention: { updates: [], lowBattery: [], unavailable: 0, unavailableNames: [], lastBackupAt: null } },
    invoice: { fyTotal: 0, outstanding: 0, outstandingCount: 0, ageing: [], year: [], recent: [] },
    // just after the control center wakes: nothing measured yet
    homeserver: { at: null, status: 'unknown', vitals: hsVitals({}), storageStatus: 'unknown', disks: [], servicesStatus: 'unknown',
      services: [], containersStatus: 'unknown', running: null, stopped: null, unhealthy: null, containers: [], missing: [],
      backupsStatus: 'unknown', backups: [], apps: [], problems: [] },
  };

  function demoProject(id) {
    if (!Object.prototype.hasOwnProperty.call(PROJECT_SAMPLES, id)) return { id, state: 'off' };
    if (projectMode === 'refused') return { id, state: 'refused', note: 'The service refused the key', data: null };
    if (projectMode === 'stale') return { id, state: 'unreachable', at: now() - 4 * 60000, data: PROJECT_SAMPLES[id] };
    return { id, state: 'ok', at: now(), data: projectMode === 'empty' ? PROJECT_EMPTY[id] : PROJECT_SAMPLES[id] };
  }

  const projectKeys = { trackit: 'trackIt', aidev: 'aiDev', cadence: 'cadence', itsaplan: 'itsAPlan', invoice: 'invoice', homeserver: 'homeServer' };
  const address = (url) => {
    try { return new URL(url).href.replace(/\/+$/, ''); }
    catch (_) { return String(url || '').trim().replace(/\/+$/, ''); }
  };

  function demoProjectSettings(config, saved) {
    for (const name of Object.values(projectKeys)) {
      const current = config.projects?.[name];
      if (!current) continue;
      const previous = saved?.projects?.[name];
      if (typeof current.key === 'string') {
        const key = current.key.trim();
        current.keySet = !!key;
        current.keyHint = key ? '…' + (key.length > 4 ? key.slice(-4) : '') : null;
      } else if (previous) {
        const same = address(current.url) === address(previous.url);
        current.keySet = same && previous.keySet === true;
        current.keyHint = current.keySet ? previous.keyHint : null;
      }
      delete current.key;
    }
    return config;
  }

  // made-up containers; start / stop / restart change them
  const containers = [
    { id: 'a1b2c3d4e5f6', name: 'shop-web-1', image: 'nginx:1.27', project: 'shop', state: 'running', status: 'Up 3 hours', health: null, cpu: 0.4, mem: '12MiB' },
    { id: 'b2c3d4e5f6a1', name: 'shop-api-1', image: 'node:22-alpine', project: 'shop', state: 'running', status: 'Up 3 hours (healthy)', health: 'healthy', cpu: 6.2, mem: '148MiB' },
    { id: 'c3d4e5f6a1b2', name: 'shop-db-1', image: 'postgres:17', project: 'shop', state: 'running', status: 'Up 3 hours', health: null, cpu: 1.1, mem: '86MiB' },
    { id: 'd4e5f6a1b2c3', name: 'shop-worker-1', image: 'node:22-alpine', project: 'shop', state: 'running', status: 'Up 12 minutes (unhealthy)', health: 'unhealthy', cpu: 31.5, mem: '402MiB' },
    { id: 'e5f6a1b2c3d4', name: 'redis', image: 'redis:7', project: null, state: 'exited', status: 'Exited (0) 2 days ago', health: null, cpu: null, mem: null },
  ];
  function docker() {
    const live = containers.map((c) => c.state === 'running' && c.cpu != null ? { ...c, cpu: Math.max(0.1, c.cpu * (0.8 + Math.random() * 0.4)) } : c);
    return { snapshot: { available: true, error: null, containers: live, updated: now() } };
  }

  // made-up calendar around the current time: one meeting is on now
  function calendar() {
    const day = new Date(new Date().toDateString()).getTime(), H = 3600e3, M = 60e3, t = now();
    const ev = (title, start, mins, cal, color, location, allDay = false) => ({ title, start, end: start + mins * M, allDay, location, calendar: cal, color });
    const work = '#60a5fa', home = '#34d399';
    const utcDay = (n) => { const d = new Date(); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate() + n); };
    return { updated: t - 4 * M, errors: [], events: [
      ev('Design review', t - 20 * M, 45, 'Work', work, 'Room 4'),
      ev('1:1 with Sam', t + 90 * M, 30, 'Work', work, null),
      ev('Gym', day + 18.5 * H, 60, 'Personal', home, null),
      ev('Release day', utcDay(1), 24 * 60, 'Work', work, null, true), // all-day: UTC midnight of the date, as the agent sends it
      ev('Sprint planning', day + 33.5 * H, 60, 'Work', work, 'Big room'),
      ev('Lunch with Alex', day + 36 * H, 60, 'Personal', home, 'Noodle bar'),
      ev('Dentist', day + 2 * 24 * H + 10 * H, 45, 'Personal', home, null),
    ].sort((a, b) => a.start - b.start) };
  }

  function quotas() {
    const n = now();
    return { providers: [
      { id: 'claude', name: 'Claude', plan: 'Max 5x', updatedAt: n - 120e3, extra: '', error: null, codex: null, source: 'local', limits: [
        { label: '5-hour session', percent: 34, resetsAt: n + 2.6 * 3600e3, windowSec: 18000 },
        { label: 'Weekly', percent: 52, resetsAt: n + 3.2 * 86400e3, windowSec: 604800 },
        { label: 'Weekly · Fable', percent: 9, resetsAt: n + 3.2 * 86400e3, windowSec: 604800 }] },
      { id: 'codex', name: 'Codex', plan: 'Pro', updatedAt: n - 300e3, extra: 'Credits: 1,250', error: null, source: 'local',
        codex: { model: 'Demo coding model', effort: 'high', totalTokens: 187000, totalInput: 150000, totalOutput: 37000, totalCached: 90000, totalReasoning: 12000, lastInput: 42000, contextWindow: 256000 }, limits: [
        { label: '5-hour session', percent: 12, resetsAt: n + 4.1 * 3600e3, windowSec: 18000 },
        { label: 'Weekly', percent: 27, resetsAt: n + 5.5 * 86400e3, windowSec: 604800 }] },
      { id: 'grok', name: 'Grok', plan: 'SuperGrok', updatedAt: n - 90e3, extra: 'Grok Build 28% · Grok Chat 13%', error: null, codex: null, source: 'local', limits: [
        { label: 'Weekly', percent: 41, resetsAt: n + 4.2 * 86400e3, windowSec: 604800 }] },
    ] };
  }

  function work() {
    const n = now();
    const s = (i, tool, name, status, mins, waitingFor = null) => ({ id: `${tool}:${i}`, tool, name, project: name, status, waitingFor, since: n - mins * 60e3, startedAt: n - 3 * 3600e3,
      pid: 4000 + i * 211, outcome: null, model: null, effort: null, totalTokens: null, inputTokens: null, outputTokens: null, cachedInputTokens: null, reasoningTokens: null,
      lastInputTokens: null, contextWindow: null, lastTool: null, turnStartedAt: null,
      ...(tool === 'codex' || tool === 'grok' ? { model: tool === 'grok' ? 'grok-demo' : 'Demo coding model', effort: 'high', totalTokens: 187000, inputTokens: 150000, outputTokens: 37000, cachedInputTokens: 90000, reasoningTokens: 12000, lastInputTokens: 42000, contextWindow: 256000, lastTool: 'read', turnStartedAt: n - 45000 } : {}) });
    const pr = (repo, number, title, ci = null, review = null, draft = false, author = null) => ({ repo, number, title, ci, review, draft, author, updated: n - (number % 9 + 1) * 3600e3 });
    // workbuddy rows carry the agent's own freshness (heartbeat and recent, judged on the
    // computer's clock): the lost-feed row shows the stale badge
    const wb = (i, name, status, mins, outcome = null, stale = false) => ({ ...s(i, 'workbuddy', name, status, mins),
      outcome, heartbeat: n - (stale ? 120e3 : 15e3), recent: !stale });
    return {
      sessions: [s(1, 'claude', 'api-gateway', 'busy', 4), s(2, 'claude', 'docs-site', 'waiting', 2, 'approve a file edit'), s(3, 'codex', 'mobile-app', 'busy', 11),
        s(4, 'claude', 'infra', 'shell', 1), s(5, 'claude', 'blog-engine', 'idle', 38), s(6, 'codex', 'data-pipeline', 'idle', 74), s(7, 'claude', 'design-system', 'idle', 125),
        s(8, 'cursor', 'phonebox', 'busy', 3), s(9, 'cursor', 'fueltrack', 'idle', 1), s(10, 'antigravity', 'phonebox', 'busy', 2), s(11, 'grok', 'desk-widget', 'busy', 6),
        wb(12, 'workbuddy-host', 'completed', 5, 'completed'), wb(13, 'night-build', 'failed', 22, 'failed'),
        wb(14, 'lost-feed', 'unknown', 4, null, true)],
      github: { user: 'octocat', notifications: 7, error: null, updatedAt: n - 90e3,
        reviewRequests: [pr('acme/api', 412, 'Rate limiter for public endpoints', null, null, false, 'hubot'), pr('acme/web', 1288, 'Dark mode for the dashboard', null, null, false, 'monalisa'),
          pr('acme/infra', 77, 'Move staging to a new region', null, null, false, 'hubot')],
        myPrs: [pr('acme/api', 409, 'Cache user sessions in Redis', 'SUCCESS', 'APPROVED'), pr('acme/web', 1281, 'Faster image uploads', 'PENDING'),
          pr('acme/cli', 53, 'New "deploy" command', 'FAILURE', 'CHANGES_REQUESTED'), pr('acme/docs', 210, 'Getting started rewrite', null, null, true)] },
      // the same hook state and approval switch the settings page's demo shows (/api/workbuddy/hook, the defaults)
      workbuddy: { installed: false, approvals: false, sessions: true },
    };
  }

  const PROCS = [['code', 'Visual Studio Code', 9, 6.2, 2100], ['chrome', 'Google Chrome', 14, 4.8, 3400], ['node', 'Node.js', 6, 3.9, 1200],
    ['claude', 'Claude', 7, 2.7, 1800], ['docker', 'Docker Desktop', 4, 2.1, 2600], ['spotify', 'Spotify', 5, 1.4, 420], ['discord', 'Discord', 6, 1.1, 610],
    ['explorer', 'Windows Explorer', 3, 0.9, 380], ['obs64', 'OBS Studio', 1, 0.8, 520], ['slack', 'Slack', 5, 0.6, 700], ['steam', 'Steam', 3, 0.4, 340],
    ['onedrive', 'Microsoft OneDrive', 1, 0.3, 120], ['python', 'Python', 2, 0.3, 160], ['figma', 'Figma', 3, 0.2, 640]];
  const DEMO_APPS = ['Calculator', 'Calendar', 'Figma', 'Finder', 'Mail', 'Maps', 'Music', 'Notes', 'OBS', 'Photos', 'Safari', 'Slack',
    'Spotify', 'System Settings', 'Terminal', 'Visual Studio Code', 'Xcode', 'Zoom']
    .map((name, i) => ({ id: 'demo-app-' + i, name, hue: (i * 47) % 360 }));
  const procs = () => ({ total: 312, groupCount: 141, groups: PROCS.map(([name, title, count, cpu, memMb]) =>
    ({ name, title, count, cpu: Math.round(cpu * rnd(0.8, 1.2) * 10) / 10, memMb, locked: name === 'explorer', hasIcon: false })) });
  function procDetail(name) {
    const p = PROCS.find((x) => x[0] === name) || PROCS[0];
    return { name: p[0], title: p[1], locked: p[0] === 'explorer', instances: Array.from({ length: p[2] }, (_, i) => ({
      pid: 4100 + i * 37, cpu: Math.round((p[3] / p[2]) * 10) / 10, memMb: Math.round(p[4] / p[2]), startedAt: now() - (i + 1) * 1800e3,
      locked: p[0] === 'explorer', session: p[0] === 'claude' && i < 3 ? ['api-gateway', 'docs-site', 'infra'][i] : null, window: null, args: i ? '--type=renderer' : null })) };
  }

  const ART = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300"><defs>' +
    '<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff5f6d"/><stop offset=".55" stop-color="#7b2ff7"/><stop offset="1" stop-color="#12c2e9"/></linearGradient>' +
    '<radialGradient id="s" cx=".5" cy=".42" r=".5"><stop offset="0" stop-color="#ffd86f"/><stop offset="1" stop-color="#ff6f61"/></radialGradient></defs>' +
    '<rect width="300" height="300" fill="url(#g)"/><circle cx="150" cy="130" r="70" fill="url(#s)"/><rect y="170" width="300" height="130" fill="#1b1037" opacity=".85"/>' +
    '<g stroke="#ff6fd8" stroke-width="3" opacity=".9">' + Array.from({ length: 9 }, (_, i) => `<line x1="0" y1="${180 + i * 14}" x2="300" y2="${180 + i * 14}"/>`).join('') +
    Array.from({ length: 13 }, (_, i) => `<line x1="150" y1="170" x2="${-300 + i * 75}" y2="300"/>`).join('') + '</g></svg>');

  // ---- router
  const DEMO_PHOTOS = [['ph1', '#f97316', '#7c3aed'], ['ph2', '#0ea5e9', '#22c55e'], ['ph3', '#ec4899', '#facc15'], ['ph4', '#14b8a6', '#1e3a8a']];
  // headlines as the agent sends them: no links, the phone opens one by its id
  const DEMO_FEEDS = () => [
    ['f1', 'A tiny e-ink weather station that runs for a year on one charge', 'Hackaday', 18],
    ['f2', 'Rust 2.0 roadmap: what changes for async code', 'Tech news', 47],
    ['f3', 'Why old phones make great desk dashboards', 'Blog', 95],
    ['f4', 'The James Webb telescope finds water in a young planetary system', 'Science', 160],
    ['f5', 'Ten keyboard shortcuts that save an hour a week', 'Tech news', 240],
    ['f6', 'Inside the factory that still makes film cameras', 'Hackaday', 420],
  ].map(([id, title, source, min]) => ({ id, title, source, published: now() - min * 60_000, openable: true }));
  // made-up words for the made-up first song, one line every few seconds (the Synced lyrics widget)
  const DEMO_LYRICS = [[0, ''], [8, 'Wires hum beneath the city glow'], [14, 'Every signal finds the way back home'], [21, 'Midnight circuit, keep me running'],
    [28, 'Static lights are slowly coming'], [36, ''], [44, 'Tracing streets in amber and in blue'], [51, 'Every window flickers into view'],
    [58, 'Midnight circuit, hold the current'], [65, 'Hearts in phase and nothing distant'], [73, 'Ooh, the line is open'], [80, 'Ooh, the night is spoken'],
    [88, ''], [96, 'Low tide lights across the harbour wall'], [103, 'Echoes answer every time I call'], [110, 'Midnight circuit, keep me running'],
    [117, 'Static lights are slowly coming'], [125, 'Midnight circuit'], [132, 'Keep me running'], [140, '']];
  // "pageId/widgetId", or "pageId/stackId:cardId" for a Smart Stack card (PanelWidgets.Find)
  const panelWidget = (c, key, type) => (c.pages || []).filter((p) => p.enabled !== false).flatMap((p) => (p.widgets || []).flatMap((w) =>
    // card-<i> counts every card, disabled ones too, like StackWidgets.Children and stack.js
    [[`${p.id}/${w.id}`, w], ...(w.type === 'stack' ? (w.options?.widgets || []).map((x, i) => [x, i]).filter(([x]) => x.enabled !== false)
      .map(([x, i]) => [`${p.id}/${w.id}:${x.id || `card-${i}`}`, x]) : [])]))
    .find(([k, w]) => w.type === type && k === key)?.[1];
  const consoleWidget = (c, key) => panelWidget(c, key, 'app-console');
  const DEMO_CONSOLE = { id: 'photoshop', label: 'Photoshop', keys: ['Brush', 'Eraser', 'Undo', 'Redo', 'Zoom in', 'Zoom out', 'Fit', 'Save'],
    dial: { left: true, right: true, press: true } };
  // the laptop voice's model in the demo: no file is downloaded; each read of the state moves a download on by half
  const demoVoice = { state: 'missing', progress: 0 };
  const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });
  const parse = (body) => { if (body == null || body === '') return null; try { return JSON.parse(body); } catch (_) { return String(body); } };

  // Control Deck preview data only. Native integrations live in the desktop agent.
  const deck = {
    platform: 'windows', hardwareLoading: false, mediaError: null, ducking: false, sleep: [],
    audio: { available: true, error: null, defaults:{'output:0':'speaker','output:1':'speaker','output:2':'speaker','input:0':'mic','input:1':'mic','input:2':'mic'}, devices: [
      { id: 'speaker', name: 'Desk speakers', direction: 'output', default: true, volume: 42, muted: false, peak: .45, channels: 2, canControl: true, channelVolumes:[42,42] },
      { id: 'headphones', name: 'Headphones', direction: 'output', default: false, volume: 60, muted: false, peak: .2, channels: 2, canControl: true, channelVolumes:[60,60] },
      { id: 'mic', name: 'Desk microphone', direction: 'input', default: true, volume: 75, muted: true, peak: .15, channels: 1, canControl: true, channelVolumes: null },
    ], sessions: [
      { id: 'spotify', name: 'Spotify', pid: 101, deviceId: 'speaker', volume: 65, muted: false, peak: .55 },
      { id: 'browser', name: 'Browser', pid: 102, deviceId: 'speaker', volume: 30, muted: false, peak: .25 },
    ] },
    media: [
      { id: 'spotify', name: 'Spotify', title: 'Midnight Circuit', playing: true, position: 61000, duration: 214000, canSeek: true, canShuffle: true, canRepeat: true, shuffle: false, repeat: 'None' },
      { id: 'browser', name: 'Browser', title: 'Engineering session', playing: false, position: 10000, duration: 600000, canSeek: true, canShuffle: false, canRepeat: false, shuffle: false, repeat: 'None' },
    ],
    monitors: [{ id: 'display', name: 'Desk display', brightness: 60, width: 2560, height: 1440, hz: 144 }],
    powerPlans: [{ id: 'balanced', name: 'Balanced', kind: 'power-plan', state: 'Active', available: true }, { id: 'performance', name: 'High performance', kind: 'power-plan', state: 'Available', available: true },
      { id: 'saver', name: 'Power saver', kind: 'power-plan', state: 'Available', available: true }], midi: [],
  };
  const actionState = {}; // what a configured control last did: "Running", "Finished", "Stopped"…
  // the agent's audio backend: Windows Core Audio, or pactl on Linux (__demoPulse); otherwise the system output only
  const basicDeckAudio = () => (window.__demoOs || 'windows') !== 'windows' && !window.__demoPulse;
  async function deckState() {
    const c = await config(), controls = c.controls || {};
    // the output device follows the computer's volume, and the first player is the one in /api/state
    Object.assign(deck.audio.devices[0], { volume: audio.volume, muted: audio.muted });
    Object.assign(deck.media[0], { title: TRACKS[player.track][0], playing: player.playing, position: position(), duration: TRACKS[player.track][3] });
    // like PortableDeckNative without pactl (macOS, or Linux without it): only the system output, no app sessions, no
    // microphones. With pactl (__demoPulse) Linux reports every device and application stream, as Windows does; once
    // pactl has answered, a sound server that stops answering (__demoPulse = 'down') makes audio unavailable.
    const portable = basicDeckAudio();
    const deckAudio = window.__demoPulse === 'down' ? { available: false, error: 'The sound server did not answer (pactl)', devices: [], sessions: [] }
      : portable ? { ...deck.audio, sessions: [], devices: [{ id: 'default', name: 'System output', direction: 'output',
        default: true, volume: audio.volume, muted: audio.muted, peak: 0, channels: 1, canControl: true }] } : deck.audio;
    return { ...deck, audio: deckAudio, allowListening: !!controls.allowListening, allowPower: !!controls.allowPower,
      // ControlDeck.Describe / DescribeShortcut: ids, labels and kinds only
      actions: (controls.actions || []).filter((a) => a.enabled !== false).map((a) => ({ id: a.id, name: a.label, kind: a.kind, state: actionState[a.id] ?? (/^(app|project|shortcut|focus)$/.test(a.kind) ? (c.shortcuts.some((x) => x.id === a.target) ? 'Ready' : 'Shortcut is missing') : null),
        available: !/^(app|project|shortcut|focus)$/.test(a.kind) || c.shortcuts.some((x) => x.id === a.target) })),
      shortcuts: (c.shortcuts || []).map((x) => ({ id: x.id, name: x.label, kind: { 'builtin:keys': 'keys', 'builtin:text': 'text', 'builtin:macro': 'macro' }[x.cmd] || (String(x.cmd).startsWith('builtin:') ? 'shortcut' : 'app'), state: null, available: true })),
      profiles: (controls.profiles || []).map((x) => ({ id: x.id, name: x.label, kind: 'profile', state: null, available: true })),
      micsToUnmute: portable ? 0 : deck.audio.devices.filter((d) => d.direction === 'input' && deckReopen.has(d.id)).length };
  }
  const deckLeases = new Map();
  // ControlDeck._micsToReopen (#645): the microphones panic or "Mics off" closed while they were open; a held
  // push-to-talk key's own opening does not count, like MicrophoneLeases.AbandonAll's originals
  const deckReopen = new Set();
  const closeMics = () => {
    const held = new Map([...deckLeases.values()].map((l) => [l.mic.id, l.muted]));
    deckLeases.clear();
    deck.audio.devices.filter((d) => d.direction === 'input').forEach((d) => {
      if (!(held.has(d.id) ? held.get(d.id) : d.muted)) deckReopen.add(d.id);
      d.muted = true;
    });
  };
  // one made-up OBS behind both the OBS widget (/api/obs) and the Control Deck's OBS widgets (/api/controls/obs)
  const deckObsExtra = { inputs: [{ id: 'Desktop Audio', name: 'Desktop Audio', volume: 70, muted: false }, { id: 'Mic/Aux', name: 'Mic/Aux', volume: 80, muted: false }],
    sources: { Desk: [{ id: 1, name: 'Webcam', enabled: true }, { id: 2, name: 'Screen capture', enabled: true }, { id: 3, name: 'Lower third', enabled: false }],
      Camera: [{ id: 4, name: 'Webcam', enabled: true }], 'Screen share': [{ id: 5, name: 'Screen capture', enabled: true }], BRB: [{ id: 6, name: 'Be right back card', enabled: true }] },
    transitions: [{ transitionName: 'Fade', transitionKind: 'fade_transition' }, { transitionName: 'Cut', transitionKind: 'cut_transition' }], transition: 'Fade', duration: 300, replayActive: false, cameraActive: false };
  function deckObsState() {
    const o = obsState().snapshot, x = deckObsExtra;
    x.inputs[1].muted = obs.mic; // the microphone the OBS widget mutes
    return { connected: true, scene: o.scene, scenes: o.scenes, inputs: x.inputs, sources: x.sources[o.scene] || [], streaming: o.streaming, recording: o.recording, recordPaused: o.recordPaused,
      streamMs: o.streamMs, recordMs: o.recordMs, transitions: x.transitions, transition: x.transition, duration: x.duration, replayAvailable: true, replayActive: x.replayActive, cameraAvailable: true, cameraActive: x.cameraActive };
  }
  function obsAct(action, scene) {
    if (action === 'stream') obs.streamingSince = obs.streamingSince ? 0 : now();
    else if (action === 'record') { obs.recordingSince = obs.recordingSince ? 0 : now(); obs.paused = false; }
    else if (action === 'pause') { if (obs.recordingSince) obs.paused = !obs.paused; }
    else if (action === 'mic') obs.mic = !obs.mic;
    else if (action === 'scene') { if (obsState().snapshot.scenes.includes(scene)) obs.scene = scene; }
    else return false;
    return true;
  }
  const spotifyId = (i) => 'spotify:track:' + String(i).padStart(22, '0');
  const spotifyTrack = (i) => ({ id: spotifyId(i), name: TRACKS[i][0], artist: TRACKS[i][1], image: 'https://i.scdn.co/image/demo' + i });
  const deckSpotify = () => ({ connected: true, current: spotifyTrack(player.track), playing: player.playing,
    queue: TRACKS.map((_, i) => i).filter((i) => i !== player.track).map(spotifyTrack) });
  // Plex: queue item ids are digit strings, and a track carries no cover
  const plexId = (i) => String(9000 + i);
  const plexTrack = (i) => ({ id: plexId(i), name: TRACKS[i][0], artist: TRACKS[i][1] });
  const deckPlex = () => ({ connected: true, current: plexTrack(player.track), playing: player.playing,
    queue: TRACKS.map((_, i) => i).filter((i) => i !== player.track).map(plexTrack) });
  async function controlCommand(kind, q) {
    const id = q.get('id'), op = q.get('op'), value = q.has('value') ? +q.get('value') : null;
    const c = await config();
    if (kind === 'device' || kind === 'session') {
      // the first output follows the computer's volume (/api/volume, the mute key): start from its current state, so a
      // mute-only command keeps the volume and a volume-only one keeps the mute
      Object.assign(deck.audio.devices[0], { volume: audio.volume, muted: audio.muted });
      // like PortableDeckNative without pactl: the only device is "default", the system output (deckState's first
      // device), with no sessions and no per-channel volume
      const portable = basicDeckAudio();
      const item = portable ? (kind === 'device' && id === 'default' && op !== 'left' && op !== 'right' ? deck.audio.devices[0] : null)
        : (kind === 'device' ? deck.audio.devices : deck.audio.sessions).find(x => x.id === id);
      if (!item) return { ok: false, error: 'Device unavailable' };
      if (value != null) {
        if(kind==='device' && (op==='left'||op==='right'))item.channelVolumes[op==='left'?0:1]=value;
        else item.volume = Math.max(0, Math.min(100, value));
      }
      if (q.has('muted')) { item.muted = q.get('muted') === 'true'; if (kind === 'device') deckReopen.delete(item.id); }
      if (item === deck.audio.devices[0]) Object.assign(audio, { volume: item.volume, muted: item.muted });
    } else if (kind === 'default') {
      const item = deck.audio.devices.find(d => d.id === id); if (!item) return { ok: false, error: 'Device unavailable' };
      const roles=op==='media'?[1]:op==='communications'?[2]:op==='console'?[0]:[0,1,2];
      for(const role of roles)deck.audio.defaults[item.direction+':'+role]=id;
      if(roles.includes(1))deck.audio.devices.filter(d => d.direction === item.direction).forEach(d => d.default = d.id === id);
    } else if (kind === 'media') {
      const item = deck.media.find(m => m.id === id); if (!item) return { ok: false, error: 'Player unavailable' };
      if (item === deck.media[0]) { if (['playpause', 'next', 'prev', 'seek'].includes(op)) mediaAction(op, value); }
      else if (op === 'playpause') item.playing = !item.playing;
      else if (op === 'seek') item.position = value;
      if (op === 'shuffle') item.shuffle = !!value;
      if (op === 'repeat') item.repeat = ['None', 'Track', 'List'][value];
    } else if (kind === 'ptt') {
      if (op === 'begin') {
        const mic = deck.audio.devices.find(d => d.id === id && d.direction === 'input'); if (!mic) return { ok: false, error: 'No microphone' };
        const lease = 'demo-' + Math.random(); deckLeases.set(lease, { mic, muted: mic.muted }); mic.muted = false;
        return { ok: true, lease };
      }
      const lease = deckLeases.get(q.get('lease')); if (!lease) return { ok: false, error: 'Expired lease' };
      if (op === 'end') { lease.mic.muted = lease.muted; deckLeases.delete(q.get('lease')); }
    } else if (kind === 'duck') deck.ducking = op !== 'off';
    else if (kind === 'brightness') deck.monitors[0].brightness = Math.max(0, Math.min(100, value));
    else if (kind === 'panic') { closeMics(); deck.audio.devices.forEach(d => d.muted = true); audio.muted = true; }
    else if (kind === 'mics-on') {
      // ControlDeck.MicsOn: only the microphones panic or "Mics off" closed
      const mics = deck.audio.devices.filter((d) => d.direction === 'input' && deckReopen.has(d.id));
      if (!mics.length || basicDeckAudio()) return { ok: false, error: 'No microphone muted by PhoneBox to unmute', mics: 'none' };
      mics.forEach((d) => { d.muted = false; deckReopen.delete(d.id); });
      return { ok: true, mics: 'unmuted' };
    }
    else if (kind === 'mics-camera-off') {
      // ControlDeck.MicsCameraOff: the microphones only, then the OBS virtual camera (not connected when OBS is off)
      // like the agent, held push-to-talk leases are dropped first, so ending one can't reopen a microphone
      closeMics();
      if (c.obs?.enabled === false) return { ok: false, error: 'Microphones muted · Camera not turned off: OBS is not connected', mics: 'muted', camera: 'not-connected' };
      const camera = deckObsExtra.cameraActive ? 'stopped' : 'off'; deckObsExtra.cameraActive = false;
      return { ok: true, mics: 'muted', camera };
    }
    else if (kind === 'sleep') deck.sleep = value ? [{ id, at: now() + value * 60000 }] : [];
    else if (kind === 'power-plan') {
      if (!deck.powerPlans.some(x => x.id === id)) return { ok: false, error: 'Power plan unavailable' };
      deck.powerPlans.forEach(x => x.state = x.id === id ? 'Active' : 'Available');
    } else if (kind === 'profile') {
      if (!(c.controls?.profiles || []).some(x => x.id === id)) return { ok: false, error: 'Profile unavailable' };
    } else if (kind === 'action') {
      // "shortcut:<id>" runs one of the settings' shortcuts; anything else is a configured control
      if (id?.startsWith('shortcut:')) return c.shortcuts.some(x => x.id === id.slice(9)) ? { ok: true } : { ok: false, error: 'Configured shortcut is missing' };
      const a = (c.controls?.actions || []).find(x => x.id === id); if (!a) return { ok: false, error: 'Control is not configured' };
      if (a.enabled === false && !(op === 'stop' && /^(task|server|sound|radio)$/.test(a.kind))) return { ok: false, error: 'Control is disabled' };
      if (a.kind === 'server') actionState[id] = op === 'stop' ? 'Stopped' : 'Running';
      else if (a.kind === 'task') { if (op === 'stop') actionState[id] = 'Stopped'; else { actionState[id] = 'Running'; setTimeout(() => { actionState[id] = 'Finished'; }, 4000); } }
      else if (a.kind === 'radio') {
        const stop = op === 'stop' || (op === 'toggle' && actionState[id] === 'Playing');
        for (const r of (c.controls?.actions || []).filter(x => x.kind === 'radio')) actionState[r.id] = 'Stopped';
        if (!stop) actionState[id] = 'Playing';
      }
      else if (a.kind === 'sound') { if (op === 'stop') delete actionState[id]; else actionState[id] = 'Playing'; }
    } else if (kind === 'sound-stop') { for (const a of c.controls?.actions || []) if ((!id || a.id === id) && actionState[a.id] === 'Playing') delete actionState[a.id]; }
    else if (kind === 'power-arm' || kind === 'power') return { ok: false, error: 'Power controls are disabled in desktop settings' };
    else if (!['desktop', 'lock', 'monitor-off'].includes(kind)) return { ok: false, error: 'Unknown control' };
    return { ok: true };
  }

  async function handle(method, path, q, body, headers) {
    if (path === '/api/controls/obs') return json(deckObsState());
    if (path.startsWith('/api/controls/obs/') && method === 'POST') {
      // ObsMonitor.DeckAct: only when a widget allows control, and only for inputs, sources and scenes OBS really has
      if (!allows(await config(), isObs)) return json({ ok: false, error: "Enable OBS control in the widget's desktop settings" });
      const action = path.split('/').pop(), id = q.get('id'), value = q.has('value') ? +q.get('value') : null, enabled = q.has('enabled') ? q.get('enabled') === 'true' : null;
      const x = deckObsExtra, input = x.inputs.find((i) => i.id === id), source = (x.sources[obs.scene] || []).find((i) => String(i.id) === id);
      const refused = json({ ok: false, error: 'OBS refused this control' });
      if (action === 'volume') { if (!input || !(value >= 0 && value <= 100)) return refused; input.volume = value; }
      else if (action === 'mute') { if (!input || enabled == null) return refused; input.muted = enabled; if (input === x.inputs[1]) obs.mic = enabled; }
      else if (action === 'scene') { if (!obsAct('scene', id) || obs.scene !== id) return refused; }
      else if (action === 'source') { if (!source || enabled == null) return refused; source.enabled = enabled; }
      else if (action === 'transition') { if (!x.transitions.some((t) => t.transitionName === id)) return refused; x.transition = id; }
      else if (action === 'duration') { if (!(value >= 50 && value <= 10000)) return refused; x.duration = value; }
      else if (action === 'record' || action === 'pause' || action === 'stream') obsAct(action);
      else if (action === 'replay') x.replayActive = !x.replayActive;
      else if (action === 'save-replay') { if (!x.replayActive) return refused; }
      else if (action === 'camera') x.cameraActive = !x.cameraActive;
      else return refused;
      return json({ ok: true });
    }
    if (path === '/api/controls/plex/state') return json(deckPlex());
    if (path === '/api/controls/plex/check') return json(deckPlex());
    if (path === '/api/controls/plex/playlists') return json([{ id: '12', name: 'Chill' }, { id: '13', name: 'Focus' }]);
    if (path.startsWith('/api/controls/plex/action/') && method === 'POST') {
      const action = path.split('/').pop();
      if (action === 'play-queued') {
        const i = TRACKS.findIndex((_, n) => plexId(n) === q.get('id'));
        if (i < 0 || i === player.track) return json({ ok: false, error: 'That queue item is no longer available' });
        Object.assign(player, { track: i, posMs: 0, at: now(), playing: true });
      } else if (action !== 'playlist') return json({ ok: false, error: 'Unknown Plex control' });
      return json({ ok: true });
    }
    if (path === '/api/controls/spotify/state') return json(deckSpotify());
    if (path.startsWith('/api/controls/spotify/action/') && method === 'POST') {
      const action = path.split('/').pop();
      if (action === 'play-queued') {
        const i = TRACKS.findIndex((_, n) => spotifyId(n) === q.get('id'));
        if (i < 0 || i === player.track) return json({ ok: false, error: 'That queue item is no longer available' });
        Object.assign(player, { track: i, posMs: 0, at: now(), playing: true });
      } else if (action !== 'favorite' && action !== 'playlist') return json({ ok: false, error: 'Unknown Spotify control' });
      return json({ ok: true });
    }
    if (path === '/api/controls/spotify/connect') return json({ error: 'Spotify sign-in needs the installed computer agent' }, 400);
    if (path === '/api/controls/spotify/disconnect') return json({ ok: true });
    if (path === '/api/controls/capture') return json({ id: 'profile-' + Date.now().toString(36), label: 'Captured preview profile',
      levels: [...deck.audio.devices.map((d) => ({ kind: 'device', id: d.id, volume: d.volume, muted: d.muted })), ...deck.audio.sessions.map((d) => ({ kind: 'session', id: d.id, volume: d.volume, muted: d.muted }))],
      actions: [], output: null, input: null, defaults: { ...deck.audio.defaults } });
    if (path.startsWith('/api/controls/task-output/')) return new Response(actionState[decodeURIComponent(path.split('/').pop())] ? '> made-up output: the demo runs no commands\n' : '', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    if (path === '/api/controls/state') return json(await deckState());
    // only ids and peaks, as the agent's /api/controls/levels (#793): the meters move between state requests
    if (path === '/api/controls/levels') {
      const audio = (await deckState()).audio || {};
      const wobble = (p) => Math.max(0, Math.min(1, (Number(p) || 0) * (0.8 + 0.4 * Math.random())));
      return json({ devices: (audio.devices || []).map((d) => ({ id: d.id, peak: wobble(d.peak) })),
        sessions: (audio.sessions || []).map((x) => ({ id: x.id, peak: wobble(x.peak) })) });
    }
    if (path.startsWith('/api/controls/command/') && method === 'POST') return json(await controlCommand(path.split('/').pop(), q));
    if (path === '/api/state') return json(state(q.has('ev') ? +q.get('ev') : null));
    if (path === '/api/config') return json({ version: cfgVersion(), config: publicConfig(await config()) });
    if (path.startsWith('/api/widget/') && path.endsWith('/note') && method === 'POST') {
      const parts = path.split('/');
      const pageId = decodeURIComponent(parts[3]);
      const widgetId = decodeURIComponent(parts[4]);
      const c = await config();
      const pg = (c.pages || []).find((p) => p.id === pageId);
      const w = pg && (pg.widgets || []).find((x) => x.id === widgetId);
      if (!w || w.type !== 'note') return json({ error: 'option not allowed' }, 400);
      w.options = { ...(w.options || {}), text: q.get('text') || '' };
      store.set('pb-demo-config', c);
      store.set('pb-demo-version', cfgVersion() + 1);
      return json({ version: cfgVersion() });
    }
    if (path.startsWith('/api/widget/') && path.endsWith('/discord-favorite') && method === 'POST') {
      const parts = path.split('/');
      const c = await config();
      const pg = (c.pages || []).find((p) => p.id === decodeURIComponent(parts[3]));
      const w = pg && (pg.widgets || []).find((x) => x.id === decodeURIComponent(parts[4]));
      if (!w || w.type !== 'discord') return json({ error: 'option not allowed' }, 400);
      if (!/^\d+$/.test(q.get('version') || '')) return json({ error: 'version is missing' }, 400);
      if (+q.get('version') !== cfgVersion()) return json({ error: 'changed' }, 409); // over newer settings, as in the agent
      const key = q.get('kind') === 'guild' ? 'favGuilds' : q.get('kind') === 'channel' ? 'favChannels' : null;
      if (!key) return json({ error: 'kind must be guild or channel' }, 400);
      const id = q.get('id') || '';
      const list = (w.options?.[key] || []).filter((x) => x !== id);
      w.options = { ...(w.options || {}), [key]: q.get('on') === 'false' ? list : [...list, id] };
      store.set('pb-demo-config', c);
      store.set('pb-demo-version', cfgVersion() + 1);
      return json({ version: cfgVersion() });
    }
    if (path === '/api/volume' && method === 'POST') {
      // the agent answers with the new volume state (AudioSnapshot)
      const op = q.get('op'), level = q.has('level') ? +q.get('level') : null;
      if (op === 'mute') audio.muted = !audio.muted;
      else if (op === 'up' || op === 'down') audio.volume = Math.max(0, Math.min(100, audio.volume + (op === 'up' ? 5 : -5)));
      else if (Number.isFinite(level)) audio.volume = Math.max(0, Math.min(100, Math.round(level)));
      else return json({}, 400);
      return json({ ...audio });
    }
    // a Now playing or Synced lyrics widget on screen asks for a fresh reading (the agent's GET /api/media, #523)
    if (path === '/api/media' && method === 'GET') return json({ media: state(null).media });
    if (path.startsWith('/api/media/') && method === 'POST') return json({}, mediaAction(path.slice(11), q.has('ms') ? +q.get('ms') : null) ? 200 : 400);
    if (path === '/api/procs/kill' && method === 'POST') {
      // KillResult; refused unless an enabled page has a processes widget that allows it (AgentConfig.AllowKill)
      const c = await config(), allowed = (c.pages || []).filter((p) => p.enabled !== false).some((p) => widgets({ pages: [p] }).some((w) => w.type === 'processes' && w.options?.allowKill !== false));
      if (!allowed) return json({ killed: 0, failed: 0, error: 'Terminating processes is disabled in the settings' }, 403);
      const i = PROCS.findIndex((x) => x[0] === q.get('name'));
      if (q.has('pid')) { const g = PROCS.find((x) => procDetail(x[0]).instances.some((n) => n.pid === +q.get('pid'))); if (g && g[0] !== 'explorer' && g[2] > 1) { g[2]--; return json({ killed: 1, failed: 0, error: null }); } if (g && g[0] !== 'explorer') { PROCS.splice(PROCS.indexOf(g), 1); return json({ killed: 1, failed: 0, error: null }); } }
      else if (i >= 0 && PROCS[i][0] !== 'explorer') { const [g] = PROCS.splice(i, 1); return json({ killed: g[2], failed: 0, error: null }); }
      return json({ killed: 0, failed: 0, error: i >= 0 || q.has('pid') ? 'That process is protected' : 'No such process' }, 409);
    }
    if (path.startsWith('/api/run/') && method === 'POST') {
      // on / off keys flip in the demo; the mute key mutes the made-up computer
      const id = decodeURIComponent(path.slice(9)), shortcuts = (await config()).shortcuts;
      let sc = shortcuts.find((s) => s.id === id);
      // ?hold=: read once, like the agent's bool binding ("True" is true), for the value check and the long press
      const hold = (q.get('hold') || '').toLowerCase() === 'true';
      // ?value=: only a key that starts a program or opens an address and has a range takes a number, inside it and on
      // a step from its lowest; never with a long press (the agent's own check, ShortcutValues; no rate limit here)
      if (sc && q.has('value')) {
        const refused = valueRefusal(sc, q.get('value'), hold);
        if (refused) return json({ error: refused }, 400);
      }
      // ?hold=true runs the key's long-press shortcut instead (the agent resolves it; the phone sends only the held key's id)
      if (sc && hold) sc = sc.longPress && sc.longPress !== sc.id ? shortcuts.find((s) => s.id === sc.longPress) : null;
      if (!sc) return json({ title: 'An error occurred while processing your request.', status: 500, detail: 'unknown shortcut' }, 500);
      if (sc.cmd === 'builtin:cycle') {
        const list = JSON.stringify(sc.cycle || []), n = (sc.cycle || []).length;
        if (cyclePos[sc.id]?.list !== list) cyclePos[sc.id] = { list, at: -1 }; // an edited list starts over
        if (n) { const at = cyclePos[sc.id].at = (cyclePos[sc.id].at + 1) % n; cycles[sc.id] = { target: sc.cycle[at], list }; }
      }
      else if (sc.cmd === 'builtin:mute') audio.muted = !audio.muted;
      else if (sc.toggle) toggles[sc.id] = !toggles[sc.id];
      return json({});
    }
    if (path === '/api/quotas') return json(quotas());
    // made-up recent messages and steps of a Claude Code session (the real ones come from its chat file, and only when switched on)
    if (path === '/api/work/conversation') {
      const n = Date.now();
      return json({ enabled: true,
        messages: [
          { role: 'user', text: 'Add a retry to the upload helper', at: n - 9 * 60e3 },
          { role: 'assistant', text: 'I added three retries with a short pause between them and a test for the failing case.', at: n - 7 * 60e3 },
          { role: 'user', text: 'Does it also cover timeouts?', at: n - 2 * 60e3 },
          { role: 'assistant', text: 'Yes, a timeout counts as a failed attempt and is retried the same way.', at: n - 60e3 },
        ],
        steps: [
          { tool: 'Read', detail: 'upload.js', at: n - 8 * 60e3, running: false },
          { tool: 'Edit', detail: 'upload.js', at: n - 7 * 60e3, running: false },
          { tool: 'Bash', detail: 'npm', at: n - 20e3, running: true },
        ] });
    }
    if (path === '/api/calendar') return json(calendar());
    if (path === '/api/docker') return json({ ...docker(), control: allows(await config(), (t) => t === 'docker') });
    // the MQTT widget: the state, the time of the last message and a kind of error, as the agent answers (never the broker or a topic)
    if (path === '/api/mqtt/status') { const c = await config(); return json(c.mqtt?.enabled === false ? { state: 'off', lastMessageAt: null, errorKind: null } : { state: 'connected', lastMessageAt: now() - 4000, errorKind: null }); }
    // an MQTT widget's action: allowed only for a widget that lists it with control on, as the agent checks. The demo has
    // no broker: a toggle's or a slider's state key takes the new state, as a device that reports it back would
    if (path.startsWith('/api/mqtt/action/') && method === 'POST') {
      const c = await config();
      const id = decodeURIComponent(path.slice('/api/mqtt/action/'.length));
      const a = (c.mqtt?.actions || []).find((x) => x && x.id === id);
      // the asking widget only ("pageId/widgetId", or "pageId/stackId:cardId", card-<i> for a card without an id), on an
      // enabled page, as PanelWidgets.Find
      const asking = panelWidget(c, q.get('widget'), 'mqtt');
      if (!a || !asking || !mqttControls(asking) || !mqttListed(asking).includes(id)) return json({ error: 'This action is not on an MQTT widget that may control it.', code: 'not-allowed' }, 403);
      const value = q.get('value');
      const kind = a.kind || 'button';
      if (kind !== 'slider' && value !== null) return json({ error: 'This action takes no value.', code: 'value' }, 400);
      // the new state reaches the other tabs too, as a pushed value does
      const setState = (data) => { if (!a.stateKey) return; setPush(a.stateKey, data); bc.postMessage({ type: 'push', key: a.stateKey, value: data, ttl: null }); };
      if (kind === 'toggle') {
        const item = livePush()[a.stateKey]; // an expired state is no state
        if (!item) return json({ error: 'The state of this toggle is not known yet.', code: 'state-unknown' }, 409);
        let d = item.data; if (d && typeof d === 'object' && 'value' in d) d = d.value;
        const on = d === true || (typeof d === 'number' && d !== 0) || (typeof d === 'string' && d.length > 0 && !['0', 'false', 'off', 'no'].includes(d.toLowerCase()));
        // the state a device would report back, not the message itself: {"state":"OFF"} is a message, not "off"
        setState(!on);
      } else if (kind === 'slider') {
        if (value === null || !/^-?[0-9]{1,15}(\.[0-9]{1,12})?$/.test(value)) return json({ error: 'The value must be a plain number, such as 37 or -2.5.', code: 'value' }, 400);
        const { min, max, step } = mqttRange(a.range);
        // as ShortcutValues.Clamp, which counts in decimals: into the range, to the nearest step (a half step rounds up),
        // and one step back if that step is past the top. Here in whole numbers of the smallest decimal the bounds, the
        // step and the value use, so 0.15 with a 0.1 step is 2 steps (0.2) and 0.1 steps end on 0.3, not 0.30000000000000004
        const decimals = Math.min(12, Math.max(...[min, max, step, value].map((x) => (String(x).split('.')[1] || '').length)));
        const scale = 10 ** decimals, whole = (x) => Math.round(+x * scale);
        const [lo, hi, st] = [whole(min), whole(max), whole(step)];
        let n = lo + Math.round((Math.min(hi, Math.max(lo, whole(value))) - lo) / st) * st;
        if (n > hi) n -= st;
        setState(n / scale);
      }
      return json({ ok: true });
    }
    if (path === '/api/obs') { const c = await config(); return json({ ...obsState(), enabled: c.obs?.enabled !== false, control: widgets(c).some((w) => w.type === 'obs' && w.options?.control === true) }); }
    if (path === '/api/discord') {
      const c = await config();
      // who is in Lounge: only when a widget that shows channels wants it, as the agent does (DiscordFavorites.WantedRooms)
      const lounge = shownWidgets(c).some((w) => w.type === 'discord' && w.options?.channels !== false
        && ((w.options?.favChannels || []).includes('c3') || ((w.options?.favGuilds || []).includes('g1') && !(w.options?.favChannels || []).includes('c1'))));
      if (!dcOn(c)) return json({ enabled: false, share: false, shareState: false, chat: false, chatUnread: false, control: false, joinControl: false, widgetControl: false, snapshot: null });
      return json({ enabled: true, share: dcShare(c), shareState: dcShareState(c), chat: dcChat(c), chatUnread: dcChat(c) && !dc.chatSeen, control: dcVoice(c), joinControl: dcVoice(c, 'join'), widgetControl: dcControl(c), snapshot: {
        connected: true, error: null, user: 'demo', muted: dc.muted, deafened: dc.deaf, channelId: dc.in, channelName: dc.in ? 'Game night' : null, channelKind: dc.in ? 'voice' : null,
        inputMode: dc.ptt ? 'PUSH_TO_TALK' : 'VOICE_ACTIVITY', pttKey: true,
        members: dc.in ? [{ id: '1', name: 'demo', muted: dc.muted, deafened: dc.deaf }, { id: '2', name: 'Ada', muted: false, deafened: false, speaking: Math.floor(now() / 1500) % 2 === 0 }, { id: '3', name: 'Linus', muted: true, deafened: false }] : [],
        channels: [{ id: 'c1', name: 'Game night', guild: 'Friends', guildId: 'g1' }, { id: 'c3', name: 'Lounge', guild: 'Friends', guildId: 'g1',
          people: lounge ? [{ id: '4', name: 'Grace', muted: false, deafened: false }, { id: '5', name: 'Alan', muted: true, deafened: false }] : null },
          { id: 'c2', name: 'Stand-up', guild: 'Work', guildId: 'g2' }],
        notifications: [{ ts: dc.noteAt, title: 'Ada', body: 'are you joining?' }] } });
    }
    if (path === '/api/steam') return json({ enabled: true, snapshot: {
      connected: true, error: null, totalFriends: 2, onlineCount: 1, updated: now(),
      friends: [
        { id: '76561198000000001', name: 'Ada', state: 1, game: 'Hades II', hasAvatar: true, lastLogoff: null },
        { id: '76561198000000002', name: 'Linus', state: 0, game: null, hasAvatar: true, lastLogoff: Math.floor(now() / 1000) - 7200 },
      ],
      activity: [{ id: '76561198000000001', name: 'Ada', hasAvatar: true, kind: 'playing', game: 'Hades II', at: now() - 180000 }],
    } });
    // the Steam library as the agent reads it from Steam's files: made-up games, covers drawn below
    if (path === '/api/steam/library') {
      const c = await config();
      const mine = shownWidgets(c).filter((w) => w.type === 'steam-library');
      return json({ enabled: mine.length > 0, found: true, error: null, running: '900010',
        games: DEMO_GAMES.map(([id, name, hoursAgo, state, progress]) => ({ id, name, lastPlayed: hoursAgo == null ? 0 : Math.floor(now() / 1000) - hoursAgo * 3600,
          sizeGb: 12.5, state, progress, cover: true })),
        // games found on this computer outside Steam (OtherGames)
        // (shortcuts: the ids of your shortcuts that start a program in the game's folder; none here)
        others: mine.length ? DEMO_OTHERS.map(([id, name, source]) => ({ id, name, source, cover: false, shortcuts: [] })) : [] });
    }
    // the favorites picker lists the games found outside Steam too, by name, like the agent
    if (path === '/api/steam/games') {
      return json([...DEMO_GAMES, ...DEMO_OTHERS].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)));
    }
    if (path === '/api/steam/launch' && method === 'POST') {
      // the asking widget's own option, like the agent (PanelWidgets.Find): another widget's does not count; a game
      // found outside Steam needs an option of its own on top of the Steam one
      const options = panelWidget(await config(), q.get('widget'), 'steam-library')?.options;
      if (String(q.get('id')).startsWith('x:') && options?.allowLaunch === true) {
        if (options?.allowLaunchOthers !== true) {
          return json({ error: 'Turn on "Let the phone start the games found outside Steam" in this Game library widget\'s settings', code: 'othersoff' }, 400);
        }
        return DEMO_OTHERS.some((g) => g[0] === q.get('id')) ? json({ ok: true }) : json({ error: 'That game is not installed', code: 'notinstalled' }, 400);
      }
      if (options?.allowLaunch !== true) {
        return json({ error: 'Turn on "Let the phone start games" in this Steam library widget\'s settings', code: 'off' }, 400);
      }
      return DEMO_GAMES.some((g) => g[0] === q.get('id')) ? json({ ok: true }) : json({ error: 'That game is not installed', code: 'notinstalled' }, 400);
    }
    // timed lyrics for the first made-up song, plain ones for the second, none for the third (LRCLIB is not asked)
    if (path === '/api/lyrics') {
      // the asking widget's own lookup option, like the agent (PanelWidgets.Find): another widget's does not count
      if (panelWidget(await config(), q.get('widget'), 'lyrics')?.options?.lookup !== true) return json({ status: 'off' });
      const [title, artist] = TRACKS[player.track];
      const stamp = (s) => `[${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}.00]`;
      if (player.track === 0) return json({ status: 'ok', title, artist, synced: DEMO_LYRICS.map(([s, l]) => `${stamp(s)} ${l}`).join('\n'), plain: DEMO_LYRICS.map((x) => x[1]).join('\n'), instrumental: false });
      if (player.track === 1) return json({ status: 'ok', title, artist, synced: null, plain: DEMO_LYRICS.slice(1, 7).map((x) => x[1]).join('\n'), instrumental: false });
      return json({ status: 'notfound', title, artist });
    }
    if (path === '/api/steam/avatar') {
      const ada = q.get('id') === '76561198000000001';
      const letter = ada ? 'A' : 'L', fill = ada ? '#7c3aed' : '#2563eb';
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="48" fill="${fill}"/><text x="48" y="64" font-family="system-ui,sans-serif" font-size="48" font-weight="700" text-anchor="middle" fill="#fff">${letter}</text></svg>`;
      return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml' } });
    }
    if (path === '/api/discord/share') {
      // screen share (off unless discord.screenShare is on): a few running apps; only the game shares directly
      const sc = await config();
      if (!dcShareState(sc)) return json({ enabled: false });
      // the agent reads it as a bool: anything but true or false is refused, as ASP.NET does
      if (q.has('apps') && !/^(true|false)$/i.test(q.get('apps'))) return json({}, 400);
      // the app list and the name of what is shared only for the Discord widget's share view, as the agent does
      const withApps = /^true$/i.test(q.get('apps') || '') && dcShare(sc);
      return json({ enabled: true, ready: true, inCall: !!dc.in, active: !!dc.sharing, name: withApps ? dc.sharing : null,
        apps: withApps ? [{ pid: 4242, name: 'Space Racers' }, { pid: 77, name: 'Firefox' }, { pid: 91, name: 'Visual Studio Code' }] : null });
    }
    if (path.startsWith('/api/discord/share/') && method === 'POST') {
      const c = await config();
      const no = (code, error) => json({ error, code }, 400); // DiscordShareError
      const a = path.slice(19);
      // the current-channel bar may only stop a share
      if (!dcControl(c) && !(a === 'stop' && dcBar(c))) return no('control', "controlling Discord is turned off in the widget's settings");
      if (c.discord?.screenShare !== true) return no('off', 'screen share is turned off');
      if (a === 'stop') dc.sharing = null;
      else if (!dc.in) return no('noCall', 'join a voice channel first');
      else if (dc.sharing) return no('sharing', 'you are already sharing');
      else if (a === 'pick') dc.sharing = 'Screen 1';
      else if (a === 'app' && q.get('pid') === '4242') dc.sharing = 'Space Racers';
      else if (a === 'app') return no('notDirect', 'Discord can\'t share this app directly: use "Choose on PC"');
      else return no('failed', 'unknown action');
      return json({ ok: true });
    }
    if (path === '/api/discord/chat') {
      // read-only chat (off unless discord.chat is on): one server with two text channels, a few messages
      if (!dcChat(await config())) return json({ enabled: false });
      // the agent reads it as a bool: anything but true or false is refused, as ASP.NET does
      if (q.has('picker') && !/^(true|false)$/i.test(q.get('picker'))) return json({}, 400);
      const picker = /^true$/i.test(q.get('picker') || '');
      if (!picker) dc.chatSeen = true;
      const text = { t1: ['general', [['Ada', 'are you joining?'], ['Linus', 'in 5 min']]], t2: ['memes', [['Ada', 'look at this']]] };
      const id = dc.chatIn ?? (dc.in ? 'c1' : null);
      const msgs = id === null || picker ? [] : (text[id]?.[1] ?? [['Ada', 'hi from the call']]).map(([author, body], i) => ({ id: id + i, author, authorId: author, avatar: null, color: null, bot: false, text: body, ts: now() - (5 - i) * 60e3, attachments: 0, embed: null }));
      return json({ enabled: true, ready: true, picker, voice: !dc.chatIn, callName: dc.in ? 'Game night' : null,
        channel: id === null ? null : { id, name: text[id]?.[0] ?? 'Game night', guild: 'Friends', voice: !dc.chatIn }, messages: msgs,
        servers: [{ id: 'g1', name: 'Friends', icon: null, unread: !dc.chatSeen }],
        channels: picker && q.get('guild') === 'g1' ? [{ id: 't1', name: 'general', unread: !dc.chatSeen }, { id: 't2', name: 'memes', unread: false }] : null });
    }
    if (path === '/api/discord/chat/choose' && method === 'POST') { const ch = q.get('channel'); dc.chatIn = ch === 'voice' ? null : ch; return json({ ok: true }); }
    if (path === '/api/discord/chat/open' && method === 'POST') {
      const c = await config();
      if (!dcControl(c)) return json({ error: "controlling Discord is turned off in the widget's settings" }, 400);
      return dcChat(c) ? json({ ok: true }) : json({ error: 'the chat is turned off' }, 400);
    }
    if (path.startsWith('/api/discord/') && method === 'POST') {
      const dcCfg = await config();
      const a = path.slice(13);
      if (!dcVoice(dcCfg, a)) return json({ error: "controlling Discord is turned off in the widget's settings and in Settings › General › Discord" }, 400);
      if (a === 'mute') dc.muted = !dc.muted; else if (a === 'deafen') dc.deaf = !dc.deaf; else if (a === 'inputmode') dc.ptt = !dc.ptt; else if (a === 'leave') dc.in = null; else if (a === 'join') dc.in = q.get('channel'); else return json({ error: 'unknown action' }, 400);
      return json({ ok: true });
    }
    if (path === '/api/phones') return json([
      { id: '3f9a1c0d7b2e', model: 'UMIDIGI BISON', lastSeen: now() - 2000, via: 'USB', webView: 'com.google.android.webview/134.0.6998.135', webviewProblem: null, name: null, pages: null },
      { id: 'c81e728d9d4c', model: 'samsung SM-X200', lastSeen: now() - 140000, via: 'Wi-Fi', webView: 'com.google.android.webview/134.0.6998.135', webviewProblem: null, name: null, pages: null },
    ]);
    if (path === '/api/network/adapters') return json([{ name: 'Ethernet', description: 'Intel(R) Ethernet Controller I225-V', auto: true },
      { name: 'Wi-Fi', description: 'Intel(R) Wi-Fi 6E AX211 160MHz', auto: true }, { name: 'WireGuard', description: 'WireGuard Tunnel', auto: false }]);
    if (path === '/api/batteries') return json({ devices: [
      { name: 'WH-1000XM5', level: 64, kind: 'headphones', charging: null },
      { name: 'MX Master 3S', level: 85, kind: 'mouse', charging: null },
      { name: 'MX Keys', level: 18, kind: 'keyboard', charging: null },
      { name: 'Xbox Wireless Controller', level: 40, kind: 'controller', charging: null },
    ] });
    // photo frame: like the agent, ids from an enabled page's widget, then one image by id (generated pictures here)
    if (path === '/api/photos') { const c = await config(); return json(photosOn(c) ? { ids: DEMO_PHOTOS.map((p) => p[0]), error: null, scanning: false } : { ids: [], error: 'Add a Photo frame widget to a page to show photos', scanning: false }); }
    if (path.startsWith('/api/photos/')) {
      const p = DEMO_PHOTOS.find((x) => x[0] === decodeURIComponent(path.slice(12)));
      if (!p || !photosOn(await config())) return json({ error: 'Unknown photo' }, 404);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000"><defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="${p[1]}"/><stop offset="1" stop-color="${p[2]}"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#g)"/><circle cx="1220" cy="260" r="120" fill="#fff8" /><path d="M0 820 L420 520 L760 760 L1100 480 L1600 860 V1000 H0Z" fill="#0006"/></svg>`;
      return new Response(svg, { status: 200, headers: { 'Content-Type': 'image/svg+xml' } });
    }
    // spectrum bars: like the agent, frames only for a widget on an enabled page; a made-up beat with a bass kick here
    if (path === '/api/spectrum') {
      const shown = shownWidgets(await config()).some((w) => w.type === 'spectrum');
      const s = Date.now() / 1000, kick = Math.max(0, Math.cos(s * Math.PI * 2 * 2)) ** 6;
      const b = shown ? Array.from({ length: 48 }, (_, i) => Math.round(Math.max(0, Math.min(100,
        78 - i * 0.7 + (i < 8 ? kick * 22 : 0) + 14 * Math.sin(s * (2.1 + i * 0.37) + i) + 6 * Math.sin(s * 9.7 + i * 1.3))))) : null;
      return json({ shown, active: shown, fps: 30, b });
    }
    if (path === '/api/feeds') { const c = await config(); return json({ items: DEMO_FEEDS(), updated: now(), errors: [], canOpen: feedsCanOpen(c) }); }
    if (path === '/api/feeds/open' && method === 'POST') {
      if (!feedsCanOpen(await config())) return json({ error: 'Opening articles is off: turn on "Open articles on the PC" in the News feeds widget\'s settings' }, 400);
      return DEMO_FEEDS().some((i) => i.id === q.get('id') && i.openable) ? json({ ok: true }) : json({ error: 'That headline is no longer in the list' }, 400);
    }
    if (path === '/api/apps') { const c = await config(); return json({ supported: true, canOpen: widgets(c).some((w) => w.type === 'apps'), apps: DEMO_APPS }); }
    if (path === '/api/apps/open' && method === 'POST') {
      if (!widgets(await config()).some((w) => w.type === 'apps')) return json({ error: 'Add an All apps widget to a page to open apps from the phone' }, 400);
      return DEMO_APPS.some((a) => a.id === q.get('id')) ? json({ ok: true }) : json({ error: 'Unknown app' }, 400);
    }
    // Dictation: the demo PC "types" the text if that widget allows it (Dictation.TypeAsync)
    // Camera: like CameraFeeds, a picture only for a camera widget on an enabled page with a camera chosen; the demo's
    // "camera" draws a moving sweep with the time instead of a stream
    if (path === '/api/camera') {
      const c = await config();
      const w = panelWidget(c, q.get('widget'), 'camera');
      if (!w) return json({ state: 'unknown' }, 404);
      if (!w.options?.camera || !(c.cameras?.sources || []).some((s) => s.id === w.options.camera)) return json({ state: 'pick' }, 404);
      const d = new Date(), x = (d.getTime() / 25) % 640;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><rect width="640" height="360" fill="#1f2937"/><rect y="250" width="640" height="110" fill="#374151"/><rect x="${x.toFixed(0)}" y="0" width="6" height="360" fill="#22d3ee" opacity=".5"/><text x="16" y="34" fill="#fff" font-family="monospace" font-size="22">CAM 1  ${d.toTimeString().slice(0, 8)}</text></svg>`;
      return new Response(svg, { status: 200, headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' } });
    }
    if (path === '/api/dictate' && method === 'POST') {
      if (panelWidget(await config(), q.get('widget'), 'dictate')?.options?.control !== true)
        return json({ error: 'typing is off: turn on "Type the text on the computer" in the dictation widget\'s settings' }, 403);
      const text = String(q.get('text') || '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
      return text ? json({ ok: true }) : json({ error: 'nothing to type' }, 400);
    }
    // App console: the demo PC always has Photoshop in front; like AppConsole, only enabled pages count
    if (path === '/api/console') {
      const w = consoleWidget(await config(), q.get('widget'));
      if (!w) return json({ error: "this app console widget isn't on an enabled page of this phone" }, 404);
      return json({ supported: true, control: w.options?.control === true, profile: DEMO_CONSOLE });
    }
    if (path.startsWith('/api/console/') && method === 'POST') {
      if (consoleWidget(await config(), q.get('widget'))?.options?.control !== true)
        return json({ error: 'sending keys is off: turn on "Send keys to the computer" in the app console widget\'s settings' }, 403);
      const [, , , profile, slot] = path.split('/');
      const ok = profile === DEMO_CONSOLE.id && (/^dial-(left|right|press)$/.test(slot) || (/^k(0|[1-9]\d*)$/.test(slot) && +slot.slice(1) < DEMO_CONSOLE.keys.length));
      return ok ? json({ ok: true }) : json({ error: 'nothing is set for this key' }, 404);
    }
    if (path.startsWith('/api/obs/') && method === 'POST') {
      if (!allows(await config(), isObs)) return json({ error: "controlling OBS is turned off in the widget's settings" }, 400);
      return obsAct(path.slice(9), q.get('scene')) ? json({ ok: true }) : json({ error: 'unknown action' }, 400);
    }
    if (path === '/api/ha/entities') return json({ configured: true, error: null, entities: Object.keys(ha).sort().map((id) => ({ id, name: ha[id].name, switchable: /^(light|switch|lock|scene)\./.test(id) })) });
    if (path === '/api/ha/dashboards') return json({ configured: true, error: null, phoneUrl: (await config()).homeAssistant?.url || 'http://192.168.1.10:8123', views: [
      { path: 'lovelace/0', name: 'Overview › Home' }, { path: 'desk-panel/home', name: 'Desk panel › Home' }, { path: 'desk-panel/climate', name: 'Desk panel › Climate' }] });
    if (path === '/api/ha/states') {
      if (projectMode === 'empty') return json({ configured: true, error: null, entities: [] });
      if (projectMode === 'refused') return json({ configured: true, refused: true, error: 'Home Assistant refused the token', entities: [] });
      return json(haStates((q.get('ids') || '').split(',').filter(Boolean)));
    }
    if (method === 'GET' && /^\/api\/projects\/[^/]+$/.test(path)) return json(demoProject(path.split('/')[3]));
    if (path.startsWith('/api/ha/toggle/') && method === 'POST') { haToggle(decodeURIComponent(path.slice(15))); return json({ ok: true }); }
    if (path.startsWith('/api/ha/skip/') && method === 'POST') {
      const to = q.get('to');
      if (to !== 'next' && to !== 'previous') return json({ error: 'to must be next or previous' }, 400);
      return haSkip(decodeURIComponent(path.slice(13)), to === 'next') ? json({}) : json({ error: 'only a speaker can skip tracks' }, 400);
    }
    if (path.startsWith('/api/ha/volume/') && method === 'POST') {
      const e = ha[decodeURIComponent(path.slice(15))];
      const level = Number(q.get('value'));
      if (!e?.media || q.get('value') === '' || !(level >= 0 && level <= 1)) return json({ error: 'the volume must be a number from 0 to 1' }, 400);
      e.media.volume = Math.round(level * 100) / 100;
      return json({});
    }
    if (path.startsWith('/api/docker/') && method === 'POST') {
      const [, , , id, action] = path.split('/');
      if (!allows(await config(), (t) => t === 'docker')) return json({ error: "starting and stopping containers is turned off in the widget's settings" }, 400);
      if (!['start', 'stop', 'restart'].includes(action)) return json({ error: 'unknown action' }, 400);
      const c = containers.find((x) => x.id === id);
      if (!c) return json({ error: 'unknown container' }, 400);
      if (c && action === 'stop') Object.assign(c, { state: 'exited', status: 'Exited (0) 1 second ago', cpu: null, mem: null, health: null });
      if (c && (action === 'start' || action === 'restart')) Object.assign(c, { state: 'running', status: 'Up 1 second', cpu: 2, mem: '40MiB', health: null });
      return json({ ok: true });
    }
    if (path === '/api/work') return json(work());
    if (path === '/api/procs') return json(procs());
    if (path === '/api/procs/detail') return json(procDetail(q.get('name')));
    if (path.startsWith('/api/widget/')) return json({ output: String(3 + Math.floor(Math.random() * 3)), at: now() - 8000, ok: true, running: false, durationMs: 412 });
    if (path === '/api/approvals' && method === 'GET') return json({ items: approvals.filter((a) => a.expiresAt > now()), now: Date.now() });
    if (path.startsWith('/api/approvals/') && method === 'POST') {
      const id = decodeURIComponent(path.slice(15));
      if (!approvals.some((a) => a.id === id)) return json({}, 404);
      approvals = approvals.filter((a) => a.id !== id);
      bc.postMessage({ type: 'decided', id });
      return json({ ok: true });
    }
    if (path === '/api/push' && method === 'GET') return json({ version: pushVersion, items: livePush() });
    if (path === '/api/push' && method === 'DELETE') {
      const baseVersion = pushVersion;
      for (const k of Object.keys(push)) delete push[k];
      pushVersion++;
      emit('push', { baseVersion, version: pushVersion, clear: true }, false);
      return json({});
    }
    if (path.startsWith('/api/push/') && method === 'DELETE') {
      const key = decodeURIComponent(path.slice(10));
      if (!push[key]) return json({}, 404);
      const baseVersion = pushVersion;
      delete push[key];
      pushVersion++;
      emit('push', { baseVersion, version: pushVersion, key, item: null }, false);
      return json({});
    }
    if (path.startsWith('/api/push/') && method === 'POST') {
      const key = decodeURIComponent(path.slice(10)), value = body == null || body === '' ? (q.has('value') ? parse(q.get('value')) : true) : parse(body), ttl = q.has('ttl') ? +q.get('ttl') : null;
      setPush(key, value, ttl);
      bc.postMessage({ type: 'push', key, value, ttl });
      return json({ ok: true, key, version: pushVersion });
    }
    if (path === '/api/rules/test' && method === 'POST') {
      // runs the rule's action once, like the agent's Test button
      const r = parse(body) || {};
      if (r.then === 'goto' && r.page) emit('goto', { page: r.page, rule: r.id || 'test', name: r.name || null, priority: r.priority ?? 5, countdown: r.countdownSec ?? null, hold: false });
      else if (r.then === 'notify') emit('notify', { title: r.name || 'PhoneBox', text: (r.text || 'test').replace('{detail}', 'test'), level: r.level || 'info' });
      else if (r.then === 'push' && r.key) {
        const value = r.pushValue ?? true;
        setPush(r.key, value);
        bc.postMessage({ type: 'push', key: r.key, value });
      }
      return json({ ok: true });
    }
    if (path === '/api/rules/pause' && method === 'POST') {
      const m = q.has('minutes') ? +q.get('minutes') : 60;
      rulesPaused = m > 0 ? now() + m * 60e3 : 0;
      return json({ pausedUntil: rulesPaused || null });
    }
    if (path === '/api/phone/battery' && method === 'POST') {
      phoneBattery = {
        level: Math.max(0, Math.min(100, +q.get('level') || 0)),
        plugged: q.get('plugged') === 'true',
        temp: q.has('temp') ? +q.get('temp') : null,
        at: now(),
        source: (q.get('source') || '').trim().toLowerCase() || null,
        usb: (q.get('usb') || '').trim().toLowerCase() || null,
      };
      return json({ ok: true });
    }
    if (path === '/api/charge') return json({ phone: phoneBattery, power: null, switchedAt: null, error: null });
    if (path === '/api/notify' && method === 'POST') {
      const d = parse(body), payload = typeof d === 'object' && d && !Array.isArray(d) ? d : { text: d == null ? '' : String(d) };
      if (!('text' in payload) && !('title' in payload)) return json({ error: 'give a text or a title' }, 400);
      return json(emit('notify', payload));
    }
    if (path.startsWith('/api/goto/') && method === 'POST')
      return json(emit('goto', { page: decodeURIComponent(path.slice(10)), countdown: q.has('countdown') ? Math.max(0, Math.min(30, +q.get('countdown') || 0)) : null }));
    if (path === '/api/refresh' && method === 'POST') return json(emit('refresh'));
    // settings page
    if (path === '/api/catalog') return json(await loadCatalog());
    const projectTest = /^\/api\/settings\/projects\/([^/]+)\/test$/.exec(path);
    if (method === 'POST' && projectTest) {
      const id = projectTest[1], key = projectKeys[id];
      if (!Object.prototype.hasOwnProperty.call(projectKeys, id)) return json({ error: 'Unknown project' }, 404);
      const proposed = parse(body) || {};
      const saved = demoProjectSettings(await config()).projects?.[key] || {};
      const url = proposed.url ?? saved.url;
      const keySet = typeof proposed.key === 'string' ? !!proposed.key.trim() : address(url) === address(saved.url) && saved.keySet;
      if (!url || !keySet) return json({ ok: false, note: 'Enter an address and key.' });
      return json({ ok: true, note: 'Connected', ...(id === 'trackit' ? { keyEnds: '2027-11-30', scopes: ['stocks', 'cash'] } : {}) });
    }
    // the names of the owner's MCP servers in Claude Code's settings (names only, never an entry)
    if (path === '/api/settings/assistant/mcp-servers') return json({ found: true, servers: ['github', 'home-files'] });
    // the voice assistant's state for the settings page: the demo has no phone and no Claude Code to report
    // the voice of the replies: three Kokoro voices, and a phone with Google's and Samsung's engines
    // (pb-demo-voice-phone in localStorage replaces the phone's report; see settings-voice.spec.js)
    if (path === '/api/settings/voice' && method === 'GET') {
      if (demoVoice.state === 'downloading' && (demoVoice.progress += 50) >= 100) Object.assign(demoVoice, { state: 'ready', progress: 100 });
      return json({ state: demoVoice.state, progress: demoVoice.progress, error: null, sizeMb: 350,
        voices: [{ id: 'af_heart', accent: 'US', gender: 'female' }, { id: 'bf_emma', accent: 'UK', gender: 'female' }, { id: 'bm_george', accent: 'UK', gender: 'male' }],
        phone: store.get('pb-demo-voice-phone', null) ?? {
          engines: [{ name: 'com.google.android.tts', label: 'Speech Services by Google' }, { name: 'com.samsung.SMT', label: 'Samsung text-to-speech' }],
          voices: [{ name: 'en-gb-x-rjs-local', locale: 'en-GB', engine: 'com.google.android.tts', network: false },
            { name: 'en-us-x-iol-local', locale: 'en-US', engine: 'com.google.android.tts', network: true },
            { name: 'en-US-SMTf00', locale: 'en-US', engine: 'com.samsung.SMT', network: false }],
          reportedAt: Date.now() - 60e3,
        } });
    }
    if (path === '/api/settings/voice/download' && method === 'POST') {
      if (demoVoice.state !== 'ready') Object.assign(demoVoice, { state: 'downloading', progress: 0 });
      return json({ state: demoVoice.state }, 202);
    }
    if (path === '/api/settings/voice' && method === 'DELETE') {
      Object.assign(demoVoice, { state: 'missing', progress: 0 });
      return json({ state: 'missing' });
    }
    if (path === '/api/settings/voice/sample') {
      if (demoVoice.state !== 'ready') return json({ error: 'The laptop voice is not downloaded.' }, 503);
      // a quarter second of silence as a 24 kHz mono 16-bit WAV
      const data = 12000, wav = new DataView(new ArrayBuffer(44 + data));
      [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']].forEach(([at, tag]) => [...tag].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0))));
      [[4, 36 + data, 4], [16, 16, 4], [20, 1, 2], [22, 1, 2], [24, 24000, 4], [28, 48000, 4], [32, 2, 2], [34, 16, 2], [40, data, 4]]
        .forEach(([at, v, n]) => (n === 4 ? wav.setUint32(at, v, true) : wav.setUint16(at, v, true)));
      return new Response(wav.buffer, { headers: { 'Content-Type': 'audio/wav' } });
    }
    if (path === '/api/settings/assistant') return json({
      privacy: { on: false, reportedAt: 0 },
      brain: { ready: true, text: 'Claude Code is ready.' },
      tools: ['get_status', 'now_playing', 'media_control', 'set_volume', 'run_shortcut', 'list_ai_sessions', 'start_ai_task',
        'calendar_today', 'ha_states', 'ha_switch', 'service_status', 'send_ai_followup', 'speaker_volume', 'speaker_skip',
        'announce', 'ai_task_background', 'docker_action', 'kill_process', 'type_on_laptop'].map((name) => ({ name,
        default: ['docker_action', 'kill_process'].includes(name) ? 'tap'
          : ['run_shortcut', 'start_ai_task', 'ha_switch', 'send_ai_followup', 'announce', 'ai_task_background',
            'type_on_laptop'].includes(name) ? 'confirm' : 'auto' })),
    });
    if (path === '/api/settings') {
      if (method === 'PUT') {
        // a save over settings that changed since this page loaded them is refused, as by the agent (X-Config-Version)
        const loaded = headers.get('X-Config-Version');
        if (loaded && +loaded !== cfgVersion()) return json({ error: 'The settings were changed in another tab or window after this one loaded them. Reload the page to see them; the changes made here were not saved.' }, 409);
        const c = parse(body);
        if (!c || typeof c !== 'object') return json({ error: 'the settings are not valid JSON' }, 400);
        (c.pages || []).forEach((p, i) => { p.id ||= `page-${i + 1}`; p.title ||= 'Page'; const seen = {}; (p.widgets || []).forEach((w) => { if (!w.id) { const n = (seen[w.type] = (seen[w.type] || 0) + 1); w.id = `${w.type}-${Date.now() % 100000}-${n}`; } }); });
        (c.shortcuts || []).forEach((s, i) => { s.id ||= `shortcut-${i + 1}`; });
        store.set('pb-demo-config', demoProjectSettings(c, demoProjectSettings(await config())));
        store.set('pb-demo-version', cfgVersion() + 1);
        return json({ version: cfgVersion() });
      }
      return json(demoProjectSettings(await config()), 200, { 'X-Config-Version': String(cfgVersion()) });
    }
    if (path === '/api/info') return json({ version: VERSION, os: 'windows', sensors: { lhm: 'connected' }, configPath: 'browser storage (demo)', logPath: '—', adb: 'demo', connected: true, devices: ['DEMO0001'], appMissing: [], usbProblem: null, webviewProblem: null });
    // Pairing over Wi-Fi: a placeholder pattern instead of real QR codes (the demo has no agent to pair with)
    if (path === '/api/pair/start' && method === 'POST') {
      const box = (label) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29"><rect width="29" height="29" fill="#fff"/>${
        [0, 22].flatMap((x) => [0, 22].filter((y) => !(x === 22 && y === 22)).map((y) => `<rect x="${x}" y="${y}" width="7" height="7" fill="#000"/><rect x="${x + 1}" y="${y + 1}" width="5" height="5" fill="#fff"/><rect x="${x + 2}" y="${y + 2}" width="3" height="3" fill="#000"/>`)).join('')
      }<text x="14.5" y="16" font-size="3" text-anchor="middle" font-family="sans-serif">${label}</text></svg>`;
      return json({ enabled: true, pc: 'DEMO-PC', hosts: ['192.168.1.20', '100.101.102.103'], port: 8766, expiresAt: now() + 300e3, claims: 0, attempt: 1, check: 'DE40 0001',
        link: 'https://ersinkoc.github.io/phonebox/pair/#v=1&pc=DEMO-PC&fp=demo&port=8766&h=192.168.1.20&c=demo',
        qr: box('demo pairing'), app: 'https://github.com/ersinkoc/phonebox/releases/latest', appQr: box('demo app') });
    }
    if (path === '/api/pair/status') return json({ claims: 0 });
    if (path === '/api/pair/cancel' && method === 'POST') return json({});
    if (path === '/api/lan') return json({ configured: true, active: true, port: 8766, restartNeeded: false, hosts: ['192.168.1.20', '100.101.102.103'], fingerprint: 'demo' });
    if (path === '/api/update') return json({ status: { agentVersion: VERSION, appVersion: VERSION, latest: VERSION, releaseUrl: 'https://github.com/ersinkoc/phonebox/releases/latest', agentUpdate: false, appUpdate: false,
      lastCheck: now() - 3600e3, state: 'idle', error: null }, auto: (await config()).updates?.auto !== false, installed: true });
    if (path === '/api/stocks') return json({ quotes: [
      { code: 'sh000001', name: 'Shanghai Composite', price: 3375.21, change: 17.12, changePct: 0.51 },
      { code: 'hk00700', name: '腾讯控股', englishName: 'TENCENT', price: 410.8, change: -1.2, changePct: -0.29 },
    ], updated: now() });
    if (path === '/api/stocks/minutes') {
      if (q.get('code') === 'sh000001') return json({
        points: [['0930', 3370], ['0935', 3372.45], ['0940', 3369.12], ['0945', 3375.21]],
        prevClose: 3358.09, updated: now(),
      });
      if (q.get('code') === 'hk00700') return json({
        points: [['0930', 412], ['0935', 411.25], ['0940', 411.4], ['0945', 410.8]],
        prevClose: 412, updated: now(),
      });
      return json({ error: 'code not in watchlist' }, 404);
    }
    if (path === '/api/workbuddy/hook') return json({ installed: false, path: '~/.workbuddy/settings.json' });
    if (path === '/api/guba') return json({
      posts: [{ id: 'demo-1', title: 'Morning market notes', author: 'Demo user', time: '2026-01-01 09:20', reads: 36, comments: 2 }],
      updated: now(),
    });
    if (path === '/api/claude/hook') {
      // the extra accounts' settings.json files too, so the settings show where Install would write
      const extra = (await config()).claude?.extraCredentialDirs || [];
      return json({ installed: false, path: '~/.claude/settings.json', paths: [{ label: null, path: '~/.claude/settings.json', exists: true, installed: false },
        ...extra.map((d) => ({ label: d.label, path: d.dir.replace(/\/$/, '') + '/settings.json', exists: true, installed: false }))] });
    }
    if (method !== 'GET') return json({ ok: true });
    return json({ error: 'not in the demo' }, 404);
  }

  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    const i = url.pathname.indexOf('/api/');
    if (url.origin !== location.origin || i < 0) return realFetch(input, init);
    return handle((init.method || 'GET').toUpperCase(), url.pathname.slice(i), url.searchParams, init.body, new Headers(init.headers || {}));
  };

  // Album art and radio logos are <img>, which fetch() does not see: swap their address for the demo cover.
  // App icons become a coloured tile with the app's initial.
  const appIcon = (id) => {
    const a = DEMO_APPS.find((x) => x.id === id) || { name: '?', hue: 210 };
    return 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect x="6" y="6" width="84" height="84" rx="20" fill="hsl(${a.hue} 65% 52%)"/>`
      + `<text x="48" y="62" font-family="system-ui,sans-serif" font-size="42" font-weight="700" text-anchor="middle" fill="#fff">${a.name.slice(0, 1)}</text></svg>`);
  };
  // a portrait capsule for a made-up game: its colour and its name
  const gameCover = (id) => {
    const [, name = '?', , , , hue = 210] = DEMO_GAMES.find((g) => g[0] === id) || [];
    const words = name.split(' ').map((w, i) => `<text x="100" y="${190 + i * 34}" font-family="system-ui,sans-serif" font-size="30" font-weight="800" text-anchor="middle" fill="#fff">${w}</text>`).join('');
    return 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">`
      + `<stop offset="0" stop-color="hsl(${hue} 70% 45%)"/><stop offset="1" stop-color="hsl(${hue + 40} 60% 14%)"/></linearGradient></defs><rect width="200" height="300" fill="url(#g)"/>${words}</svg>`);
  };
  const swapDemoImg = (img) => {
    if (img.tagName !== 'IMG') return;
    const src = img.getAttribute('src') || '';
    if (/\/api\/(art|controls\/radio-logo)|^https:\/\/i\.scdn\.co\/image\/demo\d+$/.test(src)) img.src = ART;
    else if (/\/api\/apps\/icon/.test(src)) img.src = appIcon(new URL(src, location.href).searchParams.get('id'));
    else if (/\/api\/steam\/cover/.test(src)) img.src = gameCover(new URL(src, location.href).searchParams.get('id'));
  };
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'attributes') swapDemoImg(m.target);
      else for (const n of m.addedNodes) if (n.nodeType === 1) { swapDemoImg(n); n.querySelectorAll?.('img').forEach(swapDemoImg); }
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });

  // A pretend Android bridge for phone-only widgets.
  if (!window.Android && document.currentScript.dataset.panel !== undefined)
    window.Android = { battery: () => JSON.stringify({ level: 82, plugged: true, temp: 29.5 }), transport: () => 'usb', version: () => VERSION,
      is24Hour: () => !new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12,
      haptic() {}, buzz() {}, setBrightness() {}, setVolumeKeys() {} };

  // Served by tools/demo-server.py: webhooks sent to that server with curl arrive here. Each tab applies them itself.
  if (document.currentScript.dataset.relay !== undefined && window.EventSource) {
    const es = new EventSource(ROOT + 'demo/events');
    const on = (kind, fn) => es.addEventListener(kind, (m) => fn(JSON.parse(m.data)));
    on('notify', (d) => emit('notify', d, false));
    on('goto', (d) => emit('goto', d, false));
    on('refresh', () => emit('refresh', null, false));
    on('push', (d) => setPush(d.key, d.value));
    on('ask', (d) => ask(d || undefined, false));
  }

  window.PhoneBoxDemo = { emit, ask,
    reset() { localStorage.removeItem('pb-demo-config'); store.set('pb-demo-version', cfgVersion() + 1); },
    // the agent restarted: PushStore keeps events in memory only, so its counter and backlog start over
    restart() { seq = 0; events.length = 0; } };
})();
