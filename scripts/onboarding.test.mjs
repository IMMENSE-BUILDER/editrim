// Node 24: node --test scripts/onboarding.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GUIDE_STORAGE_KEY, GUIDES, WORK_MODES, readGuideProgress, saveGuideProgress, workModeForDesign } from '../src/lib/onboarding.ts';

let stored = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => stored.get(key) ?? null,
  setItem: (key, value) => stored.set(key, value),
} });

test('existing project categories select the relevant tools rather than the project title', () => {
  const cases = { Presentation: 'presentation', 'Presentation 4:3': 'presentation', 'Keynote 16:10': 'presentation', Slides: 'presentation', PPT: 'presentation', Doc: 'document', Docs: 'document', Editorial: 'document', Whiteboard: 'whiteboard', Sheet: 'sheet', Website: 'website', Print: 'print', Poster: 'print', 'Business card': 'print', 'Instagram carousel': 'social', Instagram: 'social', Story: 'social', Social: 'social', 'YouTube Thumbnail': 'social', Video: 'storyboard', 'Mobile Video': 'storyboard', Custom: 'design', Logo: 'design', Web: 'design' };
  for (const [category, mode] of Object.entries(cases)) assert.equal(workModeForDesign({ category }), mode, category);
});

test('photo/video and every canvas workflow have different, complete learning paths', () => {
  assert.equal(new Set(WORK_MODES.map(mode => mode.id)).size, WORK_MODES.length);
  for (const mode of WORK_MODES) {
    const guide = GUIDES[mode.id];
    assert.equal(guide.length, 4);
    assert.ok(guide.every(step => step.target && step.title && step.body && step.tip));
  }
  assert.notEqual(JSON.stringify(GUIDES.presentation), JSON.stringify(GUIDES.social));
  assert.match(JSON.stringify(GUIDES.presentation), /PPTX export is not available/);
  assert.match(JSON.stringify(GUIDES.storyboard), /not playable/);
});

test('named social formats do not collide with book print formats', () => {
  for (const category of ['Facebook Post', 'Facebook Cover', 'Facebook Story', 'Threads Post', 'Bluesky Post', 'X / Twitter Post']) assert.equal(workModeForDesign({ category }), 'social', category);
  for (const category of ['US Letter', 'Book Cover', 'Postcard', 'Letterhead']) assert.equal(workModeForDesign({ category }), 'print', category);
});

test('completing one mode does not complete another, and resume step survives storage reads', () => {
  stored = new Map();
  saveGuideProgress('presentation', { status: 'complete', step: 3 });
  saveGuideProgress('photo', { status: 'started', step: 2 });
  assert.deepEqual(readGuideProgress('presentation'), { status: 'complete', step: 3 });
  assert.deepEqual(readGuideProgress('photo'), { status: 'started', step: 2 });
  assert.equal(readGuideProgress('video'), undefined);
  const data = JSON.parse(stored.get(GUIDE_STORAGE_KEY));
  assert.equal(data.presentation.status, 'complete');
  assert.equal(data.photo.step, 2);
});

test('invalid persisted progress never indexes beyond a guide', () => {
  for (const value of [null, 'not json', JSON.stringify({ sheet: { status: 'complete', step: 99 } }), JSON.stringify({ sheet: { status: 'started', step: -1 } }), JSON.stringify({ sheet: { status: 'other', step: 0 } }), JSON.stringify({ sheet: { status: 'started', step: 1.5 } })]) {
    stored.set(GUIDE_STORAGE_KEY, value);
    assert.equal(readGuideProgress('sheet'), undefined);
  }
});

test('blocked storage still lets a visitor dismiss and resume a guide for the session', () => {
  const original = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Storage blocked'); } });
  try {
    assert.doesNotThrow(() => saveGuideProgress('whiteboard', { status: 'dismissed', step: 0 }));
    assert.deepEqual(readGuideProgress('whiteboard'), { status: 'dismissed', step: 0 });
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: original });
  }
});
