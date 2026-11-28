# Building Custom Docker Images for Kafbat UI

This guide explains how to compile Kafbat UI from source and build custom Docker container images across different host operating systems (macOS, Linux, Windows) and target CPU architectures (`linux/amd64`, `linux/arm64`, or multi-arch).

---

## Prerequisites

- **JDK 25+** (see [`.java-version`](.java-version))
- **Docker** installed and running (Docker Desktop, Docker Engine, Colima, OrbStack, or Rancher Desktop)
- **Node.js (v22+) & pnpm (v10+)**: By default, `local_node = false` in [`gradle.properties`](gradle.properties) lets Gradle download and manage Node/pnpm automatically (required by CI). If you already have Node 22+ and pnpm 10+ installed locally and want faster local builds, pass `-Plocal_node=true`.

### Configure `JAVA_HOME` by Host OS

Ensure `JAVA_HOME` points to JDK 25 before running Gradle (especially if another JDK such as 11 or 17 is first on your `PATH`):

- **macOS (Apple Silicon, Homebrew):**
  ```bash
  export JAVA_HOME="/opt/homebrew/opt/openjdk@25"
  ```
- **macOS (Intel, Homebrew):**
  ```bash
  export JAVA_HOME="/usr/local/opt/openjdk@25"
  ```
- **macOS (Framework / Oracle / Temurin JDK):**
  ```bash
  export JAVA_HOME="$(/usr/libexec/java_home -v 25)"
  ```
- **Linux (apt / tarball / SDKMAN):**
  ```bash
  export JAVA_HOME="/usr/lib/jvm/java-25-openjdk-amd64"
  # Or with SDKMAN: sdk use java 25-tem
  ```
- **Windows (PowerShell):**
  ```powershell
  $env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-25"
  ```
  *(If using WSL2 or Git Bash on Windows, follow the Linux commands above.)*

---

## 1. Build Application JAR with Bundled Frontend

Kafbat UI packages both the Spring Boot WebFlux backend and the compiled React frontend into a single executable fat JAR. Run Gradle with `-Pinclude-frontend=true` to compile the TypeSpec API contracts, build the React web application, and package all static assets into the JAR.

### macOS / Linux / Git Bash / WSL2

```bash
./gradlew clean build -Pinclude-frontend=true -x test
```

### Windows (PowerShell)

```powershell
.\gradlew.bat clean build -Pinclude-frontend=true -x test
```

