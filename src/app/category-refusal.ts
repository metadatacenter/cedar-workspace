import { HttpError } from "./backend.service";
import { I18n } from "./i18n";

/**
 * Why a category change failed, in the page's language. The server writes its refusals in English,
 * so the ones a person can meet here are worded by the code the server gives them. Any other keeps
 * the message it came with.
 */
export function categoryRefusal(error: unknown, i18n: I18n): string {
  if (!(error instanceof HttpError)) return error instanceof Error ? error.message : String(error);
  const { code, message, parameters } = error;
  switch (code) {
    // A taken name has two codes: one when a category is added and another when one is renamed.
    case "uniqueConstraintCollision":
    case "categoryAlreadyPresent":
      return typeof parameters["name"] === "string"
        ? i18n.t("Categories.NameTaken", { name: parameters["name"] })
        : message;
    case "invalidInput": {
      const { maximumLength: limit, length } = parameters;
      return typeof limit === "number" && typeof length === "number"
        ? i18n.t("Categories.NameTooLong", { limit, length })
        : message;
    }
    case "noWriteAccessToCategory":
      return i18n.t("Categories.NotAllowed");
    case "categoryNotFound":
    case "parentCategoryNotFound":
      return i18n.t("Categories.Missing");
    case "userNotFound":
    case "groupNotFound":
      return i18n.t("Categories.Access.PrincipalMissing");
    default:
      return message;
  }
}
