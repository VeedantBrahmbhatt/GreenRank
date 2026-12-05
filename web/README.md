# GreenRank MVP

GreenRank ranks public web results by relevance and estimated carbon footprint. The server hosts the search website and a read-only MCP search tool for ChatGPT.

## Run locally

Use Node.js 20 or later. From `web/`, run these commands.

```sh
npm ci
npm start
```

Open `http://localhost:3000` for the website. The Streamable HTTP MCP endpoint is `http://localhost:3000/mcp`. Run `npm test` to check MCP discovery, ranking and invalid inputs against local fixtures.

GreenRank uses Hacker News, Wikipedia and Marginalia by default, and favours recent stories over old ones. Set `BRAVE_API_KEY` on the server to use Brave Search, or set `MARGINALIA_KEY` to use your own Marginalia key.

## Host for free on Render

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/VeedantBrahmbhatt/GreenRank)

`render.yaml` at the repo root defines a free web service rooted at `web/`. Render redeploys on every push to `main`. Free instances sleep after 15 idle minutes and take about a minute to wake. Add `BRAVE_API_KEY` or `MARGINALIA_KEY` in the Render dashboard if you have them, never in the repo.

A Docker setup (`web/Dockerfile`) and a manual Hugging Face workflow are included for other container hosts.

## Add GreenRank to ChatGPT

1. Deploy the `web` service to an HTTPS host. The repo-root `render.yaml` Blueprint sets `web` as the service root, runs `npm ci` and `npm start`, and checks `/health`. Configure any search provider keys as host environment variables.
2. In ChatGPT on the web, open **Plugins → + → Add custom MCP server**. Enter **GreenRank** as the name and `https://<your-host>/mcp` as the server URL. Choose **No authentication**. Custom MCP connections depend on your account and workspace permissions. [ChatGPT setup guide](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
3. Create the connection and confirm that ChatGPT discovers the read-only `search` tool. Select or mention GreenRank in a chat and try “Use GreenRank to find three lower-carbon sources about repairing a bicycle, and cite the links.”

## How connector results are ranked

The connector estimates up to eight candidates in provider order and returns five ranked links by default. It uses the website’s default weighting of 60% relevance and 40% carbon score. Each result includes a source link, search snippet, estimated grams of CO₂e per page visit, grade and green-host status when available.

GreenRank forwards the search query to the configured provider and requests page and asset metadata from public websites. Its estimate uses page weight and Green Web Foundation hosting data. The server caps page downloads, checks asset sizes with HEAD requests, and caches estimates to reduce repeat traffic. The estimate covers a page visit. The search request and ChatGPT’s response have their own footprint.
