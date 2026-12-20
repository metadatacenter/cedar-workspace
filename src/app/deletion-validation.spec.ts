import { describe, expect, it } from "vitest";
import {
  parseDeletionOutcome,
  parseDeletionPlan,
  validDeletionOutcome,
  validDeletionPlan,
} from "./deletion-validation";
import type { DeletionItem, DeletionPlan } from "./folder-deletion-dialog";
import { emptyCounts } from "./selection-deletion";
import type { ResourceType } from "./resource";

const item = (
  overrides: Partial<DeletionItem> & Pick<DeletionItem, "id">,
): DeletionItem => ({
  name: overrides.id,
  type: "folder",
  parentId: "root",
  depth: 1,
  deletable: true,
  protectedFolder: false,
  instancesInside: 0,
  instancesOutside: 0,
  instancesOutsideRestricted: 0,
  accessibleOutsideInstances: [],
  ...overrides,
});
const root = item({ id: "root", parentId: null, depth: 0 });

/** An item as the server sends it, before validation, when any field can hold a value of the wrong type. */
type SentItem = { [K in keyof DeletionItem]: unknown };
const counted = (
  type: unknown,
  counts: Record<ResourceType, number>,
): type is ResourceType => typeof type === "string" && Object.hasOwn(counts, type);
const number = (value: unknown) => (typeof value === "number" ? value : 0);

/** A plan whose counts and summaries agree with its items, as the server reports them. */
function plan<Item extends SentItem>(
  items: Item[],
  overrides: Partial<Omit<DeletionPlan, "items">> = {},
): Omit<DeletionPlan, "items"> & { items: Item[] } {
  const counts = emptyCounts();
  for (const i of items) if (counted(i.type, counts)) counts[i.type]++;
  const instancesOutside = items.reduce((n, i) => n + number(i.instancesOutside), 0);
  const instancesOutsideRestricted = items.reduce(
    (n, i) => n + number(i.instancesOutsideRestricted),
    0,
  );
  const restrictedItems = items.filter((i) => !i.deletable).length;
  const protectedFolders = items.filter((i) => i.protectedFolder).length;
  return {
    token: "token",
    allowed:
      restrictedItems === 0 && protectedFolders === 0 && instancesOutside === 0,
    counts,
    items,
    restrictedItems,
    protectedFolders,
    templatesWithInstances: items.filter(
      (i) => number(i.instancesInside) + number(i.instancesOutside) > 0,
    ).length,
    templatesWithOutsideInstances: items.filter((i) => number(i.instancesOutside) > 0)
      .length,
    instancesOutside,
    instancesOutsideRestricted,
    ...overrides,
  };
}
const valid = (p: unknown) => validDeletionPlan(p, "root");

