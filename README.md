# smm

Node.js migration for a small social media scheduling tool.

## Current state

The Express API supports media uploads, a scheduled queue, retry/delete actions, and a dry-run scheduler. Due posts are marked as simulated; no social platform is contacted. The React/Vite client is not implemented yet, so this branch is a draft and not ready for production use.

The Node service stores its queue in a separate `web_scheduled_posts` table in the SQLite database. It defaults to `data/smm.db`; set `SMM_DATABASE_PATH` to use another database file. Uploaded media is stored in `content/` by default; set `SMM_CONTENT_DIR` to change that location. Both are ignored by Git.

## Run the API

```sh
npm install
npm start
```

The API listens on `http://localhost:3000` by default. `GET /api/health` reports its mode. The API is intended for local development only until authentication, the React client, and production storage are added.

## API routes

- `GET /api/dashboard` — queue, media inventory, and demo platform states
- `POST /api/media` — multipart upload using the `file` field
- `POST /api/posts` — schedule `{ "media_name", "caption", "platforms", "scheduled_at" }`
- `POST /api/posts/:id/retry` — retry a failed queue item
- `DELETE /api/posts/:id` — remove a queue item
- `GET /media/:filename` — serve uploaded media

## Test

```sh
npm test
```

The current Node test covers queue creation, simulated processing, listing, and deletion. The previous Python desktop app and its tests have been removed from this working tree.
