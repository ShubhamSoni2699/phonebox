# Studio theme Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add "Studio", a new panel theme and surface preset with its bundled font and `st-*` component styles, and restyle the most-seen existing widgets in it.

**Architecture:** Everything lives in a new `www/studio.css` keyed on `body[data-theme="studio"]` (tokens, existing-widget rules) plus unscoped `st-*` component classes that the project widgets (the companion plan) build from. Upstream files get small additions only: a stylesheet link, the theme and preset names in the whitelists, and `studio.css` joining the font-size scaling. Upstream `style.css` is not edited.

**Tech Stack:** Plain CSS and ES modules in the Android WebView panel (`android/app/src/main/assets/www`), .NET 10 agent config (`AppearanceConfig.cs`), Playwright UI tests (`tools/ui-tests`), fonttools for the font subset.

**Spec:** `docs/superpowers/specs/2026-12-01-project-pages-studio-design.md` (section "Studio"). The reviewed mock-up with the exact CSS and markup for every component is `docs/superpowers/specs/2026-12-01-project-pages-studio-mockup.html`: copy component CSS from its `<style>` block (the `.st-*`, `.kpi`, `.mr`, `.ct`, `.ag-d`, `.tile`, `.masked`, `.sheet` rules), renaming nothing.

## Global Constraints

- Upstream `www/style.css` and `www/controls.css` are not edited; Studio rules go in `www/studio.css`.
- Tokens, exactly: `--bg #101317`, `--s1 #171b21`, `--s2 #1d222a`, `--s3 #252b34`, `--line #262c35`, `--line2 #333a46`, `--ink #e8ecf1`, `--ink2 #c4cbd5`, `--muted #98a1ae`, `--dim #7d8694`; status `--good #0aac23`, `--warn #fbb315`, `--serious #f18a59`, `--crit #dc3c3d`; data `--d1 #338ced`, `--d2 #e76624`, `--d3 #00a888`.
- Project accents: `--a-trackit #0e9fb3`, `--a-aidev #9887ef`, `--a-cadence #e76624`, `--a-itsaplan #338ced`, `--a-ha #d28e05`, `--a-invoice #e24d8b`.
- Status colours are marks only (dots, triangles, meter steps), never small text; they always sit beside a word or glyph.
- Font: Instrument Sans (SIL OFL 1.1), one variable woff2 with `wdth` and `wght` axes, bundled; tabular numerals; no text below 10.5 px.
- Shape: card radius 14, tile 10, chip 5, pill round; grid gap 8; card padding 10; 1 px hairlines; no box-shadow, no `backdrop-filter`, no infinite/looping animation.
- WebView 83 must render: every `color-mix()` and container-unit (`cqw`/`cqh`) value has a plain fallback declared before it.
- Card titles in Studio are sentence case: no `text-transform: uppercase`, no letter-spacing.
- Commits go on branch `projects-studio`; nothing is pushed.

## Review Focus

- An old WebView (83) without `color-mix` or container units: Studio must still show readable cards, not transparent ones. Test in Task 2 asserts every `color-mix(` declaration in `studio.css` is preceded by a fallback for the same property.
- Font size 50–200 % under Appearance: Studio sizes must scale like the rest. Test in Task 2 (`studio.css` joins `scalePanelSheets`).
- Switching theme back from Studio: no Studio look may stick (titles uppercase again, old colours). Test in Task 2.
- The ₹ sign: if Instrument Sans lacks U+20B9, amounts must still show ₹ from the fallback font, not a box. Test in Task 1.
- A Glass or Flat page under a Studio global theme: the page's own preset must still win for that page. Test in Task 3.

---

### Task 1: Bundle Instrument Sans

**Files:**
- Create: `android/app/src/main/assets/www/fonts/InstrumentSans.woff2`, `android/app/src/main/assets/www/fonts/OFL.txt`
- Create: `tools/make-studio-font.sh`
- Modify: the third-party notices file (find it with `grep -ril "SIL Open Font\|third-party\|NOTICE" --include=*.md --include=*.txt . | grep -v node_modules`; add an Instrument Sans entry)
- Test: `tools/ui-tests/studio.spec.js`

