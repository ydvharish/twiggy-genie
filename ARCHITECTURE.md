# Architecture & trust boundaries

## Overview

```mermaid
flowchart LR
  Browser[Genie browser] -->|Bearer + SSE| API[HTTP application]
  MCPClient[External MCP client] -->|Bearer + Streamable HTTP| MCP[MCP JSON-RPC boundary]
  API --> Agent[Genie intent planner]
  Agent -->|Structured intent only| AI[Optional LLM function call]
  Agent --> Registry[Eight-tool shared dispatcher]
  MCP --> Registry
  API --> Registry
  Registry --> Policy[Code guardrails]
  Policy --> Catalog[Official catalogue JSON]
  Policy --> Store[User-scoped storage]
  Store --> Sim[Timestamp-based order simulator]
  Sim --> API
```

Browser and remote MCP clients never receive password digests, credential storage, or another user's order. The model may interpret natural language, but cannot approve an order or bypass the shared commerce policy. Model proposals must match explicit utterance evidence and catalogue dish/cuisine/restaurant values; unsupported generic dish names and invented filters are discarded before dispatch. Two regression tests cover hallucinated filters and genuinely grounded semantic enrichment. Restaurant descriptions are deliberately absent from public search/menu DTOs and model prompts. This removes the injection vector instead of asking the model to recognize every malicious directive. The official raw dataset remains unchanged for reproducibility.

## Modules

| File | Responsibility |
|---|---|
| `core.mjs` | Catalogue indexes, profile validation, verified ETA and restrictions, immutable outcome checks, cart and orders, exact tool schemas/dispatch. |
| `agent.mjs` | Parse/merge explicit request constraints with optional tool-calling planner, invoke shared registry, user-facing response, multi-turn changes and preview gating. |
| `app.mjs` | Fetch API HTTP router, auth/token hashing, per-identity write queue, MCP handshake/calls, SSE, capability shared carts. |
| `ui.mjs` | Original responsive client, guest/signup/login, preferences, persistent cart and visible tool calls, voice + group links, order events. |
| `local.mjs` | Node HTTP adapter and SQLite-backed KV storage for local running. |
| `worker.mjs`, `wrangler.jsonc` | Cloudflare start point + SQLite-backed Durable Object storage and Workers AI binding. |
| `test.mjs`, `mcp-smoke.mjs`, `eval.mjs` | Contract tests, independent and optional official SDK MCP smoke client, full official-intent evaluation. |

## Storage model

Static catalogue:

- Restaurant `id` PK; name, city, cuisine, `lat`, `lng`, `rating`, `is_open`, opening hours, price band. Data descriptions are untrusted.
- Dish `id` PK; `restaurant_id` FK; name, veg type, Jain flag, spice, allergen list, price, prep minutes, rating.

Durable state uses KV rows (`k` unique, JSON value) in local SQLite or Durable Object SQLite storage. Independent records avoid one unbounded global blob. Relationships:

```mermaid
erDiagram
  RESTAURANT ||--o{ DISH : serves
  USER ||--o{ SESSION : authenticates
  USER ||--|| PROFILE : has
  USER ||--o{ CART_ITEM : owns
  DISH ||--o{ CART_ITEM : references
  USER ||--o{ ORDER : owns
  ORDER ||--|{ ORDER_ITEM : snapshots
  USER ||--o| CONFIRMATION : current
  USER ||--o{ GROUP_CAPABILITY : owns
```

| Key | Record | Notes |
|---|---|---|
| `user:<random id>` | name, email, salted password hash, profile, cart, cart revision, pending confirmation, chat confirmation, orders, bounded conversation | Owner ID is derived from the authenticated token, never from a client-supplied user ID. |
| `email:<normalized email>` | user ID | Unique signup via per-email write queue. |
| `token:<SHA-256(token)>` | user ID, expiration | Random 256-bit bearer tokens; raw values only returned to client. Session expiry 30 days. |
| `group:<random capability>` | owner ID, 24-hour expiry | Capability to view safe menu/cart summary and add dishes only; no checkout/profile/address/auth access. |

## Guardrails and confirmation flow

```mermaid
sequenceDiagram
  participant U as User
  participant A as Genie / MCP client
  participant T as Shared tool dispatcher
  participant S as User storage
  U->>A: Order vegan/veg, budget, allergy constraints
  A->>T: search_restaurants(filters)
  T-->>A: Safe candidates with real IDs
  A->>T: add_to_cart(dish_id, quantity)
  T->>S: Validate and persist cart revision
  A->>T: preview_order()
  T->>S: Store random confirmation for revision, expires in 5 minutes
  T-->>A: Exact cart total + ID + high-value flag
  A-->>U: Review price/dishes and ask yes
  U->>A: yes
  A->>T: place_order(confirmation_id)
  alt Total above ₹2,000
    T-->>A: Reconfirmation required; new one-time ID
    A-->>U: Ask again explicitly
    U->>A: yes
    A->>T: place_order(new_id)
  end
  T->>S: Recheck all policies; consume ID and write order atomically
  T-->>A: PLACED (simulated)
```