*(Append `-Plocal_node=true` if you already have `node` 22+ and `pnpm` 10+ installed locally and want to skip Gradle's Node/pnpm download.)*

Gradle produces two JARs in `api/build/libs/`:
- `api/build/libs/api-<version>.jar` — the executable Spring Boot fat JAR (e.g., `api/build/libs/api-0.0.1-SNAPSHOT.jar`)
- `api/build/libs/api-<version>-plain.jar` — non-executable library JAR (**do not** pass this to Docker)

---

## 2. Build the Docker Image

### Important Notes on Build Context & `JAR_FILE`

When building with [`api/Dockerfile`](api/Dockerfile):
- The Docker build context is **`api`** (the last argument), **not** the repository root `.`.
- Therefore, `--build-arg JAR_FILE=...` **must be relative to `api/`** (e.g. `build/libs/api-<version>.jar`), **not** `api/build/libs/...`.
- Passing `api/build/libs/...` with context `api` causes Docker to look for `api/api/build/libs/...` and fail with:
  ```text
  COPY failed: file not found in build context: stat api/build/libs/api-<version>.jar: file does not exist
  ```

| Format | Build Command Snippet | Result |
| :--- | :--- | :--- |
| ❌ **Incorrect** | `--build-arg JAR_FILE=api/build/libs/api-<version>.jar api` | Fails (`api/api/build/libs/...` not found) |
| ✅ **Correct** | `--build-arg JAR_FILE="${JAR_FILE}" api` | Succeeds (resolves dynamically to `build/libs/api-<version>.jar`) |

- **Dynamically resolving the JAR**: Avoid hardcoding version numbers (like `0.0.1-SNAPSHOT`). In Gradle, `api/build/libs/` contains both the runnable fat JAR and a `-plain.jar` library JAR. Note that `api-*-plain.jar` sorts alphabetically before `api-*.jar` (`-` precedes `.`), so filter out `-plain.jar`:

  - **macOS / Linux (bash/zsh):**
    ```bash
    JAR_FILE=$(cd api && ls build/libs/api-*.jar | grep -v -- '-plain\.jar$' | head -n 1)
    ```
  - **Windows (PowerShell):**
    ```powershell
    $JAR_FILE = "build/libs/" + (Get-ChildItem api/build/libs/api-*.jar -Exclude *-plain.jar | Select-Object -First 1 -ExpandProperty Name)
    ```

[`api/Dockerfile`](api/Dockerfile) uses `azul/zulu-openjdk-alpine`, which publishes a multi-architecture manifest supporting both **`linux/amd64`** and **`linux/arm64`**.

---

### Option A: Using the Docker CLI (Recommended)

#### 1. Native Host Platform (Default)

Builds for the architecture of your local Docker engine (`linux/arm64` on Apple Silicon / ARM64 servers, `linux/amd64` on Intel / x86_64 machines).

**macOS / Linux:**
```bash
JAR_FILE=$(cd api && ls build/libs/api-*.jar | grep -v -- '-plain\.jar$' | head -n 1)

docker build \
  -t kafbat-ui:dev \
  -f api/Dockerfile \
  --build-arg JAR_FILE="${JAR_FILE}" \
  api
```

**Windows (PowerShell):**
```powershell
$JAR_FILE = "build/libs/" + (Get-ChildItem api/build/libs/api-*.jar -Exclude *-plain.jar | Select-Object -First 1 -ExpandProperty Name)

docker build `
  -t kafbat-ui:dev `
  -f api/Dockerfile `
  --build-arg JAR_FILE="$JAR_FILE" `
  api
```

#### 2. Cross-Platform Build for `linux/amd64` (e.g., from Apple Silicon Mac to x86_64 Servers)

**macOS / Linux:**
```bash
JAR_FILE=$(cd api && ls build/libs/api-*.jar | grep -v -- '-plain\.jar$' | head -n 1)

docker build --platform linux/amd64 \
  -t kafbat-ui:dev \
  -f api/Dockerfile \
  --build-arg JAR_FILE="${JAR_FILE}" \
  api
```

**Windows (PowerShell):**
```powershell
$JAR_FILE = "build/libs/" + (Get-ChildItem api/build/libs/api-*.jar -Exclude *-plain.jar | Select-Object -First 1 -ExpandProperty Name)

docker build --platform linux/amd64 `
  -t kafbat-ui:dev `
  -f api/Dockerfile `
  --build-arg JAR_FILE="$JAR_FILE" `
  api
```

#### 3. Cross-Platform Build for `linux/arm64` (e.g., from x86_64 Linux/Windows to AWS Graviton / ARM64)

```bash
JAR_FILE=$(cd api && ls build/libs/api-*.jar | grep -v -- '-plain\.jar$' | head -n 1)

docker build --platform linux/arm64 \
  -t kafbat-ui:dev \
  -f api/Dockerfile \
  --build-arg JAR_FILE="${JAR_FILE}" \
  api
```

> [!NOTE]
> Cross-architecture builds require QEMU/binfmt emulation (enabled by default in Docker Desktop, OrbStack, and Colima; on Linux hosts, you may need `docker run --privileged --rm tonistiigi/binfmt --install all`).

#### 4. Multi-Architecture Build & Push (`linux/amd64` + `linux/arm64`) with Buildx

To build and publish a single multi-arch image manifest to a container registry (requires the `docker buildx` plugin):

```bash
JAR_FILE=$(cd api && ls build/libs/api-*.jar | grep -v -- '-plain\.jar$' | head -n 1)

docker buildx create --name multiarch --use 2>/dev/null || docker buildx use multiarch

docker buildx build --platform linux/amd64,linux/arm64 \
  -t <your-registry-host>/kafbat-ui:<tag> \
  -f api/Dockerfile \
  --build-arg JAR_FILE="${JAR_FILE}" \
  --push \
  api
```

*(Note: Classic Docker image stores cannot `--load` a multi-architecture manifest list locally; use `--push` to a registry, or build single `--platform` targets locally.)*

---

### Option B: Using Gradle (Automated Native Build)

Gradle includes `buildDockerImageTask` in [`api/build.gradle`](api/build.gradle) to build and register the Docker image directly with the local Docker daemon (using the daemon's native platform):

```bash
./gradlew clean build -Pinclude-frontend=true -Pbuild-docker-images=true -x test
```

This builds the complete JAR and produces a local Docker image tagged as:
```
ghcr.io/kafbat/kafka-ui:<version>
```
*(e.g., `ghcr.io/kafbat/kafka-ui:0.0.1-SNAPSHOT`)*

### Option C: Alternative Local Dockerfile (`Dockerfile.local`)

If you prefer a Debian-based `eclipse-temurin:25` image instead of Alpine/Zulu, [`Dockerfile.local`](Dockerfile.local) expects the **repository root `.`** as the build context:

```bash
JAR_FILE=$(ls api/build/libs/api-*.jar | grep -v -- '-plain\.jar$' | head -n 1)
docker build -t kafbat-ui:dev -f Dockerfile.local --build-arg JAR_FILE="${JAR_FILE}" .
```

---

## 3. Verify & Run the Custom Docker Image

Verify the built image architecture:
```bash
docker inspect --format '{{.Os}}/{{.Architecture}} {{json .RepoTags}}' kafbat-ui:dev
```

### Quick Run
```bash
docker run -it -p 8080:8080 \
  -e DYNAMIC_CONFIG_ENABLED=true \
  -e SWAGGER_UI_ENABLED=true \
  kafbat-ui:dev
```
Access the UI in your browser at `http://localhost:8080`.

### Run with a Custom Configuration File

**macOS / Linux:**
```bash
docker run -it -p 8080:8080 \
  -e DYNAMIC_CONFIG_ENABLED=true \
  -v "$(pwd)/config.yml:/etc/kafkaui/dynamic_config.yaml" \
  kafbat-ui:dev
```

**Windows (PowerShell):**
```powershell
docker run -it -p 8080:8080 `
  -e DYNAMIC_CONFIG_ENABLED=true `
  -v "${PWD}/config.yml:/etc/kafkaui/dynamic_config.yaml" `
  kafbat-ui:dev
```

---

## 4. Tag & Push or Export Offline Tarball

### Push to a Container Registry

```bash
# Tag for your target registry
docker tag kafbat-ui:dev <your-registry-host>/kafbat-ui:<tag>

# Push to your registry
docker push <your-registry-host>/kafbat-ui:<tag>
```

---

### End-to-End Workflow: Export and Deploy to Remote EC2 / VM via Tarball

For deployments on remote EC2 instances (e.g. internal instances accessed via VPN) or air-gapped hosts without direct registry access:

#### Step 1: Compile the Fat JAR with Bundled Frontend
```bash
export JAVA_HOME="/opt/homebrew/opt/openjdk@25"
./gradlew clean build -Pinclude-frontend=true -x test
```

#### Step 2: Build the Target Docker Image
Determine your target EC2 instance CPU architecture:
- **x86_64 / Intel / AMD (e.g., `t3`, `m5`, `c5`)**: Use `--platform linux/amd64`
- **ARM64 / AWS Graviton (e.g., `t4g`, `c6g`, `c7g`, `m7g`)**: Use `--platform linux/arm64`

**macOS / Linux:**
```bash
# Dynamically resolve JAR path relative to the 'api' build context
JAR_FILE=$(cd api && ls build/libs/api-*.jar | grep -v -- '-plain\.jar$' | head -n 1)

docker build --platform linux/amd64 \
  -t kafbat-ui:dev \
  -f api/Dockerfile \
  --build-arg JAR_FILE="${JAR_FILE}" \
  api
```

**Windows (PowerShell):**
```powershell
$JAR_FILE = "build/libs/" + (Get-ChildItem api/build/libs/api-*.jar -Exclude *-plain.jar | Select-Object -First 1 -ExpandProperty Name)

docker build --platform linux/amd64 `
  -t kafbat-ui:dev `
  -f api/Dockerfile `
  --build-arg JAR_FILE="$JAR_FILE" `
  api
```

#### Step 3: Export to Compressed Tarball
Piping to `gzip` compresses the tarball from ~380 MB down to ~130 MB, drastically speeding up transfer times over VPN / SSH:

```bash
# Save compressed archive (recommended)
docker save kafbat-ui:dev | gzip > kafbat-ui-dev.tar.gz

# Or save as uncompressed tar:
# docker save kafbat-ui:dev -o kafbat-ui-dev.tar
```

#### Step 4: Transfer to EC2 via SCP
```bash
scp -i /path/to/ec2-key.pem kafbat-ui-dev.tar.gz ec2-user@<ec2-private-ip>:~/
```

#### Step 5: Load and Run Container on EC2
SSH into the EC2 instance:

```bash
# 1. Load the Docker image from tarball
docker load -i kafbat-ui-dev.tar.gz

# 2. Verify the image is loaded
docker images kafbat-ui:dev

# 3. Run Kafbat UI container
docker run -d \
  --name kafbat-ui \
  --restart unless-stopped \
  -p 8080:8080 \
  -e DYNAMIC_CONFIG_ENABLED=true \
  -e KAFKA_CLUSTERS_0_NAME=prod \
  -e KAFKA_CLUSTERS_0_BOOTSTRAPSERVERS="kafka-broker-1:9092,kafka-broker-2:9092" \
  kafbat-ui:dev
```
