import { Injectable, inject } from "@angular/core";
import { type NamedKind, FilterDirectory } from "./filter-directory";
import { I18n } from "./i18n";
import { type MoreFilterId, type MoreFilters, me } from "./more-filters";
import { RangeText } from "./range-text";
import { pathName } from "./yes-no-fields";

/** What the chip of each set filter says. */
@Injectable({ providedIn: "root" })
export class FilterText {
  private readonly i18n = inject(I18n);
  private readonly range = inject(RangeText);
  private readonly directory = inject(FilterDirectory);

  /** The name of a filter, which its chip shows until it is set. */
  name(id: MoreFilterId): string {
    return this.i18n.t("MoreFilters.Names." + id);
  }
  /** Ask for the names a filter's chip needs. */
  want(filters: MoreFilters) {
    const ask = (kind: NamedKind, ids: readonly (string | undefined)[]) => {
      for (const id of ids) if (id !== undefined && id !== me) this.directory.want(kind, id);
    };
    ask("person", [...(filters.owner ?? []), ...(filters.creator ?? [])]);
    ask("category", filters.category?.ids ?? []);
    ask("template", [filters.template]);
    if (filters.folder !== undefined && filters.folder !== this.directory.homeFolder) ask("folder", [filters.folder]);
  }
  /** A filter's choice, led by the filter's name unless the choice says what it is. */
  chip(id: MoreFilterId, filters: MoreFilters): string {
    const t = this.i18n.t.bind(this.i18n);
    const named = (choice: string, name = this.name(id)) => t("MoreFilters.Chip.Named", { name, choice });
    const listed = (keys: readonly string[], prefix: string) => keys.map((key) => t(prefix + key)).join(", ");
    const people = (ids: readonly string[]) =>
      ids.map((who) => (who === me ? t("MoreFilters.Me") : this.directory.name("person", who))).join(", ");
    const joined = (texts: string[], any: boolean) =>
      new Intl.ListFormat(this.i18n.language, { type: any ? "disjunction" : "conjunction" }).format(texts);
    const f = filters;
    switch (id) {
      case "owner":
        return named(people(f.owner ?? []));
      case "creator":
        return named(people(f.creator ?? []));
      case "created":
        return named(this.range.text(f.created));
      case "category":
        return named(
          joined((f.category?.ids ?? []).map((category) => this.directory.name("category", category)), !f.category?.all),
        );
      case "status":
        return f.status ? t("Status." + f.status) : this.name(id);
      case "folder":
        return named(
          f.folder === this.directory.homeFolder ? t("Common.Home") : this.directory.name("folder", f.folder ?? ""),
        );
      case "versions": {
        const { from, to } = f.versions ?? { from: "", to: "" };
        if (from && to) return t("MoreFilters.Chip.VersionRange", { from, to });
        return from ? t("MoreFilters.Chip.VersionFrom", { from }) : t("MoreFilters.Chip.VersionTo", { to });
      }
      case "openView":
        return t(f.openView === "true" ? "MoreFilters.Chip.OpenViewTrue" : "MoreFilters.Chip.OpenViewFalse");
      case "searchIn":
        return named(listed(f.searchIn ?? [], "MoreFilters.SearchFields."));
      case "answer":
        return named(joined(f.answer?.answers ?? [], !!f.answer?.any));
      case "answerCount": {
        const { from, to } = f.answerCount ?? { from: "", to: "" };
        const counted = (key: string, count: string) =>
          this.i18n.counted("MoreFilters.Chip." + key, Number(count), { from, to });
        if (from && from === to) return counted("CountExact", from);
        if (from && to) return t("MoreFilters.Chip.CountRange", { from, to });
        return from ? counted("CountFrom", from) : counted("CountTo", to);
      }
      case "vocabulary":
        return named((f.vocabulary ?? []).join(", "));
      case "datatype":
        return named(listed(f.datatype ?? [], "Dashboard.ValueConstraintType."));
      case "source":
        return named(listed(f.source ?? [], "MoreFilters.Sources."));
      case "rule":
        return named(listed(f.rule ?? [], "MoreFilters.Rules."), t("MoreFilters.Chip.Rule"));
      case "template":
        return named(this.directory.name("template", f.template ?? ""));
      case "field": {
        const { from: name, to: value } = f.field ?? { from: "", to: "" };
        if (name && value) return t("MoreFilters.Chip.FieldValue", { name, value });
        return name ? t("MoreFilters.Chip.FieldName", { name }) : t("MoreFilters.Chip.AnyField", { value });
      }
      case "yesNo": {
        const fields = f.template === undefined ? [] : this.directory.yesNoFields(f.template) ?? [];
        return (f.yesNo ?? [])
          .map(({ path, answer }) =>
            named(
              t("MoreFilters.Answers." + answer),
              fields.find((field) => field.path === path)?.names.at(-1) ?? pathName(path),
            ),
          )
          .join(", ");
      }
    }
  }
}
