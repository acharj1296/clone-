require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const { randomUUID } = require('crypto');
const Docker = require('dockerode');
const httpProxy = require('http-proxy');
const multer = require('multer');
const tar = require('tar-stream');
const path = require('path');
const { Server } = require('socket.io');
const db = require('./db');
const { sign, requireAuth, readCookie } = require('./auth');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('JWT_SECRET must be set to at least 32 characters.');
  process.exit(1);
}

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true, credentials: true } });
const docker = new Docker({ socketPath: '/var/run/docker.sock' });
const proxy = httpProxy.createProxyServer({ ws: true, changeOrigin: true, xfwd: true });
// Prevent proxy connection errors from crashing the backend.
proxy.on('error', (err, req, res) => {
  console.error('[Browser Proxy Error]', err.message);

  // HTTP proxy error
  if (res && typeof res.writeHead === 'function') {
    if (!res.headersSent) {
      res.writeHead(502, {
        'Content-Type': 'application/json'
      });
      res.end(JSON.stringify({
        error: 'Browser connection unavailable',
        detail: 'The browser may be starting or restarting. Please try again.'
      }));
    } else if (typeof res.destroy === 'function') {
      res.destroy();
    }
    return;
  }

  // WebSocket proxy error
  if (res && typeof res.destroy === 'function') {
    res.destroy();
  }
});
const PORT = Number(process.env.PORT || 4000);
const BROWSER_IMAGE = process.env.BROWSER_IMAGE || 'lscr.io/linuxserver/chromium:latest';
const NETWORK = process.env.DOCKER_NETWORK || 'ghost-net';

app.use(cors({ origin: true }));
app.use(express.json({ limit: '1mb' }));

// Uploads are streamed into each browser's own persistent /config Docker volume.
const fileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024, files: 5 }
});

function asyncRoute(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}
async function ownedBrowser(userId, id) {
  const [rows] = await db.execute('SELECT * FROM browser_instances WHERE id=? AND user_id=?', [id, userId]);
  return rows[0] || null;
}
async function containerFor(row) {
  if (!row.container_id) throw new Error('Container is not ready');
  return docker.getContainer(row.container_id);
}

function safeUploadName(value) {
  const name = String(value || '');
  if (!name || name.length > 255 || name === '.' || name === '..' || name !== path.basename(name) || /[\/\\\x00-\x1f\x7f]/.test(name)) {
    const error = new Error('Invalid file name');
    error.statusCode = 400;
    throw error;
  }
  return name;
}

async function runningContainerFor(row) {
  const container = await containerFor(row);
  const info = await container.inspect();
  if (!info.State.Running) {
    const error = new Error('Start this browser before managing its files.');
    error.statusCode = 409;
    throw error;
  }
  return container;
}

async function readUploadDirectory(container) {
  let archive;
  try {
    archive = await container.getArchive({ path: '/config/Uploads' });
  } catch (error) {
    if (error.statusCode === 404) return [];
    throw error;
  }
  const extract = tar.extract();
  const files = [];
  await new Promise((resolve, reject) => {
    extract.on('entry', (header, stream, next) => {
      if (header.type === 'file') {
        const name = path.basename(header.name);
        if (name && name !== '.' && name !== '..') {
          files.push({ name, size: Number(header.size || 0), modifiedAt: header.mtime || null });
        }
      }
      stream.on('end', next);
      stream.resume();
    });
    extract.on('finish', resolve);
    extract.on('error', reject);
    archive.on('error', reject);
    archive.pipe(extract);
  });
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

async function putFilesInBrowserVolume(container, files) {
  const pack = tar.pack();
  for (const file of files) {
    const name = safeUploadName(file.originalname);
    pack.entry({
      name: `Uploads/${name}`,
      size: file.buffer.length,
      mode: 0o644,
      uid: 1000,
      gid: 1000,
      mtime: new Date()
    }, file.buffer);
  }
  pack.finalize();
  await container.putArchive(pack, { path: '/config' });
}

async function runContainerCommand(container, command) {
  const exec = await container.exec({
    User: 'root',
    Cmd: command,
    AttachStdout: true,
    AttachStderr: true
  });
  await new Promise((resolve, reject) => {
    exec.start({ hijack: false, stdin: false }, (error, stream) => {
      if (error) return reject(error);
      stream.on('data', () => {});
      stream.on('error', reject);
      stream.on('end', resolve);
    });
  });
  const result = await exec.inspect();
  if (result.ExitCode !== 0) {
    const error = new Error('Could not update the browser file storage.');
    error.statusCode = 500;
    throw error;
  }
}

app.get('/api/health', (req, res) => res.json({ ok: true, service: 'ghost-browser-cloud-api' }));

app.post('/api/auth/register', asyncRoute(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 10) {
    return res.status(400).json({ error: 'Enter a valid email and a password of at least 10 characters.' });
  }
  const hash = await bcrypt.hash(password, 12);
  try {
    const [result] = await db.execute('INSERT INTO users(email,password_hash) VALUES(?,?)', [email, hash]);
    const user = { id: result.insertId, email };
    res.status(201).json({ token: sign(user), user });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Email already registered.' });
    throw e;
  }
}));

