# Radio

A landscape radio dial for up to ten live internet stations per person. Swipe to tune, tap to play. The screen stays on until you switch it off.

- **Web app (PWA)** in `public/`, served by a Cloudflare Worker at radio.blyzard.com.
- **Profiles and presets** in Cloudflare D1, behind the worker's `/api`. No passwords: tap your name on first open and the device remembers it.
- **Stream links and logos** come from the open Radio Browser directory, looked up from the phone.
- Free on Cloudflare's free tier. Cloudflare builds nothing here, so no GitHub Actions minutes are used.

## API (shared with the Android app later)
| | |
|---|---|
| `GET /api/people` | list profiles |
| `POST /api/people {name}` | add a profile |
| `GET /api/people/:id/presets` | that person's ten, in dial order |
| `PUT /api/people/:id/presets [..]` | replace that person's ten |

## First deploy (once)
```
npm install
npx wrangler login
npx wrangler d1 create radio          # paste the database_id it prints into wrangler.toml
npx wrangler d1 execute radio --remote --file=schema.sql
npx wrangler deploy                   # also attaches radio.blyzard.com
```
After that, `npx wrangler deploy` publishes any change.

## Run locally
```
npx wrangler d1 execute radio --local --file=schema.sql
npx wrangler dev
```
