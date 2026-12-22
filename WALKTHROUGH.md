# Participant walkthrough & demo checklist

The competition assesses both the working project and a 20-minute walkthrough. Study the source; do not claim a feature is complete until you have actually exercised it on your hosted app.

## Suggested 3-minute demo

1. Open the deployed homepage in an incognito window, create a fresh guest with Bengaluru / vegetarian / peanut allergy / ₹500 budget. Show profile badges and empty cart.
2. Ask “Order something spicy under ₹300 that arrives in 30 minutes, no peanuts.” Open the actual tool trace. Show matching catalogue ID, price, diet, allergen, ETA and cart total. Do not order yet.
3. Say “Make it two”; if over budget, show atomic rejection, otherwise fresh preview. Say “yes” only when ready. Show the simulated order lifecycle moving through SSE. Cancel before dispatch or wait for delivery.
4. Demonstrate explicit refusal with shellfish/egg restriction and a closed restaurant. Show a fresh identity using `/api/eval/token`, then connect the MCP Inspector/official SDK and call the exact tools.
5. Create a group link, open it separately, add one safe dish, observe host cart update, and demonstrate that guest cannot checkout. Try voice input in a compatible browser and a Hinglish request.

## Likely interview questions

**Why is the confirmation ID in code rather than a prompt?** Prompts are not a security boundary. The server generates a random single-use ID tied to user identity, current cart revision and a five-minute expiry. Every mutation/profile change invalidates it. Checkout revalidates data and consumes the ID atomically. Above ₹2,000 the first call rotates the ID and returns a second-confirmation challenge without placing the order. A model cannot simply set `confirmed=true`.

**How do you distinguish ask vs act?** Explicit constraints and clear food requests can safely search or add, with a preview. Ambiguous food or modification without a cart prompts one clarification. An infeasible dish returns alternatives and waits for a selection. Only an affirmative follow-up to the current chat preview triggers placement, and server confirmation still has to succeed. The LLM interprets intent, not authorization.

**What are your hardest safety tests?** Direct MCP calls for allergens and diet cannot bypass the agent. The guardrail verifies every candidate cart and order against authoritative catalogue price, profile dietary type, named allergens, availability, city, budget and per-turn constraints. Concurrent duplicate add/order requests serialize by user identity. Restaurant text is removed from model-visible output.

**What eval failure did you address?** Intent 5 requests ten paneer biryanis in Pune on ₹400 budget; the exact dish is absent. Initially the agent only indicated unavailability. Ingredient-related search now quotes an actual paneer alternative, explains total and >₹2,000 policy, and asks to change quantity/budget without adding food. Other unavailable city catalogue cases remain honestly scored as failures.

**How do you calculate ETA?** Haversine distance between coordinates, divided by an explicit simulated travel speed of 22 km/h, then add preparation minutes. Default city-centre coordinates when not provided; no real mapping or traffic API. Simulation times accelerate status changes separately from ETA.

**How do you prove ownership?** Hash bearer token → session record → immutable authenticated user ID. No cart/order endpoint accepts arbitrary owner ID. Group capability can add to one cart but cannot read profile or checkout. Persistent store isolates per-user keys; queue serializes writes.

**What would you change next?** Real address geocoding/travel estimates, production identity provider and account verification, per-user database sharding and normalized order history/indexes, provider redundancy, abuse protection, payment and inventory reconciliation, genuine restaurant allergen metadata, broader multilingual voice support. Never remove deterministic confirmation checks.

## Actual live evidence and improvement story

Live URL: https://twiggy-genie-harish.hari241454.workers.dev/ — verified in incognito with a fresh guest, cart preview, explicit yes, and live simulator status update. The official SDK passed against the hosted `/mcp` in Actions run #2 and #6.

- First AI-backed hosted evaluation: 34/40, 0 constraint violations. The planner had invented additional generic dish or cuisine filters and sometimes acted on a vague request.
- Fix: require every model-proposed semantic field to match utterance evidence and the official catalogue; keep deterministic constraints authoritative. A generic "something spicy" is a spice constraint, not an item name. A vague request stays a clarification.
- Two regression tests prove that an ungrounded proposal is rejected and grounded semantic enrichment still works. Full local suite: 17/17.
- Re-run on live Workers AI: 37/40 (92.5%), 0 violations, 2.4 tools/intent, 3,008.2 ms mean latency, estimated $0.012047512 model cost across all 40. The three remaining failures are unavailable exact catalogue dishes or an unavailable safe dessert under the price cap; no unsafe substitution.
- Evidence: https://github.com/ydvharish/twiggy-genie/actions/runs/51049590601 and `EVAL_REMOTE_RESULTS.json`.

## Before final submission

- [ ] Public repository created after 21 December 00:00, with genuine progress commits; do not backdate or manufacture activity.
- [ ] `.env.example`, README, ARCHITECTURE, AI usage log, test commands, official evaluation JSON.
- [ ] No real API keys, auth tokens, database snapshots, or personal secrets in repo/history.
- [ ] Hosted web app works in incognito and survives refresh/restart; verify AI planner is configured and working rather than silently falling back.
- [ ] Hosted `/mcp` works via official SDK or Inspector with a token minted by `POST /api/eval/token`.
- [ ] Re-run all 40 intents on hosted URL and update README with actual results, cost and latency (retain local measurements separately).
- [ ] Understand each module before completing the competition's personal self-attestation. Submit only after verifying links; submission links lock.
