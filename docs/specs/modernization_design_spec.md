# Kafbat UI Modernization: Two-Branch Design & Architecture Specification

- **Base Branch:** `feature/kui-connect-prometheus-metrics` @ `b1d6bd07` (`KilluaHatake/kafka-ui`, synced with `upstream/main` @ `ce0a7b24` `#1866`)
- **Delivery Split (Accepted — Approach B):**
  - **Branch 1 (`feature/kui-core-ops-ux` @ `1fc3ec5d`) — IMPLEMENTED, VERIFIED & E2E TESTED:** Cluster Dataflow Topology Graph (`ClusterTopologyController`), DLQ Triage & Selective Replay (`TopicReplayController`), Consumer Offset Reset Dry-Run Preview & Lag Velocity ETA (`ConsumerGroupInsightsController`), plus `/deslop` refactor commits (`074bc04d`, `692154cc`), dark-mode contrast fix (`a03d4b51`), and plain-English reset preview summary (`1fc3ec5d`)
  - **Branch 2 (`feature/kui-flink-redpanda-workbench`) — NEXT / PENDING:** Apache Flink Monitor & Thin SQL Runner + Redpanda Connect Streams Mode (`--watcher`) Monitor & Thin YAML Inspector/Workbench
- **Status:** Branch 1 Completed, Verified (Backend Checkstyle + JUnit, Frontend `tsc`/`lint:CI`/Jest/`vite build`, and live Docker Compose browser E2E at `http://localhost:8088`), Synced with `upstream/main` (`ce0a7b24` `#1866`); local commits `074bc04d..1fc3ec5d` ready to push to `origin`

---

## 1. Understanding Lock & Architectural Guardrails

- **Core Concept Preserved:** Kafbat UI remains a database-free, cluster-first REST/Kafka-client control plane. All integrations live optionally under `kafka.clusters[]` and stay hidden unless configured.
- **POC Runtime Reality (Redpanda Connect Streams Mode Compose Stack):**
  - Redpanda Connect runs `redpandadata/connect` in **Streams Mode** (`streams --watcher -o /config/observability.yaml -r /resources/*.yaml /streams/*.yaml`), exposing HTTP on port `4195` (`/ping`, `/streams`, `/streams/{id}`, `/metrics`, `/ready`).
  - Because `/config`, `/resources`, and `/streams` are mounted `:ro` for GitOps/`--watcher` reloads, Redpanda Connect integration must default smoothly to **Monitor + Read-Only Inspector + Topology Extraction**, with explicit `readOnly` support (`true` disables UI writes; `false` exposes optional `POST/PUT/DELETE /streams/{id}` clearly warning that HTTP mutations are ephemeral vs mounted files).
- **Governance & Security Defaults:**
  - All new endpoints follow `AbstractController` fail-closed RBAC + `AuditService`.
  - Sensitive keys inside Redpanda Connect YAML / Flink properties are masked via `KafkaConfigSanitizer`.
  - New `ApprovalTargetType` gates (`DLQ_REPLAY`, `FLINK_JOB_ACTION`, `REDPANDA_STREAM_MUTATION`) default to **`false`** (opt-in per cluster via `kafka.clusters[].approval.*` or Workflow Settings modal).
- **Explicit Non-Goals:** No Docker/Kubernetes scheduling inside Kafbat UI, no full multi-tab notebook/LSP IDE, no persistent database inside Kafbat UI.

---

## 2. Branch 1 Design: `feature/kui-core-ops-ux` (Zero External Dependencies)

Applies to 100% of Kafka/AutoMQ clusters and stays cleanly separable for upstream PRs.

### 2.1 Feature 1 — Cluster Dataflow Topology Graph
- **Backend (`ClusterTopologyController`, `ClusterTopologyService`, `TopologyContributor`):**
  - `GET /api/clusters/{cluster}/topology?topic={optionalFocus}&includeGroups={bool}`
  - Builds an in-memory directed graph (`MAX_NODES = 120`, 2-hop BFS focus filtering, RBAC-filtered via `AccessControlService`) from live cluster metadata via extensible `TopologyContributor` beans (`KafkaClusterTopologyContributor`, `KafkaConnectTopologyContributor`) — ready for Branch 2's `FLINK_JOB` / `REDPANDA_STREAM` contributors:
    - Nodes: `TOPIC`, `CONSUMER_GROUP`, `CONNECT_CONNECTOR`.
    - Edges: `CONSUMES`, `PRODUCES`, `ROUTES_DLQ` (extracted from Kafka Connect configs like `topics`, `topics.regex`, `errors.deadletterqueue.topic.name`, and consumer subscriptions).
- **Frontend (`ClusterMenu` -> `Topology`, React SVG canvas):**
  - Search/filter by node label or topic focus, toggle `"Include Consumer Groups"`, 2-hop neighborhood focus (`"Focus Lineage"` / `"Clear Focus"`).
  - Clicking a node opens `[data-testid="topology-inspector"]` with status badges, metadata, and deep links; uses theme-aware `table.tr.backgroundColor.normal` surfaces (`a03d4b51`) for dark & light theme contrast.
