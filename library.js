import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const database = path.join(root, 'data', 'library.json');
const python = path.join(root, '.venv', 'bin', 'python');
const whisper = path.join(root, '.local', 'bin', 'whisper-cli');
const model = path.join(root, '.models', 'ggml-base.bin');
const run = promisify(execFile);
const options = { maxBuffer: 8 * 1024 * 1024, timeout: 2 * 60 * 60 * 1000 };
let items;
try {
  items = JSON.parse(await readFile(database, 'utf8'));
  if (!Array.isArray(items)) throw new Error('Invalid Rosetta library.');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  items = [];
}
for (const item of items) {
  if (item.status === 'running') {
    item.status = 'pending';
    item.error = 'Processing stopped when Rosetta shut down. You can retry.';
  }
}
let saving = Promise.resolve();
function save() {
  const snapshot = JSON.stringify(items, null, 2);
  const write = saving.then(async () => {
    await mkdir(path.dirname(database), { recursive: true, mode: 0o700 });
    await writeFile(database + '.tmp', snapshot, { mode: 0o600 });
    await rename(database + '.tmp', database);
  });
  saving = write.catch(() => {});
  return write;
}

export function videoUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase();
    if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(host)) {
      const id = host === 'youtu.be' ? url.pathname.split('/')[1]
        : url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1];
      return /^[\w-]{11}$/.test(id || '') ? `https://www.youtube.com/watch?v=${id}` : null;
    }
    if (!['facebook.com', 'www.facebook.com', 'm.facebook.com', 'fb.watch'].includes(host)) return null;
    const reel = url.pathname.match(/^\/reel\/(\d+)/)?.[1];
    if (reel) return `https://www.facebook.com/reel/${reel}`;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (key.startsWith('utm_') || ['fbclid', 'mibextid', 'ref'].includes(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch { return null; }
}

async function transcribe(url) {
  await Promise.all([access(python), access(whisper), access(model)]).catch(() => {
    throw new Error('Local tools are missing. Run scripts/setup-local.sh first.');
  });
  const temp = await mkdtemp(path.join(os.tmpdir(), 'rosetta-'));
  try {
    const { stdout } = await run(python, ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'], options);
    const ffmpeg = stdout.trim();
    await run(python, ['-m', 'yt_dlp', '--no-config', '--no-playlist', '--no-progress', '--no-warnings',
      '--js-runtimes', `node:${process.execPath}`, '-f', 'bestaudio/best', '-o', path.join(temp, 'source.%(ext)s'), '--', url], options);
    const source = (await readdir(temp)).find(name => name.startsWith('source.') && !name.endsWith('.part'));
    if (!source) throw new Error('No audio was downloaded for this link.');
    const wav = path.join(temp, 'audio.wav');
    await run(ffmpeg, ['-nostdin', '-loglevel', 'error', '-y', '-i', path.join(temp, source),
      '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav], options);
    const output = path.join(temp, 'transcript');
    await run(whisper, [...(process.arch === 'x64' ? ['-ng'] : []), '-m', model, '-f', wav, '-l', 'auto', '-otxt', '-of', output, '-np'], options);
    const text = (await readFile(output + '.txt', 'utf8')).trim();
    if (!text) throw new Error('Whisper found no speech in this audio.');
    return text;
  } finally { await rm(temp, { recursive: true, force: true }); }
}

let active = null, batching = false, clearing = false;

async function processItem(item, provider, supadataTranscript) {
  active = item.id;
  item.status = 'running';
  delete item.error;
  try {
    await save();
    item.text = provider === 'supadata' ? await supadataTranscript(item.url) : await transcribe(item.url);
    item.provider = provider === 'supadata' ? 'Supadata' : 'Whisper';
    item.status = 'complete';
    item.completedAt = new Date().toISOString();
  } catch (error) {
    item.status = 'failed';
    item.error = (error.stderr || error.message || 'Transcription failed.').trim().slice(-700);
  } finally {
    try { await save(); } finally { active = null; }
  }
}

async function processAll() {
  try {
    while (true) {
      const item = items.find(entry => entry.status === 'pending');
      if (!item) break;
      await processItem(item, 'whisper');
    }
  } catch (error) {
    console.error('Rosetta batch stopped:', error.message);
  } finally { batching = false; }
}

function reportProcessingError(error) {
  console.error('Could not save Rosetta library:', error.message);
}
function reply(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}
export async function handleLibrary(req, res, pathname, supadataTranscript) {
  if (!pathname.startsWith('/api/library')) return false;
  if (req.method === 'GET' && pathname === '/api/library') {
    reply(res, 200, { items, active, batching });
    return true;
  }
  if (req.method === 'POST' && clearing) {
    reply(res, 409, { error: 'The library is being cleared.' }); return true;
  }
  if (req.method === 'POST' && pathname === '/api/library/clear') {
    if (active || batching) {
      reply(res, 409, { error: 'Wait for transcription to finish before clearing the library.' }); return true;
    }
    clearing = true;
    const previous = items;
    items = [];
    try {
      await save();
      reply(res, 200, { cleared: previous.length });
    } catch (error) {
      items = previous;
      reply(res, 500, { error: error.message });
    } finally { clearing = false; }
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/library') {
    try {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 2_000_000) { reply(res, 413, { error: 'File is too large.' }); return true; }
      }
      if (clearing) { reply(res, 409, { error: 'The library is being cleared.' }); return true; }
      const { text } = JSON.parse(raw);
      if (typeof text !== 'string') throw new Error('Provide a text file or list of URLs.');
      const links = text.match(/https?:\/\/[^\s)\]>]+/g) || [];
      const known = new Set(items.map(item => item.url));
      let added = 0, skipped = 0;
      for (const link of links) {
        const url = videoUrl(link);
        if (!url || known.has(url)) { skipped++; continue; }
        known.add(url);
        items.push({ id: randomUUID(), url, status: 'pending', addedAt: new Date().toISOString() });
        added++;
      }
      await save();
      reply(res, 200, { added, skipped, items, active, batching });
    } catch (error) { reply(res, 400, { error: error.message }); }
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/library/transcribe-all') {
    if (active || batching) { reply(res, 409, { error: 'A transcription is already running.' }); return true; }
    if (!items.some(item => item.status === 'pending')) {
      reply(res, 409, { error: 'No videos are waiting.' }); return true;
    }
    batching = true;
    processAll();
    reply(res, 202, { batching: true });
    return true;
  }
  const match = pathname.match(/^\/api\/library\/([\w-]+)\/(transcribe|supadata)$/);
  if (req.method === 'POST' && match) {
    const item = items.find(entry => entry.id === match[1]);
    if (!item) { reply(res, 404, { error: 'Video not found.' }); return true; }
    if (active || batching || item.status === 'complete') {
      reply(res, 409, { error: 'A video is already running or this transcript is complete.' }); return true;
    }
    processItem(item, match[2], supadataTranscript).catch(reportProcessingError);
    reply(res, 202, { id: item.id });
    return true;
  }
  reply(res, 404, { error: 'Not found.' });
  return true;
}
