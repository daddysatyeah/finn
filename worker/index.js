const SESSION_COOKIE = 'finn_session';
const SESSION_TTL = 7 * 24 * 60 * 60;
const PHOTO_LIMIT = 1024 * 1024;
const MAX_FOUND_PHOTOS = 6;
// Workers WebCrypto supports at most 100,000 PBKDF2 iterations per operation.
const PASSWORD_ITERATIONS = 100_000;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

function cookieValue(request, name) {
  const cookie = request.headers.get('cookie') || '';
  const part = cookie.split(';').map((x) => x.trim()).find((x) => x.startsWith(`${name}=`));
  return part ? part.slice(name.length + 1) : '';
}

function cookieHeader(value, secure = true, maxAge = SESSION_TTL) {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

function isSecure(request) {
  return new URL(request.url).protocol === 'https:';
}

function normalizeRoll(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '');
}

function cleanText(value, max = 500) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, max);
}

function looksSensitive(text) {
  const value = String(text || '');
  return /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(value) || /(?:\+?\d[\d\s().-]{8,}\d)/.test(value) || /\b\d{8,}\b/.test(value);
}

function bytesToBase64(bytes) {
  let binary = '';
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(value);
  const output = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) output[i] = binary.charCodeAt(i);
  return output;
}

async function digest(value) {
  const data = new TextEncoder().encode(value);
  return bytesToBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', data)));
}

async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: base64ToBytes(salt), iterations: PASSWORD_ITERATIONS, hash: 'SHA-256' }, key, 256);
  return bytesToBase64(new Uint8Array(bits));
}

function equal(a, b) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

async function rateLimit(env, scope, key, max = 8) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare('SELECT attempts, window_start FROM auth_attempts WHERE bucket = ?').bind(`${scope}:${key}`).first();
  if (row && now - row.window_start < 900 && row.attempts >= max) return false;
  if (!row || now - row.window_start >= 900) {
    await env.DB.prepare('INSERT INTO auth_attempts(bucket, attempts, window_start) VALUES(?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET attempts=1, window_start=excluded.window_start').bind(`${scope}:${key}`, now).run();
  } else {
    await env.DB.prepare('UPDATE auth_attempts SET attempts=attempts+1 WHERE bucket=?').bind(`${scope}:${key}`).run();
  }
  return true;
}

async function getUser(request, env) {
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await digest(token);
  const row = await env.DB.prepare(`SELECT u.id,u.full_name,u.department FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?`).bind(tokenHash, Math.floor(Date.now() / 1000)).first();
  return row || null;
}

async function requireUser(request, env) {
  const user = await getUser(request, env);
  return user ? { user } : { response: json({ error: 'Sign in to continue.' }, 401) };
}

async function createSession(env, userId, request) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(await digest(token), userId, Math.floor(Date.now() / 1000) + SESSION_TTL).run();
  return cookieHeader(token, isSecure(request));
}

function safePublicReport(row) {
  return {
    id: row.id,
    itemName: row.item_name,
    description: row.description,
    foundAt: row.location,
    collectionLocation: row.collection_location,
    createdAt: row.created_at,
    photos: row.photo_ids ? row.photo_ids.split(',').filter(Boolean).map((id) => `/api/photos/${encodeURIComponent(id)}`) : [],
  };
}

async function readPhotos(form, key, required, maxCount) {
  const raw = form.getAll(key).filter((item) => item instanceof File && item.size > 0);
  if (required && raw.length === 0) throw new Error('Choose at least one photo.');
  if (raw.length > maxCount) throw new Error(`Choose no more than ${maxCount} photos.`);
  const photos = [];
  for (const file of raw) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Photos must be JPG, PNG, or WebP images.');
    if (file.size > PHOTO_LIMIT) throw new Error('Each optimized photo must be 1 MB or smaller.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const valid = file.type === 'image/jpeg'
      ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : file.type === 'image/png'
        ? bytes[0] === 0x89 && String.fromCharCode(...bytes.subarray(1, 4)) === 'PNG'
        : String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';
    if (!valid) throw new Error('The photo file does not match its image type. Choose a real JPG, PNG, or WebP object photo.');
    photos.push({ mime: file.type, bytes });
  }
  return photos;
}

function basicAnalysis(name, description = '') {
  const summary = cleanText(`${name} ${description}`, 260);
  return { provider: 'basic', summary, attributes: [] };
}