- **Error Handling & Edge Cases:** Unreachable Kafka Connect cluster marks connector nodes `UNKNOWN/UNREACHABLE` instead of failing the whole topology response; missing regex expansions fall back to matched topic edge labels.

### 2.2 Feature 2 — DLQ Triage & Selective Message Replay
- **Backend (`TopicReplayController`, `TopicReplayService`):**
  - `POST /api/clusters/{cluster}/topics/{topic}/replay` accepting `{ dryRun: boolean, targetTopic: string, items: [{partition, offset}], stripDlqHeaders: boolean, overrideValue?: string }`.
  - Enforces upfront request validation and max batch limit (`500` records per request), checks `TopicAction.MESSAGES_READ` on source + `TopicAction.MESSAGES_PRODUCE` on target, and checks `ApprovalService.isApprovalRequired(DLQ_REPLAY, cluster, user)` when `!dryRun` (default `false`).
  - Fetches exact `(partition, offset)` records, strips configurable DLQ error headers (`__connect.errors.*`, `x-dlq-*`) when requested, produces synchronously, and returns per-record `{ sourcePartition, sourceOffset, targetPartition, targetOffset, error }`.
- **Frontend (`Topic -> Messages` & `ReplayModal`):**
  - Recognizes Connect/DLQ exception headers cleanly in `Message.tsx` (`__connect.errors.exception.message`, `originalTopic`) with per-row RBAC-guarded `"Replay message"` (`ActionDropdownItem` requiring `TopicAction.MESSAGES_PRODUCE`) and multi-select toolbar `"Replay Selected (N)"` (`MessagesTable.tsx`).
  - `ReplayModal` (`ReplayModal.styled.ts` themed for dark/light contrast) runs `dryRun: true` first to preview stripped headers, ready/missing status, and optional edited payload before submitting (`200` executed or `202` Sent for Approval).

### 2.3 Feature 3 — Consumer Offset Reset Dry-Run Preview & Lag Velocity ETA
- **Backend (`ConsumerGroupInsightsController`, `OffsetsResetService`, `ConsumerLagHistoryService`):**
  - `POST /api/clusters/{cluster}/consumer-groups/{group}/offsets/preview`: uses read-only `AdminClient.listOffsets` + `listConsumerGroupOffsets` (`OffsetsResetService.computeTimestampOffsets` / `clampPartitionOffsets`) to return per-partition `{ topic, partition, currentOffset, targetOffset, deltaMessages }` and `canResetDirectly` without modifying offsets.
  - **Lag Velocity Ring Buffer:** Keeps a bounded in-memory sliding window (`ConsumerLagHistoryService`, max 24 samples per cluster/group, hooked via `StatisticsService`) tracking `(timestamp, totalLag)` to expose `lagVelocityMsgsPerSec` (`>0` growing, `<0` draining) and `estimatedCatchupSeconds` (with graceful `null` on cold start or insufficient samples).
- **Frontend (`ConsumerGroups/Details` & `ResetOffsets`, shared `fetchJson` helper):**
  - Displays a theme-aware dry-run impact panel (`[data-testid="offsets-reset-preview"]`) before firing the mutating reset, with plain-English skip/reprocess summary headlines (`"Skipping N unread messages"` / `"Reprocessing N messages"`), group safety status (`EMPTY`/`DEAD` vs `STABLE` warning), and per-partition offsets (`Current Offset`, `New Offset`, `Partition Range (Min – Max)`, `Impact`).
  - Adds a Velocity/ETA indicator + compact trend sparkline (`svg[aria-label="Lag trend sparkline"]`) in Group Details.

---

## 3. Branch 2 Design: `feature/kui-flink-redpanda-workbench` (Stream Engines POC)

Configured optionally under `ClustersProperties.Cluster` + `contract-typespec/api/config.tsp`; hidden in sidebar when absent.

### 3.1 Feature 4 — Apache Flink Monitor & Thin SQL Gateway Runner
- **Config (`kafka.clusters[].flink`):** `{ name, jobManagerUrl, sqlGatewayUrl?, readOnly? (default false), ssl?, auth? }`.
- **Backend (`FlinkController`, `FlinkClientService` via bounded `WebClient`):**
  - `GET /api/clusters/{cluster}/flink/jobs` + `/jobs/{jobId}`: proxies JobManager `/jobs/overview`, `/jobs/{id}`, `/jobs/{id}/exceptions`, `/jobs/{id}/checkpoints`.
  - `POST /api/clusters/{cluster}/flink/jobs/{jobId}/cancel` (and optional savepoint stop): enforces `FlinkAction.OPERATE` RBAC + `ApprovalService` gate (`FLINK_JOB_ACTION`, default `false`).
  - `POST /api/clusters/{cluster}/flink/sql/execute`: when `sqlGatewayUrl` is set, creates/reuses short-TTL SQL Gateway session, executes statement, returns bounded rows (`<= 500`) and closes idle handles cleanly.
  - **Topology & Metrics Hook:** Implements `TopologyContributor` (emitting `FLINK_JOB` edges when vertex plan exposes Kafka topics) and optional `flink_job_status` / `flink_job_failed` Prometheus gauges in `InferredMetricsScraper`.
