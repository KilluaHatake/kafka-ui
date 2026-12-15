# Kafbat UI Enterprise Enhancements: Technical Architecture & Engineering Spec

**Document Version:** 2.2.0 (Updated 2026-11-29)  
**Repository / Branches:** `KilluaHatake/kafka-ui` — `feature/kui-connect-prometheus-metrics` @ `b1d6bd07` (Enterprise Foundation) and `feature/kui-core-ops-ux` @ `1fc3ec5d` (Core Ops UX)  
**Base Upstream:** `kafbat/kafka-ui:main` (`ce0a7b24`, includes `#1866` per-scrape topic offset/stat grouping)  
**Upstream PR Guide:** [`kafbat_ui_upstream_pr_spec.md`](./kafbat_ui_upstream_pr_spec.md)

---

## 1. Executive Overview

This specification documents the active architecture, API contracts, data models, configuration properties, and verified behavior of the enterprise enhancements implemented on `feature/kui-connect-prometheus-metrics` and `feature/kui-core-ops-ux` relative to `kafbat/kafka-ui:main` (`ce0a7b24`).

The implementation delivers seven cohesive capabilities without requiring an external database:

1. **Compacted Topic-Backed & Cluster-Scoped Approval Workflows:** State-machine governance across 8 high-impact infrastructure actions (`TOPIC_CREATE`, `TOPIC_CONFIG_UPDATE`, `CONNECTOR_CREATE`, `CONNECTOR_UPDATE`, `CONNECTOR_ACTION`, `BROKER_CONFIG_UPDATE`, `CONSUMER_GROUP_DELETE`, `CONNECTOR_RESET_OFFSETS`), configured globally (`kafka.approval.*`) or per cluster (`kafka.clusters[].approval.*`).
2. **Prometheus Kafka Connect State & Task Observability:** Exposes Kafbat UI's internal `KafkaConnectState` cache (instance reachability, connector states, and per-task states/workers) as 18 `kafka_connect_*` Prometheus gauges on `/metrics` and `/metrics/{clusterName}`.
3. **Dynamic Schema-Driven Connector Builder & Fuzzy Plugin Search:** Plugin-aware `ConfigDef` form generator with boolean `"false"` coercion fixes, secret visibility toggles, bidirectional Form Builder <-> Raw JSON sync preserving custom properties, and fuzzy-searchable connector plugin selection (`<Select searchable />`).
4. **Fail-Closed RBAC & Transport/Security Hardening:** Cluster-scoped approval authorization, fail-closed auth fallbacks when RBAC is enabled, internal approval-topic read/write guards, Cognito `email_verified: true` enforcement, immutable CORS origin allowlisting with `Vary: Origin`, `http.error.excludeStackTraces: true` default, and 64–128 KB HTTP header limits for large OAuth tokens.
5. **Confidentiality & Credential Sanitization:** Recursive payload scrubbing (`KafkaConfigSanitizer`) on approval reads/writes/approve/reject endpoints plus defensive UI diff masking (`******`).
6. **Dynamic Config Persistence & Cluster Config Save Preservation:** Spring AOP proxy unwrapping and `CGLIB$$`/`$$` filtering in `DynamicConfigOperations`, full property retention (`kafka.approval`, `adminClient`, `csv`, `fts`, per-cluster `approval`/`audit`/client settings) on `PUT /api/config`, and direct server error surfacing in `ClusterConfigForm`.
7. **High-Contrast Dark Mode & Production Docker Docs:** Updated dark theme tokens/badges/DiffViewer (`tomorrow` theme + dark overrides) and multi-platform/production Docker Compose & permission setup in [`BUILDING_DOCKER.md`](../../BUILDING_DOCKER.md).

---

## 2. System Architecture & Subsystems

### 2.1 High-Level Component Architecture

