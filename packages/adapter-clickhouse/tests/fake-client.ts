import type { ClickHouseClient } from "@clickhouse/client"
import { vi } from "vitest"

export interface FakeResultSet {
  json: ReturnType<typeof vi.fn>
  stream: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
}

export interface FakeClient {
  query: ReturnType<typeof vi.fn>
  command: ReturnType<typeof vi.fn>
  insert: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
}

/** Result set whose `json()` resolves `rows` and whose `stream()` yields them in one chunk. */
export function fakeResultSet(
  rows: Record<string, unknown>[] = []
): FakeResultSet {
  return {
    json: vi.fn(async () => rows),
    stream: vi.fn(async function* stream() {
      yield rows.map((row) => ({ json: () => row }))
    }),
    close: vi.fn(),
  }
}

/** Fake client whose `query()` resolves a fresh result set of `rows`. */
export function createFakeClient(
  rows: Record<string, unknown>[] = []
): FakeClient {
  return {
    query: vi.fn(async () => fakeResultSet(rows)),
    command: vi.fn(async () => ({ query_id: "q" })),
    insert: vi.fn(async () => ({ executed: true, query_id: "q" })),
    close: vi.fn().mockResolvedValue(null),
  }
}

/** Views the fake as the client type the data source expects. */
export function asClient(client: FakeClient): ClickHouseClient {
  return client as unknown as ClickHouseClient
}