- **Frontend (`Flink` ClusterMenu section):**
  - **Jobs Tab:** Status pills, checkpoints, root exception drawer, safe Cancel/Savepoint modal.
  - **SQL Runner Tab (when `sqlGatewayUrl` configured):** Reuses existing `AceEditor` (`sql` mode) + bounded result table (mirrors `KsqlDb` UX without full catalog/notebook IDE bloat).

### 3.2 Feature 5 — Redpanda Connect Streams Monitor & Thin YAML Workbench
- **Config (`kafka.clusters[].redpandaConnect[]`):** `[{ name, url, readOnly? (default true for --watcher :ro stacks), ssl?, auth? }]`.
- **Backend (`RedpandaConnectController`, `RedpandaConnectClientService` via bounded `WebClient`):**
  - `GET /api/clusters/{cluster}/redpanda-connect`: pings `/ping` or `/ready` and queries `GET /streams` (falling back gracefully to single-instance health + `/metrics` summary if `/streams` returns `404`/`501`).
  - `GET /api/clusters/{cluster}/redpanda-connect/{instance}/streams/{streamId}`: returns stream status, uptime, extracted Kafka topics, and YAML config scrubbed through `KafkaConfigSanitizer` (never leaking passwords/tokens).
  - `POST/PUT/DELETE .../streams/{streamId}` (only when `readOnly == false`): enforces RBAC + `ApprovalService` gate (`REDPANDA_STREAM_MUTATION`, default `false`); clearly surfaces HTTP 403/405/validation errors if the container runs immutable volumes.
  - **Metrics & Topology:** Parses Prometheus text from Redpanda Connect `/metrics` (using existing `PrometheusTextFormatParser`) into summary throughput/error stats and contributes `REDPANDA_STREAM` edges into Branch 1's `TopologyContributor`.
- **Frontend (`Redpanda Connect` ClusterMenu section):**
  - Instance cards (`/ping` health, uptime, throughput/error rate) + per-stream status table (`GET /streams`).
  - **YAML Inspector / Apply Drawer:** Uses bundled `AceEditor` (`yaml` mode) + `DiffViewer`. Displays explicit badge `"Read-Only (--watcher / GitOps mode)"` when `readOnly: true`, or `"Ephemeral Streams HTTP API"` notice when `readOnly: false`.

---

## 4. Testing Strategy (Both Branches)

- **Backend (JUnit 5 + Mockito + WireMock/MockWebServer):**
  - Mock Flink JobManager/SQL Gateway and Redpanda Connect `/ping` + `/streams` + `/metrics` HTTP responses cleanly (testing healthy, 404/501 single-mode fallback, timeout, secret masking, and fail-closed RBAC).
  - Unit tests for `TopologyService` DAG assembly, `TopicReplayService` dry-run & partial-failure reporting, offset preview delta math, and ring-buffer lag velocity calculations.
  - Strict `:api:checkstyleMain` and `:api:checkstyleTest` compliance.
- **Frontend (Jest + RTL + `tsc` + `lint:CI` + `vite build`):**
  - Component tests for Topology filter/focus, DLQ replay dry-run modal, Reset Offsets preview delta table, Flink jobs/SQL runner, and Redpanda Connect `readOnly` vs editable stream drawer.
- **Live Docker Compose Verification:**
  - Extend the local Compose POC stack with `redpandadata/connect` (`streams --watcher` on `:4195`) + Flink JobManager/SQL Gateway containers to verify real UI flows end-to-end.

---

## 5. Decision Log

| # | Decision | Alternatives Considered | Rationale |
|---|---|---|---|
| 1 | Pure REST + Kafka AdminClient proxies under `kafka.clusters[]` | Docker/K8s control; embedded DB | Keeps Kafbat UI stateless and backward-compatible. |
| 2 | Split into **2 separate branches** (`feature/kui-core-ops-ux` & `feature/kui-flink-redpanda-workbench`) | Single monolithic branch | Smaller diffs, faster reviews, clean upstream PR separation. |
| 3 | Monitor-First + Thin Ace Panel for Flink & Redpanda Connect | Full multi-tab SQL/YAML IDE | Fits `--watcher` `:ro` GitOps deployments cleanly without IDE bloat or drift. |
| 4 | Redpanda Connect defaults to `readOnly: true` for `--watcher` / `:ro` volume stacks, exposing `/ping`, `/streams`, `/metrics` on `:4195` | Assuming mutable Streams HTTP API everywhere | Directly matches the mounted `:ro` `--watcher` Streams POC architecture. |
| 5 | New `ApprovalTargetType` gates (`DLQ_REPLAY`, `FLINK_JOB_ACTION`, `REDPANDA_STREAM_MUTATION`) default to `false` | Enabled by default | Matches existing 6 `kafka.approval.require*` opt-in gates without breaking existing workflows. |