```mermaid
flowchart TD
    User["Web Browser (React / Vite SPA)"]

    subgraph Backend["Kafbat UI Backend (Spring Boot 4.1.2 / WebFlux / Spring Framework 7)"]
        Cors["CorsGlobalConfiguration (Allowlist + Vary: Origin)"]
        Security["Security & RBAC (LDAP / OAuth2 / Cognito / Bearer JWT)"]
        Controllers["Gated Controllers (Topics, Connect, Brokers, Groups, Messages, Approvals, AppConfig)"]
        PromCtrl["PrometheusExposeController (/metrics, /metrics/cluster)"]

        ApprSvc["ApprovalService (Cluster-Scoped Policy, Sync State Machine, Replay)"]
        DynCfg["DynamicConfigOperations (Proxy Unwrap & YAML Persist)"]
        ConnectSvc["KafkaConnectService (scrapeAllConnects)"]
        StatsSvc["StatisticsService -> InferredMetricsScraper -> PrometheusMetricsExposer"]
    end

    subgraph Kafka["Kafka / AutoMQ & Connect"]
        ApprTopic["Compacted Topic (__kui-approval-requests or override)"]
        ConnectAPI["Kafka Connect REST API"]
    end

    subgraph Monitoring["Observability"]
        Prom["Prometheus -> Grafana Dashboards & Alert Rules"]
    end

    User -->|REST| Cors --> Security --> Controllers
    Controllers -->|Gate / Execute / Audit| ApprSvc
    ApprSvc -->|Produce & Replay| ApprTopic
    Controllers -->|Save & Restart| DynCfg
    StatsSvc --> ConnectSvc --> ConnectAPI
    StatsSvc --> PromCtrl --> Prom
```

---

### 2.2 Approval Workflow Engine & State Machine

```mermaid
stateDiagram-v2
    [*] --> PENDING: Requester submits gated mutation (HTTP 202 / 4022)
    PENDING --> APPROVED: Cluster Approver approves (synchronized)
    APPROVED --> EXECUTED: Target execution succeeds
    APPROVED --> EXECUTION_FAILED: Target execution throws exception
    PENDING --> REJECTED: Cluster Approver rejects with reason (synchronized)
    PENDING --> CANCELLED: Requester or Approver deletes (Kafka tombstone)
    CANCELLED --> [*]
    EXECUTED --> [*]
    REJECTED --> [*]
    EXECUTION_FAILED --> [*]
```

#### Key Implementation Guarantees
- **Cluster-Scoped Policy Resolution (`ApprovalService.getApprovalProperties`):** Resolves `cluster.getOriginalProperties().getApproval()` first, falling back to global `ApprovalProperties`. Evaluates `approverRoles` and `directApplyRoles` against `getUserRolesForCluster(clusterName, user)` (`equalsIgnoreCase`, `".*"`, or guarded regex matching) to prevent cross-cluster privilege escalation.
- **Synchronous Startup Provisioning & Replay (`ApprovalService.init`):** Checks/creates configured approval topics synchronously via `ReactiveAdminClient` (`cleanup.policy=compact`, `partitions`, `topicProperties`) before replaying records into a `ConcurrentHashMap` cache, preventing cold-start `UNKNOWN_TOPIC_OR_PARTITION` errors and running off Netty's event loop.
- **Atomic Transitions & Tombstones:** Synchronizes on each `ApprovalRequest` instance in `approveRequest`, `rejectRequest`, and `deleteRequest`; produces `ProducerRecord<byte[], byte[]>` keyed by `requestId` (`null` value on delete).
- **Internal Topic Guard:** `MessagesController` and `TopicsController` require `ApplicationConfigAction.VIEW` to inspect configured approval topics and reject direct produces, deletes, or mutations with `ValidationException`.
- **Consistent Client HTTP `202` Handling:** Frontend hooks (`topics.ts`, `brokers.ts`, `consumers.ts`, `kafkaConnect.ts`, `approvals.ts`) use `*Raw` OpenAPI client calls and `unwrapApprovalOrValue` so `ApprovalRequired` (`202` / `4022`) toasts `"Sent for Approval"` and redirects to `/ui/clusters/{cluster}/approvals` without triggering false `"updated"`/`"deleted"` alerts or fail-open permission states.

---

### 2.3 Kafka Connect Prometheus Metrics Pipeline

```mermaid
sequenceDiagram
    participant Stats as StatisticsService
    participant ConnectSvc as KafkaConnectService
    participant API as Kafka Connect REST API
    participant Scraper as InferredMetricsScraper
    participant Exposer as PrometheusMetricsExposer

    loop Cluster Refresh
        Stats->>ConnectSvc: scrapeAllConnects(cluster)
        alt Reachable
            ConnectSvc->>API: getClusterInfo + connectors + configs + status
            API-->>ConnectSvc: version, tasks (id, state, workerId)
            ConnectSvc-->>Stats: KafkaConnectState(up=true, scrapeFinishedAt)
        else Unreachable
            ConnectSvc-->>Stats: KafkaConnectState(up=false, empty connectors)
        end
        Stats->>Scraper: scrape(..., connectStates, ...)
        Scraper-->>Stats: 18 kafka_connect_* Gauges
    end
    Exposer-->>Stats: Merged snapshots + cluster label (/metrics)
```

