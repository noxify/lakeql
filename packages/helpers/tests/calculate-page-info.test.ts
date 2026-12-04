import { describe, expect, it } from "vitest"

import { calculatePageInfo } from "../src/calculate-page-info"

describe(calculatePageInfo, () => {
  it("should calculate page info correctly with default page", () => {
    const result = calculatePageInfo({
      perPage: 10,
      totalCount: 100,
    })

    expect(result).toStrictEqual({
      currentPage: 1,
      hasNext: true,
      hasPrevious: false,
      limit: 10,
      maxPages: 10,
      nextPage: 2,
      offset: null,
      previousPage: null,
      totalCount: 100,
    })
  })

  it("should calculate page info correctly for first page", () => {
    const result = calculatePageInfo({
      page: 1,
      perPage: 10,
      totalCount: 100,
    })

    expect(result).toStrictEqual({
      currentPage: 1,
      hasNext: true,
      hasPrevious: false,
      limit: 10,
      maxPages: 10,
      nextPage: 2,
      offset: null,
      previousPage: null,
      totalCount: 100,
    })
  })

  it("should calculate page info correctly for middle page", () => {
    const result = calculatePageInfo({
      page: 5,
      perPage: 10,
      totalCount: 100,
    })

    expect(result).toStrictEqual({
      currentPage: 5,
      hasNext: true,
      hasPrevious: true,
      limit: 10,
      maxPages: 10,
      nextPage: 6,
      offset: 40,
      previousPage: 4,
      totalCount: 100,
    })
  })

  it("should calculate page info correctly for last page", () => {
    const result = calculatePageInfo({
      page: 10,
      perPage: 10,
      totalCount: 100,
    })

    expect(result).toStrictEqual({
      currentPage: 10,
      hasNext: false,
      hasPrevious: true,
      limit: 10,
      maxPages: 10,
      nextPage: null,
      offset: 90,
      previousPage: 9,
      totalCount: 100,
    })
  })

  it("should handle non-even division of pages", () => {
    const result = calculatePageInfo({
      page: 10,
      perPage: 10,
      totalCount: 95,
    })

    expect(result).toStrictEqual({
      currentPage: 10,
      hasNext: false,
      hasPrevious: true,
      limit: 10,
      maxPages: 10,
      nextPage: null,
      offset: 90,
      previousPage: 9,
      totalCount: 95,
    })
  })

  it("should handle zero total count", () => {
    const result = calculatePageInfo({
      page: 1,
      perPage: 10,
      totalCount: 0,
    })

    expect(result).toStrictEqual({
      currentPage: 1,
      hasNext: false,
      hasPrevious: false,
      limit: 10,
      maxPages: 0,
      nextPage: null,
      offset: null,
      previousPage: null,
      totalCount: 0,
    })
  })

  it("should link a page past the end back to the last page", () => {
    const result = calculatePageInfo({
      page: 5,
      perPage: 10,
      totalCount: 20,
    })

    expect(result).toStrictEqual({
      currentPage: 5,
      hasNext: false,
      hasPrevious: true,
      limit: 10,
      maxPages: 2,
      nextPage: null,
      offset: 40,
      previousPage: 2,
      totalCount: 20,
    })
  })

  it("should have no previous page when there are no pages", () => {
    const result = calculatePageInfo({ page: 3, perPage: 10, totalCount: 0 })

    expect(result).toMatchObject({
      hasPrevious: false,
      maxPages: 0,
      previousPage: null,
    })
  })
})
