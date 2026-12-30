import { HttpError } from "./backend.service";

/** A missing/invalid acknowledgement cannot prove that a mutation did not commit. */
export function uncertainWrite(error: unknown): boolean {
  return (
    !(error instanceof HttpError) ||
    error.status === 0 ||
    (error.status >= 200 && error.status < 300) ||
    error.status === 408 ||
    error.status >= 500
  );
}

/**
 * Whether the server refused to publish an artifact, to renumber it or to create a draft of it, because
 * only its owner may, whatever role the caller holds. Nothing was written, so the outcome is known and nothing needs
 * recovering.
 */
export function refusedToNonOwner(error: unknown): boolean {
  return (
    error instanceof HttpError &&
    error.status === 403 &&
    error.code === "versioningOnlyByOwner"
  );
}

/** Whether the server refused to renumber a draft to a version not above that of the version before it. */
export function refusedVersionOrder(error: unknown): boolean {
  return (
    error instanceof HttpError &&
    error.status === 400 &&
    error.reason === "versionNotAbovePredecessor"
  );
}

/**
 * The translation key that says why a draft could not be renumbered, for the two refusals that come
 * from its place among its versions, and otherwise nothing.
 */
export function renumberingRefusal(error: unknown): string {
  if (!(error instanceof HttpError)) return "";
  if (error.status === 400 && error.code === "publishedArtifactCanNotBeChanged")
    return "ResourceDialog.RenumberPublished";
  if (error.status === 409 && error.code === "versioningOnlyOnLatest")
    return "ResourceDialog.RenumberNotLatest";
  return "";
}

/** The reasons the server gives for a write refused by a deployment-level value-constraint switch. */
const featureSwitchReasons: readonly string[] = [
  "definitionWritesDisabled",
  "bindingWritesDisabled",
  // The server refuses a composite definition, including the successor draft of one, while composition is off.
  "compositionDisabled",
];

/**
 * Whether the server refused a write because a deployment-level value-constraint switch is off.
 * Nothing was written and reloading cannot enable a deployment switch.
 */
export function refusedByFeatureSwitch(error: unknown): boolean {
  return (
    error instanceof HttpError &&
    error.status === 403 &&
    featureSwitchReasons.includes(error.reason ?? "")
  );
}

/**
 * Whether the server refused a deletion because a published value constraint is bound by a saved schema.
 * Nothing was deleted and reloading cannot remove the binding.
 */
export function refusedByBindingInUse(error: unknown): boolean {
  return (
    error instanceof HttpError &&
    error.status === 409 &&
    error.reason === "valueConstraintBinding"
  );
}

/**
 * The codes the server gives a category change the tree rules out. A sibling with the same name has
 * two: one when a category is added and another when one is renamed.
 */
const categoryTreeRefusals: readonly string[] = [
  "categoryAlreadyPresent",
  "uniqueConstraintCollision",
  "categoryCanNotBeDeleted",
];

/**
 * Whether the server refused a category change because of what the category tree already holds: a
 * sibling with the same name, or subcategories or tagged artifacts beneath a category to delete.
 * Nothing was written and the person can choose another name or category. Only the Categories page
 * asks this. Elsewhere a name collision can be an earlier attempt that took effect.
 */
export function refusedByCategoryTree(error: unknown): boolean {
  return (
    error instanceof HttpError &&
    error.status === 409 &&
    categoryTreeRefusals.includes(error.code ?? "")
  );
}

export function writeRequiresRecovery(error: unknown): boolean {
  if (refusedByFeatureSwitch(error) || refusedByBindingInUse(error)) return false;
  return (
    uncertainWrite(error) ||
    (error instanceof HttpError &&
      [401, 403, 404, 409, 412, 428].includes(error.status))
  );
}
