# GreenRank Browser

Live web version: https://veedantbrahmbhatt.github.io/greenrank/ (GitHub Pages, from `docs/`).

A Chromium-based desktop browser (Electron) built around carbon-aware browsing.

- Tabs (drag to reorder, middle-click to close, reopen closed with Cmd+Shift+T), address bar that searches or opens URLs, back, forward, reload/stop, home
- Bookmarks bar and page, history page with search, find in page (Cmd+F), zoom, right-click menu, dev tools
- Live carbon meter: real bytes transferred per tab (DevTools protocol) + Green Web Foundation host check, graded A+ to F
- Lite mode: blocks images, video and web fonts
- GreenRank search on the new-tab page: Marginalia + Wikipedia (no key) or Brave Search (paste a key in settings); results re-ranked by relevance + carbon; sites you visit feed measured bytes back into ranking
- History doubles as a carbon report: today, last 7 days, heaviest sites

Run: `npm install` then `npm start`.

Keys: copy `.env.example` to `.env` and add `BRAVE_API_KEY` for full-web results. `.env` is git-ignored. You can also paste the key in the search settings on the new-tab page; it is stored only in the app's local data folder.

## Web version

`web/` hosts the search engine and the GreenRank connector for ChatGPT. Run `cd web && npm ci && npm start`, then open http://localhost:3000. The connector uses the same server at `/mcp`. See the [web README](web/README.md) for deployment and ChatGPT setup.
`web/` holds a server-hosted version of the search engine (Node, no dependencies): `cd web && node server.js`, then open http://localhost:3000. It includes `render.yaml` for one-click hosting on Render. Set `BRAVE_API_KEY` there as an environment variable, never in the code.

## GitHub Pages version (`docs/`)

A static, browser-in-a-page version that runs entirely in the visitor's browser: tabs, address bar, back/forward, bookmarks, history with a carbon report, and carbon-ranked search. Search uses Wikipedia, Hacker News (Algolia) and Marginalia; green hosting comes live from the Green Web Foundation. Page weight (grams and A+ to F grades) needs each visitor's own free Google PageSpeed key, pasted in Settings and kept in their local storage. Sites open in an embedded frame, and some sites refuse that; a link opens them in a normal tab.
