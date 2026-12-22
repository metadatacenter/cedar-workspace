import { describe, expect, it } from "vitest";
import {
  applyListingFilters,
  dateBounds,
  dateValue,
  emptyFilters,
  filterQuery,
  filtersFromParams,
  parseDate,
} from "./listing-filters";

describe("Workspace filters", () => {
  it.each([
    ["today", "2026-01-03", "2026-01-03"],
    ["week", "2025-12-28", "2026-01-03"],
    ["month", "2025-12-05", "2026-01-03"],
    ["year", "2026-01-01", "2026-01-03"],
    ["last-year", "2025-01-01", "2025-12-31"],
  ] as const)(
    "resolves %s across year boundaries",
    (modified, after, before) => {
      expect(
        dateBounds({ types: [], modified }, new Date(2026, 0, 3, 12)),
      ).toEqual({ after, before });
    },
  );
  it("keeps multiple types, removes duplicates and invalid URL types", () => {
    expect(
      filtersFromParams(
        new URLSearchParams({ resource_types: "field,folder,field,invalid,value-domain" }),
      ).types,
    ).toEqual(["folder", "field"]);
  });
  it("preserves explicit narrow legacy filters without adding value-constraint", () => {
    const query = new URLSearchParams();
    applyListingFilters(query, new URLSearchParams({ resource_types: "field,element" }));
    expect(query.get("resource_types")).toBe("element,field");
    const legacyFive = new URLSearchParams();
    applyListingFilters(
      legacyFive,
      new URLSearchParams({ resource_types: "folder,template,element,field,instance" }),
    );
    expect(legacyFive.get("resource_types")).toBe("folder,template,element,field,instance");
  });
  it("accepts value-constraint in explicit and mixed type filters", () => {
    expect(
      filtersFromParams(new URLSearchParams({ resource_types: "value-constraint" })).types,
    ).toEqual(["value-constraint"]);
    const query = new URLSearchParams();
    applyListingFilters(
      query,
      new URLSearchParams({ resource_types: "value-constraint,field" }),
    );
    expect(query.get("resource_types")).toBe("field,value-constraint");
  });
  it("carries a category in the address and asks the listing for it", () => {
    const category = "https://repo.example/categories/1";
    const filters = filtersFromParams(new URLSearchParams({ category, resource_types: "field" }));
    expect(filters.category).toBe(category);
    expect(filterQuery(filters)).toMatchObject({ category, resource_types: "field", offset: null });
    const query = new URLSearchParams();
    applyListingFilters(query, new URLSearchParams({ category }));
    expect(Object.fromEntries(query)).toEqual({ category_id: category });
  });
  it.each([{}, { category: "" }])("asks for no category when the address names none: %o", (address) => {
    const filters = filtersFromParams(new URLSearchParams(address as Record<string, string>));
    expect(filters.category).toBeUndefined();
    expect(filterQuery(filters)["category"]).toBeNull();
    const query = new URLSearchParams();
    applyListingFilters(query, new URLSearchParams(address as Record<string, string>));
    expect(query.has("category_id")).toBe(false);
  });
  it("serializes inclusive calendar dates to an exclusive next local midnight", () => {
    const params = new URLSearchParams({
      resource_types: "template,field",
      modified: "custom",
      after: "2026-03-08",
      before: "2026-03-08",
    });
    const query = new URLSearchParams({ offset: "50" });
    applyListingFilters(query, params);
    expect(query.get("resource_types")).toBe("template,field");
    expect(query.get("modified_after")).toBe(
      new Date(2026, 2, 8).toISOString(),
    );
    expect(query.get("modified_before")).toBe(
      new Date(2026, 2, 9).toISOString(),
    );
    expect(query.get("offset")).toBe("50");
  });
  it("allows open ranges and rejects impossible dates", () => {
    expect(parseDate("2026-02-29")).toBeUndefined();
    expect(parseDate("2024-02-29")).toBeDefined();
    const query = new URLSearchParams();
    applyListingFilters(
      query,
      new URLSearchParams({ modified: "custom", before: "2026-09-22" }),
    );
    expect(query.has("modified_after")).toBe(false);
    expect(query.get("modified_before")).toBe(
      new Date(2026, 8, 23).toISOString(),
    );
  });
  it("sends dates before 1970 as instants", () => {
    const query = new URLSearchParams();
    applyListingFilters(
      query,
      new URLSearchParams({
        modified: "custom",
        after: "1960-01-01",
        before: "1970-01-01",
      }),
    );
    expect(query.get("modified_after")).toBe(
      new Date(1960, 0, 1).toISOString(),
    );
    expect(query.get("modified_before")).toBe(
      new Date(1970, 0, 2).toISOString(),
    );
    const open = new URLSearchParams();
    applyListingFilters(
      open,
      new URLSearchParams({
        modified: "custom",
        after: "1960-01-01",
        before: "2026-09-22",
      }),
    );
    expect(open.get("modified_after")).toBe(
      new Date(1960, 0, 1).toISOString(),
    );
    expect(open.get("modified_before")).toBe(
      new Date(2026, 8, 23).toISOString(),
    );
  });
  it("clears stale custom dates and resets pagination when changing a filter", () => {
    expect(
      filterQuery({
        types: ["folder", "template"],
        modified: "week",
        after: "2026-01-01",
      }),
    ).toEqual({
      resource_types: "folder,template",
      modified: "week",
      after: null,
      before: null,
      category: null,
      offset: null,
    });
  });
});

describe("Workspace filter values", () => {
  it("starts with no type filter", () => {
    expect(emptyFilters()).toEqual({ types: [] });
  });
  it("reads only whole YYYY-MM-DD dates on the calendar", () => {
    expect(parseDate("2026-1-1")).toBeUndefined();
    expect(parseDate("x2026-01-01")).toBeUndefined();
    expect(parseDate("2026-01-011")).toBeUndefined();
    expect(parseDate("2026-13-01")).toBeUndefined();
    expect(parseDate("2026-04-31")).toBeUndefined();
    expect(parseDate("2026-04-30")).toEqual(new Date(2026, 3, 30));
  });
  it("writes a date with a four-digit year", () => {
    const date = new Date(2026, 0, 5);
    date.setFullYear(987);
    expect(dateValue(date)).toBe("0987-01-05");
  });
  it.each(["today", "week", "month", "year", "last-year", "custom"])(
    "reads the %s preset from the address",
    (modified) => {
      expect(filtersFromParams(new URLSearchParams({ modified })).modified).toBe(modified);
    },
  );
  it("writes range bounds only for a custom range", () => {
    expect(
      filterQuery({ types: ["field"], modified: "custom", after: "2026-01-01", before: "2026-01-31" }),
    ).toEqual({
      resource_types: "field",
      modified: "custom",
      after: "2026-01-01",
      before: "2026-01-31",
      category: null,
      offset: null,
    });
    expect(filterQuery({ types: [], modified: "week", after: "2026-01-01", before: "2026-01-31" })).toEqual({
      resource_types: null,
      modified: "week",
      after: null,
      before: null,
      category: null,
      offset: null,
    });
    expect(filterQuery({ types: [], modified: "custom" })).toMatchObject({ after: null, before: null });
  });
});