describe("Deletion plan validation", () => {
  it("accepts a consistent inventory", () => {
    expect(valid(plan([root, item({ id: "a", type: "element" })]))).toBe(true);
  });

  it.each<[string, Partial<SentItem>]>([
    ["a blank identity", { id: " " }],
    ["a name that is not text", { name: 5 }],
    ["a blank parent", { parentId: "" }],
    ["a protection flag that is not a flag", { protectedFolder: 1 }],
    ["a type that is not text", { type: ["element"] }],
  ])("refuses an item with %s", (_name, overrides) => {
    const child: SentItem = { ...item({ id: "a", type: "element" }), ...overrides };
    expect(valid(plan([root, child]))).toBe(false);
  });

  it("lets only a template hold instances", () => {
    const instance = item({ id: "i", type: "instance" });
    const template = item({
      id: "t",
      type: "template",
      instancesInside: 1,
      instancesOutside: 1,
    });
    expect(valid(plan([root, template, instance]))).toBe(true);
    for (const counts of [{ instancesInside: 1 }, { instancesOutside: 1 }]) {
      const element = item({ id: "e", type: "element", ...counts });
      expect(valid(plan([root, element, instance]))).toBe(false);
    }
  });

  it("refuses a template that holds more instances than the inventory lists", () => {
    const template = item({ id: "t", type: "template", instancesInside: 2 });
    const instance = item({ id: "i", type: "instance" });
    expect(valid(plan([root, template, instance]))).toBe(false);
    expect(
      valid(plan([root, { ...template, instancesInside: 1 }, instance])),
    ).toBe(true);
  });

  it("counts templates with instances and the instances outside the folder", () => {
    const template = item({
      id: "t",
      type: "template",
      instancesInside: 1,
      instancesOutside: 1,
    });
    const instance = item({ id: "i", type: "instance" });
    const p = plan([root, template, instance]);
    expect(p).toMatchObject({
      templatesWithInstances: 1,
      templatesWithOutsideInstances: 1,
    });
    expect(valid(p)).toBe(true);
    for (const key of [
      "templatesWithInstances",
      "templatesWithOutsideInstances",
      "instancesOutside",
    ])
      expect(valid({ ...p, [key]: 0 })).toBe(false);
    const inside = plan([root, { ...template, instancesOutside: 0 }, instance]);
    expect(valid({ ...inside, templatesWithInstances: 0 })).toBe(false);
  });

  it("refuses summed instancesOutside that overflow Number.MAX_SAFE_INTEGER", () => {
    const t1 = item({ id: "t1", type: "template", instancesOutside: Number.MAX_SAFE_INTEGER });
    const t2 = item({ id: "t2", type: "template", instancesOutside: 1 });
    const t3 = item({ id: "t3", type: "template", instancesOutside: 1 });
    const overflowed = plan([root, t1, t2, t3], {
      instancesOutside: Number.MAX_SAFE_INTEGER + 1,
      allowed: false,
    });
    expect(valid(overflowed)).toBe(false);
  });

  it("refuses consent while instances outside the folder would lose their template", () => {
    const template = item({ id: "t", type: "template", instancesOutside: 2 });
    expect(valid(plan([root, template]))).toBe(true);
    expect(valid(plan([root, template], { allowed: true }))).toBe(false);
  });

  it("requires the named root to be a top-level folder of the inventory", () => {
    const child = item({ id: "a", type: "element" });
    expect(validDeletionPlan(plan([root, child]), "missing")).toBe(false);
    expect(valid(plan([{ ...root, type: "template" }, child]))).toBe(false);
    expect(valid(plan([{ ...root, type: "template" }]))).toBe(false);
    expect(valid(plan([{ ...root, parentId: "elsewhere" }, child]))).toBe(
      false,
    );
  });

  it("refuses an item above the root or deeper than the inventory can reach", () => {
    const deepRoot = { ...root, depth: 1 };
    const above = item({ id: null, type: "element", parentId: null, depth: 0 });
    expect(valid(plan([deepRoot, above]))).toBe(false);
    const tooDeep = item({
      id: null,
      type: "element",
      parentId: null,
      depth: 2,
    });
    expect(valid(plan([root, tooDeep]))).toBe(false);
    expect(valid(plan([root, { ...tooDeep, depth: 1 }]))).toBe(true);
  });

  it("accepts an item under a redacted folder one level up", () => {
    const hidden = item({
      id: null,
      name: null,
      parentId: null,
      deletable: false,
    });
    const below = item({ id: "a", type: "element", parentId: null, depth: 2 });
    expect(valid(plan([root, hidden, below]))).toBe(true);
  });

  it.each<[string, Partial<DeletionItem>]>([
    ["is not a folder", { type: "element" }],
    ["is at another depth", { depth: 2 }],
  ])(
    "refuses an orphan whose only redacted neighbour %s",
    (_name, overrides) => {
      const hidden = item({
        id: null,
        name: null,
        parentId: null,
        deletable: false,
        ...overrides,
      });
      const below = item({
        id: "a",
        type: "element",
        parentId: null,
        depth: 2,
      });
      expect(valid(plan([root, hidden, below]))).toBe(false);
    },
  );
  it("accepts several orphans under redacted folders at their levels", () => {
    const hidden = item({
      id: null,
      name: null,
      parentId: null,
      deletable: false,
    });
    const deeper = item({
      id: null,
      name: null,
      parentId: null,
      depth: 2,
      deletable: false,
    });
    const below = item({ id: "a", type: "element", parentId: null, depth: 2 });
    const lowest = item({ id: "b", type: "element", parentId: null, depth: 3 });
    expect(valid(plan([root, hidden, deeper, below, lowest]))).toBe(true);
  });

  it("refuses an item without a parent when no redacted folder could hold it", () => {
    const visible = item({ id: "f" });
    const below = item({ id: "a", type: "element", parentId: null, depth: 2 });
    expect(valid(plan([root, visible, below]))).toBe(false);
  });

  it("requires a named parent to be a folder of the inventory one level up", () => {
    const template = item({ id: "t", type: "template" });
    const below = item({ id: "a", type: "element", parentId: "t", depth: 2 });
    expect(valid(plan([root, template, below]))).toBe(false);
    const folder = item({ id: "f" });
    expect(valid(plan([root, folder, { ...below, parentId: "f" }]))).toBe(true);
    expect(
      valid(plan([root, folder, { ...below, parentId: "f", depth: 1 }])),
    ).toBe(false);
    expect(valid(plan([root, folder, { ...below, parentId: "unknown" }]))).toBe(
      false,
    );
  });
});