app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const [rows] = await db.execute('SELECT * FROM users WHERE email=?', [email]);
  if (!rows[0] || !(await bcrypt.compare(String(req.body.password || ''), rows[0].password_hash))) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  res.json({ token: sign(rows[0]), user: { id: rows[0].id, email: rows[0].email } });
}));

app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: { id: req.user.sub, email: req.user.email } }));

app.get('/api/browsers', requireAuth, asyncRoute(async (req, res) => {
  const [rows] = await db.execute('SELECT id,name,container_name,status,created_at FROM browser_instances WHERE user_id=? ORDER BY created_at DESC', [req.user.sub]);
  res.json({ browsers: rows });
}));

app.post('/api/browsers', requireAuth, asyncRoute(async (req, res) => {
  const name = String(req.body.name || 'My Chrome').trim().slice(0, 100);
  const [countRows] = await db.execute('SELECT COUNT(*) AS total FROM browser_instances WHERE user_id=?', [req.user.sub]);
  if (Number(countRows[0].total) >= Number(process.env.MAX_BROWSERS_PER_USER || 10)) {
    return res.status(429).json({ error: 'Your browser instance limit has been reached.' });
  }
  const id = randomUUID();
  const containerName = `ghost-chrome-${id.slice(0, 8)}`;
  await db.execute('INSERT INTO browser_instances(id,user_id,name,container_name,status) VALUES(?,?,?,?,?)',
    [id, req.user.sub, name, containerName, 'creating']);

  try {
    const container = await docker.createContainer({
      Image: BROWSER_IMAGE,
      name: containerName,
      Env: [
        'PUID=1000', 'PGID=1000', `TZ=${process.env.TZ || 'Asia/Kolkata'}`,
        'CHROME_CLI=https://www.google.com'
      ],
      HostConfig: {
        NetworkMode: NETWORK,
        Memory: Number(process.env.BROWSER_MEMORY_MB || 1536) * 1024 * 1024,
        NanoCpus: Math.round(Number(process.env.BROWSER_CPUS || 1) * 1e9),
        ShmSize: 1024 * 1024 * 1024,
        CapAdd: ['CHOWN', 'FOWNER', 'DAC_OVERRIDE', 'SETUID', 'SETGID'],
        SecurityOpt: ['no-new-privileges:true'],
        Init: false,
        RestartPolicy: { Name: 'unless-stopped' },
        Binds: [`browser-${id}:/config`]
      },
      Labels: { 'ghost-browser.user': String(req.user.sub), 'ghost-browser.id': id }
    });
    await container.start();
    // The upload area lives inside this browser's existing persistent profile volume.
    await runContainerCommand(container, ['sh', '-lc', 'mkdir -p /config/Uploads /config/Downloads && chown -R 1000:1000 /config/Uploads /config/Downloads']);
    await db.execute('UPDATE browser_instances SET container_id=?,status=? WHERE id=?', [container.id, 'running', id]);
    io.emit('browser:changed', { id, status: 'running' });
    res.status(201).json({ browser: { id, name, status: 'running' } });
  } catch (e) {
    await db.execute('UPDATE browser_instances SET status=? WHERE id=?', ['error', id]);
    throw e;
  }
}));

