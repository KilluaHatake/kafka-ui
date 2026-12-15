# Kafbat UI Upstream Issue & PR Specification

**Fork / Branches:** `KilluaHatake/kafka-ui` — `feature/kui-connect-prometheus-metrics` @ `b1d6bd07` & `feature/kui-core-ops-ux` @ `1fc3ec5d`  
**Upstream Target:** `kafbat/kafka-ui:main` (synced at `ce0a7b24`, includes `#1866`)  
**Purpose:** Compact, low-token technical specification designed so an AI agent or maintainer can split all enhancements across both branches into clean, independently reviewable GitHub Issues and PRs against `kafbat/kafka-ui`. *(Historical prototypes such as built-in Slack/Email alerts removed in `7419cbf8` are omitted.)*

---

## How to Use This Spec in a Fresh Agent Thread

1. **Recommended PR Order:**
   - **PRs 1–6 (from `feature/kui-connect-prometheus-metrics` @ `b1d6bd07`):** Core enterprise observability, connector DynamicForm + fuzzy search, approval engine, dynamic config persistence, security hardening, and Docker/build docs.
   - **PRs 7–9 (from `feature/kui-core-ops-ux` @ `1fc3ec5d`):** Standalone UX upgrades (Offset Reset Dry-Run + Lag Velocity, DLQ Replay, Cluster Dataflow Topology Graph). PRs 7 and 9 have zero dependency on PR 3; PR 8 touches `ApprovalTargetType` (`DLQ_REPLAY`) if Approval gating is included, or can be submitted without gating.
2. **Extract Code per PR:** Use `git diff upstream/main..<branch_sha> -- <listed paths>` or `git cherry-pick` the referenced commit hashes.
3. **Check Upstream PR Template & Validation:** Follow `.github/PULL_REQUEST_TEMPLATE.md` and re-run `:api:checkstyleMain :api:checkstyleTest :api:test`, `npm run tsc`, `npm run lint:CI`, `npx jest --watchAll=false`, and `npx vite build` (plus `:contract-typespec` codegen when touching `config.tsp`).

---

## PR 1: Expose Kafka Connect, Connector, and Task State Metrics to Prometheus

- **Proposed Issue/PR Title:** `feat(metrics): expose Kafka Connect reachability, connector, and task gauges to Prometheus`
- **Reference Commits:** `fbc59d60`, `14ec6bb9`, `647531d1` (null-name guard)

### Problem & Upstream Value
Kafbat UI's `/metrics` and `/metrics/{clusterName}` endpoints export broker, topic, and consumer group gauges, but expose no Kafka Connect health or task state metrics. Operators cannot alert via Prometheus/Grafana on unreachable Connect workers, `FAILED` connectors, or failed individual tasks.

### Design & Behavior
1. **Reachability & Task Tracking (`KafkaConnectState`, `KafkaConnectService`, `KafkaConnectMapper`):**
   - Extends `KafkaConnectState` with `boolean up`, `@Nullable Instant scrapeFinishedAt`, and `List<TaskState>` (`id`, `ConnectorTaskStatusDTO state`, `workerId`).
   - Updates `KafkaConnectService.scrapeAllConnects` to record `up = false` on failure (instead of swallowing errors and looking like 0 connectors) and re-probes `getClusterInfo` when `!isUp()` or version is `"Unknown"`.
2. **Inferred Prometheus Gauges (`StatisticsService` -> `MetricsScraper` -> `InferredMetricsScraper.fillKafkaConnectMetrics`):**
   - Exports 18 `Gauge` metrics (using `_metadata` and `_count` rather than `_info`/`_total` so Prometheus client `1.7.0` does not strip suffixes or break `PrometheusMetricsExposer` snapshot merging/cluster-label injection):
     - Instance-level: `kafka_connect_count`, `kafka_connect_up`, `kafka_connect_metadata` (`connect`, `version`), `kafka_connect_last_scrape_timestamp_seconds`, `kafka_connect_connectors_count`, `kafka_connect_failed_connectors_count`, `kafka_connect_tasks_count`, `kafka_connect_failed_tasks_count`.
     - Connector-level (`connect`, `connector`, `type`): `kafka_connect_connector_status` (one-hot `state`, promoting `RUNNING` to `TASK_FAILED` if any task failed), `kafka_connect_connector_failed`, `kafka_connect_connector_tasks_count`, `kafka_connect_connector_tasks_failed_count`, `kafka_connect_connector_tasks_running_count`, `kafka_connect_connector_topics_count`, `kafka_connect_connector_metadata` (`worker_id`).
     - Task-level (`connect`, `connector`, `type`, `task_id`): `kafka_connect_task_status` (one-hot `state`), `kafka_connect_task_failed`, `kafka_connect_task_metadata` (`worker_id`).