- **Reachability (`up`) vs Empty Clusters:** `scrapeAllConnects` marks failed scrapes `up = false` instead of swallowing errors, and `getClusterInfo` re-probes instances marked `!isUp()` or `"Unknown"`.
- **Prometheus Client `1.7.0` Compatibility:** Uses `Gauge` with `*_metadata` and `*_count` suffixes (avoiding `_info` and `_total` which `PrometheusNaming` strips and `InfoSnapshot` rejects during multi-cluster snapshot label injection) and guards null Connect/connector names cleanly.

---

### 2.4 Dynamic Config YAML Persistence & Cluster Config Save Preservation

When `DYNAMIC_CONFIG_ENABLED=true`, runtime edits occur via two paths:
1. **Workflow Settings (`PUT /api/clusters/{cluster}/approval-settings` & `/api/admin/approval-settings`):** Persisted via `DynamicConfigOperations.persist(...)`. `getNullableBean` unwraps Spring AOP singleton targets (`AopProxyUtils.getSingletonTarget`), copies properties with `BeanUtils.copyProperties`, retains `ApprovalProperties`, and filters `CGLIB$$`/`$$` synthetic fields in SnakeYAML `PropertyUtils`.
2. **Cluster Config UI (`PUT /api/config` -> `ApplicationConfigController.restartWithConfig`):**
   - Backend runs `preserveUnmappedKafkaProperties(existingConfig, newConfig)` to retain top-level `kafka` properties absent from the OpenAPI `ApplicationConfig` DTO (`approval`, `messageRelativeTimestamp`, `adminClient`, `csv`, `fts`) plus per-cluster fields (`approval`, `audit`, `consumerProperties`, `producerProperties`, `pollingThrottleRate`).
   - Frontend `useUpdateAppConfig` and `aggregateClusters` (`appConfig.ts`) merge existing `properties.kafka` and per-cluster metadata cleanly, and `ClusterConfigForm` surfaces backend errors via `showServerError(err)` (important when mounted `dynamic_config.yaml` is not writable by non-root container user `uid=100` / `gid=101`).

---

## 3. Code Architecture & Modified File Inventory

### 3.1 Backend & Contracts (`api/` & `contract-typespec/`)

| Area | Key Files | Purpose |
|---|---|---|
| **Contracts & Config** | `contract-typespec/api/config.tsp`, `ApprovalProperties.java`, `ClustersProperties.java`, `ErrorCode.java`, `ApprovalRequiredException.java` | Cluster/global `approval` config binding, `partitions`/`topicProperties`, `4022` HTTP `202` error code |
| **Approvals Engine** | `ApprovalService.java`, `ApprovalRequest.java`, `ApprovalSettingsDto.java`, `ApprovalStatus.java`, `ApprovalTargetType.java` | Compacted topic persistence, cluster-scoped RBAC resolution, sync transitions, sanitization |
| **Controllers** | `ApprovalController.java`, `AbstractController.java`, `TopicsController.java`, `KafkaConnectController.java`, `BrokersController.java`, `ConsumerGroupsController.java`, `MessagesController.java`, `ApplicationConfigController.java` | Gated mutations, fail-closed auth helpers, approval-topic protection, `preserveUnmappedKafkaProperties` |
| **Connect & Metrics** | `KafkaConnectState.java`, `KafkaConnectMapper.java`, `KafkaConnectService.java`, `StatisticsService.java`, `MetricsScraper.java`, `InferredMetricsScraper.java` | Connect reachability (`up`), task/worker capture, 18 `kafka_connect_*` Prometheus gauges |
| **Security & Persistence** | `CorsGlobalConfiguration.java`, `GlobalErrorWebExceptionHandler.java`, `CognitoAuthorityExtractor.java`, `DynamicConfigOperations.java`, `WebClientConfigurator.java`, `application.yml`, `AccessControlService.java`, `AuditRecord.java`, `AuditService.java`, `KafkaConfigSanitizer.java` | Allowlisted CORS + `Vary: Origin`, `email_verified: true`, 128 KB WebClient / 64 KB server header buffers, `excludeStackTraces: true`, AOP proxy YAML unwrapping |
| **Build & Mappers** | `DynamicConfigMapper.java`, `QuorumInfoMapper.java`, `gradle.properties`, `serde-api/build.gradle`, `.gitignore` | MapStruct `ReportingPolicy.IGNORE`, Gradle 10 task compat, `local_node=false` CI default, `**/bin/` ignore |
| **Backend Tests** | `ApprovalControllerTest.java`, `ApprovalServiceTest.java`, `ApplicationConfigControllerUnitTest.java`, `DynamicConfigOperationsTest.java`, `CorsGlobalConfigurationTest.java`, `RegexBasedProviderAuthorityExtractorTest.java`, `KafkaConnectMapperTest.java`, `KafkaConnectServiceTest.java`, `MetricsScraperTest.java`, `InferredMetricsScraperTest.java`, `PrometheusExposeTest.java`, `TopicsServicePaginationTest.java`, `McpSpecificationGeneratorTest.java` | Unit and Mockito regression coverage across approvals, metrics, CORS, Cognito RBAC, and config persistence |

