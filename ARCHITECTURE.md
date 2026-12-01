# Gloryus service boundaries and deployment strategy

## Recommendation

Keep Gloryus as a **modular monolith** for now. The repository currently contains one small Express application, serves the static website, accepts three kinds of submissions, and stores them in three tables in one SQLite database. There is no evidence yet of independent scaling needs, separate team ownership, or operational capacity that would justify networked microservices. Splitting it today would add deployment, networking, data-consistency, and incident-response costs without a demonstrated benefit.

Make the existing responsibilities explicit in code and contracts, and preserve the option to extract a bounded context when evidence supports doing so. A module boundary is not a separate deployable service.

## Current shape

```text
Browser
  ├── static pages and assets ───────────────┐
  └── JSON form submissions ── HTTP ──┐      │
                                      ▼      ▼
                              Express application
                                ├── Contact intake ───┐
                                ├── Vendor intake ────┼── SQLite
                                ├── Event signup ─────┤
                                └── Admin reporting ──┘
```

The existing public contracts are `POST /api/contact`, `POST /api/vendors`, and `POST /api/events/signups`; the admin read endpoint is `GET /api/admin/data` and is protected by HTTP Basic authentication. `/api/health` is the current process health endpoint. Static files are served from `public/`. `contacts`, `vendors`, and `event_signups` are separate data concepts but currently share one database and process.

## Logical boundaries in the modular monolith

Keep these as modules with narrow interfaces; they can remain in one process and use one database for now.

| Module | Owns | Public interface | Data ownership |
| --- | --- | --- | --- |
| Web presentation | Static HTML, CSS, JS, and asset delivery | Browser routes and static assets | None |
| Contact intake | Contact request validation and persistence | `POST /api/contact` | `contacts` |
| Marketplace onboarding | Vendor application validation and persistence | `POST /api/vendors` | `vendors` |
| Event registration | Event signup validation and persistence | `POST /api/events/signups` | `event_signups` |
| Admin reporting | Authenticated read-only aggregation of submissions | `GET /api/admin/data` | Reads the three domains through their interfaces; does not write their records |
| Persistence | SQLite connection, schema initialization, and repository implementations | Internal interfaces only | Owns schema and transactions |

A module should expose use-case functions rather than its database handle. Keep request parsing/HTTP status mapping at the HTTP edge, validation and use-case behavior in the owning module, and SQL in repositories. Admin reporting should call read interfaces rather than reaching into another module's tables directly. This gives testable seams without introducing remote calls.

## Communication and data contracts

- **Browser to app:** HTTPS, JSON request/response bodies for API routes; existing browser forms should continue using the same endpoints. Keep stable paths and response shapes, validate inputs server-side, cap payload sizes, and return 4xx for client errors and 5xx for unexpected server errors.
- **Inside the app:** direct function calls through module interfaces. Do not introduce HTTP between modules in one process.
- **Persistence:** parameterized SQL and local transactions through repositories. SQLite is appropriate for the current single-instance workload; do not let callers depend on SQLite-specific details.
- **Between services, only if extracted later:** synchronous HTTPS/JSON for user-facing request/response operations, with explicit timeouts, bounded retries only for safe/idempotent operations, and request/correlation IDs. For asynchronous notifications or analytics, use a durable queue only once there is a real consumer and delivery requirement. Do not dual-write to a database and queue; use a transactional outbox if reliable event publication becomes necessary.
- Version external contracts deliberately. Add idempotency keys before retrying a submission across a network boundary, so an ambiguous timeout does not create duplicate submissions.

## Deployment and service extraction

### Now

Deploy one web application and one durable database. Keep frontend assets with the app or deploy the static frontend separately only if its hosting or release cadence already requires it. Configure a persistent disk for SQLite in production; the current `render.yaml` notes that ephemeral storage loses data between deploys. SQLite assumes one writer process and a filesystem with suitable locking. Do not increase web replicas while they share a SQLite file.

### Possible later extraction

The most plausible first candidate is **event registration/operations**, if it develops independent load, a different release cadence/team, or availability requirements that should not be coupled to marketplace/contact changes. Extract only after measuring those needs. Vendor onboarding or contact intake remain in the core until there is similar evidence.

If extracted:

1. Give the service ownership of its data store; other services must not read or write its tables directly.
2. Keep the existing browser API stable at the edge, using a gateway/reverse proxy or a thin adapter while migration is in progress.
3. Use HTTPS/JSON with timeouts and correlation IDs for synchronous calls. For non-critical follow-up work, persist a job/outbox record first and deliver asynchronously with retries, deduplication, and a dead-letter/manual-replay path.
4. Migrate one route/use case at a time; define rollback and data-reconciliation steps before switching traffic.
5. Choose a separate deployment and database only when it buys measurable isolation or scaling. Otherwise retain a module in the monolith.

Do not begin with a service mesh, Kubernetes, distributed tracing vendor, event broker, or separate database per current route. These are not justified by this application's present size and deployment model.

## Monitoring, health, and failure recovery

### Minimum operational signals

- Structured application logs with timestamp, severity, route/use case, status, duration, and request ID. Never log passwords, authorization headers, message bodies, or unnecessary personal data.
- Request count, error rate, and latency by route; submission validation failures; SQLite open/write failures and busy/locked errors; process restarts and memory use.
- A liveness check that confirms the process can respond, and a readiness check that confirms required configuration and database access are available. Keep health responses free of secrets and PII. The current `/api/health` is a basic process check, not evidence that the database is ready.
- Alerts for sustained elevated 5xx rates, failing readiness, unexpected restart loops, and persistent database errors. Establish initial thresholds from observed traffic rather than asserting arbitrary SLOs.

### Failure behavior

- Invalid submissions return 400 with field-level errors and do not write partial records.
- Database write failures return a generic 503/5xx response, are logged with a request ID, and do not report success. Avoid returning SQL or filesystem details to clients.
- Do not automatically retry non-idempotent submission writes unless idempotency is implemented. If a request times out after committing, clients need a safe way to retry without duplicate records.
- Use SQLite transactions for multi-step writes; enable and verify backups, test restore procedures, monitor disk capacity, and retain backups outside the application instance. A persistent disk is not a backup.
- For a future dependent service, set connection/request timeouts. Fail fast or degrade gracefully for optional features; use a circuit breaker only if real dependency behavior warrants it. Queue work durably when it must survive an outage, then retry with bounded exponential backoff and jitter; quarantine poison messages for inspection rather than retrying forever.
- Document operator steps for restoring the database, rolling back a deployment, and replaying safely recoverable work.

## Decision triggers to revisit

Reassess service extraction when one or more of these is demonstrated in production:

- a module needs a materially different scaling profile;
- a module's releases or incidents routinely block unrelated capabilities;
- a different team needs clear end-to-end ownership;
- data residency, compliance, or availability requirements demand isolation;
- a module has meaningful independent product evolution and its interface is stable.

Use measured operational cost and failure isolation to decide; service count is not a success metric.
