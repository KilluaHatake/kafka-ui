# Kafbat UI Fork Docs & Continuation Index

Documentation and technical specifications for extending work across machines on [`KilluaHatake/kafka-ui`](https://github.com/KilluaHatake/kafka-ui) (synced with `kafbat/kafka-ui:main` at `ce0a7b24`, `#1866`).

---

## Documents in This Folder

| Document | Purpose |
|---|---|
| [`specs/modernization_design_spec.md`](./specs/modernization_design_spec.md) | Two-branch modernization architecture (`feature/kui-core-ops-ux` **done**, `feature/kui-flink-redpanda-workbench` **next**) |
| [`specs/kafbat_ui_enhancements_research_spec.md`](./specs/kafbat_ui_enhancements_research_spec.md) | Deep architecture, APIs, metrics catalog, RBAC/security hardening, and modified file inventory |
| [`specs/kafbat_ui_upstream_pr_spec.md`](./specs/kafbat_ui_upstream_pr_spec.md) | Commit-by-commit guide for splitting PRs 1–9 cleanly upstream against `kafbat/kafka-ui:main` |
| [`E2E_TEST_REPORT.md`](./E2E_TEST_REPORT.md) | Full automated + browser E2E matrix across foundation and Core Ops UX suites (`Suites A–D`) |
| [`TEST_STACK_README.md`](./TEST_STACK_README.md) | Local Docker Compose multi-broker, 3x Connect, OpenLDAP, Prometheus, and Grafana test stack guide |

---

## Branch Roadmap & Handoff Status

1. **Enterprise Foundation (`feature/kui-connect-prometheus-metrics`) — Completed & Synced**
   - 18 `kafka_connect_*` Prometheus gauges, Dynamic Schema-Driven Connect Form + fuzzy plugin search, compacted topic-backed Approval Workflows (`__kui-approval-requests`), dynamic `config.yaml` persistence fixes, dark mode, and security hardening.
2. **Branch 1 (`feature/kui-core-ops-ux`) — Completed & E2E Verified**
   - Cluster Dataflow Topology Graph (`/topology`)
   - Consumer Offset Reset Dry-Run Preview & Lag Velocity ETA (`/consumer-groups/{group}/reset-offsets` & Details)
   - DLQ Triage Badge & Selective Message Replay (`/topics/{topic}/messages` + opt-in `requireDlqReplay` Workflow Setting)
3. **Branch 2 (`feature/kui-flink-redpanda-workbench`) — Next Up**
   - Create branch off `feature/kui-core-ops-ux` (or `feature/kui-connect-prometheus-metrics`) and follow **Section 3** of [`specs/modernization_design_spec.md`](./specs/modernization_design_spec.md):
     - Optional `kafka.clusters[].flink` (JobManager monitor, cancel/savepoint with `FLINK_JOB_ACTION`, optional SQL Gateway runner)
     - Optional `kafka.clusters[].redpandaConnect[]` (Streams `--watcher` monitor + read-only/ephemeral YAML workbench on `:4195`, `KafkaConfigSanitizer`, `TopologyContributor`, `REDPANDA_STREAM_MUTATION`)

---

## Quick Verification Commands (On Your Laptop)

```bash
# Backend Checkstyle & unit tests (no Docker/TypeSpec codegen needed unless touching contract-typespec)
./gradlew :api:checkstyleMain :api:checkstyleTest :api:test \
  -x :contract-typespec:installDependencies_api \
  -x :contract-typespec:generateOpenApi_api

# Frontend typecheck, lint, Jest & production bundle
cd frontend && npm run tsc && npm run lint:CI && npx jest --watchAll=false && npx vite build

# Build fat JAR + custom Docker image (see ../BUILDING_DOCKER.md for details)
./gradlew clean build -Pinclude-frontend=true -x test
JAR_FILE=$(cd api && ls build/libs/api-*.jar | grep -v -- '-plain\.jar$' | head -n 1)
docker build -t kafbat-ui:dev -f api/Dockerfile --build-arg JAR_FILE="${JAR_FILE}" api
```