describe("Deletion outcome validation", () => {
  const inventory = plan([
    root,
    item({ id: "a", type: "template" }),
    item({ id: "b", type: "template" }),
  ]);
  const outcome = (value: Record<string, unknown>) =>
    validDeletionOutcome(
      { status: "stopped", deleted: emptyCounts(), remaining: 3, ...value },
      inventory,
    );

  it("accepts progress that accounts for every item", () => {
    expect(
      outcome({ deleted: { ...emptyCounts(), template: 2 }, remaining: 1 }),
    ).toBe(true);
    expect(
      outcome({ status: "completed", deleted: inventory.counts, remaining: 0 }),
    ).toBe(true);
  });

  it("refuses a completed deletion that leaves items behind", () => {
    expect(
      outcome({
        status: "completed",
        deleted: { ...emptyCounts(), template: 2 },
        remaining: 1,
      }),
    ).toBe(false);
  });

  it("refuses more deletions of one kind than the inventory lists", () => {
    expect(
      outcome({ deleted: { ...emptyCounts(), folder: 2 }, remaining: 1 }),
    ).toBe(false);
  });

  it("refuses a refused deletion that reports deletions", () => {
    expect(
      outcome({ status: "changed", deleted: { ...emptyCounts(), folder: 1 } }),
    ).toBe(false);
    expect(outcome({ status: "blocked" })).toBe(true);
  });

  it("refuses counts that are missing, extra or not whole numbers", () => {
    expect(outcome({ status: "changed", deleted: null })).toBe(false);
    expect(
      outcome({ status: "changed", deleted: { ...emptyCounts(), extra: 0 } }),
    ).toBe(false);
    expect(
      outcome({
        status: "changed",
        deleted: { ...emptyCounts(), folder: 1, template: -1 },
      }),
    ).toBe(false);
    expect(outcome({ status: "changed", remaining: -1 })).toBe(false);
    expect(outcome({ status: "changed", remaining: 1.5 })).toBe(false);
  });

  it("refuses an error code that is not text", () => {
    expect(outcome({ status: "blocked", code: "protected" })).toBe(true);
    expect(outcome({ status: "blocked", code: 5 })).toBe(false);
  });
  it("validates large multi-level inventories and checks restricted-folder parent depths", () => {
    const sub = item({ id: "sub", parentId: "root", depth: 1 });
    const rest = Array.from({ length: 998 }, (_, i) =>
      item({ id: `inst-${i}`, type: "instance", parentId: "sub", depth: 2 }),
    );
    expect(valid(plan([root, sub, ...rest]))).toBe(true);

    const hiddenFolder = item({
      id: null as unknown as string,
      name: null,
      type: "folder",
      parentId: "root",
      depth: 1,
      deletable: false,
    });
    const visibleChild = item({
      id: "visible-child",
      type: "instance",
      parentId: null,
      depth: 2,
    });
    expect(valid(plan([root, hiddenFolder, visibleChild]))).toBe(true);
    // Depth 3 has no restricted parent folder at depth 2.
    expect(
      valid(plan([root, hiddenFolder, { ...visibleChild, depth: 3 }])),
    ).toBe(false);
  });
});

