import { expect, it } from "vitest";
import { emailsForSharedNames } from "./shared-names";

it("gives the address of each person whose name another on the list has, when there is one", () => {
  const person = (id: string, name: string, email?: string | null) => ({ "@id": id, name, email });
  const list = [
    person("1", "Kim Lee", "one@example.org"),
    person("2", "Kim Lee", "two@example.org"),
    person("3", "Kim Lee", null),
    person("4", "Ann Fox", "ann@example.org"),
  ];
  expect([...emailsForSharedNames(list, (p) => p.name)]).toEqual([
    ["1", "one@example.org"],
    ["2", "two@example.org"],
  ]);
  expect(emailsForSharedNames([], () => "").size).toBe(0);
});
