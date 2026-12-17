import http from 'node:http';
import {spawn} from 'node:child_process';
import {readFileSync, createReadStream, existsSync, statSync, readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {once} from 'node:events';
import {createCanvas, loadImage} from '@napi-rs/canvas';
import ffmpeg from '@ffmpeg-installer/ffmpeg';
import {chooseStyle, moods, promptFor, styleById} from './styles.mjs';

const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)));

function loadEnvFiles() {
  const values = {};
  for (const name of ['.env', '.env.local']) {
    const file = path.join(root, name);
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      values[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, '');
    }
  }
  return values;
}

const fileEnv = loadEnvFiles();
const env = (name) => process.env[name] ?? fileEnv[name] ?? '';

function resolveGatewayEndpoint(rawBase) {
  const trimmed = rawBase.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.endsWith('/images/edits')) return trimmed;
  if (trimmed.endsWith('/v1')) return `${trimmed}/images/edits`;
  return `${trimmed}/v1/images/edits`;
}

const substitute = process.env.QIGUANG_TEST_SUBSTITUTE === '1';
const key = substitute ? null : (env('IMAGE_API_KEY') || env('GATEWAY_API_KEY') || null);
const gateway = substitute
  ? 'http://127.0.0.1:4291/v1/images/edits'
  : resolveGatewayEndpoint(env('IMAGE_API_BASE') || env('GATEWAY_BASE_URL'));
const imageModel = env('IMAGE_MODEL') || 'gpt-image-2.5';
const port = substitute ? 4292 : Number(env('PORT') || 4188);
const host = substitute ? '127.0.0.1' : (env('HOST') || '0.0.0.0');
const depthModelPath = env('DEPTH_MODEL_PATH')
  ? path.resolve(root, env('DEPTH_MODEL_PATH'))
  : path.join(root, '.models/depth-anything-v2-small/model.onnx');
const MAX_JPEG = 450000;
const mime = {
  '.jpg': 'image/jpeg',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};
const files = new Set([
  'street.jpg', 'demo-watercolor.jpg', 'captions.js', 'index.html', 'style.css', 'app.js',
  'ui.js', 'store.js', 'photo.js', 'icons.js', 'music.js', 'music-engine.js', 'audio.js',
  'silk.js', 'silk-shaders.js', 'art.js', 'depth.js', 'three.module.js', 'three.core.min.js',
]);
const skipDirs = new Set(['.git', 'node_modules', '.venv', 'venv', '.models']);
const skipFiles = new Set([path.join(root, '.env'), path.join(root, '.env.local')]);

async function scanSecrets(directory, patterns = true) {
  let leaked = 0;
  const exact = key ? Buffer.from(key) : null;
  const fingerprints = /(?<![a-zA-Z0-9_-])(?:sk-(?:proj-|svcacct-)?[a-zA-Z0-9_-]{30,}|gh[pousr]_[a-zA-Z0-9]{30,}|xox[baprs]-[0-9a-zA-Z-]{25,}|AKIA[0-9A-Z]{16})(?![a-zA-Z0-9_-])/g;
  for (const entry of readdirSync(directory, {withFileTypes: true})) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      leaked += await scanSecrets(file, patterns);
      continue;
    }
    if (!entry.isFile() || skipFiles.has(file)) continue;
    let tail = Buffer.alloc(0), boundary = 0;
    for await (const chunk of createReadStream(file)) {
      const data = Buffer.concat([tail, chunk]);
      const found = new Set();
      if (exact?.length) {
        for (let i = data.indexOf(exact); i >= 0; i = data.indexOf(exact, i + exact.length)) {
          if (i + exact.length > tail.length) {leaked++; found.add(i);}
        }
      }
      if (patterns && !data.includes(0)) {
        const text = data.toString('latin1');
        fingerprints.lastIndex = 0;
        for (const match of text.matchAll(fingerprints)) {
          if (match.index + match[0].length <= tail.length || found.has(match.index) || match.index + match[0].length === data.length) continue;
          if (boundary && match.index === 0) continue;
          leaked++;
        }
      }
      boundary += chunk.length;
      tail = data.subarray(Math.max(0, data.length - Math.max(256, exact?.length || 0)));
    }
  }
  return leaked;
}

