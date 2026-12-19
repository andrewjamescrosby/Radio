// Radio API: family profiles and their presets, stored in D1.
// Everything that isn't /api/* is the web app, served from ./public.
//
//   GET    /api/people                  -> [{id, name}]
//   POST   /api/people   {name}         -> {id, name}         (new profile)
//   DELETE /api/people/:id              -> {ok}
//   GET    /api/people/:id/presets      -> [{name,url,logo,find,cc}]  (in dial order, max 10)
//   PUT    /api/people/:id/presets  [..]-> {ok, count}         (replaces the whole list)

const MAX = 10;
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors },
});
const cors = {
  'access-control-allow-origin': '*', // the Android app calls this too
  'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS',
  'access-control-allow-headers': 'content-type',
};
const clean = (v, n = 500) => String(v ?? '').trim().slice(0, n);
const httpUrl = v => { const s = clean(v, 1000); return /^https?:\/\//i.test(s) ? s : ''; };

// Creates the tables on first use, so a fresh D1 database needs no manual setup.
let ready = null;
function ensureSchema(db) {
  ready ??= db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS people (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, created_at TEXT NOT NULL DEFAULT (datetime('now')))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS presets (person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE, position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 10), name TEXT NOT NULL, url TEXT NOT NULL DEFAULT '', logo TEXT NOT NULL DEFAULT '', find TEXT NOT NULL DEFAULT '', cc TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (person_id, position))`),
    db.prepare(`INSERT OR IGNORE INTO people (name) VALUES ('Andrew'), ('Vicky'), ('Ben')`),
  ]).then(() => db.prepare(`ALTER TABLE presets ADD COLUMN tile TEXT NOT NULL DEFAULT ''`).run().catch(() => { /* already there */ }))
    .catch(e => { ready = null; throw e; });
  return ready;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });

    try {
      const parts = url.pathname.split('/').filter(Boolean); // ['api','people',id,'presets']
      const db = env.DB;
      await ensureSchema(db);

      if (parts[1] !== 'people') return json({ error: 'not found' }, 404);

      // /api/people
      if (parts.length === 2) {
        if (req.method === 'GET') {
          const { results } = await db.prepare('SELECT id, name FROM people ORDER BY id').all();
          return json(results);
        }
        if (req.method === 'POST') {
          const name = clean((await req.json()).name, 40);
          if (!name) return json({ error: 'name required' }, 400);
          await db.prepare('INSERT OR IGNORE INTO people (name) VALUES (?)').bind(name).run();
          const row = await db.prepare('SELECT id, name FROM people WHERE name = ?').bind(name).first();
          return json(row, 201);
        }
      }

      const id = Number(parts[2]);
      if (!Number.isInteger(id) || id < 1) return json({ error: 'bad profile id' }, 400);
      const exists = await db.prepare('SELECT id FROM people WHERE id = ?').bind(id).first();
      if (!exists) return json({ error: 'no such profile' }, 404);

      // /api/people/:id
      if (parts.length === 3 && req.method === 'DELETE') {
        await db.batch([
          db.prepare('DELETE FROM presets WHERE person_id = ?').bind(id),
          db.prepare('DELETE FROM people WHERE id = ?').bind(id),
        ]);
        return json({ ok: true });
      }

      // /api/people/:id/presets
      if (parts.length === 4 && parts[3] === 'presets') {
        if (req.method === 'GET') {
          const { results } = await db.prepare(
            'SELECT name, url, logo, find, cc, tile FROM presets WHERE person_id = ? ORDER BY position'
          ).bind(id).all();
          return json(results);
        }
        if (req.method === 'PUT') {
          const list = await req.json();
          if (!Array.isArray(list)) return json({ error: 'expected a list' }, 400);
          const rows = list.slice(0, MAX).map((p, i) => [
            id, i + 1, clean(p.name, 60) || 'Station', httpUrl(p.url), httpUrl(p.logo), clean(p.find, 100), clean(p.cc, 2).toUpperCase(), p.tile === 'dark' ? 'dark' : p.tile === 'light' ? 'light' : '',
          ]);
          const ins = db.prepare('INSERT INTO presets (person_id, position, name, url, logo, find, cc, tile) VALUES (?,?,?,?,?,?,?,?)');
          await db.batch([
            db.prepare('DELETE FROM presets WHERE person_id = ?').bind(id),
            ...rows.map(r => ins.bind(...r)),
          ]);
          return json({ ok: true, count: rows.length });
        }
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: 'server error', detail: String(e?.message || e) }, 500);
    }
  },
};
