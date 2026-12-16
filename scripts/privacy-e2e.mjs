// Run against a local Vite dev server or built preview. No network, account or AI credits required.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import LZString from 'lz-string';
import { runAi } from '../server/aiCore.js';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:5173').origin;
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const ctx = await browser.newContext({ viewport: { width: 1480, height: 940 } });
ctx.setDefaultTimeout(15_000);
const posts = [];
const errors = [];
ctx.on('weberror', error => errors.push(error.error().message));
async function localOnly(route) {
  const req = route.request();
  const url = new URL(req.url());
  if (url.origin !== base) return route.abort();
  if (url.pathname !== '/api/ai') return route.continue();
  if (req.method() === 'GET') return route.fulfill({ json: {
    ok: true, configured: true, message: 'Local fixture',
  } });
  posts.push(req.postDataJSON());
  return route.fulfill({ json: {
    ok: true, critique: { score: 80, summary: 'Local fixture', strengths: [], improvements: [] },
  } });
}
await ctx.route('**/*', localOnly);

const page = await ctx.newPage();
const green = [0, 210, 0];
const baseLayer = { x: 0, y: 0, w: 200, h: 200, rotation: 0, opacity: 1, name: 'PRIVATE layer name' };
const image = {
  ...baseLayer, id: 'photo', type: 'image', fit: 'cover', zoom: 2, offsetX: 0.25, radius: 0,
  filters: { brightness: 100, contrast: 100, saturate: 100, hue: 0, sepia: 0, blur: 0, grayscale: 0 },
  link: { url: 'https://example.invalid/PRIVATE' },
};
const hidden = {
  ...baseLayer, id: 'hidden', type: 'text', hidden: true, text: 'PRIVATE layer text',
  fontSize: 32, fontFamily: 'Inter', fontWeight: 400, color: '#000000', align: 'left', valign: 'top',
  lineHeight: 1, letterSpacing: 0,
};
const background = { kind: 'solid', color: '#ffffff' };
const initial = {
  id: 'fixture', title: 'PRIVATE title', category: 'PRIVATE category', createdAt: 1, updatedAt: 1,
  size: { width: 200, height: 200, name: 'PRIVATE preset' },
  pages: [
    { id: 'visible', name: 'PRIVATE name', background, notes: 'PRIVATE note', elements: [
      image, hidden, { ...hidden, id: 'transparent', hidden: false, opacity: 0 },
      { ...image, id: 'unavailable', hidden: true, src: 'asset:private-missing' },
    ] },
    { id: 'hidden-page', name: 'PRIVATE page', hidden: true, background, elements: [{ ...hidden, hidden: false }] },
    { id: 'second', name: 'Page 3', background: { kind: 'solid', color: '#0000ff' }, elements: [] },
  ],
  comments: [{ id: 'comment', x: 5, y: 8, pageId: 'visible', text: 'PRIVATE comment', author: 'PRIVATE author', createdAt: 1 }],
};

async function edit(design, croppedColor = '#ff0000') {
  await page.goto(base + '/view');
  const source = await page.evaluate(({ design, croppedColor, green }) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 200;
    const c = canvas.getContext('2d');
    c.fillStyle = 'rgb(' + green.join(',') + ')';
    c.fillRect(0, 0, 200, 200);
    c.fillStyle = croppedColor;
    c.fillRect(125, 0, 75, 200);
    const src = canvas.toDataURL('image/png');
    for (const p of design.pages) for (const el of p.elements) {
      if (el.id === 'photo') el.src = src;
    }
    localStorage.setItem('editrim.design.v1.fixture', JSON.stringify(design));
    return src;
  }, { design, croppedColor, green });
  await page.goto(base + '/editor/fixture#ai');
  await page.locator('.ed-btn-share').waitFor();
  return source;
}

async function share() {
  await page.locator('.ed-btn-share').click();
  return page.locator('#share-url').inputValue();
}

async function review() {
  await page.locator('.ai-health').filter({ hasNotText: 'Checking AI' }).waitFor();
  await page.locator('.ai-tabs').getByText('Review', { exact: true }).click();
  return page.getByRole('button', { name: 'Review this page' });
}

async function checkColor(src, expected) {
  const pixels = await page.evaluate(async src => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.height = canvas.width = 200;
    const c = canvas.getContext('2d');
    c.drawImage(img, 0, 0, 200, 200);
    return [20, 100, 180].flatMap(x => [25, 100, 175].map(y => Array.from(c.getImageData(x, y, 1, 1).data).slice(0, 3)));
  }, src);
  for (const px of pixels) assert.ok(px.every((v, i) => Math.abs(v - expected[i]) < 8), 'unexpected pixel: ' + px);
}

