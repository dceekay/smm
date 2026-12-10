import initSqlJs from 'sql.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const databasePath = path.resolve(process.env.SMM_DATABASE_PATH || path.join(root, 'data', 'smm.db'));
fs.mkdirSync(path.dirname(databasePath), { recursive: true });

const wasmDir = path.dirname(fileURLToPath(import.meta.resolve('sql.js')));
const SQL = await initSqlJs({ locateFile: (file) => path.join(wasmDir, file) });
export const db = fs.existsSync(databasePath)
  ? new SQL.Database(new Uint8Array(fs.readFileSync(databasePath)))
  : new SQL.Database();

db.run(`
  CREATE TABLE IF NOT EXISTS web_scheduled_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    content_path TEXT NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    platforms TEXT NOT NULL,
    scheduled_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'scheduled',
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )
`);
persist();

function persist() {
  const tempPath = `${databasePath}.node-tmp`;
  fs.writeFileSync(tempPath, Buffer.from(db.export()));
  fs.renameSync(tempPath, databasePath);
}

function queryAll(sql, parameters = []) {
  const statement = db.prepare(sql);
  try {
    statement.bind(parameters);
    const rows = [];
    while (statement.step()) rows.push(statement.getAsObject());
    return rows;
  } finally {
    statement.free();
  }
}

function mapPost(row) {
  return {
    id: Number(row.id),
    content_path: row.content_path,
    media_name: path.basename(row.content_path),
    caption: row.caption,
    platforms: row.platforms.split(',').filter(Boolean),
    scheduled_at: row.scheduled_at,
    status: row.status,
    attempts: Number(row.attempts),
    last_error: row.last_error,
    simulated: row.status === 'posted',
  };
}

export function listPosts() {
  return queryAll(`
    SELECT id, content_path, caption, platforms, scheduled_at, status, attempts, last_error
    FROM web_scheduled_posts
    ORDER BY scheduled_at ASC, id ASC
  `).map(mapPost);
}

export function createPost({ contentPath, caption, platforms, scheduledAt }) {
  db.run(`
    INSERT INTO web_scheduled_posts (content_path, caption, platforms, scheduled_at, created_at)
    VALUES (?, ?, ?, ?, ?)
  `, [contentPath, caption.trim(), platforms.join(','), scheduledAt.toISOString(), new Date().toISOString()]);
  const id = db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0];
  persist();
  return Number(id);
}

export function deletePost(id) {
  db.run('DELETE FROM web_scheduled_posts WHERE id = ?', [id]);
  const changed = db.getRowsModified() > 0;
  if (changed) persist();
  return changed;
}

export function retryPost(id) {
  db.run(`
    UPDATE web_scheduled_posts SET status = 'scheduled', last_error = ''
    WHERE id = ? AND status = 'failed'
  `, [id]);
  const changed = db.getRowsModified() > 0;
  if (changed) persist();
  return changed;
}

export function simulateDuePosts(now = new Date()) {
  const due = queryAll(`
    SELECT id FROM web_scheduled_posts
    WHERE status = 'scheduled' AND scheduled_at <= ?
    ORDER BY scheduled_at ASC, id ASC
  `, [now.toISOString()]);
  if (!due.length) return 0;
  db.run('BEGIN TRANSACTION');
  try {
    for (const { id } of due) {
      db.run(`
        UPDATE web_scheduled_posts
        SET status = 'posted', attempts = attempts + 1, last_error = ''
        WHERE id = ? AND status = 'scheduled'
      `, [id]);
    }
    db.run('COMMIT');
    persist();
    return due.length;
  } catch (error) {
    db.run('ROLLBACK');
    throw error;
  }
}

export function closeDatabase() {
  db.close();
}