### 3.2 Frontend & Docs (`frontend/`, `BUILDING_DOCKER.md`, `documentation/`)

| Area | Key Files | Purpose |
|---|---|---|
| **Approvals UI** | `components/Approvals/{Approvals,ApprovalDetailsModal,ApprovalSettingsModal,RejectModal,Approvals.styled}.tsx`, `Nav/ClusterMenu/ClusterMenu.tsx`, `ClusterPage/ClusterPage.tsx` | Approvals table, masked JSON diff viewer, cluster-scoped Workflow Settings modal, fail-closed RBAC nav guards |
| **Gated Mutations & Config** | `lib/hooks/api/{approvals,topics,brokers,consumers,kafkaConnect,appConfig}.ts`, `lib/{errorHandling.tsx,paths.ts}`, `widgets/ClusterConfigForm/index.tsx`, `Topics/{New,Topic/Edit}/*`, `Brokers/Broker/Configs/Configs.tsx`, `Connect/Details/{Actions,Config}/*`, `Connect/.../ActionsCell.tsx`, `ConsumerGroups/Details/Details.tsx` | `*Raw` HTTP `202` interception, metadata preservation on Cluster Config save, `showServerError` surfacing |
| **Connect Builder & Search** | `Connect/New/{New,DynamicForm,New.styled}.tsx`, `common/Select/{Select,Select.styled}.ts`, `common/Tooltip/{Tooltip,Tooltip.styled}.ts` | Schema-driven `ConfigDef` builder, `"false"` boolean fix, secret masking, bidirectional JSON sync, `<Select searchable />` fuzzy filtering |
| **Theming & Tooling** | `theme/theme.ts`, `common/DiffViewer/DiffViewer.tsx`, `common/Tag/Tag.styled.tsx`, `common/Input/Input.tsx`, `ColumnFilter/lib/persisters/queryPersister.ts`, `frontend/{package.json,pnpm-lock.yaml,build.gradle}` | High-contrast dark theme & Ace `tomorrow` DiffViewer overrides, Rollup circular import fix, dependency CVE upgrades |
| **Frontend Tests** | `Approvals.spec.tsx`, `ClusterMenu.spec.tsx`, `DynamicForm.spec.tsx`, `Connect/New/__tests__/New.spec.tsx`, `Topics/New/__test__/New.spec.tsx`, `appConfig.spec.ts`, `kafkaConnect.spec.ts`, `topics.spec.ts` | Jest suites covering fail-closed guards, fuzzy search, boolean/JSON form sync, HTTP `202` flows, and config preservation |
| **Docker Docs** | `BUILDING_DOCKER.md`, `README.md`, `documentation/compose/docker-compose.override.yaml` | Cross-OS / multi-arch build, EC2 tarball export, and Section 5 Production Setup (`uid=100:101` writable config, Compose/YAML templates) |

---

## 4. API Contracts, Metric Catalog & Configuration Reference

### 4.1 Added / Updated REST & Metrics Endpoints

| Method | Route | Gate | Behavior |
|---|---|---|---|
| `GET` | `/api/clusters/{cluster}/approvals` | `canViewApprovals` | List sanitized requests (`?status=`, `?type=`) |
| `GET` | `/api/clusters/{cluster}/approvals/{id}` | `canViewApprovals` | Sanitized request & config diff |
| `POST` | `/api/clusters/{cluster}/approvals/{id}/approve` | Cluster `canApprove` | Execute action & return sanitized DTO |
| `POST` | `/api/clusters/{cluster}/approvals/{id}/reject` | Cluster `canApprove` | Reject with optional `{"reason": "..."}` & sanitize |
| `DELETE` | `/api/clusters/{cluster}/approvals/{id}` | Requester or `canApprove` | Cancel pending request via Kafka tombstone |
| `GET` | `/api/clusters/{cluster}/approvals/permissions` | Authenticated (fail-closed) | Returns `username`, cluster `roles`, `canApprove`, `canViewApprovals`, `canManageWorkflowSettings` |
| `GET`/`PUT` | `/api/clusters/{cluster}/approval-settings` | `canManageWorkflowSettings` | Get/update cluster-scoped approval policy |
| `GET`/`PUT` | `/api/admin/approval-settings` | `canManageWorkflowSettings` | Get/update global policy (or delegate via `?clusterName=`) |
| `GET` | `/metrics` & `/metrics/{clusterName}` | Prometheus enabled | Exposes cluster, broker, topic, group, and 18 `kafka_connect_*` gauges |

