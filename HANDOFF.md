# GreenRank ChatGPT connector: handoff

Full version with more detail: https://claude.ai/artifact/NPCsd9ktcB6uVQCQRHMAce

## Status

| Piece | Where | State |
| --- | --- | --- |
| Web browser (static) | https://veedantbrahmbhatt.github.io/GreenRank/ from `docs/` | Live, tested |
| ChatGPT connector (MCP) | `web/`, endpoint `/mcp` | Merged (PR #1) + recency ranking; `npm test` passes 3/3 |
| Server hosting | Render free tier via `render.yaml` | **Not deployed yet** |
| ChatGPT registration | Custom MCP server in ChatGPT | **Not done yet** (needs the Render URL) |
| Desktop browser (Electron) | repo root | Works locally, older design |
| Hugging Face Space | `.github/workflows/deploy-hf-space.yml` | Parked (Docker Spaces are paid now), manual-only |

## 1. Deploy on Render (free)

1. Open https://render.com/deploy?repo=https://github.com/VeedantBrahmbhatt/GreenRank
2. Sign in with GitHub, allow access to the repo.
3. Render proposes one free web service `greenrank` from `render.yaml`. Leave `BRAVE_API_KEY` blank.
4. **Deploy Blueprint**. You get `https://<host>.onrender.com`.
5. Verify:
   - `https://<host>/health` returns OK
   - MCP tools list:
     ```
     curl -s https://<host>/mcp \
       -H 'content-type: application/json' \
       -H 'accept: application/json, text/event-stream' \
       -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
     ```
   First call may take ~1 minute (free instance waking up).

Manual fallback: New Web Service, root dir `web`, build `npm ci`, start `npm start`, plan Free, health check `/health`.

## 2. Add the connector in ChatGPT

1. Settings → Apps & Connectors (enable developer mode if asked) → create a custom MCP server.
2. Name `GreenRank`, URL `https://<host>/mcp`, authentication **None**.
3. New chat with it enabled; test: *Use GreenRank to find three lower-carbon sources about repairing a bicycle, and cite the links.*

Allowed browser origins: `chatgpt.com`, `chat.openai.com`, `localhost:6274` (MCP Inspector).

## Env vars (names only, never commit values)

| Name | Needed? | Purpose |
| --- | --- | --- |
| `BRAVE_API_KEY` | Optional | Brave Search for broader results |
| `MARGINALIA_KEY` | Optional | Own Marginalia key (fewer 429s) |
| `PORT` | Set by Render | Listen port (default 3000 locally) |
| `HF_TOKEN`, `HF_SPACE` | Only for parked HF route | GitHub Actions secret / variable |

## Known limits

- Render free sleeps after 15 idle minutes (cold start ~1 min).
- Shared Marginalia key often rate-limits; HN + Wikipedia still return results.
- Connector estimates page weight by fetching pages itself, so grams are approximate.

## Next steps

1. Deploy, verify `/health` and `tools/list`.
2. Register in ChatGPT, run the test prompt.
3. Add the live URL to `web/README.md`.
4. Optional: Brave key, keep-warm ping, update the Electron app to the new design.

Local: `cd web && npm ci && npm test && npm start` → http://localhost:3000