async function gemini(env, photos, mode = 'describe') {
  if (!env.GEMINI_API_KEY || !photos.length) return null;
  const model = env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const instruction = mode === 'suggest'
    ? 'Look only at the ordinary physical item shown. Do not read or transcribe text; ignore faces, IDs, labels, account details, and serial numbers. Return JSON only with keys item_name, item_description, visual_attributes (array of short generic words or phrases), and confidence (number 0 to 1). Do not infer who owns it.'
    : 'Describe the ordinary physical object only. Do not read or transcribe text; ignore faces, IDs, labels, account details, and serial numbers. Return JSON only with keys summary and visual_attributes (array of short generic words or phrases). Do not infer who owns it.';
  const inlineImages = photos.slice(0, 6).map((photo) => ({ inline_data: { mime_type: photo.mime, data: bytesToBase64(photo.bytes) } }));
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: instruction }, ...inlineImages] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.1 } }),
  });
  if (!response.ok) throw new Error(`Gemini returned ${response.status}`);
  const body = await response.json();
  const text = body?.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('') || '';
  const result = JSON.parse(text.replace(/^```json\s*/i, '').replace(/```\s*$/i, ''));
  if (mode === 'suggest') {
    return {
      provider: 'gemini',
      itemName: cleanText(result.item_name, 80),
      description: cleanText(result.item_description, 500),
      summary: cleanText(`${result.item_name || ''} ${result.item_description || ''}`, 260),
      attributes: Array.isArray(result.visual_attributes) ? result.visual_attributes.map((x) => cleanText(x, 60)).filter(Boolean).slice(0, 12) : [],
    };
  }
  return {
    provider: 'gemini',
    summary: cleanText(result.summary, 260),
    attributes: Array.isArray(result.visual_attributes) ? result.visual_attributes.map((x) => cleanText(x, 60)).filter(Boolean).slice(0, 12) : [],
  };
}

