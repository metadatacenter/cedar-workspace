import { HttpError } from "./backend.service";
import { I18n } from "./i18n";

/**
 * Whether the server refused a group's name because another group has it. Nothing was written, and
 * the person can choose another name. Without the code a conflict can be an earlier attempt that
 * took effect.
 */
export const refusedGroupName = (error: unknown): boolean =>
  error instanceof HttpError && error.status === 409 && error.code === "groupAlreadyPresent";

/**
 * Why a group could not be read or changed, in the page's language. The server writes its refusals
 * in English, so the ones a person can meet here are worded by the code or status it gives them. Any
 * other keeps the message it came with. `name` is the group's name as the change would have it.
 */
export function groupRefusal(error: unknown, i18n: I18n, name: string): string {
  if (!(error instanceof HttpError)) return error instanceof Error ? error.message : String(error);
  const { code, message, parameters, status } = error;
  switch (code) {
    case "groupAlreadyPresent":
      return i18n.t("Groups.NameTaken", { name });
    case "invalidInput": {
      const { maximumLength: limit, length } = parameters;
      return typeof limit === "number" && typeof length === "number"
        ? i18n.t("Groups.NameTooLong", { limit, length })
        : message;
    }
    case "groupCanBeModifiedOnlyByGroupAdmin":
    case "groupCanBeDeletedOnlyByGroupAdmin":
      return i18n.t("Groups.NotAdministrator");
    case "groupUsersNotUpdated":
      // Only leaving a group is refused with a conflict, to someone who runs it.
      return status === 409 ? i18n.t("Groups.NowAdministrator") : message;
    case "userNotFound":
      return i18n.t("Groups.UserMissing");
  }
  return status === 404 ? i18n.t("Groups.Missing") : message;
}
