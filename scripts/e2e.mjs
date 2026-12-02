import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';

const base = process.env.FINN_TEST_URL || 'http://127.0.0.1:8787';
const password = 'SyntheticAdultEvaluator_2026!';
const earbudPng = await readFile(new URL('../tests/fixtures/synthetic-earbud.png', import.meta.url));
const umbrellaPng = await readFile(new URL('../tests/fixtures/synthetic-umbrella.png', import.meta.url));
const runId = crypto.randomBytes(4).toString('hex').toUpperCase();
const rollA = `DEMO-A-${runId}`;
const rollB = `DEMO-B-${runId}`;
const passed = [];

async function request(path, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  const response = await fetch(`${base}${path}`, { method, body, headers });
  const payload = response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.arrayBuffer();
  const setCookie = response.headers.get('set-cookie') || '';
  return { response, payload, cookie: setCookie.split(';')[0] };
}

function authBody(rollNumber, fullName) {
  return { fullName, rollNumber, department: 'Synthetic Demo', password, adultEvaluator: true };
}

async function register(rollNumber, fullName) {
  const result = await request('/api/auth/register', { method: 'POST', body: JSON.stringify(authBody(rollNumber, fullName)), headers: { 'content-type': 'application/json' } });
  assert.equal(result.response.status, 201, JSON.stringify(result.payload));
  return result.cookie;
}

async function upload(kind, cookie, data) {
  const form = new FormData();
  for (const [key, value] of Object.entries(data)) if (key !== 'photos') form.set(key, value);
  form.set('safePhotoConsent', 'yes');
  for (const file of data.photos || []) form.append('photos', file);
  return request(`/api/reports/${kind}`, { method: 'POST', body: form, cookie });
}

async function check(label, fn) {
  await fn();
  passed.push(label);
  process.stdout.write(`PASS ${label}\n`);
}

