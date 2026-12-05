# GreenRank MVP

Web search re-ranked by relevance and website carbon footprint.

Run: `node server.js` (Node 18+, no npm install) and open http://localhost:3000

- Search: Marginalia + Wikipedia with no key. Set `BRAVE_API_KEY` for full web results from the Brave Search API.
- Carbon: page weight (HTML + linked assets) and Green Web Foundation greencheck, simplified Sustainable Web Design v4.
- Deploy: push this folder to GitHub, then on Render choose New > Blueprint (uses render.yaml), or any Node host with `npm start`.
