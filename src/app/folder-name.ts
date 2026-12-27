import type { I18n } from "./i18n";
import { HttpError } from "./backend.service";

/**
 * The characters the server refuses in a folder's name: the one that separates the folders of a path,
 * and those that are not written, such as a tab or a line break.
 */
const refused = /[/\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u;

const refusal = (character: string, i18n: Pick<I18n, "t">) =>
  character === "/"
    ? i18n.t("ResourceDialog.NameHasSlash")
    : i18n.t("ResourceDialog.NameHasControlCharacter");

/** Why a folder cannot have this name, or nothing when it can. */
export function folderNameRefusal(name: string, i18n: Pick<I18n, "t">): string {
  const character = refused.exec(name)?.[0];
  return character === undefined ? "" : refusal(character, i18n);
}

/** Why the server refused a folder's name for a character in it, or nothing for any other refusal. */
export function refusedFolderName(error: unknown, i18n: Pick<I18n, "t">): string {
  if (!(error instanceof HttpError) || error.status !== 400) return "";
  const character = error.parameters["refusedCharacter"];
  return typeof character === "string" && character ? refusal(character, i18n) : "";
}

/**
 * Whether the server refused a name because an item in the same folder has it. Nothing was written and
 * the person can enter another name. An identity already taken by an earlier attempt has a code of its
 * own, so this one never stands for an attempt that took effect.
 */
export function refusedTakenName(error: unknown): boolean {
  return (
    error instanceof HttpError &&
    error.status === 409 &&
    (error.code === "nodeAlreadyPresent" || error.code === "uniqueConstraintCollision")
  );
}
