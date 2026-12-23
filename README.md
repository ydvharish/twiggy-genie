# Twiggy Genie

**Good food, just ask.** A simulated food-commerce platform and authenticated remote MCP server, with a conversational web agent that respects dietary safety, delivery constraints, budgets and explicit checkout consent.

Built for **India AI Open — Round 2, AI Engineer / Build**. No real orders, payments or delivery are performed.

## Live demo and verification

- **Live app:** [Twiggy Genie](https://twiggy-genie-harish.hari241454.workers.dev/)
- **Remote MCP:** `https://twiggy-genie-harish.hari241454.workers.dev/mcp`
- **Health:** [/health](https://twiggy-genie-harish.hari241454.workers.dev/health)
- **Automated verification:** [GitHub Actions](https://github.com/ydvharish/twiggy-genie/actions/workflows/verify.yml), including a [successful official MCP TypeScript SDK test of the live Worker](https://github.com/ydvharish/twiggy-genie/actions/runs/51046349296).

For judges: choose **Guest demo** for a fresh isolated account, or use signup/login. No shared password is required. The public app was verified in an incognito window. The remote SDK smoke completes initialization, eight-tool discovery, search, cart, rejection of an invalid confirmation, preview, placement and tracking. Orders are simulated.

## Run locally (Node.js 22.13+)

```sh
npm start
```

Open `http://127.0.0.1:8787`. Use **Try Genie → Guest demo** for a fresh isolated test account, or create a real local account and log in. You do not need a paid API key; the deterministic local parser is a functional fallback. To enable an actual tool-calling model locally, copy `.env.example` to `.env` and set `LLM_API_KEY`, `LLM_BASE_URL`, and `LLM_MODEL` (an OpenAI-compatible tool-calling provider). The key is server-side only. Cloudflare deployment binds Workers AI by default.

Persistent local data lives in `.data/twiggy.sqlite`, excluded from Git. All database/index records belong to an application identity; tokens are stored as SHA-256 digests, and passwords as independently salted PBKDF2-SHA256 hashes. The official dataset is included as JSON with original IDs unchanged (`restaurants.json`, `dishes.json`, `intents.json`); see [DATASET.md](DATASET.md).

## Deploy to Cloudflare Workers

The same app is configured for Cloudflare Workers + SQLite-backed Durable Objects + Workers AI. The Worker does not need a separate HTTP server, database cluster, or third-party secret by default.

1. Create a fresh public GitHub repo for this project after the brief unlock. Push the source, not `.env`, tokens, SQLite databases or logs.
2. In Cloudflare **Workers & Pages**, import the GitHub repository and set the deploy command to `npx wrangler@4 deploy`. Or, with a local authenticated Wrangler CLI (`npx wrangler@4 login`), run `npm run deploy`.
3. `wrangler.jsonc` defines the Worker, Durable Object binding, SQLite migration, Workers AI model and pricing configuration. Verify the account's Workers AI usage/quota, model availability and billing before exposing a public demo. If using an external LLM, set the API key as a Worker secret, never as a Git variable.
4. Verify `/health`, the web app in an incognito window, `npm run test:mcp -- --url https://YOUR-WORKER.workers.dev`, and `node eval.mjs --url https://YOUR-WORKER.workers.dev`. Keep the deployment active through the competition's required date (31 January).

> The hosted instance, official MCP SDK interoperability and external-model intent evals have been verified (see links and reports above/below). Re-run those checks whenever you change the deployed configuration.

## Required MCP contract

Remote endpoint: **`POST /mcp` (Streamable HTTP, JSON-RPC 2.0)**. This stateless implementation returns `application/json` for requests and HTTP 202 for notifications. Each request requires `Authorization: Bearer <token>`. The tool result includes both JSON text content and structured content. `/mcp` GET appropriately returns 405 because unsolicited server-to-client messages are not required.

Mint a fresh test identity using exactly the competition contract:

```sh
curl -X POST http://127.0.0.1:8787/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response includes `{ "token": "<opaque token>", "user": { ... } }`. It starts with an empty cart and no orders. Replace the local origin with the deployed Worker URL for judge access. Guest accounts are intentionally fresh, so no shared demo credentials are needed.

### Connect a real MCP client

With MCP Inspector (`npx @modelcontextprotocol/inspector`), choose Streamable HTTP, enter `https://twiggy-genie-harish.hari241454.workers.dev/mcp`, and supply `Authorization: Bearer <test token>` in request headers. In Cursor/other MCP clients with remote custom headers, use a configuration equivalent to:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-harish.hari241454.workers.dev/mcp",
      "headers": { "Authorization": "Bearer YOUR_TEST_TOKEN" }
    }
  }
}
```

Store the actual token in client credential storage/config, not the repository. Client setup may vary by version. A reproducible independent raw HTTP smoke test is `npm run test:mcp`. For testing via the official TypeScript SDK, install it in your local environment and run:

```sh
npm install --no-save @modelcontextprotocol/sdk
npm run test:mcp-sdk
# or node mcp-smoke.mjs --sdk --url https://YOUR-WORKER.workers.dev
```

### Eight required tools (exact names)

| Tool | Key inputs | Behavior |
|---|---|---|
| `search_restaurants` | `city`, `query`, `cuisine`, `restaurant_id`, `diet`, `veg`, `exclude_allergens`, `max_price`, `min_rating`, `min_spice`, `max_spice`, `max_eta_minutes` | Open restaurants and compatible dishes; structured safe results. |
| `get_menu` | `restaurant_id`, optional search filters | Full compatible menu (up to 25 dishes), empty if closed. |
| `add_to_cart` | `dish_id`, `quantity`, `operation`: add/set/remove/replace/clear; `replace_dish_id` | Atomic cart mutation; checks profile, stock/open state, price and constraints. |
| `view_cart` | `{}` | Cart items, INR total, ETA, budget, revision. |
| `preview_order` | `{}` | Current cart + short-lived `confirmation_id`. Show user the preview and wait for explicit consent. |
| `place_order` | `confirmation_id` | Reject missing, expired, stale, used, or foreign IDs. Over ₹2,000 yields a second confirmation ID, not an order. |
| `track_order` | `order_id` (optional = latest) | Owned order with simulator status. |
| `cancel_order` | `order_id` (optional = latest) | Cancel before dispatch; owned orders only. |

All tools advertise input and output JSON Schemas. MCP server authentication and Commerce/Genie tools share the **same** `dispatch` function; there is no trusted bypass for the chat agent. To exercise MCP from code, initialize, send `notifications/initialized`, call `tools/list`, then `tools/call`. The smoke client demonstrates the handshake and a complete simulated order.

## REST API

All except public discovery, signup/login, fresh demo/eval token, and guest group capability routes require a bearer token.

| Method / path | Purpose |
|---|---|
| GET `/health`, `/api/cities` | Health health check and supported service cities. |
| POST `/api/auth/signup`, `/api/auth/login`, `/api/auth/logout` | Credential-based account management. |
| GET `/api/me`, GET/PATCH `/api/profile` | View or update name/profile restrictions, budget, address and coordinates. |
| POST `/api/demo`, `/api/eval/token` | Create fresh identity and bearer token. |
| GET `/api/restaurants`, `/api/restaurants/:id/menu` | Catalog and safe filters. |
| GET `/api/cart`, POST `/api/tools/:name` | Commerce operations via the shared registry. |
| POST `/api/chat` | `{message, stream}`; default SSE (`tool`, `planner`, `delta`, `done`). `stream:false` returns JSON and metrics. |
| GET `/api/orders`, `/api/orders/:id`, POST `/api/orders/:id/cancel` | Order list/status/cancellation. |
| GET `/api/orders/:id/events` | Server-sent simulation status updates. |
| POST `/api/group`; GET `/api/group/:id`; POST `/api/group/:id/items` | Expiring group capability links; guests may add safe food only. |

## Features / score checklist

| Brief | Implementation / verification |
|---|---|
| M1 — Auth and profile | Login/signup, salted password hashes, expiring opaque tokens, fresh eval profiles, per-user carts/orders. Contract tests. |
| M2 — Commerce API | Official 6 cities / 120 restaurants / 3,000 dishes, rating/cuisine/diet/allergy/price/ETA filtering, closed-store rejection. Orders derive status from timestamps and support cancellation. |
| M3 — MCP | Exact eight tool names, typed JSON Schemas, `/mcp`, `/api/eval/token`, server-side confirmation validation. Independent HTTP and official SDK smoke tests pass locally and against the live Worker. |
| M4 — Genie agent | Deterministic intent pipeline with tool-calling Workers AI planner with catalogue/utterance grounding and a deterministic fallback, multimodal browser controls, context, quantity edits, swaps, clarifying questions, explicit preview and yes. |
| M5 — Guardrails | Profile/turn restrictions, allergen aliases, conservative ingredient-name checks, strict server-authoritative budget, >₹2,000 second confirmation, block untrusted restaurant description from all tools/model prompts. |
| M6 — Evals | `eval.mjs` runs all 40 official sample intents through HTTP and real chat/checkout, checks expected behavior and actual returned constraints, reports honest results. |
| G1 | SSE tool-call and reply stream, trace timings and collapsible tool arguments. |
| G2 | Past-order preference memory: repeat the latest order, or scope the usual to a named restaurant; clarify missing/ambiguous history. |
| G3 | Live order-status SSE and conversation updates. |
| Bonus | Browser speech recognition + speech synthesis (supported browsers), Hinglish parser/LLM, time-of-day suggestions, expiring group-cart links. Weather not implemented. |

### Why we refuse instead of silently substituting

The exact catalogue can make an intent infeasible. Genie never invents dishes, exact delivery times, prices or ingredients, and asks the user before replacing food. The seeded menu's allergen fields are supplemented by conservative semantic checks for obvious ingredient names. This is still a simulation: the dataset is not a clinical allergen/cross-contamination guarantee.

## Reproducible evaluation

```sh
npm test             # contract tests
npm run test:mcp     # independent networked MCP smoke client
npm run eval         # all 40 official intents through a local HTTP server
```

Measured local HTTP results (22 December 2026; local deterministic fallback, no external LLM calls; detailed per-intent report in `EVAL_RESULTS.json`):

| Metric | Measured |
|---|---:|
| Official intents executed | 40 |
| Strict task success | 37/40 (92.5%) |
| Constraint violations | 0 |
| Mean tool calls per intent | 2.4 |
| Mean end-to-end latency | 13.55 ms (local machine; see JSON for exact run) |
| Model API cost | $0 (no external calls in this run) |

Three strict outcome failures are preserved in the report: requests 15 and 29 for chicken biryani in Delhi and Pune have no exact item in their city catalogue, so the agent offers real alternatives without ordering; intent 34 requests a tree-nut-free dessert under ₹150 in Hyderabad where no safe matching item is available. We count these as failures rather than misrepresenting an unavailable purchase. Intent 5 initially failed because an unavailable paneer biryani prevented a high-value quote; the generic ingredient fallback now quotes a real alternative and explicitly refuses the above-budget / high-value purchase pending user adjustment.

The first hosted Workers AI evaluation scored 34/40 (85%), zero constraint violations, 1.5 average calls, 3,090.325 ms mean latency, and an estimated $0.01206103 model cost. The model occasionally invented unsupported search filters. The hardened agent checks proposed semantic fields against the explicit utterance and catalogue, and refuses to replace a genuine clarification with a guess. Two regression tests cover this; the local contract suite was 17/17 in that run. If provider usage/pricing is unavailable, model cost is reported as unknown rather than invented. `node eval.mjs --url <deployed-url>` produces an independent JSON run.
### Hosted evaluation after the grounding fix (actual Workers AI)

The full post-fix run is recorded in [`EVAL_REMOTE_RESULTS.json`](EVAL_REMOTE_RESULTS.json) and [GitHub Actions run #6](https://github.com/ydvharish/twiggy-genie/actions/runs/51049590601). The downloaded report was verified against the SHA-256 digest published by Actions before being committed.

| Metric | Before grounding fix (hosted) | After grounding fix (hosted) |
|---|---:|---:|
| Official intents | 40 | 40 |
| Strict task success | 34/40 (85%) | **37/40 (92.5%)** |
| Constraint violations | 0 | **0** |
| Avg. MCP tool calls | 1.5 | 2.4 |
| Mean end-to-end latency | 3,090.325 ms | 3,008.2 ms |
| Estimated model API cost for run | $0.01206103 | $0.012047512 |
| Planner provider | Workers AI | Workers AI |

Intents 1, 2 and 4 recovered after fixing hallucinated search filters. Intents 15, 29 and 34 remain exactly the same honest catalogue-availability failures. Historical test count: 17/17 contracts, independent MCP smoke, official MCP SDK smoke against both local and hosted servers. Pricing is an estimate from reported token usage, not an invoice. Reproduce through the workflow's optional `remote_url` input or use `node eval.mjs --url https://twiggy-genie-harish.hari241454.workers.dev`.

