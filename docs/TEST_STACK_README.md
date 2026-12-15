# Multi-Node Kafka KRaft + 3x Debezium Connect + OpenLDAP + Observability + Kafbat UI Test Stack

Local multi-container Docker Compose environment for testing enterprise and Core Ops UX features on [`KilluaHatake/kafka-ui`](https://github.com/KilluaHatake/kafka-ui) (branch `feature/kui-core-ops-ux` built on `feature/kui-connect-prometheus-metrics`, synced with `kafbat/kafka-ui:main` `ce0a7b24`).

---

## Architecture Overview

```
                     +------------------------------------+
                     |  Kafbat UI (http://localhost:8088) |
                     +--------+----------------+----------+
                              |                |
        +---------------------+                +---------------------+
        |                                                            |
        v                                                            v
+---------------------------+                          +---------------------------+
| 3x Kafka Connect Workers  |                          | OpenLDAP + Prometheus +   |
| (8083, 8084, 8085)        |                          | Grafana (:10389,:9090,    |
| connect-cluster-1 / 2 / 3 |                          | :3000)                    |
+-------------+-------------+                          +---------------------------+
              |
              v
+--------------------------------------------------------+
| 3-Node Kafka KRaft Cluster (kafka-1 / kafka-2 / kafka-3) |
| Host Ports: 9092, 9094, 9095                             |
+--------------------------------------------------------+
```

### Services

| Service | Image | Host Access | Purpose |
|---|---|---|---|
| `kafka-1`, `kafka-2`, `kafka-3` | `apache/kafka:latest` | `localhost:9092`, `9094`, `9095` | 3-node KRaft broker + controller cluster |
| `kafka-connect-1..3` | `quay.io/debezium/connect:3.0` | `localhost:8083`, `8084`, `8085` | 3 independent Kafka Connect clusters with Debezium, Aiven HTTP & dummy plugins |
| `openldap` / `init-ldap` | `osixia/openldap:1.5.0` | `localhost:10389` | Seeded LDAP directory (`admin`, `architect`, `developer`) |
| `kafbat-ui` | `kafbat-ui:dev` | `http://localhost:8088` | Custom Kafbat UI image with Enterprise + Core Ops UX features |
| `prometheus` | `prom/prometheus:latest` | `http://localhost:9090` | Scrapes `kafbat-ui:8080/metrics` (`kafka_connect_*` + Kafka gauges) |
| `grafana` | `grafana/grafana:latest` | `http://localhost:3000` | Provisioned dashboard at `/d/kafbat-ui-connect-overview` |
| `init-topics`, `init-connectors` | `apache/kafka:latest`, `eclipse-temurin:25` | — | Seeds `orders-stream-topic`, `dummy-stream-topic`, `error-topic`, `__kui-approval-requests`, and 4 sample connectors |

---

## Sign-In Credentials (OpenLDAP RBAC)

Configured in `config.yaml` *(OAuth2 backup in `config.oauth.yaml`)*:

| Username | Password | Role | Key Permissions |
|---|---|---|---|
| `admin` | `admin123` | `Admin` | Full access, direct-apply bypass, approval review, workflow settings |
| `architect` | `architect123` | `Architect` | Full operational access, approval review, workflow settings |
| `developer` | `developer123` | `Developer` | Queues gated actions (`202`) into Approvals; cannot self-approve or edit workflow settings |

---

## Implemented Feature Suites

### 1. Core Ops UX (`feature/kui-core-ops-ux`)
- **Cluster Dataflow Topology Graph (`/ui/clusters/local-cluster/topology`):** Interactive layered SVG DAG connecting topics, consumer groups, Kafka Connect sources/sinks, and DLQ edges with text filtering, `"Include Consumer Groups"` toggle, 2-hop neighborhood focus (`"Focus Lineage"`), and dark/light theme support.
- **Consumer Offset Reset Dry-Run Preview & Lag Velocity ETA (`/ui/clusters/local-cluster/consumer-groups/{group}`):** Live Lag Velocity indicator + sparkline in group details, plus **Preview Impact** on **Reset offset** showing plain-English skip/reprocess impact summaries, group safety state, and per-partition offset deltas without mutating offsets. *(Note: actual **Reset Offsets** requires an inactive `EMPTY`/`DEAD` group such as `e2e-orders-replay-cg`.)*
- **DLQ Triage Badge & Selective Replay (`/ui/clusters/local-cluster/all-topics/{topic}/messages`):** Highlights records carrying `__connect.errors.*` headers with exception tooltips, provides multi-select bulk & per-row `"Replay message"` (`TopicAction.MESSAGES_PRODUCE`) with target-topic auto-inference, header stripping, dry-run preview, payload override, and opt-in `requireDlqReplay` approval gating (`false` by default).

### 2. Enterprise Observability, Connector UX & Governance (`feature/kui-connect-prometheus-metrics`)
- **Prometheus Connect & Task Gauges:** Exposes 18 `kafka_connect_*` instance, connector, and task gauges on `/metrics`, visualized in Grafana (`/d/kafbat-ui-connect-overview`).
- **Dynamic Schema-Driven Connect Form & Fuzzy Plugin Search:** Groups `ConfigDef` fields, fixes boolean `"false"` coercion, preserves custom JSON keys cleanly, and fuzzy-filters connector plugins.
- **Compacted Topic-Backed Approval Workflows (`/ui/clusters/local-cluster/approvals`):** Persists approval requests to `__kui-approval-requests` with diff viewer, secret sanitization (`KafkaConfigSanitizer`), cluster-scoped **Workflow Settings**, and dynamic `config.yaml` persistence across restarts.

---

## Optional Privacy / Outbound Check Controls

Kafbat UI includes no third-party analytics SDKs, and makes one optional external check at runtime (`github.release.info.enabled` -> `https://api.github.com/repos/kafbat/kafka-ui/releases/latest`). To operate completely offline with external update checks disabled in `docker-compose.yml`:
- Set `GITHUB_RELEASE_INFO_ENABLED: 'false'` on `kafbat-ui`.
- Set `GF_ANALYTICS_REPORTING_ENABLED: 'false'`, `GF_ANALYTICS_CHECK_FOR_UPDATES: 'false'`, and `GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES: 'false'` on `grafana`.

---

## Management Commands

```bash
# Start full stack
docker compose up -d

# Restart UI after rebuilding kafbat-ui:dev
docker compose up -d --no-deps --force-recreate kafbat-ui

# Inspect persistent host debug logs and dynamic runtime config
tail -f logs/kafbat-ui.log
cat config.yaml

# Stop stack (keep volumes) or reset volumes
docker compose down
docker compose down -v
```
