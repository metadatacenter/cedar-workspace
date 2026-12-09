import { JsonSourcePolicy, parseJson } from "./json-policy";
import { mintedResourceId, resourcePathId } from "./resource-address";
import type { CeeJsonObject, CeeRecoveryDraft } from "cedar-embeddable-editor";

/** What one attempt to create the instance sent, kept to judge what the identity holds afterwards. */
export interface MetadataCreateAttempt {
  submitted: CeeJsonObject;
  metadata: CeeJsonObject;
  typedName: string;
  needsElementIds: boolean;
}

/**
 * The identity a create page sends every attempt under, from its first Save until an attempt is known
 * to have created the instance. A draft written before identities were minted has none, and its
 * outcome cannot be checked.
 */
export interface MetadataCreation {
  id: string;
  attempt?: MetadataCreateAttempt;
}

/** Recovery draft stored by Workspace: accepts both CEE v1 structured drafts and v2 opaque-state drafts. */
export type StoredCeeDraft =
  | CeeRecoveryDraft
  | {
      format: "cedar-cee-draft";
      version: 1;
      template: CeeJsonObject;
      metadata: CeeJsonObject;
      drafts: readonly unknown[];
    }
  | {
      format: "cedar-cee-draft";
      version: 2;
      state: string;
      hasUnfinishedDrafts: boolean;
    };

export interface MetadataDraft {
  format: "cedar-workspace-draft";
  version: 1;
  scope: string;
  draft: StoredCeeDraft;
  template?: CeeJsonObject;
  name: string;
  baseline: string;
  baselineName: string;
  saved?: CeeJsonObject;
  etag: string | null;
  reloadRequired: boolean;
  uncertainCreation: boolean;
  creation?: MetadataCreation;
  server?: {
    key: string;
    errors: { location: string; message: string }[];
    warnings: { location: string; message: string }[];
  };
  pending?: {
    purpose: "save" | "access" | "acknowledgement";
    opened: CeeJsonObject;
    submitted: CeeJsonObject;
    etag: string;
    typedName: string;
    metadata: CeeJsonObject;
    needsElementIds: boolean;
  };
}

/** One tab's recovery copy. Sign-in/reload retain it; other accounts and deployments cannot adopt it. */
export function metadataDraftScope(
  deployment: string,
  account: string,
  mode: string,
  id: string,
  folder: string,
): string {
  return JSON.stringify([
    deployment,
    account,
    mode,
    id,
    mode === "create" ? folder : "",
  ]);
}
function isValidCeeDraft(value: unknown): value is StoredCeeDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as Record<string, unknown>;
  if (draft["format"] !== "cedar-cee-draft") return false;
  if (draft["version"] === 2) {
    return (
      typeof draft["state"] === "string" &&
      typeof draft["hasUnfinishedDrafts"] === "boolean"
    );
  }
  return draft["version"] === 1;
}

export function draftTemplate(value: MetadataDraft): CeeJsonObject | undefined {
  if (object(value.template)) return value.template;
  const draft = value.draft as unknown as Record<string, unknown>;
  if (draft["version"] === 2 && typeof draft["state"] === "string") {
    try {
      const parsed = parseJson<{ template?: unknown }>(draft["state"]);
      return object(parsed?.template) ? parsed.template : undefined;
    } catch {
      return undefined;
    }
  }
  return object(draft["template"]) ? draft["template"] : undefined;
}

export function draftUnfinished(
  draft: StoredCeeDraft | null | undefined,
): boolean {
  if (!draft) return false;
  const record = draft as unknown as Record<string, unknown>;
  if (record["version"] === 2) return record["hasUnfinishedDrafts"] === true;
  return Array.isArray(record["drafts"]) && record["drafts"].length > 0;
}

export function draftFingerprint(
  draft: StoredCeeDraft | null | undefined,
): unknown {
  if (!draft) return [];
  const record = draft as unknown as Record<string, unknown>;
  if (record["version"] === 2 && typeof record["state"] === "string")
    return record["state"];
  return record["drafts"] ?? [];
}