try {
  const status = await request('/api/status');
  assert.equal(status.response.status, 200);
  assert.equal(status.payload.adultDemoOnly, true);
  const geminiMode = process.env.FINN_GEMINI_MODE || (status.payload.aiAvailable ? 'unspecified' : 'off');
  if (status.payload.aiAvailable && !['failure','live'].includes(geminiMode)) throw new Error('A Gemini key is configured. Set FINN_GEMINI_MODE=failure with an intentionally invalid key, or FINN_GEMINI_MODE=live with explicit consent to send these synthetic test drawings to Gemini.');
  if (geminiMode === 'failure' && !status.payload.aiAvailable) throw new Error('Failure mode requires GEMINI_API_KEY to be set to an intentionally invalid test value.');
  if (geminiMode === 'live' && !status.payload.aiAvailable) throw new Error('Live mode requires a user-provided Gemini API key.');
  await check('adult-only synthetic demo status is public', async () => {});

  const userA = await register(rollA, 'Synthetic User A');
  const userB = await register(rollB, 'Synthetic User B');
  await check('registration creates two separate users with private sessions', async () => {
    assert.ok(userA && userB && userA !== userB);
  });

  const duplicate = await request('/api/auth/register', { method: 'POST', body: JSON.stringify(authBody(rollA, 'Synthetic Duplicate')) });
  assert.equal(duplicate.response.status, 409);
  await check('duplicate roll number is rejected', async () => {});

  const badLogin = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ rollNumber: rollA, password: 'wrong-password' }) });
  assert.equal(badLogin.response.status, 401);
  const loginA = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ rollNumber: rollA, password }) });
  assert.equal(loginA.response.status, 200);
  await check('login rejects wrong password and accepts correct password', async () => {});
  const underageRegistration = await request('/api/auth/register', { method: 'POST', body: JSON.stringify({ ...authBody(`NOAGE-${runId}`, 'Synthetic User'), adultEvaluator: false }) });
  assert.equal(underageRegistration.response.status, 400);
  await check('registration requires adult-evaluator confirmation', async () => {});

  const denied = await upload('lost', '', { name: 'Test item', description: 'test', location: 'test location' });
  assert.equal(denied.response.status, 401);
  await check('unauthenticated report creation is blocked', async () => {});

  const lost = await upload('lost', userA, {
    name: 'Black wireless earbud', description: 'One black earbud from a pair', location: 'North library tables',
    photos: [new File([earbudPng], 'reference.png', { type: 'image/png' })],
  });
  assert.equal(lost.response.status, 201, JSON.stringify(lost.payload));
  const privateUrl = (await request('/api/reports/mine', { cookie: userA })).payload.reports.find((item) => item.id === lost.payload.id).photos[0];
  const privateDenied = await request(privateUrl);
  assert.equal(privateDenied.response.status, 404);
  const otherUserDenied = await request(privateUrl, { cookie: userB });
  assert.equal(otherUserDenied.response.status, 404);
  await check('lost complaint persists and its reference photo stays private', async () => {});

  const overLimit = await upload('found', userB, {
    name: 'Too many photos', description: 'test', location: 'Test room', collectionLocation: 'Test desk',
    photos: Array.from({ length: 7 }, (_, i) => new File([earbudPng], `too-many-${i}.png`, { type: 'image/png' })),
  });
  assert.equal(overLimit.response.status, 400);
  const wrongType = await upload('found', userB, {
    name: 'Wrong type', description: 'test', location: 'Test room', collectionLocation: 'Test desk',
    photos: [new File([earbudPng], 'wrong-type.jpg', { type: 'image/jpeg' })],
  });
  assert.equal(wrongType.response.status, 400);
  await check('seven photos and mismatched image file types are rejected', async () => {});

  const found = await upload('found', userB, {
    name: 'Black wireless earbud', description: 'Black earbud with a silicone tip', location: 'North library seating', collectionLocation: 'Front office tray',
    photos: Array.from({ length: 6 }, (_, i) => new File([earbudPng], `synthetic-object-${i}.png`, { type: 'image/png' })),
  });
  assert.equal(found.response.status, 201, JSON.stringify(found.payload));
  assert.equal(found.payload.aiProvider, geminiMode === 'live' ? 'gemini' : 'basic');
  await check('found report accepts six optimized photos and free-text locations', async () => {});

  const notifications = await request('/api/notifications', { cookie: userA });
  const match = notifications.payload.notifications.find((item) => item.item.id === found.payload.id);
  assert.ok(match, 'expected a possible-match notification for the owner');
  assert.equal(match.provider, geminiMode === 'live' ? 'gemini' : 'basic');
  assert.equal(match.item.collectionLocation, 'Front office tray');
  assert.match(match.explanation, geminiMode === 'live' ? /Gemini analyzed/ : /Basic matching/);
  await check(`${match.provider} matching writes a persistent notification with the collection location`, async () => {});

  const mark = await request(`/api/notifications/${match.id}`, { method: 'PATCH', cookie: userA });
  assert.equal(mark.response.status, 200);
  const readState = await request('/api/notifications', { cookie: userA });
  assert.ok(readState.payload.notifications.find((item) => item.id === match.id).readAt);
  const otherUserMark = await request(`/api/notifications/${match.id}`, { method: 'PATCH', cookie: userB });
  assert.equal(otherUserMark.response.status, 404);
  await check('notification read state persists and another user cannot mark it read', async () => {});

  const publicPhoto = match.item.photos[0];
  const publicImage = await request(publicPhoto);
  assert.equal(publicImage.response.status, 200);
  assert.equal(publicImage.response.headers.get('content-type'), 'image/png');
  await check('found item photo is available to public gallery visitors', async () => {});

  const publicItems = await request('/api/found');
  assert.ok(publicItems.payload.items.some((item) => item.id === found.payload.id));
  assert.ok(!JSON.stringify(publicItems.payload).includes(rollA));
  assert.ok(!JSON.stringify(publicItems.payload).includes('Synthetic User A'));
  const noResult = await request('/api/found?q=unmatched-query');
  assert.equal(noResult.payload.items.length, 0);
  assert.ok(noResult.payload.totalCount > 0);
  await check('gallery returns real reports without account identifiers and distinguishes empty search', async () => {});

  const unrelated = await upload('found', userB, {
    name: 'Blue umbrella', description: 'Foldable umbrella with wooden handle', location: 'North library seating', collectionLocation: 'Front office tray',
    photos: [new File([umbrellaPng], 'synthetic-umbrella.png', { type: 'image/png' })],
  });
  assert.equal(unrelated.response.status, 201, JSON.stringify(unrelated.payload));
  const afterUnrelated = await request('/api/notifications', { cookie: userA });
  assert.equal(afterUnrelated.payload.notifications.length, notifications.payload.notifications.length);
  await check('unrelated found item does not create a possible-match notification', async () => {});

  const missingConsentForm = new FormData(); missingConsentForm.append('photos', new File([earbudPng], 'synthetic.png', { type: 'image/png' }));
  const missingConsent = await request('/api/ai/suggest', { method:'POST', body:missingConsentForm, cookie:userB });
  assert.equal(missingConsent.response.status, 400);
  await check('Gemini photo suggestion requires explicit non-sensitive photo consent', async () => {});

  const suggestForm = new FormData(); suggestForm.set('safePhotoConsent','yes'); suggestForm.append('photos', new File([earbudPng], 'synthetic.png', { type: 'image/png' }));
  const fallback = await request('/api/ai/suggest', { method: 'POST', body: suggestForm, cookie: userB });
  assert.equal(fallback.response.status, 200);
  if (geminiMode === 'live') {
    assert.equal(fallback.payload.provider, 'gemini');
    assert.ok(fallback.payload.itemName);
    await check('Gemini returns editable photo-derived item suggestions', async () => {});
  } else {
    assert.equal(fallback.payload.provider, 'basic');
    assert.match(fallback.payload.message, geminiMode === 'failure' ? /temporarily unavailable/i : /not configured/i);
    await check(geminiMode === 'failure' ? 'Gemini API failure returns labeled basic-mode fallback' : 'missing Gemini key reports labeled basic-mode fallback', async () => {});
  }

  const lostReport = (await request('/api/reports/mine', { cookie: loginA.cookie })).payload.reports.find((item) => item.id === lost.payload.id);
  assert.equal(lostReport.status, 'active');
  assert.ok((await request('/api/notifications', { cookie: loginA.cookie })).payload.notifications.some((item) => item.id === match.id));
  await check('a second authenticated session sees reports and notifications after reload', async () => {});

  const resolve = await request(`/api/reports/${lost.payload.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }), cookie: userA });
  assert.equal(resolve.response.status, 200);
  const galleryAfterResolve = await request('/api/found');
  assert.ok(galleryAfterResolve.payload.items.some((item) => item.id === found.payload.id));
  await check('report owner can resolve a complaint and found gallery remains active', async () => {});

  const resolveFound = await request(`/api/reports/${found.payload.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }), cookie: userB });
  assert.equal(resolveFound.response.status, 200);
  const resolveUnrelated = await request(`/api/reports/${unrelated.payload.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }), cookie: userB });
  assert.equal(resolveUnrelated.response.status, 200);
  const galleryAfterCleanup = await request('/api/found');
  assert.ok(!galleryAfterCleanup.payload.items.some((item) => [found.payload.id, unrelated.payload.id].includes(item.id)));
  await check('synthetic found reports are resolved after end-to-end verification', async () => {});

  process.stdout.write(`\n${passed.length} integration checks passed (Gemini mode: ${geminiMode}).\n`);
} catch (error) {
  process.stderr.write(`FAIL after ${passed.length} checks: ${error?.stack || error}\n`);
  process.exitCode = 1;
}