// Per-browser file manager. Files are stored in /config/Uploads, which is
// backed by the browser's own named Docker volume (browser-<browser-id>).
app.get('/api/browsers/:id/files', requireAuth, asyncRoute(async (req, res) => {
  const row = await ownedBrowser(req.user.sub, req.params.id);
  if (!row) return res.status(404).json({ error: 'Browser not found' });
  const container = await runningContainerFor(row);
  const files = await readUploadDirectory(container);
  res.json({ files, storage: 'isolated-docker-volume', directory: '/config/Uploads' });
}));

app.post('/api/browsers/:id/files', requireAuth, (req, res, next) => {
  fileUpload.array('files', 5)(req, res, error => {
    if (error) {
      const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Each file must be 100 MB or smaller.' : error.message });
    }
    next();
  });
}, asyncRoute(async (req, res) => {
  const row = await ownedBrowser(req.user.sub, req.params.id);
  if (!row) return res.status(404).json({ error: 'Browser not found' });
  if (!req.files?.length) return res.status(400).json({ error: 'Choose at least one file to upload.' });
  const container = await runningContainerFor(row);
  for (const file of req.files) safeUploadName(file.originalname);
  await putFilesInBrowserVolume(container, req.files);
  res.status(201).json({ ok: true, uploaded: req.files.length, files: await readUploadDirectory(container) });
}));

app.get('/api/browsers/:id/files/:name/download', requireAuth, asyncRoute(async (req, res) => {
  const row = await ownedBrowser(req.user.sub, req.params.id);
  if (!row) return res.status(404).json({ error: 'Browser not found' });
  const name = safeUploadName(req.params.name);
  const container = await runningContainerFor(row);
  let archive;
  try {
    archive = await container.getArchive({ path: `/config/Uploads/${name}` });
  } catch (error) {
    if (error.statusCode === 404) return res.status(404).json({ error: 'File not found' });
    throw error;
  }
  const extract = tar.extract();
  let found = false;
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
  extract.on('entry', (header, stream, next) => {
    if (!found && header.type === 'file' && path.basename(header.name) === name) {
      found = true;
      res.setHeader('Content-Length', String(header.size));
      stream.pipe(res);
      stream.on('end', next);
    } else {
      stream.on('end', next);
      stream.resume();
    }
  });
  extract.on('finish', () => {
    if (!found && !res.headersSent) res.status(404).json({ error: 'File not found' });
    else if (!res.writableEnded) res.end();
  });
  extract.on('error', error => { if (!res.headersSent) res.status(500).end(); else res.destroy(error); });
  archive.on('error', error => { if (!res.headersSent) res.status(500).end(); else res.destroy(error); });
  archive.pipe(extract);
}));

app.delete('/api/browsers/:id/files/:name', requireAuth, asyncRoute(async (req, res) => {
  const row = await ownedBrowser(req.user.sub, req.params.id);
  if (!row) return res.status(404).json({ error: 'Browser not found' });
  const name = safeUploadName(req.params.name);
  const container = await runningContainerFor(row);
  await runContainerCommand(container, ['rm', '-f', '--', `/config/Uploads/${name}`]);
  res.json({ ok: true, files: await readUploadDirectory(container) });
}));

app.post('/api/browsers/:id/:action', requireAuth, asyncRoute(async (req, res) => {
  const allowed = ['start', 'stop', 'restart'];
  if (!allowed.includes(req.params.action)) return res.status(400).json({ error: 'Invalid action' });
  const row = await ownedBrowser(req.user.sub, req.params.id);
  if (!row) return res.status(404).json({ error: 'Browser not found' });
  const container = await containerFor(row);
  if (req.params.action === 'start') await container.start();
  if (req.params.action === 'stop') await container.stop({ t: 10 });
  if (req.params.action === 'restart') await container.restart({ t: 10 });
  const status = req.params.action === 'stop' ? 'stopped' : 'running';
  await db.execute('UPDATE browser_instances SET status=? WHERE id=?', [status, row.id]);
  io.emit('browser:changed', { id: row.id, status });
  res.json({ ok: true, status });
}));

