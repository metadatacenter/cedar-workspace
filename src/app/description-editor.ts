import { RevisionCoordinator } from "./revision-coordinator";
import { I18n } from "./i18n";
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { TranslatePipe } from "@ngx-translate/core";
import { Backend, Reply, failureText } from "./backend.service";
import { Resource, can } from "./resource";
import { ServerLanguage } from "./server-text";
import { returnFocus } from "./focus-return";
import { ChangeUnderWay } from "./change-under-way";
import { statusRegionDelay } from "./status-region";
import { record } from "./access-validation";

/** What a description save changed: the artifact's description, and when and by whom it was modified. */
export type DescriptionChange = Pick<
  Resource,
  "@id" | "schema:description" | "pav:lastUpdatedOn" | "oslc:modifiedBy" | "lastUpdatedByUserName"
>;
const modification = ["pav:lastUpdatedOn", "oslc:modifiedBy", "lastUpdatedByUserName"] as const;

@Component({
  selector: "cedar-description-editor",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, TranslatePipe, ServerLanguage],
  template: `
    @if (editable) {
      <label for="resource-description">{{
        "Common.Description" | translate
      }}</label>
      <textarea
        id="resource-description"
        rows="2"
        [placeholder]="'Description.Empty' | translate"
        [ngModel]="draft()"
        (ngModelChange)="draft.set($event)"
        [disabled]="busy() || !snapshot()"
        spellcheck="false"
        autocomplete="off"
      ></textarea>
      @if (dirty) {
        <div class="actions">
          <button type="button" [disabled]="busy()" (click)="cancel()">
            {{ "Common.Cancel" | translate }}
          </button>
          <button
            type="button"
            class="primary"
            [disabled]="busy() || state.reloadRequired()"
            (click)="save()"
          >
            {{ (busy() ? "Common.Saving" : "Common.Save") | translate }}
          </button>
        </div>
      }
    } @else {
      <div class="heading">{{ "Common.Description" | translate }}</div>
      @if (resource()["schema:description"]; as description) {
        <p>{{ description }}</p>
      } @else {
        <p class="no-description">{{ "Description.Empty" | translate }}</p>
      }
    }
    @if (error()) {
      <p role="alert" [attr.lang]="error() | serverLanguage">{{ error() }}</p>
      @if (!snapshot() || state.reloadRequired()) {
        <button type="button" [disabled]="busy()" (click)="retry()">
          {{ "Common.Retry" | translate }}
        </button>
      }
    }
    <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{
      announcement()
    }}</span>
  `,
  styleUrl: "./description-editor.scss",
})
export class DescriptionEditor {
  readonly resource = input.required<Resource>();
  readonly saved = output<DescriptionChange>();
  readonly draft = signal("");
  readonly snapshot = signal<Reply<Resource> | null>(null);
  readonly busy = signal(false);
  readonly error = signal("");
  /**
   * What the editor's status region says: that a save succeeded. It is cleared when a save begins,
   * so each save is said once. A failed save says nothing here, since its alert says it.
   */
  readonly announcement = signal("");
  private announcementGeneration = 0;
  private announcementTimer?: ReturnType<typeof setTimeout>;
  private readonly api = inject(Backend);
  private loaded = "";
  private refreshing?: AbortController;
  private readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  state = new RevisionCoordinator();
  get editable() {
    return can(this.resource(), "updateResource");
  }
  get dirty() {
    return (
      !!this.snapshot() &&
      this.draft().trim() !== (this.snapshot()!.data["schema:description"] || "").trim()
    );
  }
  /** The save under way, whose refusal would leave the text here unsaved. */
  readonly changing = new ChangeUnderWay();
  /** Put the stored description back in the box, as the person agreed to lose what they typed. */
  discard() {
    this.draft.set(this.snapshot()?.data["schema:description"] || "");
  }
  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.state.dispose();
      this.refreshing?.abort();
      clearTimeout(this.announcementTimer);
    });
    effect(() => {
      const r = this.resource();
      const key = JSON.stringify([r["@id"], this.editable]);
      if (key === this.loaded) {
        const current = untracked(() => this.snapshot());
        if (
          this.editable &&
          current &&
          !untracked(() => this.busy()) &&
          !untracked(() => this.dirty) &&
          ((r["schema:description"] || "").trim() !== (current.data["schema:description"] || "").trim() ||
            (!!r["pav:lastUpdatedOn"] && r["pav:lastUpdatedOn"] !== current.data["pav:lastUpdatedOn"]))
        ) {
          void this.refresh(r);
        }
        return;
      }
      this.loaded = key;
      this.state.dispose();
      this.state = new RevisionCoordinator();
      this.snapshot.set(null);
      this.draft.set(r["schema:description"] || "");
      this.error.set("");
      this.clearAnnouncement();
      this.busy.set(false);
      if (this.editable) void this.load();
    });
  }
  private clearAnnouncement(): number {
    clearTimeout(this.announcementTimer);
    this.announcement.set("");
    return ++this.announcementGeneration;
  }
  private saySaved(state: RevisionCoordinator, generation: number) {
    // A fast reply can arrive before Angular renders the empty region. Render it first, then
    // leave the same interval as the shared status region before repeating the success text.
    afterNextRender(
      () => {
        if (
          state !== this.state ||
          !state.active ||
          generation !== this.announcementGeneration
        )
          return;
        this.announcementTimer = setTimeout(() => {
          if (
            state === this.state &&
            state.active &&
            generation === this.announcementGeneration
          )
            this.announcement.set(this.i18n.t("Dashboard.DescriptionSaved"));
        }, statusRegionDelay);
      },
      { injector: this.injector },
    );
  }
  async load(preserveDraft = false) {
    const r = this.resource();
    if (!this.editable) return;
    const operation = this.state.read();
    if (!operation) return;
    this.busy.set(true);
    this.error.set("");
    if (!preserveDraft) this.snapshot.set(null);
    try {
      const reply = await this.api.snapshot(r, true, operation.signal);
      if (!operation.current()) return;
      if (!reply.etag)
        throw new Error(this.i18n.t("ResourceDialog.NoRevision"));
      this.snapshot.set({ ...reply, data: { ...r, ...reply.data } });
      if (!preserveDraft)
        this.draft.set(reply.data["schema:description"] || "");
      operation.finish();
    } catch (e) {
      operation.fail(e);
      if (operation.current())
        this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      if (operation.current()) this.busy.set(false);
    }
  }
  /**
   * Read a description that changed elsewhere, without taking the box away meanwhile. A save here
   * also changes the listing, so this can run just after focus has gone back to the box. Text typed,
   * or a save begun, before the reply arrives keeps the revision it began from. If the read fails,
   * the revision held stays, and saving on it reports the conflict.
   */
  private async refresh(resource: Resource) {
    const { state } = this,
      held = this.snapshot();
    this.refreshing?.abort();
    const reading = (this.refreshing = new AbortController());
    try {
      const reply = await this.api.snapshot(resource, true, reading.signal);
      if (
        !reply.etag ||
        reading.signal.aborted ||
        state !== this.state ||
        !state.active ||
        held !== this.snapshot() ||
        this.busy() ||
        this.dirty
      )
        return;
      this.snapshot.set({ ...reply, data: { ...resource, ...reply.data } });
      this.draft.set(reply.data["schema:description"] || "");
    } catch {
      // The person asked for nothing here, so there is nothing to report.
    }
  }
  /**
   * Return focus that saving or cancelling took. A save that succeeds, and a cancel, remove Cancel
   * and Save, and reading the description again disables it. Focus goes back to the control that
   * had it when that is still there and enabled, and otherwise to the description, or to Retry when
   * the description could not be read.
   */
  private refocus(focused: Element | null, state: RevisionCoordinator) {
    // Focus that was on the page itself, as a pointer leaves it in some browsers, was not taken.
    if (state !== this.state || !focused || focused === document.body) return;
    const host = this.host.nativeElement;
    returnFocus(
      focused,
      () =>
        host.querySelector<HTMLElement>("textarea:not(:disabled)") ??
        host.querySelector<HTMLElement>("button:not(:disabled)"),
      this.injector,
    );
  }
  async retry() {
    if (!this.state.active || this.busy()) return;
    const focused = document.activeElement,
      state = this.state;
    await this.load(!!this.snapshot());
    this.refocus(focused, state);
  }
  async cancel() {
    if (!this.state.active || this.busy()) return;
    const focused = document.activeElement,
      state = this.state;
    this.draft.set(this.snapshot()?.data["schema:description"] || "");
    await this.load();
    this.refocus(focused, state);
  }
  async save() {
    const snapshot = this.snapshot();
    if (!snapshot || !this.editable || !this.dirty || this.busy()) return;
    const operation = this.state.write();
    if (!operation) return;
    const ended = this.changing.begin();
    const focused = document.activeElement,
      state = this.state;
    this.busy.set(true);
    this.error.set("");
    const announcementGeneration = this.clearAnnouncement();
    const description = this.draft().trim();
    const updated = { ...snapshot.data, "schema:description": description };
    const change: DescriptionChange = { "@id": this.resource()["@id"], "schema:description": description };
    try {
      const reply = await this.api.request<unknown>(
        this.api.path(updated),
        "PATCH",
        // The description alone. The name stays as stored, and a resource without one keeps none.
        { "schema:description": description },
        snapshot.etag,
      );
      if (!operation.current()) return;
      this.draft.set(description);
      this.snapshot.set({ data: updated, etag: reply.etag });
      operation.finish();
      // The snapshot is the stored document, whose keys include an instance's fields, so the listing
      // is given only the description and the modification the reply records.
      if (record(reply.data))
        for (const key of modification) {
          const value = reply.data[key];
          if (typeof value === "string") change[key] = value;
        }
      this.saved.emit(change);
      this.saySaved(state, announcementGeneration);
      // Re-read the revision before another edit; the command may not return an ETag.
      await this.load();
    } catch (e) {
      operation.fail(e);
      // The draft stays in the box, so a conflict says the edits were kept.
      if (operation.current()) this.error.set(failureText(e, this.i18n, true));
    } finally {
      ended();
      if (operation.current()) this.busy.set(false);
    }
    this.refocus(focused, state);
  }
}
