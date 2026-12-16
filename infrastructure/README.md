# Local infrastructure

One Compose project (`lakeql-infra`) for the local test services. `compose.yaml` includes the stack files, and every service sits behind a profile. Select stacks with `COMPOSE_PROFILES`.

```text
infrastructure/
  compose.yaml     # project, shared network, include of the stack files
  clickhouse/      # profile: clickhouse
```

Services used by several stacks (`shared/`) and the `trino/` and `duckdb/` stacks are added later. Minitrino (`pnpm mt:*`) is separate and unchanged.

## Commands

```bash
COMPOSE_PROFILES=clickhouse pnpm infra:up      # start and wait until healthy
COMPOSE_PROFILES=clickhouse pnpm infra:restart
COMPOSE_PROFILES=clickhouse pnpm infra:down    # stop and remove containers (and their data)
COMPOSE_PROFILES=clickhouse pnpm infra:clean   # same, plus volumes
```

Requires Docker Compose 2.20 or later (`include`).

## Host ports

| Port | Service                 |
| ---- | ----------------------- |
| 8123 | ClickHouse HTTP (local) |

Override with `CLICKHOUSE_HTTP_PORT`. See `clickhouse/.env.example` for all variables.