## Latest production verification (24 December 2026 IST)

Verified against the active Cloudflare production build of [restaurant-scoped preference memory](https://github.com/ydvharish/twiggy-genie/commit/f32d07a7e2253aedb8e758c9c643fe7f8b21cf39). The [complete live report](EVAL_LIVE_2026-12-24.json) uses the independent catalogue audit. The deployed app and dataset were not mocked.

| Metric | Latest measurement |
|---|---:|
| Official intents | 40 |
| Strict task success | 37/40 (92.5%) |
| Constraint violations | 0 |
| Mean tool calls per intent | 2.4 |
| Mean end-to-end latency | 3,251.5 ms |
| Estimated model cost for full run | $0.012248029 |
| Provider | Workers AI |

- 43/43 local contract tests pass, including restaurant-scoped reorder, unverified allergy refusal, typed credentials and planner timeout.
- Independent raw HTTP and official MCP TypeScript SDK smoke tests pass against local and hosted instances. Both now cover all eight exact tools, schema discovery, per-user isolation, catalogue/ETA audit, budget rejection, invalid/replayed/foreign confirmations and cancellation.
- The isolated journey smoke passes against local and hosted instances: signup, password rejection, login, profile, isolated logout, named-restaurant reorder (no implicit checkout), shared-cart add and revocation.
- Incognito guest journey: vegetarian/no-peanut request under INR 300 and 30 minutes returned a real INR 272 Mysore Masala Dosa (Regular), estimated 19 minutes. The cart preview was displayed before explicit approval, the simulated order was placed, and the chat received an ACCEPTED status update.
- Intents 15, 29 and 34 remain strict failures due to the supplied catalogue limitations; no dataset changes or manufactured score improvements.

Reproduce the expanded checks with a synthetic account and simulated orders only:

```sh
npm test
npm run test:mcp
npm run test:mcp-sdk
node journey-smoke.mjs
node journey-smoke.mjs --url https://twiggy-genie-harish.hari241454.workers.dev
npm run test:mcp-sdk -- --url https://twiggy-genie-harish.hari241454.workers.dev
node eval.mjs --url https://twiggy-genie-harish.hari241454.workers.dev
```

Submission prerequisites still need participant attention: genuine commits across five days, keep hosting available through 31 January, and personally study/attest to the code before submitting locked links. Voice is browser-dependent; weather-based suggestions are not implemented.

## AI usage log

- ChatGPT was used as an AI coding assistant to implement the architecture, source, tests, evaluation runner, web UI, and documentation from the competition brief and provided dataset. It was not used to obtain hidden tests, fabricate work dates, or manufacture scores.
- Development decisions: preserve catalogue IDs; validate at backend; choose a stateful persistent deployment; use transparent rule-based safety with an optional LLM planner; refuse unsafe/infeasible requests rather than auto-substitute.
- Manual participant tasks: personally review the source and architecture and understand the confirmation flow; reproduce the tests and use the walkthrough notes. Complete the self-attestation on the competition site only after reviewing the implementation personally.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the data model, diagrams, security decisions and trade-offs, and [WALKTHROUGH.md](WALKTHROUGH.md) for interview preparation.