**Interfaces:**
- Produces: font family name `"Instrument Sans"` served from `fonts/InstrumentSans.woff2` (relative to `www/`), weights 400–700, widths 75–100.

- [ ] **Step 1: Write `tools/make-studio-font.sh`.** It downloads `https://github.com/google/fonts/raw/main/ofl/instrumentsans/InstrumentSans%5Bwdth,wght%5D.ttf` and `.../ofl/instrumentsans/OFL.txt` into a fresh temp directory, then runs `pyftsubset` (fonttools + brotli, installed with `python3 -m pip install --user fonttools brotli`) with `--unicodes="U+0000-024F,U+2000-206F,U+20A0-20C0,U+2190-21FF,U+2212,U+25B2-25BC,U+2022,U+00B7"` `--layout-features='tnum,kern,liga,calt'` `--flavor=woff2` to `www/fonts/InstrumentSans.woff2`, and copies `OFL.txt` beside it. It prints whether the subset contains U+20B9 (`python3 -c "from fontTools.ttLib import TTFont; print(0x20B9 in TTFont(path).getBestCmap())"`).

- [ ] **Step 2: Run it.** Run: `bash tools/make-studio-font.sh`. Expected: the woff2 exists, is under 120 KB, and the script prints whether U+20B9 is present. When it is absent, the Studio font stack's Roboto fallback draws ₹ (Task 2's test checks this). Record the answer in the commit message.

- [ ] **Step 3: Add the notices entry** (Instrument Sans, SIL Open Font License 1.1, `www/fonts/OFL.txt`).

- [ ] **Step 4: Commit.**

```bash
git add tools/make-studio-font.sh android/app/src/main/assets/www/fonts <notices file>
git commit -m "Studio: bundle Instrument Sans (OFL) for the panel"
```

### Task 2: The Studio theme and its components

**Files:**
- Create: `android/app/src/main/assets/www/studio.css`
- Modify: `android/app/src/main/assets/www/index.html:9` (add `<link rel="stylesheet" href="studio.css">` after `appearance.css`)
- Modify: `android/app/src/main/assets/www/main.js:3230` (add `'studio'` to the theme whitelist)
- Modify: `android/app/src/main/assets/www/appearance.js:43` (the sheet regex becomes `/\/(?:style|controls|studio)\.css(?:[?#]|$)/i`)
- Modify: `agent/PhoneBox.Agent/settings.html:813` (an `<option value="studio" data-i18n="s.display.theme.studio">Studio</option>` first in the theme select)
- Modify: `agent/PhoneBox.Agent/Config.cs:312` (doc comment lists studio)
- Modify: the settings page's live-preview stylesheet list if it loads panel CSS (check `settings.html` for `appearance.css`; add `studio.css` next to it)
- Test: `tools/ui-tests/studio.spec.js`

**Interfaces:**
- Consumes: Task 1's `"Instrument Sans"` font.
- Produces, for the project widgets: the classes `st-card`, `st-head`, `st-title`, `st-meta`, `st-hero`, `st-d` (`.up`/`.down`), `kpi`, `st-r`, `st-r2`, `st-pill`, `pr` (`.p1`–`.p4`), `st-meter` (`.warn`/`.crit`, 20 `<i>` steps, optional `.tick` goal mark), `st-share`, `mr` (gain/loss bars), `ct` (category rows), `st-ring`, `st-spark`, `st-bars`, `ag-d`, `st-chip`, `st-badge`, `due` (`.late`/`.today`), `tile` (`.on`), `.masked` with `.a-v`/`.a-m`, `sheet`, and state classes `st-loading`, `st-empty`, `st-stale`, `st-refused`, `st-off`. The tokens are custom properties named exactly as in Global Constraints (`--s1`, `--ink` …), defined inside `body[data-theme="studio"]`; component classes read them with the old theme's value as fallback (`var(--s1, var(--card))`), so a project widget still renders under another theme.

