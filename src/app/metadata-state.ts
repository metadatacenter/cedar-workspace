import { signal } from "@angular/core";
import type {
  CeeDataQualityReport,
  CeeJsonObject,
  CeeValidationProblem,
} from "cedar-embeddable-editor";
import { OperationCoordinator } from "./operation-coordinator";
import { JsonSourcePolicy } from "./json-policy";
import {
  ValidationPolicy,
  type ValidationCategory,
  type VerificationStatus,
} from "cedar-model-typescript-library/policy";

/** Accept older component reports at the boundary, then classify every emitted problem. */
export type MetadataProblem = Omit<CeeValidationProblem, "severity"> & {
  severity?: "error" | "warning";
  origin?: "server";
  displayMessage?: string;
  blocksSave?: boolean;
  category?: ValidationCategory;
  verificationStatus?: VerificationStatus;
};
type ClassifiedProblem = MetadataProblem & { severity: "error" | "warning" };
type MetadataReport = Omit<CeeDataQualityReport, "problems"> & {
  valid: boolean;
  pendingValidation?: boolean;
  canSave?: boolean;
  structurallyValid?: boolean;
  problems: ClassifiedProblem[];
};
export const problemSeverity = (problem: MetadataProblem) =>
  typeof problem.blocksSave === "boolean"
    ? problem.blocksSave
      ? "error"
      : "warning"
    : problem.severity === undefined
      ? ValidationPolicy.severity(problem.code)
      : problem.severity === "warning"
        ? "warning"
        : "error";
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const texts = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((part) => typeof part === "string");
const indexes = (value: unknown): value is number[] =>
  Array.isArray(value) &&
  value.every((index) => typeof index === "number" && Number.isSafeInteger(index) && index >= 0);
const count = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
const categories = new Set<unknown>(["structural", "constraint", "completeness", "verification"]);
const statuses = new Set<unknown>(["passed", "failed", "notChecked", "unavailable"]);
const isCategory = (value: unknown): value is ValidationCategory => categories.has(value);
const isStatus = (value: unknown): value is VerificationStatus => statuses.has(value);
/**
 * A problem's value as this state's own copy. Exact numbers stay exact. A value that is not JSON
 * is left out, and the problem keeps CEE's message in its place.
 */
function ownValue(value: unknown): { value?: unknown } {
  try {
    return { value: JsonSourcePolicy.clone(value) };
  } catch {
    return {};
  }
}
/**
 * A problem CEE reported, copied field by field. A field an older component leaves out takes its
 * empty value. Answers null for a problem that cannot be shown or located.
 */
function readProblem(value: unknown): ClassifiedProblem | null {
  if (!object(value) || typeof value["code"] !== "string" || !texts(value["path"])) return null;
  const { displayMessage, occurrences, field, inputType, message, location } = value;
  const { severity, blocksSave, category, verificationStatus } = value;
  if (displayMessage !== undefined && typeof displayMessage !== "string") return null;
  if (occurrences !== undefined && !indexes(occurrences)) return null;
  const problem: MetadataProblem = {
    code: value["code"],
    path: [...value["path"]],
    occurrences: occurrences === undefined ? [] : [...occurrences],
    field: typeof field === "string" ? field : "",
    inputType: typeof inputType === "string" ? inputType : null,
    message: typeof message === "string" ? message : "",
    // Any severity but a warning has always been read as an error.
    ...(severity === undefined ? {} : { severity: severity === "warning" ? "warning" : "error" }),
    ...(displayMessage === undefined ? {} : { displayMessage }),
    ...(typeof location === "string" ? { location } : {}),
    ...(typeof blocksSave === "boolean" ? { blocksSave } : {}),
    ...(isCategory(category) ? { category } : {}),
    ...(isStatus(verificationStatus) ? { verificationStatus } : {}),
    ...("value" in value ? ownValue(value["value"]) : {}),
  };
  return { ...problem, severity: problemSeverity(problem) };
}
/** CEE's data-quality report, copied field by field. Answers null for a report that cannot be read. */
function readReport(value: unknown): MetadataReport | null {
  if (!object(value) || typeof value["isValid"] !== "boolean") return null;
  const listed: unknown = value["problems"];
  if (listed !== undefined && !Array.isArray(listed)) return null;
  const problems: ClassifiedProblem[] = [];
  for (const entry of listed ?? []) {
    const problem = readProblem(entry);
    if (!problem) return null;
    problems.push(problem);
  }
  const { canSave, structurallyValid } = value;
  return {
    valid: value["isValid"],
    isValid: value["isValid"],
    requiredFieldValueCount: count(value["requiredFieldValueCount"]),
    nonNullRequiredFieldValueCount: count(value["nonNullRequiredFieldValueCount"]),
    ...(typeof canSave === "boolean" ? { canSave } : {}),
    ...(typeof structurallyValid === "boolean" ? { structurallyValid } : {}),
    ...(value["pendingValidation"] === true ? { pendingValidation: true } : {}),
    problems,
  };
}

