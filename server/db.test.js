import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = path.join(root, '.tmp', `node-db-test-${process.pid}`);
fs.mkdirSync(temp, { recursive: true });
process.env.SMM_DATABASE_PATH = path.join(temp, 'queue.db');

const store = await import('./db.js');
const media = path.join(temp, 'sample.png');

after(() => {
  store.closeDatabase();
  fs.rmSync(temp, { recursive: true, force: true });
});

test('creates, simulates, lists, and deletes a scheduled item', () => {
  const id = store.createPost({
    contentPath: media,
    caption: 'Hello from Node',
    platforms: ['Instagram'],
    scheduledAt: new Date(Date.now() - 60_000),
  });

  let post = store.listPosts().find((item) => item.id === id);
  assert.equal(post.caption, 'Hello from Node');
  assert.deepEqual(post.platforms, ['Instagram']);
  assert.equal(post.status, 'scheduled');

  assert.equal(store.simulateDuePosts(), 1);
  post = store.listPosts().find((item) => item.id === id);
  assert.equal(post.status, 'posted');
  assert.equal(post.attempts, 1);
  assert.equal(post.simulated, true);

  assert.equal(store.deletePost(id), true);
  assert.equal(store.listPosts().some((item) => item.id === id), false);
});