if (process.argv.includes('--scan-secrets') || process.argv.includes('--scan-exact')) {
  console.log(`SECRET_LEAKS=${await scanSecrets(root, !process.argv.includes('--scan-exact'))}`);
  process.exit(0);
}

class HttpError extends Error {
  constructor(status) {super(); this.status = status;}
}

function serial() {
  const pending = [];
  let running = false;
  const next = () => {
    if (running || !pending.length) return;
    const entry = pending.shift();
    entry.signal.removeEventListener('abort', entry.abort);
    running = true;
    Promise.resolve().then(() => {
      entry.signal.throwIfAborted();
      return entry.run();
    }).then(entry.resolve, entry.reject).finally(() => {running = false; next();});
  };
  return (run, signal) => new Promise((resolve, reject) => {
    if (signal.aborted) {reject(signal.reason); return;}
    if (pending.length >= 6) {reject(new HttpError(429)); return;}
    const entry = {
      run, signal, resolve, reject, abort: () => {
        const index = pending.indexOf(entry);
        if (index >= 0) pending.splice(index, 1);
        reject(signal.reason);
      },
    };
    signal.addEventListener('abort', entry.abort, {once: true});
    pending.push(entry);
    next();
  });
}

const repaintQueue = serial(), depthQueue = serial(), encodeQueue = serial();

async function body(req, max, exactType) {
  if (req.headers['content-type'] !== exactType) throw new HttpError(415);
  if (Number(req.headers['content-length']) > max) throw new HttpError(413);
  const buffers = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > max) throw new HttpError(413);
    buffers.push(chunk);
  }
  if (!length) throw new HttpError(400);
  return Buffer.concat(buffers, length);
}

function dimensions(jpeg) {
  if (jpeg[0] !== 255 || jpeg[1] !== 216) throw new HttpError(415);
  for (let at = 2; at + 8 < jpeg.length;) {
    if (jpeg[at++] !== 255) break;
    while (jpeg[at] === 255) at++;
    const marker = jpeg[at++], length = jpeg.readUInt16BE(at);
    if (length < 2 || at + length > jpeg.length) break;
    if ([192, 193, 194, 195].includes(marker) && length >= 8) {
      const width = jpeg.readUInt16BE(at + 5), height = jpeg.readUInt16BE(at + 3);
      if (width && height && width <= 4096 && height <= 4096) return [width, height];
      break;
    }
    at += length;
  }
  throw new HttpError(415);
}

async function sanitized(jpeg, maxEdge) {
  dimensions(jpeg);
  const image = await loadImage(jpeg).catch(() => {throw new HttpError(415);});
  let multiplier = Math.min(1, maxEdge / Math.max(image.width, image.height));
  for (let attempt = 0; attempt < 8; attempt++) {
    const canvas = createCanvas(Math.max(1, Math.round(image.width * multiplier)), Math.max(1, Math.round(image.height * multiplier)));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const encoded = await canvas.encode('jpeg', 89);
    if (encoded.length <= MAX_JPEG) return {jpeg: encoded, canvas};
    multiplier *= .82;
  }
  throw new HttpError(413);
}

function responseHeaders(res, type, more = {}) {
  res.setHeader('Content-Type', type);
  for (const [k, v] of Object.entries(more)) res.setHeader(k, v);
}

