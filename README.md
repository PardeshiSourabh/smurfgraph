# smurfgraph

**Spot money laundering in a stream of payments, as it happens.**

*Smurfing* means splitting a large sum into many small payments to avoid attention. It is one of the patterns this project detects, and where the name comes from.

Every payment links two accounts. Together the links form a graph, and laundering leaves recognisable shapes in it. This project watches that graph live, flags the shapes, and gets better each time someone says "yes, that's laundering" or "no, that's fine".

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/dashboard.png">
  <img src="docs/dashboard.gif" alt="Recording of the dashboard. Accounts light up as they are flagged. After launderers change tactics, the orange line for hand-set rules drops while the blue line for the learned model holds up.">
</picture>

*Recorded from the running dashboard and sped up. Part way through, the simulated launderers change tactics. Watch the two lines at the bottom left.*

## Try it

You need Docker. Nothing else.

```bash
docker compose up --build
```

Open http://localhost:3000. A built-in simulator creates 1,192 accounts and starts moving money between them, so there is something to see within seconds.

1. Click an alert to see its transfers and what drives its score.
2. Turn off **Oracle labels alerts** and make the decisions yourself.
3. Turn on **Launderers evade** and watch the hand-set rules lose precision.

## What it looks for

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visuals/patterns-dark.svg">
  <img src="docs/visuals/patterns-light.svg" alt="Four animated shapes. Cycle: money returns to where it began. Fan-in: many accounts pay one. Fan-out: one account pays many. Pass-through: money arrives and leaves at once. Each also has an innocent twin.">
</picture>

The shape alone proves nothing. A company paying salaries looks exactly like a launderer spreading money around. That is why finding shapes is only the first step, and learning which ones matter is the second.

## How it learns

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visuals/learning-dark.svg">
  <img src="docs/visuals/learning-light.svg" alt="Animated example. Confirming one cycle raises the scores of a fan-in and a pass-through that share its accounts, and lowers an unrelated payroll alert.">
</picture>

*Illustrative numbers.*

Each alert gets a score from 14 clues, such as the total amount, how fast the money moved, and how close the accounts are to ones already confirmed. The clues start with sensible hand-set weights. Every decision adjusts the weights, and every open alert is rescored straight away. Old decisions slowly fade, so the model can follow launderers who change their habits.

If you only have time for a few decisions, the **Best to label** view shows the alerts that would teach the model most.

## How it follows the money

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visuals/tracing-dark.svg">
  <img src="docs/visuals/tracing-light.svg" alt="Animated trace from account A through B, D and E in time order. Account C is skipped because B paid it before A's money arrived.">
</picture>

