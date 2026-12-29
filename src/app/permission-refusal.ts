import { HttpError } from "./backend.service";
import { I18n } from "./i18n";

/**
 * Why the permissions of a resource could not be read or changed, in the page's language. The server
 * writes its refusals in English, so the ones a person can meet here are worded by the code or status
 * it gives them. Any other keeps the message it came with.
 */
export function permissionRefusal(error: unknown, i18n: I18n): string {
  if (!(error instanceof HttpError)) return error instanceof Error ? error.message : String(error);
  const { code, message, parameters, status } = error;
  switch (code) {
    case "userNotFound":
    case "groupNotFound":
      return i18n.t("Categories.Access.PrincipalMissing");
    case "noReadAccessToResource":
      return i18n.t("Permissions.NoAccess");
    case "noWriteAccessToResource":
      return i18n.t(
        parameters["requiredCapability"] === "transferOwnership"
          ? "Permissions.OnlyOwnerTransfers"
          : "Permissions.NotAllowed",
      );
  }
  if (status === 404) return i18n.t("Permissions.Missing");
  return status >= 500 ? i18n.t("Permissions.ServerProblem", { status }) : message;
}