**Server invariant:** every successful order corresponds to a current, unexpired confirmation ID bound to the same user and exact cart revision. Any mutation, profile change, or new chat instruction invalidates stale approvals. IDs are random, single-use, and never accepted as a boolean flag. A high-value checkout rotates the ID on first use without placing an order; only the second stage can order. The browser agent additionally stores a chat-only approval ID and accepts a narrowly parsed affirmative user turn, not a phrase such as "don't order" or a model's output. An external MCP client must obtain explicit consent before calling `place_order`, as described in the tool's schema; the backend can verify the token but cannot know the external client's actual conversation.

**Cart mutation:** price always comes from official catalogue, quantities are integers, closed restaurants/cross-city dishes blocked, profile diet and both profile/turn allergen sets intersected, cart total ≤ configured budget, optional requested ETA checked. The operation builds a candidate cart, verifies it completely, and commits only if safe. Further restrictions can never relax the profile. User profile update removes incompatible items and invalidates confirmation. No payment provider exists.

**Concurrency:** one Durable Object coordinates the deployment. Within it and the local Node process, a per-user promise mutex serializes read/modify/write transactions; duplicate confirmation redemption and concurrent add races are blocked. Cart, revision, confirmation and orders are stored in the same user row, so a successful mutation is one atomic write. Local SQLite persists across process restarts.

## Delivery ETA and simulation

- Input coordinates use the provided address latitude/longitude; when unspecified, a clearly labelled city centre fallback is used. The profile UI supports manual coordinates. We don't claim to geocode addresses or predict real traffic.
- Travel minutes = `max(1, ceil(haversine_distance_km / 22 km/h * 60))`. ETA = dish preparation minutes + travel minutes. A multi-dish cart uses the maximum ETA. Restaurant rating and dish rating are separate filters; an accurate route ETA would need a maps provider.
- Simulator timeline from creation: PLACED (0–5 s), ACCEPTED (6–14 s), PREPARING (15–29 s), OUT_FOR_DELIVERY (30–47 s), DELIVERED (48+ s). State is derived from creation time rather than fragile in-memory timers, so tracking survives restart and scale-down. Orders can be cancelled before out-for-delivery. SSE polls persisted orders inside the server and emits changed status to the chat. These accelerated stages are explicitly simulated, not the actual ETA.

## Agent and evaluation design

The optional LLM is a **tool-calling intent planner**, with one `interpret_order_request` function schema. It extracts semantics (including Hinglish) and can enrich missing filters. Explicit deterministic constraints win; the planner doesn't have a `place_order` capability. The orchestrator calls `search_restaurants`, `get_menu`, `add_to_cart`, `preview_order` and other shared tools, and returns visible traces. If the provider fails, parser fallback keeps the app functional and labels model provenance in metrics. Food options are ranked by rating/ETA/price after hard filters. Infeasible requests offer genuine safe alternatives, never invented exact matches.

The eval runner uses official 40 requests without special-casing IDs. Each receives a fresh token, real HTTP chat call, actual tool execution, strict checks against expected action and item constraints, and an explicit confirmed simulated order when appropriate. Zero unsafe suggestions/checkout is the most important metric. Missing catalogue cases remain strict task failures. The latency is local/remote wall-clock, not model-only time. Cost is zero only when no model call occurs or configured real rates are available; unknown cost is reported as null.

## Deliberate trade-offs and future work

- **Stateless MCP transport** uses standard JSON responses and explicit initialization/notifications, no SDK runtime dependency. Tool schema and independent HTTP smoke client are provided. SDK/Inspector and remote verification are required before claiming judge-ready remote integration.
- **Storage simplification:** one DO for challenge-scale state; for production shard account directory vs users, migrate account/profile/orders to normalized tables with indexes, introduce session cleanup and audit rows, and use provider-specific observability. No payment, delivery or booking side effects.
- **Security:** salted PBKDF2 hashes, 256-bit opaque token digests, bounded request bodies and rate limits, browser DOM text rendering, origin validation for remote MCP, no secrets in source. Further production upgrades: verified emails, MFA, key rotation, automated abuse controls for public eval token endpoint, CSP without inline scripts, independent penetration tests.
- **Voice:** browser speech recognition/synthesis is browser/permission dependent. Hinglish is supported by a small fallback vocabulary and richer model-assisted meaning. Time-of-day suggestions are local, and weather integration is intentionally excluded.
- **Group order:** a capability shares filtered menu and joint-cart items with anyone holding the link; it expires after 24 hours. Owner approval still required, budget and dietary restrictions of the owner apply. Production would require guest identities, per-guest allergens and moderation.
- **Confirmation and cost:** external client's user consent cannot be independently observed by MCP server, so capability validation and an explicit model/client instruction reinforce each other. Food data is simulated and not guaranteed safe in real-world kitchens.
