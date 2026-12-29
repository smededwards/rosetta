import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { handleLibrary } from './library.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const env = await readFile(path.join(root, '.env'), 'utf8').catch(() => '');
for (const line of env.split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
}

const key = process.env.SUPADATA_API_KEY;
const allowedHosts = new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com', 'fb.watch', 'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']);
const json = (res, status, value) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
};

async function request(url, signal) {
  const response = await fetch(url, { headers: { 'x-api-key': key }, signal });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.error) throw new Error(body.details || body.message || body.error || `Transcript service returned ${response.status}.`);
  return body;
}

async function supadataTranscript(url) {
  if (!key) throw new Error('Add a Supadata API key to .env to use this fallback.');
  const params = new URLSearchParams({ url, mode: 'auto', text: 'true' });
  let result = await request(`https://api.supadata.ai/v1/transcript?${params}`, AbortSignal.timeout(120_000));
  const jobId = result.jobId;
  const deadline = Date.now() + 2 * 60 * 60 * 1000;
  while (jobId && result.status !== 'completed') {
    if (result.status === 'failed') throw new Error(result.error?.details || result.error?.message || 'Supadata failed.');
    if (Date.now() > deadline) throw new Error('Supadata processing timed out.');
    await new Promise(resolve => setTimeout(resolve, 2000));
    result = await request(`https://api.supadata.ai/v1/transcript/${encodeURIComponent(jobId)}`, AbortSignal.timeout(30_000));
  }
  const text = typeof result.content === 'string' ? result.content : (result.content || []).map(part => part.text).join(' ');
  if (!text.trim()) throw new Error('Supadata returned no speech.');
  return text.trim();
}

const server = http.createServer(async (req, res) => {
  const host = req.headers.host || '';
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return json(res, 403, { error: 'Invalid host.' });
  if (req.method === 'POST' && (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '') ||
      (req.headers.origin && req.headers.origin !== `http://${host}`))) {
    return json(res, 403, { error: 'Use the local Rosetta interface.' });
  }
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (await handleLibrary(req, res, pathname, supadataTranscript)) return;
  if (req.method === 'GET' && pathname === '/api/health') return json(res, 200, { configured: Boolean(key) });
  if (req.method === 'POST' && pathname === '/api/transcript') {
    if (!key) return json(res, 503, { error: 'Add a Supadata API key to .env to enable transcription.' });
    try {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 10_000) return json(res, 413, { error: 'Request is too large.' });
      }
      const { url, lang } = JSON.parse(raw || '{}');
      let parsed;
      try { parsed = new URL(url); } catch { return json(res, 400, { error: 'Enter a valid Facebook or YouTube video link.' }); }
      if (parsed.protocol !== 'https:' || !allowedHosts.has(parsed.hostname.toLowerCase())) return json(res, 400, { error: 'Use an HTTPS link from Facebook or YouTube.' });
      const params = new URLSearchParams({ url: parsed.href, mode: 'auto', text: 'true' });
      if (lang) params.set('lang', lang);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 120_000);
      try {
        const result = await request(`https://api.supadata.ai/v1/transcript?${params}`, controller.signal);
        if (result.jobId) return json(res, 202, { jobId: result.jobId });
        return json(res, 200, result);
      } finally { clearTimeout(timeout); }
    } catch (error) {
      return json(res, 502, { error: error.name === 'AbortError' ? 'Transcription timed out. Try again.' : error.message || 'Transcription failed.' });
    }
  }
  const job = pathname.match(/^\/api\/transcript\/([\w-]+)$/);
  if (req.method === 'GET' && job) {
    if (!key) return json(res, 503, { error: 'Add a Supadata API key to .env to enable transcription.' });
    try { return json(res, 200, await request(`https://api.supadata.ai/v1/transcript/${encodeURIComponent(job[1])}`)); }
    catch (error) { return json(res, 502, { error: error.message || 'Could not check transcription status.' }); }
  }
  if (req.method === 'GET' && pathname === '/api/credits') {
    if (!key) return json(res, 503, { error: 'Add a Supadata API key to .env to track credits.' });
    try {
      const account = await request('https://api.supadata.ai/v1/me');
      return json(res, 200, { plan: account.plan, maximum: account.maxCredits, used: account.usedCredits, remaining: Math.max(0, account.maxCredits - account.usedCredits) });
    } catch (error) { return json(res, 502, { error: error.message || 'Could not load credit balance.' }); }
  }
  if (req.method === 'GET') {
    const file = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (file.includes('..') || file.includes('/')) return json(res, 404, { error: 'Not found.' });
    try {
      const content = await readFile(path.join(root, 'public', file));
      const type = file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : 'text/html';
      res.writeHead(200, { 'content-type': `${type}; charset=utf-8` }); res.end(content);
    } catch { json(res, 404, { error: 'Not found.' }); }
    return;
  }
  json(res, 404, { error: 'Not found.' });
});

server.listen(process.env.PORT || 3000, '127.0.0.1', () => console.log(`Rosetta ready at http://localhost:${process.env.PORT || 3000}`));