- [ ] **Step 1: Record the baseline.** Run: `cd tools/ui-tests && npx playwright test` and `python3 tools/check-release.py` before changing anything; note the pass counts.

- [ ] **Step 2: Write the failing tests** in a new `tools/ui-tests/studio.spec.js`. `usePanel(page, config)` is a helper at the top of the file: it seeds `localStorage` `cfg` and `pb-demo-config` with `{ night: { enabled: false }, rules: [], shortcuts: [], pages: [{ id: 'studio-test', title: 'Studio', widgets: [{ id: 'c', type: 'clock', x: 0, y: 0, w: 6, h: 3 }, { id: 'g', type: 'github', x: 6, y: 0, w: 6, h: 6 }, { id: 's', type: 'stat', x: 0, y: 3, w: 3, h: 3, options: { metric: 'cpu' } }] }], ...config }` the way `agenda.spec.js` does, then `page.goto('/panel/')`.

```js
test('Studio loads Instrument Sans and still draws the rupee sign', async ({ page }) => {
  await usePanel(page, { display: { theme: 'studio' } });
  const ok = await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('12px "Instrument Sans"'); });
  expect(ok).toBe(true);
  const w = await page.evaluate(() => {
    const s = document.createElement('span'); s.className = 'st-hero'; s.textContent = '₹'; document.body.append(s);
    return s.getBoundingClientRect().width;
  });
  expect(w).toBeGreaterThan(4); // a real glyph, from Instrument Sans or the Roboto fallback
});

test('Studio theme sets its ground, ink and sentence-case titles', async ({ page }) => {
  await usePanel(page, { display: { theme: 'studio' } });
  await expect(page.locator('body')).toHaveAttribute('data-theme', 'studio');
  const s = await page.evaluate(() => ({
    bg: getComputedStyle(document.body).backgroundColor,
    label: getComputedStyle(document.querySelector('.w-github .s-label')).textTransform,
    font: getComputedStyle(document.body).fontFamily,
  }));
  expect(s.bg).toBe('rgb(16, 19, 23)');
  expect(s.label).toBe('none');
  expect(s.font).toContain('Instrument Sans');
});

test('leaving Studio restores the original look', async ({ page }) => {
  await usePanel(page, { display: { theme: 'default' } });
  const label = await page.evaluate(() => getComputedStyle(document.querySelector('.w-github .s-label')).textTransform);
  expect(label).toBe('uppercase');
});

test('Font size scales Studio rules', async ({ page }) => {
  await usePanel(page, { display: { theme: 'studio', appearance: { fontScale: 150 } } });
  const px = await page.evaluate(() => { const e = document.createElement('div'); e.className = 'st-title'; document.querySelector('.w-clock').append(e); return parseFloat(getComputedStyle(e).fontSize); });
  expect(px).toBeCloseTo(18, 0); // 12 px × 1.5
});

test('meter steps turn amber at 70% and red at 90%', async ({ page }) => {
  await usePanel(page, { display: { theme: 'studio' } });
  const c = await page.evaluate(() => {
    const m = (cls) => { const d = document.createElement('div'); d.className = 'st-meter ' + cls; d.innerHTML = '<i class="on"></i>'; document.body.append(d); return getComputedStyle(d.firstChild).backgroundColor; };
    return { warn: m('warn'), crit: m('crit') };
  });
  expect(c.warn).toBe('rgb(251, 179, 21)');
  expect(c.crit).toBe('rgb(220, 60, 61)');
});

test('masked amounts hide the value and keep percentages', async ({ page }) => {
  await usePanel(page, { display: { theme: 'studio' } });
  const r = await page.evaluate(() => {
    const d = document.createElement('div'); d.className = 'masked';
    d.innerHTML = '<span class="a"><span class="a-v">₹22.37 L</span><span class="a-m">₹ ••••</span></span><span class="pct">+0.92%</span>';
    document.body.append(d);
    const vis = (s) => getComputedStyle(d.querySelector(s)).display !== 'none';
    return { v: vis('.a-v'), m: vis('.a-m'), p: vis('.pct') };
  });
  expect(r).toEqual({ v: false, m: true, p: true });
});
```