### 4.2 `ApprovalRequest` & `ApprovalSettingsDto` Schemas

- **`ApprovalRequest`:** `id`, `clusterName`, `type` (`ApprovalTargetType`), `targetName`, `connectName`, `requesterEmail`, `requesterRoles`, `approverEmail`, `status` (`PENDING` | `APPROVED` | `REJECTED` | `EXECUTED` | `EXECUTION_FAILED` | `CANCELLED`), `rejectionReason`, `executionError`, `createdAt`, `updatedAt`, `oldConfig`, `newConfig`, `metadata`.
- **`ApprovalSettingsDto`:** `enabled` (`true`), `topic` (`__kui-approval-requests`), `partitions` (`1`), `topicProperties` (`{"cleanup.policy": "compact"}`), `requireTopicCreation`, `requireTopicConfigUpdates`, `requireConnectorDeployments`, `requireBrokerConfigUpdates`, `requireConsumerGroupDelete`, `requireConnectorResetOffsets`, `directApplyRoles`, `approverRoles`.

### 4.3 Kafka Connect Prometheus Metrics (18 Gauges, All Labeled with `cluster`)

| Scope | Metrics (`cluster` + listed labels) | Alerting PromQL Rules |
|---|---|---|
| **Instance** | `kafka_connect_count` *(no extra labels)*; `kafka_connect_up` (`connect`); `kafka_connect_metadata` (`connect`, `version`); `kafka_connect_last_scrape_timestamp_seconds` (`connect`); `kafka_connect_connectors_count` (`connect`); `kafka_connect_failed_connectors_count` (`connect`); `kafka_connect_tasks_count` (`connect`); `kafka_connect_failed_tasks_count` (`connect`) | Unreachable: `kafka_connect_up == 0`<br>Stale scrape: `time() - kafka_connect_last_scrape_timestamp_seconds > 120` |
| **Connector** | `kafka_connect_connector_status` (`connect`, `connector`, `type`, `state` — promotes `RUNNING` to `TASK_FAILED` on failed tasks); `kafka_connect_connector_failed`; `kafka_connect_connector_tasks_count`; `kafka_connect_connector_tasks_failed_count`; `kafka_connect_connector_tasks_running_count`; `kafka_connect_connector_topics_count`; `kafka_connect_connector_metadata` (`worker_id`) | Connector failed/degraded: `kafka_connect_connector_failed == 1` |
| **Task** | `kafka_connect_task_status` (`connect`, `connector`, `type`, `task_id`, `state`); `kafka_connect_task_failed` (`connect`, `connector`, `type`, `task_id`); `kafka_connect_task_metadata` (`worker_id`) | Task failed: `kafka_connect_task_failed == 1` |

### 4.4 Key Configuration Properties

| Property Key | Default | Description |
|---|---|---|
| `kafka.approval.enabled` | `true` | Enable approval workflow engine |
| `kafka.approval.topic` / `partitions` / `topicProperties` | `__kui-approval-requests` / `1` / `{cleanup.policy: compact}` | Compacted approval backing topic settings |
| `kafka.approval.require*` *(6 flags)* | `false` | Per-operation gates (`TopicCreation`, `TopicConfigUpdates`, `ConnectorDeployments`, `BrokerConfigUpdates`, `ConsumerGroupDelete`, `ConnectorResetOffsets`) |
| `kafka.approval.directApplyRoles` / `approverRoles` | `["Architect", "Admin"]` | Roles that bypass gates / review requests |
| `kafka.clusters[i].approval.*` | *(inherits global)* | Per-cluster override of all fields above (`requireDlqReplay` also supported opt-in `false`) |
| `web.cors.allowed-origins` | `""` (same-origin only) | Comma-separated CORS origin allowlist |
| `http.error.excludeStackTraces` | `true` | Suppress stack traces in HTTP error payloads |
| `server.max-http-request-header-size` | `64KB` | Inbound HTTP header limit (paired with 128 KB WebClient response limit) |

