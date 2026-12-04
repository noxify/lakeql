/**
 * This oracle owns `calculatePageInfo`'s promise that its page numbers and row
 * window describe real pages of `totalCount` rows, checked on the object that
 * `calculatePageInfo` returns. It owns
 * `src/calculate-page-info.ts#calculatePageInfo`.
 *
 * ```ts
 * calculatePageInfo({ totalCount: 25, perPage: 10, page: 3 })
 *   // → rows 20 to 24, hasNext false, previousPage 2: the last page is short
 * calculatePageInfo({ totalCount: 25, perPage: 10, page: 7 })
 *   // → hasNext false, previousPage 3: a page past the end links back to the last real page
 * calculatePageInfo({ totalCount: 0, perPage: 10 })
 *   // → maxPages 0, no next and no previous page
 * ```
 *
 * The result is a set of numbers, so a reader can only check it against the
 * rows it describes. The model lists the rows `0 … totalCount - 1`, cuts them
 * into pages of `perPage` rows, and says which page holds which rows. The
 * driver asks production for every page from the first to the last, and then
 * follows `nextPage` from the first page, and the check compares what the
 * windows cover and where the links lead.
 *
 * - tiling: for every `totalCount`, `perPage` and page, `maxPages` is the
 *   number of pages that hold a row, `limit` is `perPage`, `offset` is
 *   `null` on page 1 and `(page - 1) * perPage` after it, and the windows
 *   `[offset, offset + limit)` of pages 1 to `maxPages`, cut at `totalCount`,
 *   cover every row once and in order. Authority: the JSDoc of
 *   `calculatePageInfo` and the tests of `calculate-page-info.test.ts`.
 * - navigation: for every `totalCount`, `perPage` and page, `hasNext` holds
 *   exactly when a later page holds a row, `nextPage` is then `page + 1` and
 *   otherwise `null`, and following `nextPage` from page 1 visits pages 1 to
 *   `maxPages` once each (page 1 alone when there is no row). Authority: the
 *   tests "first page", "middle page", "last page".
 * - previous page: for every `totalCount`, `perPage` and page, `previousPage`
 *   is `page - 1` clamped to `maxPages`, and `null` on page 1 and when there
 *   is no page; `hasPrevious` holds exactly when `previousPage` is not
 *   `null`. Decision by Marcus Reinhardt (GitHub noxify), 2026-12-03: a page
 *   past the end links back to the last page that exists.
 * - echo: for every `totalCount`, `perPage` and page, the result has exactly
 *   the nine documented fields, `currentPage` is the page or 1 when omitted,
 *   `totalCount` is the input, and the call does not throw. Authority: the
 *   JSDoc ("defaults to 1") and the tests.
 *
 * The histories draw `totalCount` from 0 to 100, `perPage` from 1 to 12 and
 * `page` from 1 to 15 or leave it out, so the last page is short, full, or
 * missing, and the page asked for is before, at or past it.
 *
 * Limits. Only whole numbers in the range that `validatePaging` lets through
 * are generated: `page` and `perPage` of at least 1, a `totalCount` of at
 * least 0. What the function returns for `perPage: 0`, a fractional or
 * negative page, or `NaN` is not promised.
 */
import { differs, oracleProperty, pass } from "@tanstack/oracles"
import type {
  Observation,
  OraclePropertyOptions,
  Verdict,
} from "@tanstack/oracles"
import * as fc from "fast-check"

import { calculatePageInfo } from "../src/calculate-page-info"

/** `page` 0 stands for "omitted". */
interface History {
  totalCount: number
  perPage: number
  page: number
}
interface Plan {
  totalCount: number
  perPage: number
  page: number | undefined
}

interface Window {
  offset: number | null
  limit: number
  maxPages: number
}
interface Expected {
  /** Pages that hold a row. */
  pageCount: number
  currentPage: number
  hasNext: boolean
  previousPage: number | null
  /** The pages the walk from page 1 visits. */
  walk: number[]
  /** Every row index, in order. */
  rows: number[]
  states: string[]
}

const FIELDS = [
  "currentPage",
  "hasNext",
  "hasPrevious",
  "limit",
  "maxPages",
  "nextPage",
  "offset",
  "previousPage",
  "totalCount",
]

const historyArb: fc.Arbitrary<History> = fc.record({
  page: fc.integer({ max: 15, min: 0 }),
  perPage: fc.integer({ max: 12, min: 1 }),
  totalCount: fc.integer({ max: 100, min: 0 }),
})

// ---------------------------------------------------------------------------
// The model: rows cut into pages.
// ---------------------------------------------------------------------------