Plus a Node-only test (no browser) in the same file that reads `studio.css` from disk and asserts, for every declaration whose value contains `color-mix(` or `cq`, that the previous declaration in the same rule sets the same property; and that the file contains no `box-shadow:` other than `none`, no `backdrop-filter`, and no `infinite`.

- [ ] **Step 3: Run them to see them fail.** Run: `cd tools/ui-tests && npx playwright test studio.spec.js`. Expected: FAIL (no `studio.css`).

- [ ] **Step 4: Write `studio.css`** in this order: `@font-face` (`font-family: "Instrument Sans"; src: url(fonts/InstrumentSans.woff2) format("woff2"); font-weight: 400 700; font-stretch: 75% 100%; font-display: block`); the `body[data-theme="studio"]` block setting the Studio tokens and remapping the existing ones (`--bg: #101317; --card: #171b21; --card-hi: #1d222a; --line: #262c35; --text: #e8ecf1; --muted: #98a1ae; --dim: #7d8694; --ok: #0aac23; --err: #dc3c3d`) and `font-family: "Instrument Sans", Roboto, "Segoe UI", system-ui, sans-serif; font-variant-numeric: tabular-nums`; `body[data-theme="studio"]::before { display: none }` (no ambient glow); `body[data-theme="studio"] .s-label { text-transform: none; letter-spacing: 0; font-size: 12px; font-weight: 600; color: var(--ink2) }`; `body[data-theme="studio"] .card { border: 1px solid var(--line); box-shadow: none }`; then the component classes copied from the mock-up's `<style>`.

- [ ] **Step 5: Make the four small edits** (index.html link, main.js whitelist, appearance.js regex, settings.html option and Config.cs comment).

- [ ] **Step 6: Run the tests.** Run: `cd tools/ui-tests && npx playwright test studio.spec.js`. Expected: all PASS.

- [ ] **Step 7: Run the whole UI suite and the release check.** Run: `cd tools/ui-tests && npx playwright test` then `python3 tools/check-release.py`. Expected: the Step 1 baseline plus the new tests, all passing.

- [ ] **Step 8: Commit.**

```bash
git add android/app/src/main/assets/www/studio.css android/app/src/main/assets/www/index.html android/app/src/main/assets/www/main.js android/app/src/main/assets/www/appearance.js agent/PhoneBox.Agent/settings.html agent/PhoneBox.Agent/Config.cs tools/ui-tests/studio.spec.js
git commit -m "Studio: a new panel theme with its tokens and components"
```

### Task 3: The Studio surface preset

**Files:**
- Modify: `android/app/src/main/assets/www/appearance.js:4-13` (preset `studio: { radius: 14, gap: 8, padding: 10, border: true, shadow: false }`)
- Modify: `agent/PhoneBox.Agent/AppearanceConfig.cs:18` (accept `"studio"`)
- Modify: `agent/PhoneBox.Agent/settings.html` (a "Studio" choice in every appearance preset select; find them with `grep -n 'value="glass"' settings.html`)
- Modify: `docs/APPEARANCE.md` (a **Studio** bullet under Presets and `studio` in the supported style values)
- Test: `agent/PhoneBox.Agent.Tests/AppearanceTests.cs`, `tools/ui-tests/studio.spec.js`

**Interfaces:**
- Produces: `PhoneBoxAppearance.presets.studio` and the config value `display.appearance.style = "studio"`.

- [ ] **Step 1: Write the failing tests.** In `AppearanceTests.cs`, `[Fact] StudioStyleSurvivesNormalisation`: a config whose `display.appearance.style` is `"studio"` round-trips through `ConfigStore` normalisation with `Style == "studio"` (copy the shape of the existing glass test in that file). In `studio.spec.js`:

