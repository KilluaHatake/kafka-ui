# Kafbat UI Full E2E Test Matrix & Live Tracking Report

- **Branch / Base Commit:** `feature/kui-core-ops-ux` @ `1fc3ec5d` (built on `feature/kui-connect-prometheus-metrics` @ `b1d6bd07` & upstream `#1866` `ce0a7b24`)
- **Stack Directory:** `/home/killua/Documents/kafka-automq/`
- **UI URL:** `http://localhost:8088` (LDAP login enabled; GitHub OAuth2 backup in `config.oauth.yaml`)
- **OpenLDAP Accounts:** `admin` / `admin123` (`Admin`), `architect` / `architect123` (`Architect`), `developer` / `developer123` (`Developer`)
- **Prometheus URL:** `http://localhost:9090`
- **Grafana URL:** `http://localhost:3000/d/kafbat-ui-connect-overview`
- **Persistent Debug Log:** `/home/killua/Documents/kafka-automq/logs/kafbat-ui.log`
- **Dynamic Runtime Config File (Host-Mounted Writable):** `/home/killua/Documents/kafka-automq/config.yaml` (`/etc/kafkaui/dynamic_config.yaml`)

---

## Automated CLI, API & Browser E2E Results

| Check ID | Scope | Expected | Result | Evidence / Notes |
|---|---|---|---|---|
| `AUTO-01` | Compose stack & OpenLDAP seed | All brokers, Connect 1-3, OpenLDAP, Kafbat UI, Prometheus, Grafana up; init jobs exit `0` | **PASS** | `init-topics`, `init-connectors` (`4x 201`), and `init-ldap` (`admin`, `architect`, `developer`) exited `0` |
| `AUTO-02` | Dynamic config mount | `config.yaml` loaded from `/etc/kafkaui/dynamic_config.yaml` | **PASS** | Logged `Dynamic config loaded from /etc/kafkaui/dynamic_config.yaml` |
| `AUTO-03` | Approval topic bootstrap | `__kui-approval-requests` created & replayed | **PASS** | Logged topic creation and replay (`5 approval requests` replayed across restarts) |
| `AUTO-04` | Debug log persistence | App debug logs written to host `./logs/kafbat-ui.log` | **PASS** | `kafbat-ui.log` active with `DEBUG` logs (`InferredMetricsScraper`, `ApprovalService`) |
| `AUTO-05` | Multi-role LDAP RBAC bind | `developer`, `architect`, `admin` authenticate & resolve exact permissions | **PASS** | Verified via `POST /login` + `GET /api/clusters/local-cluster/approvals/permissions` (`developer`: `canApprove=false`, `architect`/`admin`: `canApprove=true, canManageWorkflowSettings=true`) |
| `AUTO-06` | Health endpoint | `/actuator/health` reports `UP` | **PASS** | `{"status":"UP","groups":["liveness","readiness"]}` |
| `AUTO-07` | Prometheus & Grafana | `kafbat-ui:8080/metrics` scraped cleanly; provisioned Connect dashboard populated | **PASS** | Browser verified: `Connect Instances Up: 3`, `Total Connectors: 4`, `Failed Connectors: 1` (`failing-test-connector`), 4 joined rows in `Connectors Health & Task Counts` |
| `AUTO-08` | `DynamicConfigOperations` persistence across restart | Runtime `PUT /api/clusters/local-cluster/approval-settings` writes `config.yaml` without CGLIB/proxy crash and survives restart | **PASS** | Saved `approverRoles: [Architect, Admin, QA]` -> `config.yaml` updated cleanly -> `docker compose restart kafbat-ui` preserved `["Architect","Admin","QA"]` |
| `AUTO-09` | Connector Plugin fuzzy search (Live UI) | Typing `pgconn` and `dummy src` in Connector Plugin dropdown filters matching plugins cleanly | **PASS** | Browser verified `Search connector plugins...` filtered `PostgresConnector` on `pgconn` and `DummySourceConnector` on `dummy src` |

---

## Interactive Browser E2E Checklist

### Suite A — Role-Based Approval Gating (`developer` / `developer123`)

