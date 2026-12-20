// Run against a local dev server: node scripts/onboarding-e2e.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:5173').origin;
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
context.setDefaultTimeout(15000);
const errors = [];
context.on('weberror', error => errors.push(error.error().message));
await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
const page = await context.newPage();
const dialog = () => page.getByRole('dialog');
const key = 'editrim.onboarding.v1';
async function next() { await dialog().getByRole('button', { name: 'Next', exact: true }).click(); }
async function completed(id) { return page.evaluate(({ key, id }) => JSON.parse(localStorage.getItem(key) || '{}')[id], { key, id }); }
async function noOverflow() { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow'); }
try {
  await page.goto(base + '/dashboard');
  await page.getByRole('button', { name: 'Tour the dashboard' }).click();
  assert.match(await dialog().innerText(), /One search, every starting point/);
  await page.keyboard.press('Tab');
  assert.ok(await dialog().evaluate(el => el.contains(document.activeElement)), 'focus stays inside guide');
  await next();
  await page.keyboard.press('Escape');
  assert.equal(await dialog().count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Open dashboard guide' }).evaluate(el => el === document.activeElement), true, 'closing welcome tour focuses its stable Guide control');
  await page.reload();
  assert.equal(await page.getByRole('button', { name: 'Tour the dashboard' }).count(), 0);
  await page.getByRole('button', { name: 'Open dashboard guide' }).click();
  assert.match(await dialog().innerText(), /STEP 2 OF 4/);
  await next(); await next();
  await dialog().getByRole('button', { name: 'Let’s create' }).click();
  assert.equal((await completed('dashboard')).status, 'complete');

  const modes = [
    ['presentation', /Start with your opening slide/], ['social', /Make the first frame count/],
    ['document', /Give your words a hierarchy/], ['whiteboard', /Make room for the messy part/],
    ['sheet', /Start with the table/], ['website', /Design your first impression/],
    ['print', /Start with the finished size/], ['design', /Start with one strong idea/],
    ['storyboard', /Plan the shot, not the playback/], ['photo', /Bring in your photo/],
    ['video', /Bring your story into the studio/],
  ];
  for (const [mode, heading] of modes) {
    await page.goto(`${base}/onboarding?mode=${mode}`);
    await page.getByRole('button', { name: mode === 'photo' ? 'Open photo editor & show me around' : 'Create & show me around' }).click();
    await dialog().waitFor();
    assert.match(await dialog().innerText(), heading, mode);
    assert.equal(await page.locator('#root').evaluate(el => el.inert), true);
    assert.equal(await page.locator('.onboarding-spotlight').count(), 1, `${mode} target exists`);
    await noOverflow();
    await next();
    await dialog().getByRole('button', { name: 'Back', exact: true }).click();
    assert.match(await dialog().innerText(), heading);
    for (let index = 0; index < 3; index++) {
      await next();
      assert.equal(await page.locator('.onboarding-spotlight').count(), 1, `${mode} step ${index + 2} target exists`);
    }
    await dialog().getByRole('button', { name: 'Let’s create' }).click();
    assert.equal((await completed(mode)).status, 'complete');
    await page.reload();
    assert.equal(await dialog().count(), 0);
    assert.equal(await page.locator('#root').evaluate(el => el.inert), false);
    console.log(`PASS ${mode}: starter, four steps, back, completion, persistence`);
  }

  // A first visit via an ordinary design URL offers help without blocking work.
  await page.evaluate(key => localStorage.removeItem(key), key);
  await page.goto(base + '/editor/new?w=900&h=900');
  await page.getByRole('complementary', { name: 'Design & branding welcome' }).waitFor();
  assert.equal(await dialog().count(), 0);
  await page.getByRole('button', { name: 'Dismiss guide invitation' }).click();
  await page.reload();
  assert.equal(await page.locator('.onboarding-invitation').count(), 0);
  await page.getByRole('button', { name: 'Open design & branding guide' }).click();
  await next();
  await dialog().getByRole('button', { name: 'Skip for now' }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Open design & branding guide' }).click();
  assert.match(await dialog().innerText(), /STEP 2 OF 4/);
  await page.keyboard.press('Escape');

  // Small-screen and dark-theme paths remain operable without sideways scrolling.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + '/onboarding?mode=print');
  await page.evaluate(() => document.documentElement.dataset.theme = 'dark');
  await noOverflow();
  await page.getByRole('button', { name: 'Create & show me around' }).click();
  await dialog().waitFor();
  await noOverflow();
  for (let index = 0; index < 3; index++) { await next(); await noOverflow(); }
  await dialog().getByRole('button', { name: 'Let’s create' }).click();
  assert.deepEqual(errors, []);
  console.log('PASS dashboard resume, keyboard, skip/replay, mobile/dark, zero uncaught errors');
} finally { await browser.close(); }