```js
test('the Studio preset resolves to 14 px corners and 8 px gaps, and a page preset still wins', async ({ page }) => {
  await usePanel(page, { display: { theme: 'studio', appearance: { style: 'studio' } } });
  const r = await page.evaluate(() => ({
    g: PhoneBoxAppearance.resolve({ style: 'studio' }),
    p: PhoneBoxAppearance.resolve({ style: 'studio' }, { style: 'flat' }),
  }));
  expect(r.g).toMatchObject({ style: 'studio', radius: 14, gap: 8, padding: 10, border: true, shadow: false });
  expect(r.p).toMatchObject({ style: 'flat', radius: 12, border: false });
});
```

- [ ] **Step 2: Run them to see them fail.** Run: `dotnet test agent/PhoneBox.Agent.Tests --filter StudioStyleSurvivesNormalisation` and `cd tools/ui-tests && npx playwright test studio.spec.js -g preset`. Expected: both FAIL.

- [ ] **Step 3: Make the edits** listed under Files.

- [ ] **Step 4: Run the tests.** Same commands. Expected: PASS. Then `dotnet test agent/PhoneBox.Agent.Tests --filter Appearance` and `npx playwright test appearance.spec.js`: PASS.

- [ ] **Step 5: Commit.**

```bash
git add android/app/src/main/assets/www/appearance.js agent/PhoneBox.Agent/AppearanceConfig.cs agent/PhoneBox.Agent/settings.html docs/APPEARANCE.md agent/PhoneBox.Agent.Tests/AppearanceTests.cs tools/ui-tests/studio.spec.js
git commit -m "Studio: a surface preset under Appearance"
```

### Task 4: Studio rules for the most-seen existing widgets

**Files:**
- Modify: `android/app/src/main/assets/www/studio.css` (a section per widget, every selector starting `body[data-theme="studio"] .w-<type>`)
- Create: `tools/ui-tests/studio-shots.js` (screenshot script, not a test)
- Test: `tools/ui-tests/studio.spec.js`

**Interfaces:**
- Consumes: Task 2's tokens.

The widgets, in this order: `clock`, `weather`, `media`, `quotas`, `sessions`, `github`, `stat`, `calendar`, `shortcuts`, `push`, and the toast/notification card. For each: titles via `.s-label` already sentence case (Task 2); temperatures and secondary figures move to the meta slot colour `--muted`; meters use the Studio step look where the widget draws a bar; list rows get hairlines instead of boxes; CI/status dots use the status tokens. Match the "Existing widgets in Studio" before/after pairs in the mock-up.

- [ ] **Step 1: Write `studio-shots.js`.** With the demo server on 8790 (`python3 tools/demo-server.py`), it opens `/panel/` at 780 × 360 and 360 × 780 for the templates `home`, `ai`, `work`, `planner`, `deck`, `feeds`, once with `display.theme = 'default'` and once with `'studio'`, saving `ui-shots/studio/<template>-<orientation>-<theme>.png` (folder ignored by git; add it to `.gitignore`).

- [ ] **Step 2: Take the "before" shots.** Run: `node tools/ui-tests/studio-shots.js`. Expected: 24 PNGs.

- [ ] **Step 3: Write the guard test** in `studio.spec.js`: for each of the eleven widget types above on a Studio page, no element inside the widget box overflows it (`scrollWidth <= clientWidth + 1` and `scrollHeight <= clientHeight + 1` on the box) at 780 × 360 and 360 × 780.

- [ ] **Step 4: Add the rules,** one widget at a time, re-running the shots after each.

- [ ] **Step 5: Run the tests and the full suite.** Run: `cd tools/ui-tests && npx playwright test`. Expected: PASS, same count as the Task 2 baseline plus the new tests.

- [ ] **Step 6: Review with the owner.** Show the before/after pairs (publish them as an update to the review page or as files). Anything else that looks off goes into a "Studio later" list in `docs/PROJECTS.md` instead of this task. The task is done when the owner accepts the pairs.

- [ ] **Step 7: Commit.**

```bash
git add android/app/src/main/assets/www/studio.css tools/ui-tests/studio-shots.js tools/ui-tests/studio.spec.js .gitignore
git commit -m "Studio: polish the most-seen widgets"
```