async function repaint(req, res, signal) {
  const allowed = new Set(['mood', 'used', 'previous', 'preferred']);
  const params = new URL(req.url, 'http://localhost').searchParams;
  if ([...params.keys()].some(k => !allowed.has(k) || params.getAll(k).length !== 1)) throw new HttpError(400);
  const mood = params.get('mood'), used = (params.get('used') || '').split(',').filter(Boolean);
  const previous = params.get('previous') || '', preferred = params.get('preferred') || '';
  if (!moods.includes(mood) || used.length > 8 || [...used, previous, preferred].some(id => id && !styleById.has(id))) throw new HttpError(400);
  const input = await body(req, MAX_JPEG, 'image/jpeg');
  if (!substitute && (!gateway || !key)) throw new HttpError(503);
  const result = await repaintQueue(async () => {
    const clean = await sanitized(input, 1200);
    const tiny = createCanvas(64, 64);
    const ctx = tiny.getContext('2d');
    ctx.drawImage(clean.canvas, 0, 0, 64, 64);
    const style = chooseStyle(ctx.getImageData(0, 0, 64, 64).data, 64, 64, mood, used, previous, preferred);
    const form = new FormData();
    for (const [name, value] of Object.entries({model: imageModel, quality: 'medium', n: '1', prompt: promptFor(style, mood)})) form.append(name, value);
    form.append('image', new Blob([clean.jpeg], {type: 'image/jpeg'}), 'photo.jpg');
    signal.throwIfAborted();
    const started = performance.now();
    let raw;
    try {
      const remote = await fetch(gateway, {
        method: 'POST', body: form, redirect: 'error',
        headers: key ? {Authorization: 'Bearer ' + key} : {},
        signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
      });
      if (!remote.ok) {await remote.body?.cancel(); throw new HttpError(502);}
      if (remote.headers.get('content-type')?.startsWith('image/')) raw = Buffer.from(await remote.arrayBuffer());
      else {
        const data = await remote.json();
        if (data.data?.length !== 1 || typeof data.data[0].b64_json !== 'string') throw new HttpError(502);
        raw = Buffer.from(data.data[0].b64_json, 'base64');
      }
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      throw new HttpError(error.name === 'TimeoutError' ? 504 : 502);
    }
    const elapsed = performance.now() - started;
    const image = await loadImage(raw).catch(() => {throw new HttpError(502);});
    const scale = Math.min(1, 1400 / Math.max(image.width, image.height));
    const artwork = createCanvas(Math.round(image.width * scale), Math.round(image.height * scale));
    artwork.getContext('2d').drawImage(image, 0, 0, artwork.width, artwork.height);
    return {style, elapsed, inputBytes: clean.jpeg.length, jpeg: await artwork.encode('jpeg', 92)};
  }, signal);
  responseHeaders(res, 'image/jpeg', {
    'X-Art-Style': result.style.id,
    'X-Image-Bytes': result.inputBytes,
    'Server-Timing': `gateway;dur=${result.elapsed.toFixed(1)}`,
  });
  res.end(result.jpeg);
}

let worker, operation, buffered = Buffer.alloc(0);
function startDepth() {
  if (!existsSync(depthModelPath)) return false;
  const venvPython = path.join(root, '.venv/bin/python');
  const pythonBin = env('QIGUANG_PYTHON') || (existsSync(venvPython) ? venvPython : 'python3');
  const child = spawn(pythonBin, ['-B', path.join(root, 'depth-worker.py')], {
    stdio: ['pipe', 'pipe', 'ignore'],
    env: {...process.env, DEPTH_MODEL_PATH: depthModelPath},
  });
  worker = child;
  child.stdout.on('data', chunk => {
    if (worker !== child || !operation) return;
    buffered = Buffer.concat([buffered, chunk]);
    if (buffered.length < 4) return;
    const length = buffered.readUInt32BE(0);
    if (buffered.length < length + 4) return;
    const pending = operation;
    operation = null;
    if (length) pending.resolve(buffered.subarray(4, 4 + length));
    else pending.reject(new HttpError(422));
    buffered = Buffer.alloc(0);
  });
  const failed = () => {
    if (worker !== child) return;
    worker = null;
    operation?.reject(new HttpError(503));
    operation = null;
    buffered = Buffer.alloc(0);
  };
  child.once('error', failed);
  child.once('exit', failed);
  child.stdin.on('error', failed);
  return true;
}