---

## 5. Companion Branch: `feature/kui-core-ops-ux` (`1fc3ec5d`)

Built directly on `feature/kui-connect-prometheus-metrics` (and synced with upstream `#1866` `ce0a7b24`), adding three zero-external-DB platform UX capabilities (plus `/deslop` deduplication `074bc04d`/`692154cc`, dark/light theme fix `a03d4b51`, and plain-English reset preview copy `1fc3ec5d`):

| Feature | Commits | Backend Entrypoints & Models | Frontend Entrypoints |
|---|---|---|---|
| **Offset Reset Dry-Run & Lag Velocity ETA** | `2d4af455`, `074bc04d`, `692154cc`, `a03d4b51`, `1fc3ec5d` | `ConsumerGroupInsightsController` (`POST .../offsets/preview`, `GET .../lag-trend`), `OffsetsResetService.previewResetOffsets` (`computeTimestampOffsets`, `clampPartitionOffsets`), `OffsetsResetPreview`, `ConsumerLagHistoryService` (24-sample ring buffer via `StatisticsService`) | `ResetOffsets/{Form.tsx,ResetOffsets.styled.ts}` (**Preview Impact** plain-English skip/reprocess summary & dark/light table), `ConsumerGroups/Details/Details.tsx` (SVG sparkline & ETA), `hooks/api/consumers.ts`, `lib/errorHandling.tsx` (`fetchJson`) |
| **DLQ Triage & Selective Replay** | `817b60eb`, `074bc04d`, `692154cc` | `TopicReplayController` (`POST /api/clusters/{cluster}/topics/{topic}/replay`), `TopicReplayService` (`<= 500` batch, header strip, dry-run), `DLQ_REPLAY` opt-in gate (`requireDlqReplay = false`) | `Topics/.../Messages/{Message.tsx,MessagesTable.tsx,ReplayModal.tsx,ReplayModal.styled.ts}` (`ActionDropdownItem` RBAC `MESSAGES_PRODUCE`), `Approvals/{Approvals.tsx,ApprovalSettingsModal.tsx}`, `hooks/api/topics.ts` |
| **Cluster Dataflow Topology Graph** | `7d9f8057`, `074bc04d`, `692154cc`, `a03d4b51` | `ClusterTopologyController` (`GET /api/clusters/{cluster}/topology`), `ClusterTopologyService`, `TopologyContributor` (`KafkaClusterTopologyContributor`, `KafkaConnectTopologyContributor`), `AccessControlService.isTopicAccessible` | `components/Topology/{Topology.tsx,Topology.styled.ts}` (theme-aware surfaces), `hooks/api/topology.ts`, `ClusterMenu.tsx`, `ClusterPage.tsx`, `lib/paths.ts` |

---

## 6. Verification Summary

| Check | Outcome | Scope / Notes |
|---|---|---|
| **Backend Checkstyle & Unit Tests (`074bc04d`)** | **PASS (`BUILD SUCCESSFUL`)** | `:api:checkstyleMain`, `:api:checkstyleTest`, `ScrapedClusterStateTest`, `InferredMetricsScraperTest`, `OffsetsResetPreviewAndLagTest`, `TopicReplayServiceTest`, `ClusterTopologyServiceTest`, `ApprovalServiceTest`, `ApprovalControllerTest` *(no Java changes after `074bc04d`)* |
| **Frontend Checks (`1fc3ec5d` latest)** | **PASS (`exit 0`)** | `npm run tsc` (`0` errors), `npm run lint:CI` (`0` warnings/errors), `ResetOffsets/__tests__/Form.spec.tsx` (`2/2` tests), `npx vite build` (`3.38s`); full **143/143 suites (791/791 tests)** passed at `692154cc` |
| **Live Multi-Container E2E (`http://localhost:8088`)** | **PASS** | Browser & API verified across both branches (`3x Kafka`, `3x Connect`, OpenLDAP, Prometheus, Grafana): Topology graph/focus/filter, Reset Offsets preview + Lag Velocity sparkline (dark & light modes), DLQ triage badge + dry-run/replay + `{}` header stripping, `requireDlqReplay = false` Workflow Settings, RBAC approvals, DynamicForm & fuzzy search, and 18-metric Grafana dashboard |
| **Not Yet Executed** | **Not Executed** | Upstream Testcontainers Docker integration tests and Playwright E2E suite |