/** The row indices that page `page` holds. */
function rowsOfPage(
  totalCount: number,
  perPage: number,
  page: number
): number[] {
  const rows: number[] = []
  for (
    let row = (page - 1) * perPage;
    row < Math.min(page * perPage, totalCount);
    row += 1
  ) {
    rows.push(row)
  }
  return rows
}

function model(plan: Plan): Expected {
  const { totalCount, perPage } = plan
  let pageCount = 0
  while (rowsOfPage(totalCount, perPage, pageCount + 1).length > 0) {
    pageCount += 1
  }
  const page = plan.page ?? 1
  const walk = Array.from({ length: Math.max(pageCount, 1) }, (_, i) => i + 1)
  const states = new Set<string>()
  if (plan.page === undefined) {
    states.add("page omitted")
  }
  if (pageCount === 0) {
    states.add("no rows")
  } else if (page > pageCount) {
    states.add("page past the end")
  } else if (page === pageCount) {
    states.add(
      rowsOfPage(totalCount, perPage, page).length === perPage
        ? "last page full"
        : "last page short"
    )
  } else if (page > 1) {
    states.add("page in the middle")
  }
  if (pageCount === 1) {
    states.add("a single page")
  }
  return {
    currentPage: page,
    hasNext: rowsOfPage(totalCount, perPage, page + 1).length > 0,
    pageCount,
    previousPage:
      page > 1 && pageCount > 0 ? Math.min(page - 1, pageCount) : null,
    rows: Array.from({ length: totalCount }, (_, i) => i),
    states: [...states],
    walk,
  }
}

// ---------------------------------------------------------------------------
// The driver
// ---------------------------------------------------------------------------

