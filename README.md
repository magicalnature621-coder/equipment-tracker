# Kitroom

An equipment tracker for a small team. Search by name or type, filter by status, or change availability directly in a row. Edit opens the complete record. Deletion requires confirmation.

## Run locally

With Docker Desktop running, run `docker compose up --build` and open http://localhost:3001. Compose starts a Node web server and PostgreSQL 17. The inventory survives `docker compose down` in a named volume.

Alternatively, use Node 24 or newer and run `npm ci` then `npm start`. Open http://localhost:3000. Without DATABASE_URL the server uses embedded PostgreSQL (PGlite) in ./data. Use a single process per data directory.

## Try live updates

1. Open the shared demo in two browser tabs. It starts with six examples. Changes are public and persistent, so keep sensitive information out of this list.
2. Add an item and change its status in the first tab. The second tab should update without a reload.
3. Edit the name or type, then delete your example. Test search and status filters.
4. Sign out and create a private account for a separate inventory. Names are case sensitive. The username demo is reserved for public access.

Run `npm test` for an isolated integration test covering authentication, validation, CRUD, cross-account access and WebSocket delivery.

## Implementation

Express serves the HTML, CSS and browser JavaScript in public/. server.js initializes accounts, sessions and equipment. Accounts own rows through a foreign key. Passwords use salted scrypt. Random HTTP-only session cookies expire after seven days. Login attempts are rate limited. SQL uses bound parameters and owner checks.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /api/login | Send username and password, plus register=true for signup. Send only username=demo for the shared list. |
| POST | /api/logout | End session |
| GET | /api/items | Return username and equipment |
| POST | /api/items | Create a record and return its id |
| PUT | /api/items/:id | Replace name, type and status |
| DELETE | /api/items/:id | Remove an owned record |
| GET | /health | Check database connectivity |

Send application/json for mutations, including an empty JSON object for logout and deletion. Example payload:

```json
{"name":"Studio camera","type":"Camera","status":"Available"}
```

Names are limited to 80 characters and types to 40. Status accepts Available, In use or Maintenance. Invalid records return 400, missing sessions 401 and unknown or unowned IDs 404.

The browser connects to /live with its session cookie. After successful writes, the server sends a refresh notification to that account's sockets. Clients fetch the current list on notification and reconnect. Last write wins. Run one web instance because socket subscriptions are held in memory.

## Deploy

[Create a Render Blueprint](https://dashboard.render.com/blueprint/new?repo=https://github.com/magicalnature621-coder/equipment-tracker) from main. render.yaml requests a free Docker web service and free PostgreSQL database, linking DATABASE_URL internally. Check free database availability and expiry in the dashboard before using this for long-term storage. Render supplies PORT and terminates HTTPS. No credentials belong in Git.

## Design

The [More Nutrition reference](https://more-nutrition.webflow.io/) inspired the green palette, oversized headline and floating object. Kitroom uses an original SVG camera and locally served Bricolage Grotesque and DM Sans from Fontsource (OFL). The inventory stays in normal document flow for fast access. CSS variables in public/style.css define the palette, type scale, corners and motion. The camera enters over 820 ms and floats on a 6 s cycle. Controls and dialogs use 180 ms transitions. Reduced motion disables these effects.