### Files to Include
- `api/src/main/java/io/kafbat/ui/mapper/KafkaConnectMapper.java`
- `api/src/main/java/io/kafbat/ui/service/KafkaConnectService.java`
- `api/src/main/java/io/kafbat/ui/service/StatisticsService.java`
- `api/src/main/java/io/kafbat/ui/service/metrics/scrape/KafkaConnectState.java`
- `api/src/main/java/io/kafbat/ui/service/metrics/scrape/MetricsScraper.java`
- `api/src/main/java/io/kafbat/ui/service/metrics/scrape/inferred/InferredMetricsScraper.java`
- Tests: `KafkaConnectMapperTest.java`, `KafkaConnectServiceTest.java`, `MetricsScraperTest.java`, `InferredMetricsScraperTest.java`, `PrometheusExposeTest.java`

---

## PR 2: Dynamic Schema-Driven Kafka Connect Builder & Fuzzy Plugin Search

- **Proposed Issue/PR Title:** `feat(connect): add ConfigDef-driven dynamic connector form builder and fuzzy plugin search`
- **Reference Commits:** `3a0c6378`, `27727509`, `4011ed3e`, `9b835220`, `8651e19a`, `44721e8b` (boolean/tooltip parts), `5ff08c5b`

### Problem & Upstream Value
Creating a Kafka Connect connector currently requires writing raw JSON manually. Plugin configuration definitions (`ConfigDef`) are already available via `POST /api/clusters/{cluster}/connects/{connect}/plugins/{pluginName}/config/validate`, and plugin dropdowns become hard to scan when clusters have dozens of plugins.

### Design & Behavior
1. **Fuzzy-Searchable `Select` Component (`Select.tsx`, `Select.styled.ts`):**
   - Adds opt-in `searchable?: boolean` and `searchPlaceholder?: string` props using case-insensitive multi-token scoring (`fuzzyMatchScore` supporting contiguous, word-boundary, and ordered character subsequence matches) and `Enter`/`Escape` keyboard support. Enabled on Connect plugin selection (`New.tsx`).
2. **Schema-Driven Form Builder (`DynamicForm.tsx`, `New.tsx`, `New.styled.ts`, `kafkaConnect.ts`):**
   - Chained selection (`Connect Cluster` -> `Connector Plugin`) fetches `ConfigDef` definitions and groups properties by metadata (`Common`, `Connection`, `Serialization`, `Transforms`, etc.).
   - Handles string `"false"`/`"true"` defaults accurately in boolean switches (`boolean` toggles do not treat `"false"` as truthy), masks sensitive/password fields with a `Show`/`Hide` eye toggle, and positions tooltips safely with `@floating-ui` `flip`/`shift` middleware (`Tooltip.tsx`, `Tooltip.styled.ts`).
   - Bidirectional **Form Builder <-> Raw JSON** sync validates JSON syntax on tab switch, keeps Ace Editor mounted cleanly in visible DOM, and preserves undeclared/custom keys (e.g., `transforms.*` SMTs).
3. **RBAC Fix on Validation Endpoint (`KafkaConnectController.java`):**
   - Enforces `ConnectAction.VIEW` + audit logging on `validateConnectorPluginConfig`.

### Files to Include
- `api/src/main/java/io/kafbat/ui/controller/KafkaConnectController.java` *(validation RBAC/audit hunk)*
- `frontend/src/components/Connect/New/{DynamicForm.tsx,New.tsx,New.styled.ts}`
- `frontend/src/components/common/Select/{Select.tsx,Select.styled.ts}`
- `frontend/src/components/common/Tooltip/{Tooltip.tsx,Tooltip.styled.ts}`
- `frontend/src/lib/hooks/api/kafkaConnect.ts`
- Tests: `DynamicForm.spec.tsx`, `New.spec.tsx`

---

## PR 3: Compacted Topic-Backed & Cluster-Scoped Approval Workflows (Governance Engine)