function tokens(value) {
  return new Set(String(value || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((word) => word.length > 2 && !['with','near','from','this','that','item','found','lost','the','and','for','was','seen','small','one'].includes(word)));
}

function overlap(a, b) {
  const left = tokens(a);
  const right = tokens(b);
  if (!left.size || !right.size) return 0;
  const intersection = [...left].filter((value) => right.has(value)).length;
  return Math.round(intersection / new Set([...left, ...right]).size * 100);
}

function evaluatePair(lost, found) {
  const textScore = overlap(`${lost.item_name} ${lost.description}`, `${found.item_name} ${found.description}`);
  const locationScore = overlap(lost.location, found.location);
  let provider = 'basic';
  let score = Math.round(textScore * 0.85 + locationScore * 0.15);
  let explanation = `Basic matching found ${textScore}% text similarity and ${locationScore}% location similarity. Gemini image analysis was unavailable for one or both reports.`;
  if (lost.analysis_provider === 'gemini' && found.analysis_provider === 'gemini') {
    const visualScore = overlap(`${lost.analysis_summary} ${(lost.analysis_attributes || '')}`, `${found.analysis_summary} ${(found.analysis_attributes || '')}`);
    provider = 'gemini';
    score = Math.round(visualScore * 0.65 + textScore * 0.25 + locationScore * 0.1);
    explanation = `Gemini analyzed both object photos. Their image-derived visual details have ${visualScore}% similarity; report text has ${textScore}% similarity and locations have ${locationScore}% similarity.`;
  }
  const threshold = provider === 'gemini' ? 32 : 45;
  return score >= threshold ? { provider, score, explanation } : null;
}

async function compareNewReport(env, reportId, kind) {
  const current = await env.DB.prepare(`SELECT r.*, a.provider AS analysis_provider, a.summary AS analysis_summary, a.attributes_json AS analysis_attributes
    FROM reports r LEFT JOIN image_analysis a ON a.report_id=r.id WHERE r.id=? AND r.status='active'`).bind(reportId).first();
  if (!current) return;
  const otherKind = kind === 'lost' ? 'found' : 'lost';
  const rows = await env.DB.prepare(`SELECT r.*, a.provider AS analysis_provider, a.summary AS analysis_summary, a.attributes_json AS analysis_attributes
    FROM reports r LEFT JOIN image_analysis a ON a.report_id=r.id WHERE r.kind=? AND r.status='active' ORDER BY r.created_at DESC LIMIT 100`).bind(otherKind).all();
  for (const other of rows.results || []) {
    const lost = kind === 'lost' ? current : other;
    const found = kind === 'found' ? current : other;
    const match = evaluatePair({ ...lost, analysis_attributes: JSON.parse(lost.analysis_attributes || '[]').join(' ') }, { ...found, analysis_attributes: JSON.parse(found.analysis_attributes || '[]').join(' ') });
    if (!match) continue;
    const id = crypto.randomUUID();
    await env.DB.prepare('INSERT OR IGNORE INTO notifications(id,lost_report_id,found_report_id,provider,score,explanation) VALUES(?,?,?,?,?,?)').bind(id, lost.id, found.id, match.provider, match.score, match.explanation).run();
  }
}

async function insertReport(env, user, kind, body) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const name = cleanText(body.name, 80);
  const description = cleanText(body.description, 500);
  const location = cleanText(body.location, 160);
  const collection = kind === 'found' ? cleanText(body.collectionLocation, 160) : null;
  if (name.length < 2 || location.length < 2 || (kind === 'found' && (!collection || collection.length < 2))) throw new Error('Complete the item name and all required free-text location fields.');
  if (looksSensitive(`${name} ${description} ${location} ${collection || ''}`)) throw new Error('Remove contact details, long ID numbers, and other personal information.');
  const photos = body.photos || [];
  if (kind === 'found' && (!photos.length || photos.length > MAX_FOUND_PHOTOS)) throw new Error('Found-item reports need one to six photos.');
  if (kind === 'lost' && photos.length > 1) throw new Error('Lost complaints accept one optional reference photo.');
  const analysis = body.analysis || basicAnalysis(name, description);
  await env.DB.prepare('INSERT INTO reports(id,owner_id,kind,item_name,description,location,collection_location,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(id, user.id, kind, name, description, location, collection, now).run();
  for (const photo of photos) {
    const photoId = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO photos(id,report_id,mime_type,bytes,is_reference) VALUES(?,?,?,?,?)').bind(photoId, id, photo.mime, photo.bytes, kind === 'lost' ? 1 : 0).run();
  }
  await env.DB.prepare('INSERT INTO image_analysis(report_id,provider,summary,attributes_json) VALUES(?,?,?,?)').bind(id, analysis.provider, analysis.summary || '', JSON.stringify(analysis.attributes || [])).run();
  await compareNewReport(env, id, kind);
  return id;
}

async function handle(request, env) {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const path = url.pathname;
  if (method === 'GET' && path === '/api/status') {
    return json({ ok: true, aiAvailable: Boolean(env.GEMINI_API_KEY), aiProvider: env.GEMINI_API_KEY ? 'Gemini' : null, maxPhotoBytes: PHOTO_LIMIT, maxFoundPhotos: MAX_FOUND_PHOTOS, adultDemoOnly: true });
  }
  if (method === 'POST' && path === '/api/auth/register') {
    const body = await request.json();
    const fullName = cleanText(body.fullName, 80);
    const roll = normalizeRoll(body.rollNumber);
    const department = cleanText(body.department, 60);
    const password = String(body.password || '');
    if (fullName.length < 2 || !/^[A-Z0-9/-]{2,40}$/.test(roll) || department.length < 2 || password.length < 12 || password.length > 128 || !body.adultEvaluator) return json({ error: 'Enter your name, roll number, department, a 12-character password, and confirm this adult-only synthetic-data demo.' }, 400);
    if (!await rateLimit(env, 'register', roll, 5)) return json({ error: 'Too many attempts. Wait 15 minutes and try again.' }, 429);
    const duplicate = await env.DB.prepare('SELECT id FROM users WHERE roll_number=?').bind(roll).first();
    if (duplicate) return json({ error: 'An account already uses that roll number. Try signing in.' }, 409);
    const id = crypto.randomUUID();
    const salt = bytesToBase64(crypto.getRandomValues(new Uint8Array(16)));
    const hash = await hashPassword(password, salt);
    await env.DB.prepare('INSERT INTO users(id,full_name,roll_number,department,password_salt,password_hash) VALUES(?,?,?,?,?,?)').bind(id, fullName, roll, department, salt, hash).run();
    const setCookie = await createSession(env, id, request);
    return json({ user: { id, fullName, department } }, 201, { 'set-cookie': setCookie });
  }
  if (method === 'POST' && path === '/api/auth/login') {
    const body = await request.json();
    const roll = normalizeRoll(body.rollNumber);
    if (!/^[A-Z0-9/-]{2,40}$/.test(roll) || String(body.password || '').length > 128) return json({ error: 'Enter a valid roll number and password.' }, 400);
    if (!await rateLimit(env, 'login', roll, 8)) return json({ error: 'Too many attempts. Wait 15 minutes and try again.' }, 429);
    const user = await env.DB.prepare('SELECT id,full_name,department,password_salt,password_hash FROM users WHERE roll_number=?').bind(roll).first();
    const candidate = user ? await hashPassword(String(body.password || ''), user.password_salt) : await hashPassword(String(body.password || 'invalid'), bytesToBase64(new Uint8Array(16)));
    if (!user || !equal(candidate, user.password_hash)) return json({ error: 'Roll number or password is incorrect.' }, 401);
    await env.DB.prepare('DELETE FROM auth_attempts WHERE bucket=?').bind(`login:${roll}`).run();
    const setCookie = await createSession(env, user.id, request);
    return json({ user: { id: user.id, fullName: user.full_name, department: user.department } }, 200, { 'set-cookie': setCookie });
  }
  if (method === 'POST' && path === '/api/auth/logout') {
    const token = cookieValue(request, SESSION_COOKIE);
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await digest(token)).run();
    return json({ ok: true }, 200, { 'set-cookie': cookieHeader('', isSecure(request), 0) });
  }
  if (method === 'GET' && path === '/api/auth/me') {
    const user = await getUser(request, env);
    return json({ user: user ? { id: user.id, fullName: user.full_name, department: user.department } : null });
  }
  if (method === 'GET' && path === '/api/found') {
    const q = cleanText(url.searchParams.get('q'), 80).toLowerCase();
    const result = await env.DB.prepare(`SELECT r.*, GROUP_CONCAT(p.id) AS photo_ids FROM reports r LEFT JOIN photos p ON p.report_id=r.id AND p.is_reference=0 WHERE r.kind='found' AND r.status='active' GROUP BY r.id ORDER BY r.created_at DESC LIMIT 100`).all();
    const all = result.results || [];
    const filtered = all.filter((row) => !q || `${row.item_name} ${row.description} ${row.location} ${row.collection_location}`.toLowerCase().includes(q));
    return json({ items: filtered.map(safePublicReport), totalCount: all.length });
  }
  if (method === 'GET' && path.startsWith('/api/photos/')) {
    const photoId = decodeURIComponent(path.slice('/api/photos/'.length));
    const row = await env.DB.prepare('SELECT p.mime_type,p.bytes,p.is_reference,r.owner_id,r.kind FROM photos p JOIN reports r ON r.id=p.report_id WHERE p.id=?').bind(photoId).first();
    if (!row) return json({ error: 'Photo not found.' }, 404);
    if (row.is_reference) {
      const user = await getUser(request, env);
      if (!user || user.id !== row.owner_id) return json({ error: 'Photo not found.' }, 404);
    }
    return new Response(row.bytes, { headers: { 'content-type': row.mime_type, 'cache-control': row.is_reference ? 'private, no-store' : 'public, max-age=300', 'x-content-type-options': 'nosniff' } });
  }
  if (method === 'POST' && path === '/api/ai/suggest') {
    const auth = await requireUser(request, env);
    if (auth.response) return auth.response;
    const form = await request.formData();
    if (form.get('safePhotoConsent') !== 'yes') return json({ error: 'Confirm this is a non-sensitive object photo for the adult evaluator demo before requesting Gemini analysis.' }, 400);
    const photos = await readPhotos(form, 'photos', true, MAX_FOUND_PHOTOS);
    try {
      const result = await gemini(env, photos, 'suggest');
      if (result) return json({ ...result, message: 'Gemini suggested editable details from your item photo. Check them before saving.' });
      return json({ provider: 'basic', message: 'Gemini is not configured. Enter item details manually; reports will use clearly labeled basic matching.' });
    } catch {
      return json({ provider: 'basic', message: 'Gemini is temporarily unavailable. Enter item details manually; reports will use clearly labeled basic matching.' });
    }
  }
  if (method === 'POST' && (path === '/api/reports/lost' || path === '/api/reports/found')) {
    const auth = await requireUser(request, env);
    if (auth.response) return auth.response;
    const kind = path.endsWith('/lost') ? 'lost' : 'found';
    const form = await request.formData();
    const body = {
      name: form.get('name'),
      description: form.get('description'),
      location: form.get('location'),
      collectionLocation: form.get('collectionLocation'),
      photos: await readPhotos(form, 'photos', kind === 'found', kind === 'found' ? MAX_FOUND_PHOTOS : 1),
    };
    if (form.get('safePhotoConsent') !== 'yes') return json({ error: 'Confirm that this is a synthetic demo report with non-sensitive object details and photos.' }, 400);
    let analysis = basicAnalysis(body.name, body.description);
    if (body.photos.length) {
      try { analysis = await gemini(env, body.photos) || analysis; } catch { /* explicit basic fallback */ }
    }
    const id = await insertReport(env, auth.user, kind, { ...body, analysis });
    return json({ id, kind, status: 'active', aiProvider: analysis.provider }, 201);
  }
  if (method === 'GET' && path === '/api/reports/mine') {
    const auth = await requireUser(request, env);
    if (auth.response) return auth.response;
    const result = await env.DB.prepare(`SELECT r.*, a.provider AS ai_provider, GROUP_CONCAT(p.id) AS photo_ids FROM reports r LEFT JOIN image_analysis a ON a.report_id=r.id LEFT JOIN photos p ON p.report_id=r.id WHERE r.owner_id=? GROUP BY r.id ORDER BY r.created_at DESC`).bind(auth.user.id).all();
    const rows = (result.results || []).map((row) => ({
      id: row.id, kind: row.kind, itemName: row.item_name, description: row.description, location: row.location,
      collectionLocation: row.collection_location, status: row.status, createdAt: row.created_at, aiProvider: row.ai_provider,
      photos: row.photo_ids ? row.photo_ids.split(',').filter(Boolean).map((id) => `/api/photos/${encodeURIComponent(id)}`) : [],
    }));
    return json({ reports: rows });
  }
  if (method === 'GET' && path === '/api/notifications') {
    const auth = await requireUser(request, env);
    if (auth.response) return auth.response;
    const result = await env.DB.prepare(`SELECT n.id,n.provider,n.score,n.explanation,n.created_at,n.read_at,
      f.id AS found_id,f.item_name,f.description,f.location,f.collection_location,GROUP_CONCAT(p.id) AS photo_ids
      FROM notifications n JOIN reports l ON l.id=n.lost_report_id JOIN reports f ON f.id=n.found_report_id
      LEFT JOIN photos p ON p.report_id=f.id AND p.is_reference=0 WHERE l.owner_id=? AND l.kind='lost'
      GROUP BY n.id ORDER BY n.created_at DESC LIMIT 100`).bind(auth.user.id).all();
    const notifications = (result.results || []).map((row) => ({
      id: row.id, provider: row.provider, score: row.score, explanation: row.explanation, createdAt: row.created_at, readAt: row.read_at,
      item: { id: row.found_id, itemName: row.item_name, description: row.description, foundAt: row.location, collectionLocation: row.collection_location, photos: row.photo_ids ? row.photo_ids.split(',').filter(Boolean).map((id) => `/api/photos/${encodeURIComponent(id)}`) : [] },
    }));
    return json({ notifications });
  }
  if (method === 'PATCH' && path.startsWith('/api/reports/')) {
    const auth = await requireUser(request, env);
    if (auth.response) return auth.response;
    const id = decodeURIComponent(path.slice('/api/reports/'.length));
    const body = await request.json();
    if (!['active','resolved','cancelled'].includes(body.status)) return json({ error: 'Invalid status.' }, 400);
    const result = await env.DB.prepare(`UPDATE reports SET status=?,resolved_at=CASE WHEN ?='resolved' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE NULL END WHERE id=? AND owner_id=?`).bind(body.status, body.status, id, auth.user.id).run();
    if (!result.meta.changes) return json({ error: 'Report not found.' }, 404);
    return json({ ok: true });
  }
  if (method === 'PATCH' && path.startsWith('/api/notifications/')) {
    const auth = await requireUser(request, env);
    if (auth.response) return auth.response;
    const id = decodeURIComponent(path.slice('/api/notifications/'.length));
    const result = await env.DB.prepare(`UPDATE notifications SET read_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND lost_report_id IN (SELECT id FROM reports WHERE owner_id=?)`).bind(id, auth.user.id).run();
    if (!result.meta.changes) return json({ error: 'Notification not found.' }, 404);
    return json({ ok: true });
  }
  return json({ error: 'Not found.' }, 404);
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname.startsWith('/api/')) {
      try {
        return await handle(request, env);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unexpected error.';
        console.error('FINN API request failed', {
          method: request.method,
          path: new URL(request.url).pathname,
          errorName: error instanceof Error ? error.name : 'UnknownError',
          errorMessage: message,
        });
        const status = /photo|location|personal|complete|password|roll number|choose|must be/i.test(message) ? 400 : 500;
        return json({ error: status === 500 ? 'The request could not be completed. Please try again.' : message }, status);
      }
    }
    return env.ASSETS.fetch(request);
  },
};

export { evaluatePair };