app.delete('/api/browsers/:id', requireAuth, asyncRoute(async (req, res) => {
  const row = await ownedBrowser(req.user.sub, req.params.id);
  if (!row) return res.status(404).json({ error: 'Browser not found' });
  if (row.container_id) {
    try { await docker.getContainer(row.container_id).remove({ force: true, v: true }); } catch (e) { if (e.statusCode !== 404) throw e; }
  }
  try { await docker.getVolume(`browser-${row.id}`).remove(); } catch {}
  await db.execute('DELETE FROM browser_instances WHERE id=?', [row.id]);
  res.json({ ok: true });
}));

app.get('/api/browsers/:id/stats', requireAuth, asyncRoute(async (req, res) => {
  const row = await ownedBrowser(req.user.sub, req.params.id);
  if (!row) return res.status(404).json({ error: 'Browser not found' });
  const c = await containerFor(row);
  const s = await c.stats({ stream: false });
  const cpuDelta = s.cpu_stats.cpu_usage.total_usage - s.precpu_stats.cpu_usage.total_usage;
  const systemDelta = s.cpu_stats.system_cpu_usage - s.precpu_stats.system_cpu_usage;
  const cpus = s.cpu_stats.online_cpus || 1;
  const cpu = systemDelta > 0 ? (cpuDelta / systemDelta) * cpus * 100 : 0;
  const memory = s.memory_stats.usage || 0;
  res.json({ cpuPercent: Number(cpu.toFixed(1)), memoryBytes: memory, memoryLimitBytes: s.memory_stats.limit });
}));

// Browser desktop reverse proxy. Browser IDs are always checked against the authenticated owner.
async function proxyRequest(req, res, next) {
  try {
    const row = await ownedBrowser(req.user.sub, req.params.id);
    if (!row || !row.container_id) return res.status(404).send('Browser session not found');
    const container = docker.getContainer(row.container_id);
    const info = await container.inspect();
    if (!info.State.Running) return res.status(409).send('Browser is stopped');
    const ip = info.NetworkSettings.Networks[NETWORK]?.IPAddress;
    if (!ip) return res.status(502).send('Browser network address unavailable');
    req.browserTarget = `http://${ip}:3000`;
    // Persist browser-specific authentication for assets and WebSockets.
res.cookie(`gb_browser_${row.id}`, req.authToken, {
  httpOnly: true,
  secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
  sameSite: 'lax',
  path: `/browser/${row.id}`,
  maxAge: 12 * 60 * 60 * 1000
});
    proxy.web(req, res, { target: req.browserTarget, prependPath: false }, next);
  } catch (e) { next(e); }
}
app.use('/browser/:id', requireAuth, (req, res, next) => {
  req.url = req.originalUrl.replace(/^\/browser\/[^/]+/, '') || '/';
  proxyRequest(req, res, next);
});

server.on('upgrade', async (req, socket, head) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const match = url.pathname.match(/^\/browser\/([a-f0-9-]+)(\/.*)?$/i);
    if (!match) return socket.destroy();
    const browserId = match[1];

const token =
  url.searchParams.get('token') ||
  (req.headers.authorization || '').replace(/^Bearer /, '') ||
  readCookie(req, `gb_browser_${browserId}`);
    const jwt = require('jsonwebtoken');
    const user = jwt.verify(token, process.env.JWT_SECRET);
    const row = await ownedBrowser(user.sub, match[1]);
    if (!row || !row.container_id) return socket.destroy();
    const info = await docker.getContainer(row.container_id).inspect();
    if (!info.State.Running) return socket.destroy();
    const ip = info.NetworkSettings.Networks[NETWORK]?.IPAddress;
    if (!ip) return socket.destroy();
    req.url = (match[2] || '/') + url.search;
    proxy.ws(req, socket, head, { target: `http://${ip}:3000` });
  } catch { socket.destroy(); }
});

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(err.statusCode || 500).json({ error: err.statusCode && err.statusCode < 500 ? err.message : 'Server error', detail: process.env.NODE_ENV === 'production' ? undefined : err.message });
});

io.on('connection', socket => socket.emit('connected', { ok: true }));
server.listen(PORT, '0.0.0.0', () => console.log(`Ghost Browser API listening on ${PORT}`));