describe("Legacy 5-count and current 6-count deletion compatibility", () => {
  const legacyCounts = (
    overrides: Partial<Record<"folder" | "template" | "element" | "field" | "instance", number>> = {},
  ) => ({
    folder: 0,
    template: 0,
    element: 0,
    field: 0,
    instance: 0,
    ...overrides,
  });

  it("accepts and normalizes a legacy 5-count plan without mutating the incoming object", () => {
    const rawCounts = legacyCounts({ folder: 1, element: 1 });
    const rawPlan = {
      ...plan([root, item({ id: "e", type: "element" })]),
      counts: rawCounts,
    };
    const parsed = parseDeletionPlan(rawPlan, "root");
    expect(parsed).not.toBeNull();
    expect(parsed?.counts).toEqual({ ...emptyCounts(), folder: 1, element: 1 });
    expect(Object.hasOwn(rawCounts, "value-constraint")).toBe(false);
    expect(parsed).not.toBe(rawPlan);
    expect(parsed?.counts).not.toBe(rawCounts);
  });

  it("accepts a current 6-count plan containing value-constraint items", () => {
    const vc = item({ id: "vc-1", type: "value-constraint" });
    const rawPlan = plan([root, vc]);
    const parsed = parseDeletionPlan(rawPlan, "root");
    expect(parsed).not.toBeNull();
    expect(parsed?.counts).toEqual({
      ...emptyCounts(),
      folder: 1,
      "value-constraint": 1,
    });
  });

  it("rejects a legacy 5-count plan that returns a value-constraint item", () => {
    const vc = item({ id: "vc-1", type: "value-constraint" });
    const rawPlan = {
      ...plan([root, vc]),
      counts: legacyCounts({ folder: 1 }),
    };
    expect(parseDeletionPlan(rawPlan, "root")).toBeNull();
    expect(validDeletionPlan(rawPlan, "root")).toBe(false);
  });

  it("rejects unknown keys, missing ordinary counts and malformed value-constraint counts in plans", () => {
    const base = plan([root, item({ id: "e", type: "element" })]);
    expect(
      parseDeletionPlan(
        { ...base, counts: { ...legacyCounts({ folder: 1, element: 1 }), extra: 0 } },
        "root",
      ),
    ).toBeNull();
    expect(
      parseDeletionPlan(
        {
          ...base,
          counts: { ...legacyCounts({ folder: 1, element: 1 }), "value-domain": 0 },
        },
        "root",
      ),
    ).toBeNull();
    expect(
      parseDeletionPlan(
        {
          ...base,
          counts: { folder: 1, template: 0, element: 1, field: 0 },
        },
        "root",
      ),
    ).toBeNull();
    for (const bad of [undefined, null, -1, 1.5, "0"]) {
      expect(
        parseDeletionPlan(
          {
            ...base,
            counts: {
              ...legacyCounts({ folder: 1, element: 1 }),
              "value-constraint": bad,
            },
          },
          "root",
        ),
      ).toBeNull();
    }
  });

  it("accepts and normalizes legacy 5-count outcomes when the plan has no value constraints", () => {
    const legacyPlan = plan([
      root,
      item({ id: "a", type: "template" }),
      item({ id: "b", type: "template" }),
    ]);
    const rawDeleted = legacyCounts({ template: 2 });
    const rawOutcome = { status: "stopped", deleted: rawDeleted, remaining: 1 };
    const parsed = parseDeletionOutcome(rawOutcome, legacyPlan);
    expect(parsed).toEqual({
      status: "stopped",
      deleted: { ...emptyCounts(), template: 2 },
      remaining: 1,
    });
    expect(Object.hasOwn(rawDeleted, "value-constraint")).toBe(false);
    expect(parsed?.deleted).not.toBe(rawDeleted);
  });

  it("accepts 6-count outcomes for plans with value constraints and rejects legacy 5-count outcomes", () => {
    const vcPlan = plan([
      root,
      item({ id: "vc-1", type: "value-constraint" }),
      item({ id: "a", type: "template" }),
    ]);
    const completed = parseDeletionOutcome(
      {
        status: "completed",
        deleted: { ...emptyCounts(), folder: 1, template: 1, "value-constraint": 1 },
        remaining: 0,
      },
      vcPlan,
    );
    expect(completed).toEqual({
      status: "completed",
      deleted: { ...emptyCounts(), folder: 1, template: 1, "value-constraint": 1 },
      remaining: 0,
    });
    const stopped = parseDeletionOutcome(
      {
        status: "stopped",
        deleted: { ...emptyCounts(), "value-constraint": 1 },
        remaining: 2,
      },
      vcPlan,
    );
    expect(stopped?.deleted["value-constraint"]).toBe(1);

    // Legacy 5-count outcomes cannot account for a plan containing value constraints.
    for (const rawOutcome of [
      { status: "completed", deleted: legacyCounts({ folder: 1, template: 1 }), remaining: 0 },
      { status: "stopped", deleted: legacyCounts({ template: 1 }), remaining: 2 },
      { status: "changed", deleted: legacyCounts(), remaining: 3 },
      { status: "blocked", deleted: legacyCounts(), remaining: 3 },
    ]) {
      expect(parseDeletionOutcome(rawOutcome, vcPlan)).toBeNull();
      expect(validDeletionOutcome(rawOutcome, vcPlan)).toBe(false);
    }
  });

  it("rejects unknown keys, missing ordinary counts and malformed value-constraint counts in outcomes", () => {
    const basePlan = plan([root, item({ id: "a", type: "template" })]);
    expect(
      parseDeletionOutcome(
        {
          status: "stopped",
          deleted: { ...legacyCounts({ template: 1 }), extra: 0 },
          remaining: 1,
        },
        basePlan,
      ),
    ).toBeNull();
    expect(
      parseDeletionOutcome(
        {
          status: "stopped",
          deleted: { folder: 0, template: 1, element: 0, field: 0 },
          remaining: 1,
        },
        basePlan,
      ),
    ).toBeNull();
    for (const bad of [undefined, null, -1, 1.5, "0"]) {
      expect(
        parseDeletionOutcome(
          {
            status: "stopped",
            deleted: { ...legacyCounts({ template: 1 }), "value-constraint": bad },
            remaining: 1,
          },
          basePlan,
        ),
      ).toBeNull();
    }
  });

  it("validates outside-instance visibility fields and normalizes legacy plans", () => {
    const visible = {
      id: "inst-1",
      name: "Visible metadata",
      parentId: "other-folder",
      parentName: "Other folder",
    };
    const shared = {
      id: "inst-2",
      name: "Shared metadata",
      parentId: null,
      parentName: null,
    };
    const tpl = item({
      id: "t",
      type: "template",
      instancesOutside: 3,
      instancesOutsideRestricted: 1,
      accessibleOutsideInstances: [visible, shared],
    });
    expect(valid(plan([root, tpl]))).toBe(true);

    // Rejects mismatched summary, restricted > total, too many accessible entries, or duplicates.
    expect(valid(plan([root, tpl], { instancesOutsideRestricted: 0 }))).toBe(false);
    expect(
      valid(plan([root, item({ id: "t", type: "template", instancesOutside: 1, instancesOutsideRestricted: 2 })])),
    ).toBe(false);
    expect(
      valid(
        plan([
          root,
          item({
            id: "t",
            type: "template",
            instancesOutside: 2,
            instancesOutsideRestricted: 1,
            accessibleOutsideInstances: [visible, shared],
          }),
        ]),
      ),
    ).toBe(false);
    expect(
      valid(
        plan([
          root,
          item({
            id: "t",
            type: "template",
            instancesOutside: 2,
            instancesOutsideRestricted: 0,
            accessibleOutsideInstances: [visible, visible],
          }),
        ]),
      ),
    ).toBe(false);
    // Rejects parentName without parentId, or accessibleOutsideInstances on unreadable/non-templates.
    expect(
      valid(
        plan([
          root,
          item({
            id: "t",
            type: "template",
            instancesOutside: 1,
            instancesOutsideRestricted: 0,
            accessibleOutsideInstances: [{ ...shared, parentName: "Leaked" }],
          }),
        ]),
      ),
    ).toBe(false);
    expect(
      valid(
        plan([
          root,
          item({
            id: null,
            name: null,
            type: "template",
            deletable: false,
            instancesOutside: 1,
            instancesOutsideRestricted: 0,
            accessibleOutsideInstances: [visible],
          }),
        ]),
      ),
    ).toBe(false);

    // Legacy plan omitting visibility fields everywhere normalizes cleanly.
    const legacyRaw = {
      ...plan([root, item({ id: "t", type: "template", instancesOutside: 2 })]),
      items: [root, item({ id: "t", type: "template", instancesOutside: 2 })].map(
        ({ instancesOutsideRestricted: _r, accessibleOutsideInstances: _a, ...rest }) => rest,
      ),
    };
    delete (legacyRaw as Record<string, unknown>)["instancesOutsideRestricted"];
    const parsed = parseDeletionPlan(legacyRaw, "root");
    expect(parsed).not.toBeNull();
    expect(parsed?.instancesOutsideRestricted).toBe(0);
    expect(parsed?.items[1]?.accessibleOutsideInstances).toEqual([]);
  });
});