- **Proposed Issue/PR Title:** `feat(approval): add cluster-scoped role-based change approval workflow backed by compacted Kafka topic`
- **Reference Commits:** `a2cd9898`, `0ebad3f0`, `4187e883`, `d05fe148`, `5d30a38f`, `709fd537`, `3b266b42`, `9ed831fa`, `c311632b`, `fba53588`, `a7dc51d1`, `7ac9f9d1`, `647531d1` (approval/RBAC parts), `2300bd4e`, `60921d6e`, `4e199b69`, `6c32146a`, `5918c459`, `44721e8b`

### Problem & Upstream Value
RBAC in Kafbat UI is binary (allow or deny). Enterprise teams need maker-checker governance so developers can propose high-impact Kafka changes while `Architect`/`Admin` roles review diffs before execution, without introducing an external database.

### Design & Behavior
1. **Stateless Persistence via Compacted Kafka Topic (`ApprovalService`, `ApprovalProperties`, `ClustersProperties`):**
   - Stores `ApprovalRequest` JSON records keyed by UUID in an internal compacted topic (default `__kui-approval-requests`, auto-created on startup with `cleanup.policy=compact`, `partitions`, and `topicProperties`), replaying state at startup and writing Kafka tombstones (`null` value) on delete/cancel.
   - Supports global defaults (`kafka.approval.*`) and per-cluster overrides (`kafka.clusters[i].approval.*`, exposed in `contract-typespec/api/config.tsp`).
   - Synchronizes state transitions (`approveRequest`, `rejectRequest`, `deleteRequest`) per `ApprovalRequest` monitor to prevent double-execution races.
2. **8 Gated Operations (HTTP `202 Accepted` + ErrorCode `4022` `ApprovalRequired`):**
   - Intercepts `TOPIC_CREATE`, `TOPIC_CONFIG_UPDATE`, `CONNECTOR_CREATE`, `CONNECTOR_UPDATE`, `CONNECTOR_ACTION`, `BROKER_CONFIG_UPDATE`, `CONSUMER_GROUP_DELETE`, and `CONNECTOR_RESET_OFFSETS` when enabled and user's cluster-scoped RBAC roles (`getUserRolesForCluster`) are not in `directApplyRoles`.
   - Frontend uses `*Raw` OpenAPI methods + `unwrapApprovalOrValue` (`approvals.ts`, `topics.ts`, `brokers.ts`, `consumers.ts`, `kafkaConnect.ts`, `errorHandling.tsx`) to toast `"Sent for Approval"`, suppress false success toasts, and redirect to `/ui/clusters/{cluster}/approvals`.
3. **Cluster-Scoped Fail-Closed Security & Masking:**
   - Resolves `approverRoles`, `directApplyRoles`, and workflow settings privileges per cluster (`ApprovalController` + `AbstractController`), failing closed (`AccessDeniedException` / `false` UI permissions) when RBAC is enabled and auth is unresolvable.
   - Protects internal approval topics from non-admin reads (`MessagesController`, `TopicsController`) and blocks deletion/alteration via `ValidationException`.
   - Recursively masks secrets via `KafkaConfigSanitizer` (`sanitizeForDisplay`) across approval lists, details, `/approve`, `/reject`, plus defensive frontend masking (`******`) and dark-mode `DiffViewer` styling (`tomorrow` theme + `Tag.styled.tsx` / `theme.ts`).
4. **REST Endpoints (`ApprovalController`):**
   - `GET/DELETE /api/clusters/{cluster}/approvals`, `GET .../approvals/{id}`, `POST .../approve`, `POST .../reject`, `GET .../approvals/permissions`
   - `GET/PUT /api/clusters/{cluster}/approval-settings` and `/api/admin/approval-settings` (with optional `?clusterName=`)

### Files to Include
- **Contracts & Config:** `contract-typespec/api/config.tsp`, `ApprovalProperties.java`, `ClustersProperties.java`, `ErrorCode.java`, `ApprovalRequiredException.java`
- **Backend Models/Service/Controllers:** `ApprovalRequest.java`, `ApprovalSettingsDto.java`, `ApprovalStatus.java`, `ApprovalTargetType.java`, `ApprovalService.java`, `ApprovalController.java`, `AbstractController.java`, `BrokersController.java`, `ConsumerGroupsController.java`, `KafkaConnectController.java`, `MessagesController.java`, `TopicsController.java`, `AccessControlService.java`, `AuditRecord.java`, `AuditService.java`, `KafkaConfigSanitizer.java`
- **Frontend:** `components/Approvals/*`, `ClusterPage.tsx`, `Nav/ClusterMenu/*`, `Topics/{New,Topic/Edit}/*`, `Brokers/Broker/Configs/Configs.tsx`, `Connect/Details/{Actions,Config}/*`, `Connect/.../ActionsCell.tsx`, `ConsumerGroups/Details/Details.tsx`, `common/DiffViewer/DiffViewer.tsx`, `common/Tag/Tag.styled.tsx`, `theme/theme.ts`, `lib/{errorHandling.tsx,paths.ts}`, `lib/hooks/api/{approvals,brokers,consumers,kafkaConnect,topics}.ts`
- **Tests:** `ApprovalControllerTest.java`, `ApprovalServiceTest.java`, `TopicsServicePaginationTest.java`, `McpSpecificationGeneratorTest.java`, `Approvals.spec.tsx`, `ClusterMenu.spec.tsx`, `New.spec.tsx`, `kafkaConnect.spec.ts`, `topics.spec.ts`

