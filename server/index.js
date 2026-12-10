import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { closeDatabase, createPost, deletePost, listPosts, retryPost, simulateDuePosts } from './db.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mediaDir = path.resolve(process.env.SMM_CONTENT_DIR || path.join(root, 'content'));
const clientDist = path.join(root, 'client', 'dist');
fs.mkdirSync(mediaDir, { recursive: true });

export const supportedPlatforms = ['Instagram', 'Facebook', 'TikTok', 'X', 'LinkedIn', 'YouTube Shorts'];
const allowedExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp', '.mp4']);
const maxUploadBytes = Number(process.env.SMM_MAX_UPLOAD_BYTES || 50 * 1024 * 1024);
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, mediaDir),
    filename: (_req, file, callback) => {
      const extension = path.extname(file.originalname).toLowerCase();
      const safeStem = path.basename(file.originalname, extension)
        .normalize('NFKD').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'media';
      callback(null, `${safeStem}-${randomUUID().slice(0, 8)}${extension}`);
    },
  }),
  limits: { fileSize: maxUploadBytes, files: 1 },
  fileFilter: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    if (!allowedExtensions.has(extension)) return callback(new Error('Upload a JPG, PNG, WebP, or MP4 file.'));
    callback(null, true);
  },
});

function inventoryMedia() {
  return fs.readdirSync(mediaDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && allowedExtensions.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => {
      const file = path.join(mediaDir, entry.name);
      const ext = path.extname(entry.name).toLowerCase();
      return {
        name: entry.name,
        url: `/media/${encodeURIComponent(entry.name)}`,
        kind: ext === '.mp4' ? 'video' : 'image',
        size: fs.statSync(file).size,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

app.get('/api/health', (_req, res) => res.json({ ok: true, mode: 'dry_run' }));

app.get('/api/dashboard', (_req, res) => {
  const posts = listPosts();
  res.json({
    posts,
    media: inventoryMedia(),
    platforms: supportedPlatforms.map((name) => ({ name, connected: false, mode: 'demo' })),
    mode: 'dry_run',
  });
});

app.post('/api/media', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose a media file to upload.' });
  const extension = path.extname(req.file.filename).toLowerCase();
  res.status(201).json({
    name: req.file.filename,
    url: `/media/${encodeURIComponent(req.file.filename)}`,
    kind: extension === '.mp4' ? 'video' : 'image',
  });
});

app.post('/api/posts', (req, res) => {
  const { media_name: mediaName, caption = '', platforms = [], scheduled_at: scheduledAtRaw } = req.body ?? {};
  if (typeof mediaName !== 'string' || !mediaName || path.basename(mediaName) !== mediaName) {
    return res.status(400).json({ error: 'Choose a valid media item.' });
  }
  if (!Array.isArray(platforms) || platforms.length === 0 || platforms.some((p) => !supportedPlatforms.includes(p))) {
    return res.status(400).json({ error: 'Select at least one supported platform.' });
  }
  if (typeof caption !== 'string' || caption.length > 5000) {
    return res.status(400).json({ error: 'Caption must be 5,000 characters or fewer.' });
  }
  const scheduledAt = new Date(scheduledAtRaw);
  if (!scheduledAtRaw || Number.isNaN(scheduledAt.getTime())) {
    return res.status(400).json({ error: 'Choose a valid schedule date and time.' });
  }
  const contentPath = path.join(mediaDir, mediaName);
  if (!fs.existsSync(contentPath) || !allowedExtensions.has(path.extname(mediaName).toLowerCase())) {
    return res.status(404).json({ error: 'That media file is no longer available.' });
  }
  const id = createPost({ contentPath, caption, platforms, scheduledAt });
  res.status(201).json({ id, mode: 'dry_run' });
});

app.post('/api/posts/:id/retry', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid post ID.' });
  const ok = retryPost(id);
  if (!ok) return res.status(409).json({ error: 'Only failed posts can be retried.' });
  res.json({ ok: true });
});

app.delete('/api/posts/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid post ID.' });
  const ok = deletePost(id);
  if (!ok) return res.status(404).json({ error: 'Post not found.' });
  res.json({ ok: true });
});

app.get('/media/:filename', (req, res) => {
  const filename = path.basename(req.params.filename);
  if (filename !== req.params.filename || !allowedExtensions.has(path.extname(filename).toLowerCase())) {
    return res.status(400).json({ error: 'Invalid media path.' });
  }
  const file = path.join(mediaDir, filename);
  if (!fs.existsSync(file)) return res.status(404).json({ error: 'Media file not found.' });
  res.sendFile(file);
});

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: `File is too large. The limit is ${Math.round(maxUploadBytes / 1024 / 1024)} MB.` });
  }
  res.status(400).json({ error: err.message || 'Request could not be processed.' });
});

if (fs.existsSync(clientDist)) app.use(express.static(clientDist));
app.get('*path', (_req, res) => {
  const page = path.join(clientDist, 'index.html');
  if (fs.existsSync(page)) return res.sendFile(page);
  res.status(200).send('React client is not built yet. Run `npm run dev` for development or `npm run build` first.');
});

const port = Number(process.env.PORT || 3000);
const server = app.listen(port, () => {
  console.log(`Social scheduler API listening on http://localhost:${port} (dry-run mode)`);
});

const tick = () => {
  try {
    const completed = simulateDuePosts();
    if (completed) console.log(`Simulated ${completed} due post(s); no social accounts were contacted.`);
  } catch (error) {
    console.error('Scheduler tick failed:', error);
  }
};
const scheduler = setInterval(tick, 15_000);
tick();

function shutdown() {
  clearInterval(scheduler);
  server.close(() => {
    closeDatabase();
    process.exit(0);
  });
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

export { app, server };