A plain graph search would include C and send an investigator the wrong way. Traces here respect time, forwards or backwards, across the full history stored in [JanusGraph](https://janusgraph.org).

## Does it work?

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visuals/results-dark.svg">
  <img src="docs/visuals/results-light.svg" alt="Line chart over 30 simulated days. After tactics change on day 15, hand-set rules fall from about 0.85 to about 0.5 while the learned model stays above 0.9.">
</picture>

Average precision measures how well the riskiest alerts are ranked: 1.0 is perfect. Each alert is scored when it opens, before anyone can label it.

| Scoring | Labels per day | Original tactics | After the change |
| --- | --- | --- | --- |
| Hand-set rules | none | 0.860 ± 0.018 | 0.473 ± 0.021 |
| Hand-set rules, with labels feeding the "near confirmed" clue | 16 | 0.949 ± 0.014 | 0.775 ± 0.023 |
| Learned, random alerts labelled | 16 | 0.970 ± 0.013 | 0.944 ± 0.017 |
| Learned, most informative alerts labelled | 16 | 0.971 ± 0.010 | 0.960 ± 0.020 |
| Hand-set rules, with labels feeding the "near confirmed" clue | 2 | 0.926 ± 0.014 | 0.773 ± 0.020 |
| Learned, random alerts labelled | 2 | 0.899 ± 0.027 | 0.804 ± 0.034 |
| Learned, most informative alerts labelled | 2 | 0.906 ± 0.025 | 0.850 ± 0.021 |

Mean and standard deviation over 10 simulated runs of 30 days, each about 106,000 transfers and 2,700 alerts.

- **Learning matters most when tactics change.**
- **Choosing what to label helps when labels are scarce** and tactics have just changed. At 16 labels a day the gain is within the noise.
- **With 2 labels a day and steady tactics, hand-set rules still win.**

These results come from the simulator in this repository, not from real payments. They show that the mechanism works. Measure it on your own data before relying on it.

<details>
<summary>Reproduce the numbers</summary>

```bash
npm run eval -- 10 30 1 16
```

The arguments are runs, days, first seed and labels per day. Model settings were chosen on different seeds from the ones reported.

</details>

## Where it is useful

Anything that moves value between accounts fits, as long as each movement has a sender, a receiver, an amount and a time.

| Use case | An "account" is | What the shapes reveal |
| --- | --- | --- |
| Anti-money-laundering monitoring at a bank or fintech | A customer account | Deposits split to stay under a reporting limit, layering, round trips |
| Mule and scam rings in peer-to-peer payments | A wallet | Victims paying one collector, which empties within minutes |
| Marketplace abuse | A buyer or seller | Fake sales, where money circles back to the seller |
| Crypto exchange compliance | An address or customer | Deposits hopping through fresh addresses before cashing out |
| Game economies | A player | Bot farms funnelling currency to one account for resale |
| Internal audit | A company or cost centre | Invoices that round-trip between related companies |

Each network has its own idea of normal. Start by adjusting the [detection settings](#tune-the-detection).

## Use your own data

Start in external mode, then post transfers in batches of up to 1,000.

```bash
SOURCE=external docker compose up --build
```

```bash
curl -X POST http://localhost:3000/api/engine/ingest \
  -H 'content-type: application/json' \
  -d '{"transfers":[{"id":"t1","src":"acct-a","dst":"acct-b","amount":950000,"ts":1767225600000}]}'
```

`amount` is a whole number of cents and `ts` is in milliseconds since 1970. The reply comes back once the batch is stored, and lists any alerts it opened:

```json
{ "accepted": 1, "late": 0, "duplicate": 0, "alerts": [] }
```

- **Retrying is safe.** Repeated transfers are ignored. If you get a `503` or a timeout, send the same batch again.
- **Send transfers in time order.** Anything older than the newest transfer already seen is refused and counted as `late`.

| Request | What it does |
| --- | --- |
| `POST /ingest` | Add transfers |
| `GET /alerts?status=open&minScore=0.8` | List alerts, riskiest first |
| `GET /alerts/{id}` | One alert with its evidence and score breakdown |
| `POST /alerts/{id}/verdict` | Decide: `{"verdict":"confirmed"}` or `{"verdict":"dismissed"}` |
| `GET /trace/{account}?from=0&direction=downstream` | Follow the money, `downstream` or `upstream` |
| `GET /stream` | Live updates as server-sent events |
| `GET /metrics` | Prometheus metrics |
| `GET /healthz` | `200` when the store is reachable |

All paths sit under `/api/engine` on the dashboard's port. Request and response types are in [`packages/contract`](packages/contract/src/index.ts).

## Tune the detection

Copy the example, change what you need and delete the rest. Anything missing keeps its default.

```bash
cp config/settings.example.json config/settings.json
```

```bash
SETTINGS_FILE=/config/settings.json docker compose up --build
```

[`settings.ts`](apps/engine/src/settings.ts) explains each setting. The ones most worth checking are `structuring`, the amounts just under your local reporting limit, and `fan.counterparties`, how many accounts make a crowd.

## Run it in production

```mermaid
flowchart LR
  feed[Your payments] -->|POST /ingest| engine
  subgraph engine [Engine]
    window[48-hour graph in memory] --> detect[Find shapes] --> score[Score] --> alerts[Alerts]
    alerts -->|decisions| score
  end
  engine <-->|history, decisions, traces| janus[(JanusGraph)]
  engine -->|live updates| web[Dashboard]
  engine -->|/metrics| prom[Prometheus]
```

**Built in**

- A stored batch survives a crash. Writes retry until they commit, and ingestion pauses if the store falls behind.
- After a restart, the engine reloads its decisions, and in external mode its recent transfers too.
- Health checks, Prometheus metrics and graceful shutdown.
- An optional login for the dashboard and API, and a shared secret between dashboard and engine.

**Before you expose it**

1. Copy `.env.example` to `.env`. Set `DASHBOARD_PASSWORD` and `ENGINE_TOKEN`.
2. Put it behind HTTPS. The login is HTTP Basic, which is only safe over TLS.
3. Point `JANUSGRAPH_URL` at a JanusGraph cluster you back up. The bundled one is a single node.

**Know the limits**

- One engine process handles one feed, and its window must fit in memory. The in-memory path processed about 40,000 transfers per second on one core in the benchmark. Writing to JanusGraph is slower and sets the real ceiling, so measure it on your hardware.
- There is one shared login, with no user accounts, roles or audit trail of who decided what.
- Simulated launderers reuse a pool of 48 accounts, which makes the "near confirmed" clue look stronger than it may be on real data.

## Develop

Requires Node 22.18 or later.

```bash
npm install
```

```bash
GRAPH_STORE=memory npm run dev:engine
```

```bash
npm run dev:web
```

`GRAPH_STORE=memory` skips JanusGraph. `npm test` runs the unit tests. To include the integration tests, set `JANUSGRAPH_TEST_URL=ws://127.0.0.1:8182/gremlin`, which writes test data to that server.

| Path | Contents |
| --- | --- |
| [`apps/engine`](apps/engine/src) | Simulator, graph, detectors, model, storage and API |
| [`apps/web`](apps/web) | Dashboard |
| [`packages/contract`](packages/contract/src/index.ts) | Shared request and response types |
| [`docs/visuals`](docs/visuals/build.mjs) | Script that draws the animations on this page |

## License

[MIT](LICENSE)
