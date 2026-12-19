# Radio

A landscape radio dial for up to ten live internet stations per person. Swipe to tune, tap to play. The screen stays on until you switch it off.

- **Web app (PWA)** in `public/`, served by a Cloudflare Worker at radio.blyzard.com.
- **Profiles and presets** in Cloudflare D1, behind the worker's `/api`. No passwords: tap your name on first open and the device remembers it.
- **Stream links and logos** come from the open Radio Browser directory, looked up from the phone.
- **Voice:** tap the mic and say a station ("Radio 4", "Absolute eighties"), or "stop", "next", "preset 3".
- Free on Cloudflare's free tier. Cloudflare builds nothing here, so no GitHub Actions minutes are used.

## Decisions
Why it is built the way it is: [docs/DECISIONS.md](docs/DECISIONS.md).

## API (shared with the Android app later)
| | |
|---|---|
| `GET /api/people` | list profiles |
| `POST /api/people {name}` | add a profile |
| `GET /api/people/:id/presets` | that person's ten, in dial order |
| `PUT /api/people/:id/presets [..]` | replace that person's ten |

## First deploy (once) — GitHub-linked
1. Push this repo to GitHub as a public repo, `radio`.
2. Cloudflare dashboard → Storage & databases → D1 → Create database, named `radio`. Put its ID into `wrangler.toml` as `database_id`, commit and push. The tables create themselves on first use.
3. Cloudflare dashboard → Workers & Pages → Create → Import a repository → pick `radio`. Build command: none. Deploy command: `npx wrangler deploy`.
4. From then on every push to `main` deploys itself. Cloudflare does the build, so no GitHub Actions minutes are used.

radio.blyzard.com is set in `wrangler.toml` and attaches on first deploy, as long as blyzard.com is on the same Cloudflare account.

## Run locally
```
npx wrangler d1 execute radio --local --file=schema.sql
npx wrangler dev
```