try {
  const original = await edit(initial);
  const button = await review();
  await button.click();
  await page.locator('.ai-critique').waitFor();
  assert.equal(posts.length, 1);
  assert.deepEqual(Object.keys(posts[0]).sort(), ['action', 'image']);
  assert.equal(posts[0].action, 'critique');
  assert.notEqual(posts[0].image, original);
  await checkColor(posts[0].image, green);
  console.log('PASS Review: mocked request contains only action and cropped visible image');

  // Exercise the server prompt locally. No requests reach the gateway.
  const calls = [];
  const fetchBefore = globalThis.fetch;
  try {
    globalThis.fetch = async (_, request) => {
      calls.push(JSON.parse(request.body));
      const content = JSON.stringify({ score: 80, summary: 'Local fixture', strengths: [], improvements: [] });
      return Response.json({ choices: [{ message: { content } }] });
    };
    const options = { apiKey: 'local-fixture', ip: '127.0.0.1' };
    const legacyRequest = { ...posts[0], summary: 'PRIVATE scene', notes: 'PRIVATE notes' };
    const result = await runAi(legacyRequest, options);
    assert.equal(result.status, 200);
    assert.ok(!JSON.stringify(calls).includes('PRIVATE'));
    assert.equal(calls[0].messages[1].content[1].image_url.url, posts[0].image);
    for (const image of [undefined, '', 'not a snapshot']) {
      const invalid = await runAi({ ...legacyRequest, image }, options);
      assert.equal(invalid.status, 400);
      assert.equal(invalid.body.code, 'MISSING_SNAPSHOT');
    }
    assert.equal(calls.length, 1);
    console.log('PASS Review server ignores legacy summaries and rejects absent images without a model call');
  } finally {
    globalThis.fetch = fetchBefore;
  }

  const url = await share();
  assert.ok(url.length <= 100_000 && url.startsWith(base + '/view#d=v2.200.200.2.'));
  assert.ok(!url.includes(original));
  const receiver = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  receiver.on('pageerror', error => errors.push(error.message));
  await receiver.route('**/*', localOnly);
  await receiver.goto(url);
  const preview = receiver.locator('.shared-stage img').first();
  await preview.waitFor();
  const firstSrc = await preview.getAttribute('src');
  await checkColor(firstSrc, green);
  await receiver.getByText('Next page').click();
  await receiver.getByText('2 / 2').waitFor();
  await receiver.waitForFunction(old => {
    const image = document.querySelector('.shared-stage img');
    return image?.complete && image.src !== old;
  }, firstSrc);
  await checkColor(await preview.getAttribute('src'), [0, 0, 255]);
  const [download] = await Promise.all([
    receiver.waitForEvent('download'),
    receiver.getByRole('button', { name: 'PNG', exact: true }).click(),
  ]);
  assert.equal(await download.failure(), null);
  await receiver.getByRole('button', { name: /Edit a copy/i }).first().click();
  await receiver.waitForURL('**/editor/*');
  const copy = await receiver.evaluate(() => JSON.parse(localStorage.getItem('editrim.design.v1.' + location.pathname.split('/').pop())));
  assert.equal(copy.pages.length, 2);
  assert.ok(!JSON.stringify(copy).includes('PRIVATE'));
  assert.ok(copy.pages.every(p => !p.elements.length && p.background.src !== original && p.background.src.startsWith('data:image/')));
  console.log('PASS Share, viewer, pagination, PNG and flat import: no hidden pages, editable layers, metadata or sources');

  const changed = structuredClone(initial);
  changed.title = 'CHANGED';
  changed.pages[0].notes = 'CHANGED';
  changed.pages[0].elements[1].text = 'CHANGED';
  changed.comments = [];
  changed.pages.splice(1, 1);
  const otherOriginal = await edit(changed, '#0000ff');
  assert.notEqual(otherOriginal, original);
  assert.ok(await share() === url, 'private changes or cropped-away pixels changed the link');
  console.log('PASS Changing private metadata, hidden text and cropped-away pixels leaves the URL byte-identical');

  for (const pages of [[initial.pages[1]], [{ ...initial.pages[0], elements: [hidden] }]]) {
    await edit({ ...initial, pages });
    assert.ok(await (await review()).isDisabled());
    if (pages[0].hidden) {
      await page.locator('.ed-btn-share').click();
      await page.getByText(/Unhide at least one/).waitFor();
      assert.equal(await page.locator('#share-url').count(), 0);
    }
  }
  const missing = structuredClone(initial);
  missing.pages[0].elements.at(-1).hidden = false;
  await edit(missing);
  await (await review()).click();
  await page.getByText(/Nothing was sent/).waitFor();
  await page.locator('.ed-btn-share').click();
  await page.getByText(/No link was created/).waitFor();
  assert.equal(await page.locator('#share-url').count(), 0);
  assert.ok(await page.getByRole('button', { name: /Copy link/ }).isDisabled());
  assert.equal(posts.length, 1);
  console.log('PASS Hidden pages, hidden-only layers and missing required images fail closed');

  await edit({ ...initial, pages: Array.from({ length: 50 }, (_, i) => ({ ...initial.pages[2], id: 'page' + i })) });
  const boundary = await share();
  assert.ok(boundary.startsWith(base + '/view#d=v2.200.200.50.') && boundary.length <= 100_000);
  await edit({ ...initial, pages: Array.from({ length: 51 }, (_, i) => ({ ...initial.pages[2], id: 'page' + i })) });
  await page.locator('.ed-btn-share').click();
  await page.getByText(/Share up to 50 visible pages/).waitFor();
  assert.equal(await page.locator('#share-url').count(), 0);
  console.log('PASS Page limit refuses partial links');

  const legacy = { ...initial, pages: [{ ...initial.pages[0], elements: [hidden] }, initial.pages[1]] };
  await receiver.goto(base + '/view#d=' + LZString.compressToEncodedURIComponent(JSON.stringify(legacy)));
  await receiver.getByText(/older link/).waitFor();
  await receiver.getByText('1 page', { exact: true }).waitFor();
  assert.equal(await receiver.getByRole('button', { name: /Edit a copy/ }).count(), 0);
  await receiver.goto(url.slice(0, -20));
  await receiver.locator('.shared-empty').waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS Legacy links open read-only with warning; truncated snapshots refused');
} finally {
  await browser.close();
}
