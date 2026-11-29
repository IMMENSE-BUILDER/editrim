import { runAi, aiHealth } from '../server/aiCore.js';

export const config = { maxDuration: 60 };

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > 4_000_000) {
        reject(new Error('Request body too large.'));
        req.destroy();
        return;
      }
      chunks.push(Buffer.from(chunk));
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function extractClientIp(req) {
  const realIp = typeof req.headers['x-real-ip'] === 'string' ? req.headers['x-real-ip'].trim() : '';
  if (realIp) return realIp;
  const vercelFwd = typeof req.headers['x-vercel-forwarded-for'] === 'string' ? req.headers['x-vercel-forwarded-for'] : '';
  if (vercelFwd) {
    const parts = vercelFwd.split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  const xff = typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'] : '';
  if (xff) {
    const parts = xff.split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return req.socket?.remoteAddress || '';
}

function isSameOriginPost(req) {
  const fetchSite = String(req.headers['sec-fetch-site'] ?? '').toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'same-site' && fetchSite !== 'none') {
    return false;
  }
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').toLowerCase().trim();
  if (!host) return true;
  const origin = String(req.headers.origin ?? '').trim();
  if (origin) {
    try {
      const parsed = new URL(origin);
      if (parsed.host.toLowerCase() !== host) return false;
    } catch {
      return false;
    }
  }
  const referer = String(req.headers.referer ?? '').trim();
  if (!origin && referer) {
    try {
      const parsed = new URL(referer);
      if (parsed.host.toLowerCase() !== host) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'POST') {
    if (req.method === 'GET') {
      res.statusCode = 200;
      res.end(JSON.stringify(aiHealth(Boolean(process.env.AI_GATEWAY_API_KEY))));
      return;
    }
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed.', stage: 'request', code: 'METHOD_NOT_ALLOWED' }));
    return;
  }

  if (!isSameOriginPost(req)) {
    res.statusCode = 403;
    res.end(JSON.stringify({
      ok: false,
      error: 'Cross-origin AI requests are not allowed.',
      stage: 'security',
      code: 'FORBIDDEN_ORIGIN',
      status: 403,
    }));
    return;
  }

  try {
    let payload = req.body;
    if (typeof payload === 'string') payload = JSON.parse(payload);
    if (!payload) {
      const raw = await readBody(req);
      payload = JSON.parse(raw || '{}');
    }
    const ip = extractClientIp(req);
    const result = await runAi(payload, {
      apiKey: process.env.AI_GATEWAY_API_KEY,
      ip,
    });
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        res.setHeader(k, v);
      }
    }
    res.statusCode = result.status;
    res.end(JSON.stringify(result.body));
  } catch {
    res.statusCode = 400;
    res.end(JSON.stringify({
      ok: false,
      error: 'The AI request body was not valid JSON.',
      stage: 'request',
      code: 'INVALID_JSON_BODY',
      status: 400,
      requestId: `ai_${Date.now().toString(36)}`,
    }));
  }
}