function driver(
  plan: Plan,
  observe: (checkpoint: string, value: unknown) => void
): void {
  const { totalCount, perPage } = plan
  try {
    observe(
      "info",
      calculatePageInfo(
        plan.page === undefined
          ? { perPage, totalCount }
          : { page: plan.page, perPage, totalCount }
      )
    )
    // Every page from the first to the last the model knows about.
    let pageCount = 0
    while (rowsOfPage(totalCount, perPage, pageCount + 1).length > 0) {
      pageCount += 1
    }
    const pages: Window[] = []
    for (let page = 1; page <= pageCount; page += 1) {
      const info = calculatePageInfo({ page, perPage, totalCount })
      pages.push({
        limit: info.limit,
        maxPages: info.maxPages,
        offset: info.offset,
      })
    }
    observe("pages", pages)
    // Follow nextPage from page 1.
    const walk: number[] = []
    let next: number | null = 1
    while (next !== null && walk.length <= pageCount + 1) {
      walk.push(next)
      next = calculatePageInfo({ page: next, perPage, totalCount }).nextPage
    }
    observe("walk", walk)
    observe("threw", null)
  } catch (error) {
    observe("threw", String(error))
  }
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

function observed(
  observations: readonly Observation[],
  checkpoint: string
): unknown {
  return observations.find((entry) => entry.checkpoint === checkpoint)?.value
}

function infoOf(observations: readonly Observation[]): Record<string, unknown> {
  return (observed(observations, "info") ?? {}) as Record<string, unknown>
}

function threwVerdict(
  law: string,
  observations: readonly Observation[]
): Verdict | undefined {
  return differs(
    "threw",
    law,
    observed(observations, "threw") ?? null,
    null,
    "production threw"
  )
}

function checkTiling(
  plan: Plan,
  observations: readonly Observation[],
  expected: Expected
): Verdict {
  const pages = (observed(observations, "pages") ?? []) as Window[]
  const covered = pages.flatMap((window) => {
    const start = window.offset ?? 0
    const rows: number[] = []
    for (
      let row = start;
      row < Math.min(start + window.limit, plan.totalCount);
      row += 1
    ) {
      rows.push(row)
    }
    return rows
  })
  return (
    threwVerdict("tiling", observations) ??
    differs(
      "maxPages",
      "tiling",
      infoOf(observations)["maxPages"],
      expected.pageCount,
      "maxPages is not the number of pages that hold a row"
    ) ??
    differs(
      "pages",
      "tiling",
      pages.map((window) => window.limit),
      pages.map(() => plan.perPage),
      "a limit is not perPage"
    ) ??
    differs(
      "pages",
      "tiling",
      pages.map((window) => window.offset),
      pages.map((_, index) => (index === 0 ? null : index * plan.perPage)),
      "an offset is not (page - 1) * perPage, or not null on page 1"
    ) ??
    differs(
      "pages",
      "tiling",
      covered,
      expected.rows,
      "the windows of the pages do not cover every row once and in order"
    ) ??
    pass
  )
}

function checkNavigation(
  _plan: Plan,
  observations: readonly Observation[],
  expected: Expected
): Verdict {
  const info = infoOf(observations)
  return (
    threwVerdict("navigation", observations) ??
    differs(
      "hasNext",
      "navigation",
      info["hasNext"],
      expected.hasNext,
      "hasNext does not tell whether a later page holds a row"
    ) ??
    differs(
      "nextPage",
      "navigation",
      info["nextPage"],
      expected.hasNext ? expected.currentPage + 1 : null,
      "nextPage is not page + 1, or not null on the last page"
    ) ??
    differs(
      "walk",
      "navigation",
      observed(observations, "walk"),
      expected.walk,
      "following nextPage from page 1 does not visit every page once"
    ) ??
    pass
  )
}

function checkPrevious(
  _plan: Plan,
  observations: readonly Observation[],
  expected: Expected
): Verdict {
  const info = infoOf(observations)
  return (
    threwVerdict("previous page", observations) ??
    differs(
      "previousPage",
      "previous page",
      info["previousPage"],
      expected.previousPage,
      "previousPage is not page - 1 clamped to the last page"
    ) ??
    differs(
      "hasPrevious",
      "previous page",
      info["hasPrevious"],
      expected.previousPage !== null,
      "hasPrevious does not follow previousPage"
    ) ??
    pass
  )
}

function checkEcho(
  plan: Plan,
  observations: readonly Observation[],
  expected: Expected
): Verdict {
  const info = infoOf(observations)
  return (
    threwVerdict("echo", observations) ??
    differs(
      "fields",
      "echo",
      Object.keys(info).toSorted(),
      FIELDS,
      "the result does not have exactly the documented fields"
    ) ??
    differs(
      "currentPage",
      "echo",
      info["currentPage"],
      expected.currentPage,
      "currentPage is not the page, or 1 when it is omitted"
    ) ??
    differs(
      "totalCount",
      "echo",
      info["totalCount"],
      plan.totalCount,
      "totalCount is not the input"
    ) ??
    differs(
      "limit",
      "echo",
      info["limit"],
      plan.perPage,
      "limit is not perPage"
    ) ??
    pass
  )
}

// ---------------------------------------------------------------------------
// Constructed histories
// ---------------------------------------------------------------------------

const constructed = [
  {
    enters: ["page omitted"],
    history: (): History => ({ page: 0, perPage: 10, totalCount: 100 }),
    name: "page omitted",
  },
  {
    enters: ["page in the middle"],
    history: (): History => ({ page: 5, perPage: 10, totalCount: 100 }),
    name: "a page in the middle",
  },
  {
    enters: ["last page short"],
    history: (): History => ({ page: 3, perPage: 10, totalCount: 25 }),
    name: "a short last page",
  },
  {
    enters: ["last page full"],
    history: (): History => ({ page: 3, perPage: 10, totalCount: 30 }),
    name: "a full last page",
  },
  {
    enters: ["page past the end"],
    history: (): History => ({ page: 7, perPage: 10, totalCount: 25 }),
    name: "a page past the end",
  },
  {
    enters: ["no rows"],
    history: (): History => ({ page: 4, perPage: 10, totalCount: 0 }),
    name: "no rows",
  },
  {
    enters: ["a single page"],
    history: (): History => ({ page: 1, perPage: 12, totalCount: 3 }),
    name: "a single page",
  },
] as const

const shared = {
  driver,
  histories: {
    arbitrary: historyArb,
    constructed: constructed.map((item) => ({
      build: item.history,
      enters: [...item.enters],
      name: item.name,
    })),
    fixedSeeds: [20_261_203],
    runs: 100,
    states: [
      "page omitted",
      "page in the middle",
      "last page short",
      "last page full",
      "page past the end",
      "no rows",
      "a single page",
    ],
  },
  model,
  resolve: (history: History): Plan => ({
    ...history,
    page: history.page === 0 ? undefined : history.page,
  }),
  reached: (_plan: Plan, _trace: readonly Observation[], expected: Expected) =>
    expected.states,
} satisfies Partial<OraclePropertyOptions<History, Expected, Plan>>

const lawLimits =
  "Only whole numbers that validatePaging lets through are generated: page and perPage of at least 1, totalCount of at least 0. The result for perPage 0, a fractional or negative page, or NaN is not promised."

function withInfo(
  trace: readonly Observation[],
  change: (info: Record<string, unknown>) => Record<string, unknown>
): readonly Observation[] {
  return trace.map((item) =>
    item.checkpoint === "info"
      ? { ...item, value: change(item.value as Record<string, unknown>) }
      : item
  )
}

oracleProperty<History, Expected, Plan>({
  ...shared,
  calibrations: [
    {
      corrupt: (trace) =>
        trace.map((item) =>
          item.checkpoint === "pages"
            ? {
                ...item,
                value: (item.value as Window[]).map((window, index) =>
                  index === 1
                    ? { ...window, offset: (window.offset ?? 0) + 1 }
                    : window
                ),
              }
            : item
        ),
      history: { constructed: "a short last page" },
      law: "tiling",
      name: "a window starts one row late",
    },
    {
      corrupt: (trace) =>
        withInfo(trace, (info) => ({
          ...info,
          maxPages: (info["maxPages"] as number) + 1,
        })),
      history: { constructed: "a short last page" },
      law: "tiling",
      name: "a page too many",
    },
  ],
  check: checkTiling,
  id: "page-info tiling",
  law: {
    authority:
      "packages/helpers/src/calculate-page-info.ts: the JSDoc; packages/helpers/tests/calculate-page-info.test.ts: the first, middle and last page tests; packages/datasource/src/validation/paging.ts: the values that reach it.",
    limits: lawLimits,
    statement:
      "For every totalCount, perPage and page, maxPages is the number of pages that hold a row, limit is perPage, offset is null on page 1 and (page - 1) * perPage after it, and the windows of pages 1 to maxPages cover every row once and in order.",
  },
  owns: ["src/calculate-page-info.ts#calculatePageInfo"],
})

oracleProperty<History, Expected, Plan>({
  ...shared,
  calibrations: [
    {
      corrupt: (trace) =>
        trace.map((item) =>
          item.checkpoint === "walk"
            ? { ...item, value: (item.value as number[]).slice(0, -1) }
            : item
        ),
      history: { constructed: "a short last page" },
      law: "navigation",
      name: "the walk stops one page early",
    },
    {
      corrupt: (trace) =>
        withInfo(trace, (info) => ({ ...info, hasNext: !info["hasNext"] })),
      history: { constructed: "a short last page" },
      law: "navigation",
      name: "hasNext is wrong",
    },
  ],
  check: checkNavigation,
  id: "page-info navigation",
  law: {
    authority:
      "packages/helpers/tests/calculate-page-info.test.ts: the first, middle and last page tests.",
    limits: lawLimits,
    statement:
      "For every totalCount, perPage and page, hasNext holds exactly when a later page holds a row, nextPage is then page + 1 and otherwise null, and following nextPage from page 1 visits pages 1 to maxPages once each, or page 1 alone when there is no row.",
  },
  owns: ["src/calculate-page-info.ts#calculatePageInfo"],
})

oracleProperty<History, Expected, Plan>({
  ...shared,
  calibrations: [
    {
      corrupt: (trace) =>
        withInfo(trace, (info) => ({ ...info, previousPage: 1 })),
      history: { constructed: "a page in the middle" },
      law: "previous page",
      name: "previousPage is the first page",
    },
    {
      corrupt: (trace) =>
        withInfo(trace, (info) => ({ ...info, hasPrevious: false })),
      history: { constructed: "a page in the middle" },
      law: "previous page",
      name: "hasPrevious disagrees with previousPage",
    },
  ],
  check: checkPrevious,
  id: "page-info previous page",
  law: {
    authority:
      "Decision by Marcus Reinhardt (GitHub noxify), 2026-12-03: a page past the end links back to the last page that exists. packages/helpers/tests/calculate-page-info.test.ts: the middle and last page tests.",
    limits: lawLimits,
    statement:
      "For every totalCount, perPage and page, previousPage is page - 1 clamped to maxPages, and null on page 1 and when there is no page, and hasPrevious holds exactly when previousPage is not null.",
  },
  owns: ["src/calculate-page-info.ts#calculatePageInfo"],
})

oracleProperty<History, Expected, Plan>({
  ...shared,
  calibrations: [
    {
      corrupt: (trace) =>
        withInfo(trace, (info) => ({
          ...info,
          currentPage: (info["currentPage"] as number) + 1,
        })),
      history: { constructed: "page omitted" },
      law: "echo",
      name: "currentPage is off by one",
    },
    {
      corrupt: (trace) => withInfo(trace, (info) => ({ ...info, extra: true })),
      history: { constructed: "page omitted" },
      law: "echo",
      name: "an undocumented field",
    },
  ],
  check: checkEcho,
  id: "page-info echo",
  law: {
    authority:
      "packages/helpers/src/calculate-page-info.ts: the JSDoc, page defaults to 1; packages/helpers/tests/calculate-page-info.test.ts.",
    limits: lawLimits,
    statement:
      "For every totalCount, perPage and page, the result has exactly the nine documented fields, currentPage is the page or 1 when it is omitted, totalCount and limit are the inputs, and the call does not throw.",
  },
  owns: ["src/calculate-page-info.ts#calculatePageInfo"],
})