/** Converts an instance JSON Pointer to CEE's declaration path and repeated-entry coordinates. */
export function metadataLocation(
  template: CeeJsonObject,
  location: unknown,
): { path: string[]; occurrences: number[] } | undefined {
  if (
    typeof location !== "string" ||
    !location.startsWith("/") ||
    location === "/" ||
    /~(?![01])/.test(location)
  )
    return undefined;
  const segments = location
    .slice(1)
    .split("/")
    .map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"));
  const path: string[] = [],
    occurrences: number[] = [];
  let parent = template;
  for (let i = 0; i < segments.length; i++) {
    const key = segments[i];
    if (key === undefined) return undefined;
    const properties = parent["properties"];
    const property = object(properties) ? properties[key] : undefined;
    if (!object(property)) return undefined;
    path.push(key);
    let child = property;
    if (property["type"] === "array" && object(property["items"])) {
      child = property["items"];
      const next = segments[i + 1];
      if (next !== undefined && /^(0|[1-9]\d*)$/.test(next)) {
        i++;
        const index = Number(next);
        if (!Number.isSafeInteger(index)) return undefined;
        const input = object(child["_ui"])
          ? child["_ui"]["inputType"]
          : undefined;
        if (input !== "checkbox" && input !== "list") occurrences.push(index);
      } else if (next !== undefined) return undefined;
    }
    // Value wrappers and language/type annotations belong to this field, not another control.
    const last = i + 1 === segments.length - 1 ? segments[i + 1] : undefined;
    if (
      last !== undefined &&
      ["@id", "@value", "@type", "@language", "rdfs:label"].includes(last)
    )
      break;
    parent = child as CeeJsonObject;
  }
  return path.length ? { path, occurrences } : undefined;
}

/** One owner for loading, writes and the component/server reports about the current draft. */
export class MetadataState extends OperationCoordinator<
  "load" | "save" | "recovery"
> {
  readonly quality = signal<MetadataReport | null>(null);
  readonly reloadRequired = signal(false);
  readonly loadFailed = signal(false);
  readonly uncertainCreation = signal(false);
  private currentKey: string | (() => string) = "";
  private local: MetadataReport | null = null;
  private server: { key: string; problems: ClassifiedProblem[] } | undefined;

  // A validation notification alone needs no serialization. Compare the draft only
  // when there is a server report to attach or retire.
  private observedKey() {
    return typeof this.currentKey === "function"
      ? this.currentKey()
      : this.currentKey;
  }
  observe(value: unknown, key: string | (() => string)) {
    this.currentKey = key;
    if (this.server && this.server.key !== this.observedKey())
      this.server = undefined;
    this.local = readReport(value) ?? {
      valid: false,
      isValid: false,
      requiredFieldValueCount: 0,
      nonNullRequiredFieldValueCount: 0,
      problems: [
        {
          code: "reportUnavailable",
          severity: "error",
          path: [],
          occurrences: [],
          field: "",
          inputType: null,
          message: "",
        },
      ],
    };
    this.publish();
  }
  reject(value: unknown, key: string, template: CeeJsonObject) {
    if (!object(value) || key !== this.observedKey()) return;
    const problems: ClassifiedProblem[] = [];
    const findings = value["findings"];
    if (Array.isArray(findings)) {
      for (const fact of findings) {
        if (
          !object(fact) ||
          typeof fact["code"] !== "string" ||
          typeof fact["message"] !== "string" ||
          typeof fact["path"] !== "string" ||
          fact["verificationStatus"] === "passed"
        )
          continue;
        const category = ValidationPolicy.category(fact["code"]);
        const blocksSave = ValidationPolicy.blocksSave(fact["code"]);
        const location = metadataLocation(template, fact["path"]);
        problems.push({
          code: fact["code"],
          category,
          blocksSave,
          severity: blocksSave ? "error" : "warning",
          origin: "server",
          path: location?.path ?? [],
          occurrences: location?.occurrences ?? [],
          field: fact["path"],
          inputType: null,
          message: fact["message"],
        });
      }
    }
    // Older servers expose only errors/warnings. New reports include the same legacy rows,
    // so prefer categorized facts instead of presenting each finding twice.
    if (!Array.isArray(findings) || problems.length === 0) {
      for (const severity of ["error", "warning"] as const) {
        const entries = value[severity === "error" ? "errors" : "warnings"];
        if (!Array.isArray(entries)) continue;
        for (const entry of entries) {
          if (!object(entry) || typeof entry["message"] !== "string") continue;
          const location = metadataLocation(template, entry["location"]);
          problems.push({
            code: "serverValidation",
            severity,
            origin: "server",
            path: location?.path ?? [],
            occurrences: location?.occurrences ?? [],
            field:
              typeof entry["location"] === "string" ? entry["location"] : "",
            inputType: null,
            message: entry["message"],
          });
        }
      }
    }
    this.server = { key, problems };
    this.publish();
  }
  clearServer() {
    this.server = undefined;
    this.publish();
  }
  captureServer() {
    if (!this.server) return undefined;
    const rows = (severity: "error" | "warning") =>
      this.server!.problems.filter(
        (problem) => problem.severity === severity,
      ).map((problem) => ({
        location: problem.field,
        message: problem.message,
      }));
    return {
      key: this.server.key,
      errors: rows("error"),
      warnings: rows("warning"),
    };
  }
  private publish() {
    if (!this.local) {
      this.quality.set(null);
      return;
    }
    const problems = [...this.local.problems, ...(this.server?.problems ?? [])];
    this.quality.set({
      ...this.local,
      problems,
      canSave:
        this.local.canSave !== false &&
        this.local.structurallyValid !== false &&
        !problems.some((p) => problemSeverity(p) === "error"),
      structurallyValid:
        this.local.structurallyValid !== false &&
        !problems.some((p) => problemSeverity(p) === "error"),
      isValid: this.local.isValid && problems.length === 0,
    });
  }
}