function depthInference(image) {
  if (!worker && !startDepth()) return Promise.reject(new HttpError(503));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(image.length);
  return new Promise((resolve, reject) => {
    operation = {resolve, reject};
    worker.stdin.write(size);
    worker.stdin.write(image);
  });
}

async function depth(req, res, signal) {
  const image = await body(req, 2000000, 'image/jpeg');
  dimensions(image);
  const packed = await depthQueue(() => depthInference(image), signal);
  signal.throwIfAborted();
  responseHeaders(res, 'application/octet-stream');
  res.end(packed);
}

async function video(req, res, signal) {
  const data = await body(req, 96 * 1024 * 1024, 'application/octet-stream');
  if (data.length < 12) throw new HttpError(400);
  const waveLength = data.readUInt32BE(0);
  if (waveLength < 44 || waveLength > 14 * 1024 * 1024 || waveLength + 8 >= data.length || data.toString('ascii', 4, 8) !== 'RIFF') throw new HttpError(400);
  await encodeQueue(async () => {
    const child = spawn(ffmpeg.path, [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'mjpeg', '-r', '30', '-i', 'pipe:0',
      '-f', 'wav', '-i', 'pipe:3', '-map', '0:v:0', '-map', '1:a:0', '-vf', 'scale=540:720,setsar=1', '-c:v', 'libx264',
      '-threads', '3', '-preset', 'veryfast', '-bf', '0', '-crf', '19', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-ar', '44100',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1',
    ], {stdio: ['pipe', 'pipe', 'ignore', 'pipe']});
    const cancel = () => child.kill('SIGTERM');
    signal.addEventListener('abort', cancel, {once: true});
    child.stdin.on('error', () => {});
    child.stdio[3].on('error', () => {});
    const closed = once(child, 'close');
    // Both streams stay in memory. Response is sent only after a successful mux.
    child.stdin.end(data.subarray(4 + waveLength));
    child.stdio[3].end(data.subarray(4, 4 + waveLength));
    const chunks = [];
    let length = 0;
    try {
      for await (const chunk of child.stdout) {
        length += chunk.length;
        if (length > 64 * 1024 * 1024) {cancel(); throw new HttpError(422);}
        chunks.push(chunk);
      }
      const [status] = await closed;
      if (status !== 0 || !length) throw new HttpError(422);
      signal.throwIfAborted();
      responseHeaders(res, 'video/mp4');
      res.end(Buffer.concat(chunks, length));
    } finally {signal.removeEventListener('abort', cancel);}
  }, signal);
}

const handlers = new Map([['/api/repaint', repaint], ['/api/depth', depth], ['/api/video', video]]);
const server = http.createServer(async (req, res) => {
  const abort = new AbortController();
  res.on('close', () => {if (!res.writableFinished) abort.abort();});
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'POST' && handlers.has(url.pathname)) {
      if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') throw new HttpError(403);
      if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) throw new HttpError(403);
      if (url.pathname !== '/api/repaint' && url.search) throw new HttpError(400);
      await handlers.get(url.pathname)(req, res, abort.signal);
      return;
    }
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!['GET', 'HEAD'].includes(req.method) || !files.has(file)) throw new HttpError(404);
    const name = path.join(root, 'public', file);
    responseHeaders(res, mime[path.extname(name)], {'Content-Length': statSync(name).size});
    if (req.method === 'HEAD') res.end();
    else createReadStream(name).on('error', () => res.destroy()).pipe(res);
  } catch (error) {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(error.status || 500, {'Content-Type': 'application/json'}).end(JSON.stringify({error: error.status || 500}));
  }
});

for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
  worker?.kill('SIGTERM');
  server.close(() => process.exit(0));
  server.closeAllConnections();
});
server.listen(port, host, () => {
  startDepth();
  console.log(`栖光 ${substitute ? '隔离替身' : '正式版'} · http://${host}:${port}`);
});