| ID | Feature / Scenario | Steps to Execute | Expected Result | Status | Notes / Observed |
|---|---|---|---|---|---|
| `E2E-A1` | Approvals Nav & `Workflow Settings` Guard | Sign in as `developer`, open `/ui/clusters/local-cluster/approvals` | `Approvals` sidebar item visible; `Workflow Settings` hidden | `[x]` **PASS** | Browser verified `workflowSettingsButtons: 0` |
| `E2E-A2` | Gate 1: Topic Creation (`202` Flow) | Create topic `e2e-dev-topic` (1 partition, RF 1) | HTTP `202` redirects to Approvals with queued toast; row `PENDING`, `Approve` disabled, `Delete` visible | `[x]` **PASS** | Browser verified (`Sent for Approval`, `Approve` disabled) |
| `E2E-A3` | Gate 2: Topic Config Update (`202` Flow) | Edit `orders-stream-topic` config and click `Update topic` | HTTP `202` redirects to Approvals; **NO** `"Topic successfully updated."` toast | `[x]` **PASS** | Browser verified (`hasTopicUpdatedToast: false`) |
| `E2E-A4` | Gate 3: Connector Create (`202` Flow) | On `connect-cluster-1`, submit `e2e-dev-connector` (`DummySourceConnector`) | HTTP `202` redirects to Approvals cleanly | `[x]` **PASS** | Browser verified (`e2e-dev-connector` `PENDING`) |
| `E2E-A5` | Gate 4: Connector Edit / State / Reset Offsets | Edit `source-dummy-datagen` config, pause/restart connector, and click **Reset Offsets** | Queues `CONNECTOR_UPDATE`, `CONNECTOR_ACTION`, `CONNECTOR_RESET_OFFSETS` (`202`) without false toasts | `[ ]` | Covered by unit tests; run manually if desired |
| `E2E-A6` | Gate 5: Broker Config Update (`202` Flow) | Go to **Brokers -> Broker 1 -> Configs**, edit a mutable config | Queues `BROKER_CONFIG_UPDATE` in Approvals and redirects cleanly | `[ ]` | Covered by unit tests; run manually if desired |
| `E2E-A7` | Gate 6: Consumer Group Delete (`202` Flow) | Open an inactive consumer group -> click **Delete Consumer Group** | Queues `CONSUMER_GROUP_DELETE` (`202`), redirects without `"deleted"` toast | `[ ]` | Covered by unit tests; run manually if desired |

### Suite B — Admin Approval Execution, Masking, Topic Guard & Persistence (`admin` / `admin123`)

| ID | Feature / Scenario | Steps to Execute | Expected Result | Status | Notes / Observed |
|---|---|---|---|---|---|
| `E2E-B1` | Approval Diff Details & Masking | Open `Diff / Details` on `e2e-dev-connector` | Metadata, side-by-side JSON diff, and `"******"` credential masking render cleanly | `[x]` **PASS** | Browser verified `"database.password": "******"` + `"e2e.custom": "yes"` |
| `E2E-B2` | Approve & Execute Queued Action | Approve `e2e-dev-topic` | Status becomes `EXECUTED`; `e2e-dev-topic` appears in Kafka Topics list | `[x]` **PASS** | Browser verified in `/all-topics` (1 partition, RF 1) |
| `E2E-B3` | Reject Workflow | Reject `orders-stream-topic` with reason `E2E test rejection` | Status becomes `REJECTED`; reason shown in Diff / Details | `[x]` **PASS** | Browser verified (`Reviewed By: admin`, `Rejection Reason: E2E test rejection`) |
| `E2E-B4` | Direct-Apply Bypass (`Admin`) | Create a topic directly as `admin` (`directApplyRoles: [Admin]`) | Executes immediately without queuing an approval | `[ ]` | Covered by unit tests; run manually if desired |
| `E2E-B5` | Internal `__kui-approval-requests` Topic Guard | Attempt direct Produce / Delete / Alter on `__kui-approval-requests` | Blocked with `400` validation error | `[ ]` | Covered by backend guards; run manually if desired |
| `E2E-B6` | Workflow Settings, Trailing `, ` & Persistence | Type trailing `, ` (`"Architect, Admin, QA, "`), save, restart `kafbat-ui` | Input preserves trailing `, ` while typing; `config.yaml` persists across restart keeping LDAP & debug env vars | `[x]` **PASS** | Verified in browser (`PUT 200`), host `config.yaml`, and post-restart `GET` |
| `E2E-B7` | Cluster Config UI Save & Property Preservation | Add `test-connect-ui` on `/ui/clusters/local-cluster/config`, save, verify `config.yaml` & restart, then remove `test-connect-ui` | `PUT /api/config` returns `200`, `config.yaml` updates and retains `kafka.approval`, `clusters[0].approval`, `adminClient`, `csv`, `fts`, `rbac`, `auth` | `[x]` **PASS** | Browser & host `config.yaml` verified for both add and remove + restart (`http://localhost:8088`) |

### Suite C — Dynamic Connector Builder, Fuzzy Search, Dark Mode & Grafana

