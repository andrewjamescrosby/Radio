# Decision log

What was chosen, what was turned down, and why. Newest at the bottom. Built with Claude as the coding assistant; "Raised by" says where each decision came from.

| # | Date | Decision | Turned down | Why | Raised by |
|---|------|----------|-------------|-----|-----------|
| 1 | 19 Dec 2026 | Build my own radio app with up to ten presets on a dial | Keep using TuneIn | TuneIn's interface buries the stations I want among thousands | Andrew |
| 2 | 19 Dec 2026 | Web app (PWA) first; a native Android app (APK) later | APK first | A PWA is quick to build and test. Android Auto needs a native app, so that comes second | Andrew, on Claude's suggestion |
| 3 | 19 Dec 2026 | Get stream links and logos from the open Radio Browser directory, looked up from the phone | Copy links out of TuneIn; hard-code every link | TuneIn hides its links. Hard-coded links break when broadcasters move them (the BBC does), so each preset can refresh its link | Claude, accepted by Andrew |
| 4 | 19 Dec 2026 | Screen stays on until I switch it off | Let the phone sleep as normal | It's used as a radio, often propped up in the car | Andrew |
| 5 | 19 Dec 2026 | Host on my own domain, radio.blyzard.com | A page hosted by Claude | Claude-hosted pages block audio from other sites, so the streams wouldn't play | Andrew chose the address; Claude found the block |
| 6 | 19 Dec 2026 | Public GitHub repo | Private repo | Private repos use up paid GitHub Actions minutes, which I already go over. Public ones don't | Andrew |
| 7 | 19 Dec 2026 | Presets shared between web app and APK through a database | A presets file kept in the repo | The apps can't write back to the repo, so reordering on one device would never reach the other | Andrew spotted the flaw in the file approach |
| 8 | 19 Dec 2026 | Cloudflare D1 for the database | Supabase | D1's free tier covers this; Supabase would cost | Andrew |
| 9 | 19 Dec 2026 | One Cloudflare Worker serves both the app and the API | GitHub Pages for the app | D1 needs a Worker in front of it anyway, so everything sits in one free place | Claude, accepted by Andrew |
| 10 | 19 Dec 2026 | Family profiles: tap your name, no passwords | Full sign-in | It's for the family at home. Trade-off accepted: anyone with the address could change presets. Real sign-in comes if it's ever opened up | Andrew asked for per-person presets; Claude proposed profiles |
| 11 | 19 Dec 2026 | Cloudflare deploys straight from GitHub on every push | Upload by hand; deploy with GitHub Actions | Pushing is the deploy, and Cloudflare does the build, so no Actions minutes | Andrew |
| 12 | 19 Dec 2026 | Database tables create themselves on first run | Run a setup script by hand | One step fewer to get going, and it could all be done from a phone | Claude |
| 13 | 19 Dec 2026 | Android Auto will show Google's standard media layout: a grid of my ten, steering-wheel skip | My own dial in the car | Google doesn't let media apps draw their own screens in the car, for safety | Andrew accepted the constraint |
| 14 | 19 Dec 2026 | Voice control: mic button in the web app; "Hey Google, play …" in the APK | No voice | Hands-free use while driving | Andrew |
| 15 | 19 Dec 2026 | Dark mode all the way through, with a full light mode as a switch | Light grey frame round a dark dial | Calmer at night and in the car; no half-and-half look | Andrew, after first use |
| 16 | 19 Dec 2026 | Dial stops on each station however hard you flick | Free scrolling with snapping | A hard swipe was overshooting to the station after | Andrew, after first use |
| 17 | 19 Dec 2026 | Bigger logos and a much bigger play button | Original sizes | Easier to see and hit while driving | Andrew, after first use |
| 18 | 19 Dec 2026 | App updates itself, but only once playback stops | Manual refresh; update straight away | Changes reach the phone without reinstalling, and never cut off a station mid-listen | Andrew asked; Claude added the wait |
| 19 | 19 Dec 2026 | On a dropped stream: ignore stations already swiped past, retry quietly twice, fetch a fresh link, then say which station failed | Show an error at once | Most errors in first use were false alarms from swiping. Real dropouts usually recover | Andrew reported the errors; Claude found the cause |
| 20 | 19 Dec 2026 | Adjustable buffer (none, 10 s, 30 s, 1 min or 2 min; a button on the main screen, default 10 s). If the buffer stops filling it plays what it has; if a station sends nothing it hands over to the phone's player; a connection silent for 10 s is dropped and reopened. The app downloads MP3/AAC streams itself and keeps reconnecting underneath the cushion; BBC streams use hls.js with the same setting | Leave buffering to the phone's built-in player | Streams kept dropping in poor-signal areas such as mid Wales. A bigger cushion rides out gaps, at the cost of a slower start and being further behind live. Stations that block this fall back to the phone's player | Andrew asked; Claude designed it |