> **Maintainer Note:** Consider generating OpenAPI client types for `/approvals` and `/approval-settings` from `contract-typespec` rather than keeping manual fetch helpers in `frontend/src/lib/hooks/api/approvals.ts`.

---

## PR 4: Dynamic Config YAML Persistence & Cluster Config Save Preservation

- **Proposed Issue/PR Title:** `fix(config): fix AOP proxy YAML serialization and preserve unmapped cluster settings on Cluster Config save`
- **Reference Commits:** `6c32146a` (`DynamicConfigOperations` hunk), `753042a3`, `a2f06b19`, `82987ed6`

### Problem & Upstream Value
When `DYNAMIC_CONFIG_ENABLED=true`:
1. Spring AOP proxies on `@ConfigurationProperties` beans caused SnakeYAML serialization in `DynamicConfigOperations.serializeToYaml` to crash or leak `CGLIB$$`/`$$` synthetic fields into `dynamic_config.yaml`, while `ApprovalProperties` was dropped on persist.
2. Saving from the Cluster Config UI (`PUT /api/config` -> `ApplicationConfigController.restartWithConfig`) dropped top-level `kafka.*` keys (`approval`, `adminClient`, `csv`, `fts`, `messageRelativeTimestamp`) and per-cluster fields (`approval`, `audit`, `consumerProperties`, `producerProperties`, `pollingThrottleRate`) omitted from the OpenAPI `ApplicationConfig` DTO.
3. `ClusterConfigForm` caught save/delete errors and showed a hardcoded generic message, hiding real backend failures (e.g., `dynamic_config.yaml` mounted read-only or not writable by container `uid=100`).

### Design & Behavior
1. **`DynamicConfigOperations`:** Unwraps Spring AOP singleton targets (`AopProxyUtils.getSingletonTarget`), copies properties via `BeanUtils.copyProperties`, filters `CGLIB$$`/`$$` properties in SnakeYAML `PropertyUtils`, and populates `ApprovalProperties`.
2. **`ApplicationConfigController.restartWithConfig`:** Runs `preserveUnmappedKafkaProperties(existingConfig, newConfig)` before `dynamicConfigOperations.persist(...)`.
3. **Frontend `appConfig.ts` & `ClusterConfigForm`:** Merges existing `properties.kafka` and cluster metadata in `aggregateClusters`/`useUpdateAppConfig`, and surfaces backend messages with `showServerError(err)`.

### Files to Include
- `api/src/main/java/io/kafbat/ui/util/DynamicConfigOperations.java`
- `api/src/main/java/io/kafbat/ui/controller/ApplicationConfigController.java`
- `frontend/src/lib/hooks/api/appConfig.ts`
- `frontend/src/widgets/ClusterConfigForm/index.tsx`
- Tests: `DynamicConfigOperationsTest.java`, `ApplicationConfigControllerUnitTest.java`, `appConfig.spec.ts`

---

## PR 5: Security & HTTP Transport Hardening

- **Proposed Issue/PR Title:** `fix(security): harden CORS origin allowlisting, Cognito email verification, error stack traces, and OAuth header limits`
- **Reference Commits:** `29a69393`, `647531d1` (CORS/Cognito/error hunks), `5bedb339`, `6d061475`

### Design & Behavior
1. **CORS Allowlisting (`CorsGlobalConfiguration`, `GlobalErrorWebExceptionHandler`):** Replaces unconditional `Origin` reflection with `isOriginAllowed` (checking `web.cors.allowed-origins` or same-origin scheme/host/port), returns `403 Forbidden` on untrusted preflights, emits `Vary: Origin`, and wires immutable instance config into error responses.
2. **Cognito RBAC Email Verification (`CognitoAuthorityExtractor`):** Enforces `email_verified: true` before matching RBAC `email` subjects.
3. **Default Stack-Trace Suppression & Large OAuth Headers (`application.yml`, `WebClientConfigurator`):** Defaults `http.error.excludeStackTraces: true`, sets `server.max-http-request-header-size: 64KB`, and raises Netty `httpResponseDecoder` max header size to 128 KB (`131072`) for large federation tokens.