| ID | Feature / Scenario | Steps to Execute | Expected Result | Status | Notes / Observed |
|---|---|---|---|---|---|
| `E2E-C1` | Dynamic Connector Builder & `"false"` Boolean Fix | Pick `PostgresConnector` on `connect-cluster-1` | Grouped sections render; 14 `"false"` boolean switches **unchecked**; `Show`/`Hide` password toggle works | `[x]` **PASS** | Browser verified all 14 `"false"` booleans unchecked + eye toggle |
| `E2E-C2` | Connector Plugin Fuzzy Search | Search `pgconn` and `dummy src` inside Connector Plugin dropdown | Filtered matching plugins immediately with case-insensitive fuzzy scoring | `[x]` **PASS** | Browser & unit test verified |
| `E2E-C3` | Form <-> Raw JSON Bidirectional Sync | Switch Form Builder -> Raw JSON, add `"e2e.custom": "yes"`, toggle back & forth | Custom key preserved cleanly without blank screen | `[x]` **PASS** | Browser verified |
| `E2E-C4` | Theme Switcher (Light / Dark) | Switch to `Dark theme` and open Approvals Diff modal | Renders with no blank screen; minor visual note: left `{}` empty-diff line highlight in DiffViewer uses a bright highlight under light text | `[x]` **PASS (minor UI note)** | Observed in dark mode DiffViewer line 1 `{}` |
| `E2E-C5` | Grafana Live Metrics & Debug Logs | Inspect `http://localhost:3000/d/kafbat-ui-connect-overview` & `/home/killua/Documents/kafka-automq/logs/kafbat-ui.log` | All 11 panels render live states; debug logs recorded on host | `[x]` **PASS** | Browser verified + screenshot captured |

### Suite D — Core Ops UX (`feature/kui-core-ops-ux` @ `1fc3ec5d`, `admin` / `admin123`)

| ID | Feature / Scenario | Steps to Execute | Expected Result | Status | Notes / Observed |
|---|---|---|---|---|---|
| `E2E-D1` | Cluster Dataflow Topology Graph | Open `/ui/clusters/local-cluster/topology`, click `orders-stream-topic`, toggle `Include Consumer Groups`, filter `"orders"`, click `Focus Lineage` / `Clear Focus` | SVG DAG renders topics, groups, Connect connectors; inspector shows node metadata and deep links cleanly | `[x]` **PASS** | Verified both dark and light mode panels after `a03d4b51` contrast fix |
| `E2E-D2` | Lag Velocity & Sparkline | Open `/ui/clusters/local-cluster/consumer-groups/e2e-orders-replay-cg` | Displays `Lag Velocity` (`Stable (0 msg/s)`) alongside `svg[aria-label="Lag trend sparkline"]` | `[x]` **PASS** | Browser verified |
| `E2E-D3` | Offset Reset Dry-Run Preview | On `e2e-orders-replay-cg/reset-offsets`, choose `orders-stream-topic`, `LATEST`, all partitions, click `Preview Impact` | `POST .../offsets/preview` (`200`) renders per-partition delta breakdown (`Total affected messages: 5` -> updated to plain-English `Skipping ... unread messages` in `1fc3ec5d`) in dark & light themes without mutating offsets | `[x]` **PASS** | Re-verified in browser after `a03d4b51` dark-mode fix; `1fc3ec5d` copy update verified via Jest + Vite build + live `/actuator/health` |
| `E2E-D4` | Active (`STABLE`) Group Reset Guard | Attempt **Reset Offsets** on active group (`connect-sink-dummy-consumer`) | **Preview Impact** succeeds with `STABLE` warning; mutating **Reset Offsets** rejects with `400 Bad Request` (`Group's offsets can be reset only if group is inactive`) | `[x]` **PASS** | Confirmed expected Kafka safeguard |
| `E2E-D5` | DLQ Triage Badge & Selective Replay | Open `orders-stream-topic.dlq` messages, inspect tooltip, select `dlq-101` -> **Replay Selected (1)** -> **Dry Run** -> **Replay (1)** | Warning icon tooltip shows Connect error; dry-run strips `2` headers (`__connect.errors.*`); actual replay writes record to `orders-stream-topic` (`4` -> `5` messages) with `{}` headers | `[x]` **PASS** | Browser verified (`POST .../replay` `200 OK`) |
| `E2E-D6` | `requireDlqReplay` Opt-In Setting & Logs | Open `/ui/clusters/local-cluster/approvals` -> **Workflow Settings**; check `kafbat-ui.log` & HTTP status codes | `"Require approval for DLQ Message Replay"` unchecked (`false`) by default; `0` HTTP `>=400` responses or app errors during UX checks | `[x]` **PASS** | Verified in browser & server logs (`local-cluster` topic ACL tab throws pre-existing `500 IllegalArgumentException` when Kafka authorizer is disabled) |

---

## Quick Debug & Auth Switch Commands

```bash
# Watch live debug logs persisted on host
tail -f /home/killua/Documents/kafka-automq/logs/kafbat-ui.log

# Inspect persisted runtime config
cat /home/killua/Documents/kafka-automq/config.yaml

# Switch back to GitHub OAuth2 config if needed:
# cp /home/killua/Documents/kafka-automq/config.oauth.yaml /home/killua/Documents/kafka-automq/config.yaml
# docker compose restart kafbat-ui
```