export function readMetadataDraft(text: string, scope: string): MetadataDraft {
  const value = parseJson<MetadataDraft>(text);
  if (
    value?.format !== "cedar-workspace-draft" ||
    value.version !== 1 ||
    value.scope !== scope ||
    !isValidCeeDraft(value.draft) ||
    (value.template !== undefined && !object(value.template)) ||
    typeof value.name !== "string" ||
    typeof value.baseline !== "string" ||
    typeof value.baselineName !== "string" ||
    (value.etag !== null && typeof value.etag !== "string") ||
    typeof value.reloadRequired !== "boolean" ||
    typeof value.uncertainCreation !== "boolean" ||
    (value.server &&
      (typeof value.server.key !== "string" ||
        ![value.server.errors, value.server.warnings].every(
          (rows) =>
            Array.isArray(rows) &&
            rows.every(
              (row) =>
                row &&
                typeof row.message === "string" &&
                typeof row.location === "string",
            ),
        ))) ||
    (value.pending &&
      (!["save", "access", "acknowledgement"].includes(value.pending.purpose) ||
        typeof value.pending.etag !== "string" ||
        typeof value.pending.typedName !== "string" ||
        typeof value.pending.needsElementIds !== "boolean" ||
        !value.pending.metadata ||
        !value.pending.opened ||
        !value.pending.submitted))
  )
    throw new Error();
  const [, , mode, id] = JSON.parse(scope) as string[];
  const matches = (artifact: CeeJsonObject | undefined) =>
    typeof artifact?.["@id"] === "string" &&
    resourcePathId(artifact["@id"]) === id;
  if (
    (mode === "edit" && !matches(value.saved)) ||
    (mode === "create" &&
      (value.saved !== undefined || !matches(draftTemplate(value)))) ||
    (value.pending &&
      (!matches(value.pending.opened) || !matches(value.pending.submitted))) ||
    (value.creation !== undefined && !validCreation(value, mode))
  )
    throw new Error();
  return value;
}
const object = (value: unknown): value is CeeJsonObject =>
  !!value && typeof value === "object" && !Array.isArray(value);
// Only a create page mints an identity, every attempt it records was sent under that identity, and an
// outcome left unknown names the attempt whose result is to be looked up.
function validCreation(
  value: MetadataDraft,
  mode: string | undefined,
): boolean {
  const creation = value.creation;
  const attempt = creation?.attempt;
  return (
    mode === "create" &&
    object(creation) &&
    mintedResourceId(creation.id, "template-instances") &&
    (attempt === undefined
      ? !value.uncertainCreation
      : object(attempt) &&
        object(attempt.submitted) &&
        attempt.submitted["@id"] === creation.id &&
        object(attempt.metadata) &&
        typeof attempt.typedName === "string" &&
        typeof attempt.needsElementIds === "boolean")
  );
}
/**
 * The tab keeps a draft until the page that wrote it clears it, and the tab's storage ends with the
 * tab. Nothing caps or prunes the drafts. Every draft left holds edits not yet saved or a save whose
 * outcome is unknown. Deleting the first loses work, and deleting the second lets a repeat create a
 * second instance. When the browser refuses a draft, the editor says so.
 */
export class MetadataDraftStore {
  constructor(
    readonly scope: string,
    private readonly storage: Storage,
  ) {}
  private get key() {
    return "cedar.metadata.draft:" + this.scope;
  }
  read(): MetadataDraft | null {
    const text = this.storage.getItem(this.key);
    return text === null ? null : readMetadataDraft(text, this.scope);
  }
  write(value: MetadataDraft): void {
    this.storage.setItem(this.key, JsonSourcePolicy.stringify(value));
  }
  clear(): void {
    this.storage.removeItem(this.key);
  }
}