### Files to Include
- `api/src/main/java/io/kafbat/ui/config/CorsGlobalConfiguration.java`
- `api/src/main/java/io/kafbat/ui/exception/GlobalErrorWebExceptionHandler.java`
- `api/src/main/java/io/kafbat/ui/service/rbac/extractor/CognitoAuthorityExtractor.java`
- `api/src/main/java/io/kafbat/ui/util/WebClientConfigurator.java`
- `api/src/main/resources/application.yml`
- Tests: `CorsGlobalConfigurationTest.java`, `RegexBasedProviderAuthorityExtractorTest.java`

---

## PR 6: Docker Build & Production Setup Docs, Build Tooling & Dependency Hygiene

- **Proposed Issue/PR Title:** `docs(docker): expand BUILDING_DOCKER.md with cross-OS, multi-arch, and production setup guides` *(plus optional split chores)*
- **Reference Commits:** `4fa8292d`, `f69edcb0`, `7baf07dd`, `6923209e`, `eb7a00a2`, `3b4af3df`, `123e7b34`, `061b8b7e`, `38d7854a`, `ccf05bb6`, `f66855ec`, `353c4b80`, `4dae89c5`

### Summary of Changes
- **Docs (`BUILDING_DOCKER.md`, `README.md`, `documentation/compose/docker-compose.override.yaml`):** Cross-OS `JAVA_HOME`, dynamic fat-JAR resolution excluding `*-plain.jar`, `api` build-context rules, `--platform`/`buildx` multi-arch builds, EC2 tarball export, and Section 5 Production Setup (writable `uid=100`/`gid=101` dynamic config permissions, Compose/YAML templates, healthcheck/actuator verification).
- **Build & Tooling Hygiene (`gradle.properties`, `serde-api/build.gradle`, `frontend/build.gradle`, `DynamicConfigMapper.java`, `QuorumInfoMapper.java`, `.gitignore`, `ColumnFilter/.../queryPersister.ts`, `frontend/package.json`):** Restored `local_node=false` CI default (`-Plocal_node=true` documented for local speedups), Gradle 10 `assemble` task migration, MapStruct `ReportingPolicy.IGNORE`, Rollup circular-import fix, `**/bin/` gitignore, and security dependency overrides (`react-router-dom`, `vite`, `fast-uri`, `postcss`, `brace-expansion`, `immutable`).

---

## PR 7 (`feature/kui-core-ops-ux`): Consumer Offset Reset Dry-Run Preview & Lag Velocity ETA

- **Proposed Issue/PR Title:** `feat(consumers): add offset reset dry-run preview and lag velocity ETA`
- **Reference Commits:** `2d4af455` + `074bc04d` (deduplicate offset math & upfront validation), `692154cc` (`fetchJson`), `a03d4b51` (theme contrast), `1fc3ec5d` (plain-English skip/reprocess impact summary)

### Problem & Upstream Value
`Reset Offsets` currently mutates offsets without previewing skipped/replayed message deltas, and consumer group views show static lag snapshots without indicating catch-up speed or ETA.

### Files & Behavior
- `OffsetsResetService.previewResetOffsets` & `OffsetsResetPreview` (computes `[currentOffset -> targetOffset, deltaMessages]` and `canResetDirectly`), `ConsumerLagHistoryService` (bounded 24-sample per-group ring buffer hooked via `StatisticsService`), `ConsumerGroupInsightsController` (`POST /api/clusters/{cluster}/consumer-groups/{group}/offsets/preview`, `GET .../lag-trend`).
- Frontend `ResetOffsets/{Form.tsx,ResetOffsets.styled.ts}` (**Preview Impact** plain-English summary + dark/light delta table), `ConsumerGroups/Details/Details.tsx` (SVG sparkline + ETA), `hooks/api/consumers.ts`, `lib/errorHandling.tsx` (`fetchJson`), plus `OffsetsResetPreviewAndLagTest.java` & `ResetOffsets/__tests__/Form.spec.tsx`.

---

## PR 8 (`feature/kui-core-ops-ux`): DLQ Triage Indicator & Selective Message Replay

