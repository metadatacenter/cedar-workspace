import { Component, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defined } from "../testing/defined";
import { deferred } from "../testing/deferred";
import { host } from "../testing/host";
import { Backend } from "./backend.service";
import { provideWorkspaceTranslations } from "./i18n";
import type { Permissions, Principal } from "./permissions-dialog";
import type { Resource } from "./resource";
import { SharedWith } from "./shared-with";

const resource: Resource = { "@id": "tide", resourceType: "template", "schema:name": "Tide Log" };
const everyone: Principal = { "@id": "everybody", "schema:name": "Everybody", specialGroup: true };
const team: Principal = { "@id": "team", "schema:name": "Imaging Core" };
const roles: Permissions = {
  owner: { "@id": "owner", firstName: "Alex" },
  userPermissions: [{ user: { "@id": "sam", firstName: "Sam" }, role: "editor" }],
  groupPermissions: [
    { group: team, role: "manager" },
    { group: { "@id": "everybody", "schema:name": "Everybody" }, role: "viewer" },
  ],
};

@Component({
  imports: [SharedWith],
  template: `<span><button #mark>Mark</button></span>
    <button class="other">Other</button>
    @if (open()) {
      <cedar-shared-with
        [resource]="resource"
        [mark]="mark"
        (closed)="open.set(false)"
        (permissions)="asked()"
      />
    }`,
})
class Page {
  readonly resource = resource;
  readonly open = signal(true);
  readonly asked = vi.fn();
}

type Reply = { data: unknown };
async function render(answer: Reply | Promise<Reply>, groups: unknown = [everyone, team], language: "en" | "hu" = "en") {
  const signals: (AbortSignal | undefined)[] = [];
  const api = {
    path: () => "/templates/tide",
    config: { groupRestAPI: "https://groups.example", resourceRestAPI: "https://resource.example" },
    request: vi.fn(async (path: string, _method?: string, _body?: unknown, _etag?: unknown, signal?: AbortSignal) => {
      signals.push(signal);
      return path.startsWith("https://groups.example") ? { data: { groups } } : answer;
    }),
  };
  TestBed.configureTestingModule({
    providers: [{ provide: Backend, useValue: api }, provideWorkspaceTranslations(language)],
  });
  const fixture = TestBed.createComponent(Page);
  document.body.append(host(fixture));
  await fixture.whenStable();
  // The answers given here arrive in the microtasks before this timer.
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
  const page = host(fixture);
  const popup = () => page.querySelector<HTMLElement>("cedar-shared-with");
  return { fixture, page, popup, signals, api, text: () => defined(popup()).innerHTML.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() };
}

describe("Shared with", () => {
  afterEach(() => TestBed.resetTestingModule());

  it("names everyone, then the groups, then the people, in the page's language", async () => {
    const { text, api } = await render({ data: roles });
    expect(text()).toBe("Shared with Everyone Viewer Imaging Core Manager Sam Editor Permissions");
    expect(api.request.mock.calls.map(([path]) => path)).toEqual([
      "/templates/tide/permissions",
      "https://groups.example/groups?limit=500",
    ]);
    TestBed.resetTestingModule();
    const hungarian = await render({ data: roles }, undefined, "hu");
    expect(hungarian.text()).toMatch(/^Kikkel van megosztva Mindenki .* Imaging Core .* Sam .* Jogosultságok$/);
  });

  it("takes focus, and gives it back to the mark on Escape alone", async () => {
    const { fixture, page, popup } = await render({ data: roles });
    expect(document.activeElement).toBe(popup());
    defined(popup()).dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    expect(popup()).not.toBeNull();
    defined(popup()).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await fixture.whenStable();
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(page.querySelector("button"));
  });

  it("closes on a click elsewhere, even one the page keeps to itself, and not on its own or the mark's", async () => {
    const { fixture, page, popup } = await render({ data: roles });
    const other = defined(page.querySelector<HTMLElement>(".other"));
    other.addEventListener("click", (event) => event.stopPropagation());
    defined(popup()).querySelector("h2")?.click();
    page.querySelector("button")?.click();
    await fixture.whenStable();
    expect(popup()).not.toBeNull();
    other.click();
    await fixture.whenStable();
    expect(popup()).toBeNull();
  });

  it("stops reading when it closes, and says nothing of what arrives after", async () => {
    const late = deferred<Reply>();
    const { fixture, popup, signals, text } = await render(late.promise);
    expect(text()).toContain("Loading…");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await fixture.whenStable();
    expect(signals.map((signal) => signal?.aborted)).toEqual([true, true]);
    late.reject(new Error("Aborted"));
    await fixture.whenStable();
    expect(popup()).toBeNull();
  });

  it("closes on what it heard before it had its inputs, and reads nothing", () => {
    const mark = document.createElement("button"),
      other = document.createElement("button");
    document.body.append(mark, other);
    const heard: [string, () => void, Element][] = [
      ["Escape", () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })), mark],
      ["a resize", () => window.dispatchEvent(new Event("resize")), other],
      ["focus leaving the mark", () => (mark.focus(), other.focus()), other],
    ];
    for (const [name, arrive, focused] of heard) {
      const request = vi.fn();
      TestBed.configureTestingModule({
        providers: [{ provide: Backend, useValue: { request } }, provideWorkspaceTranslations("en")],
      });
      other.focus();
      // The pop-up is in the page here, and its inputs are not set.
      const fixture = TestBed.createComponent(SharedWith);
      const closed = vi.fn();
      fixture.componentInstance.closed.subscribe(closed);
      arrive();
      expect(closed, name).not.toHaveBeenCalled();
      fixture.componentRef.setInput("resource", resource);
      fixture.componentRef.setInput("mark", mark);
      fixture.detectChanges();
      expect(closed, name).toHaveBeenCalledOnce();
      expect(document.activeElement, name).toBe(focused);
      expect(request, name).not.toHaveBeenCalled();
      TestBed.resetTestingModule();
    }
    mark.remove();
    other.remove();
  });

  it("refuses an answer that is not a list of roles", async () => {
    for (const [answer, groups] of [
      [{ data: { ...roles, userPermissions: undefined } }, [everyone, team]],
      [{ data: { ...roles, userPermissions: [{ user: { "@id": "sam" }, role: "reader" }] } }, [everyone, team]],
      [{ data: roles }, null],
    ] as const) {
      const { text } = await render(answer, groups);
      expect(text()).toBe("Shared with Who this is shared with could not be read. Permissions");
      TestBed.resetTestingModule();
    }
  });

  it("asks for the item's permissions from its link", async () => {
    const { fixture, popup } = await render({ data: roles });
    defined(popup()).querySelector("button")?.click();
    expect(fixture.componentInstance.asked).toHaveBeenCalledOnce();
  });
});