- **Proposed Issue/PR Title:** `feat(topics): add DLQ error triage indicator and selective message replay`
- **Reference Commits:** `817b60eb` + `074bc04d` (helper extraction & upfront validation), `692154cc` (`ReplayModal.styled.ts` & row replay `MESSAGES_PRODUCE` RBAC)

### Problem & Upstream Value
Operators inspecting dead-letter topics (`*.dlq`) lack visual identification of Connect/DLQ exception headers and safe in-UI dry-run/replay back to source topics.

### Files & Behavior
- `TopicReplayService` (`<= 500` batch fetch by exact `(partition, offset)`, configurable DLQ error header stripping `__connect.errors.*`/`x-dlq-*`, single-message payload override, dry-run preview), `TopicReplayController` (`POST /api/clusters/{cluster}/topics/{topic}/replay`), opt-in `DLQ_REPLAY` gate (`requireDlqReplay = false` default in `ApprovalProperties` / `ApprovalSettingsDto` / `ApprovalService`).
- Frontend `Message.tsx` (DLQ tooltip badge + RBAC-guarded `ActionDropdownItem`), `MessagesTable.tsx` (multi-select toolbar), `{ReplayModal.tsx,ReplayModal.styled.ts}` (dry-run + HTTP `202` handling), `Approvals/{Approvals,ApprovalSettingsModal}.tsx`, plus `TopicReplayServiceTest.java` & `ReplayModal.spec.tsx`.

---

## PR 9 (`feature/kui-core-ops-ux`): Cluster Dataflow Topology Graph

- **Proposed Issue/PR Title:** `feat(topology): add interactive cluster dataflow topology graph`
- **Reference Commits:** `7d9f8057` + `074bc04d` (`collectTopicNodes` / `collectConsumerGroupNodesAndEdges`), `692154cc` (`fetchJson`), `a03d4b51` (dark/light surface & text contrast)

### Problem & Upstream Value
Mapping how topics, consumer groups, and Kafka Connect sources/sinks/DLQs connect currently requires switching between multiple tabs.

### Files & Behavior
- Extensible `TopologyContributor` (`KafkaClusterTopologyContributor`, `KafkaConnectTopologyContributor`), `ClusterTopologyService` (RBAC-filtered via `AccessControlService`, bounded `MAX_NODES = 120`, search & 2-hop BFS neighborhood focus), `ClusterTopologyController` (`GET /api/clusters/{cluster}/topology`).
- Frontend `components/Topology/{Topology.tsx,Topology.styled.ts}` (interactive layered SVG DAG + node inspector + deep links), `ClusterMenu.tsx`, `ClusterPage.tsx`, `lib/paths.ts`, plus `ClusterTopologyServiceTest.java` & `Topology.spec.tsx`.

---

## Latest Verification Snapshot (`feature/kui-connect-prometheus-metrics` @ `b1d6bd07` & `feature/kui-core-ops-ux` @ `1fc3ec5d`)

| Check | Scope & Outcome |
|---|---|
| Backend Unit & Checkstyle (`074bc04d`) | `./gradlew :api:checkstyleMain :api:checkstyleTest :api:test` on `ScrapedClusterStateTest` (`#1866`), `InferredMetricsScraperTest`, `OffsetsResetPreviewAndLagTest`, `TopicReplayServiceTest`, `ClusterTopologyServiceTest`, `ApprovalServiceTest`, `ApprovalControllerTest` -> **BUILD SUCCESSFUL** *(no Java changes in `692154cc..1fc3ec5d`)* |
| Frontend Checks (`1fc3ec5d` latest UI edit) | `npm run tsc` (`0` errors), `npm run lint:CI` (`0` warnings/errors), Jest `ResetOffsets/__tests__/Form.spec.tsx` (`2/2` passed), `npx vite build` (`3.38s`) *(full **143/143 suites, 791/791 tests** passed at `692154cc`)* |
| Live Multi-Container E2E (`http://localhost:8088`) | **PASS** — Verified both branches with Docker (`kafbat-ui:dev`, 3x Kafka, 3x Connect, OpenLDAP, Prometheus, Grafana): Topology SVG graph/focus/filter (dark & light themes), Offset Reset Dry-Run Preview (dark & light themes) & Lag Velocity sparkline, DLQ triage badge + dry-run/replay + `{}` header strip, `requireDlqReplay = false` Workflow Setting, plus approvals/Connect/metrics checks *(Testcontainers & Playwright E2E suites remain to be run before upstream PR merge)* |
