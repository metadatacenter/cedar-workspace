import type { Backend } from "./backend.service";
import { type FindOptions, pickerOptionLimit } from "./group-picker";
import { folded } from "./folded";
import type { Principal } from "./permissions-dialog";
import { usersNamed } from "./principal-pages";

/**
 * Finds users for a picker as their name is typed, so that no screen reads the whole directory. It
 * keeps every user it has offered, since the screen needs the user behind the option chosen.
 */
export class UserSearch<T extends Principal> {
  private readonly offered = new Map<string, T>();

  /**
   * `name` is how the screen shows a user, `invalid` what it says of an unreadable reply, and
   * `language` the page's.
   */
  constructor(
    private readonly api: Pick<Backend, "request" | "config">,
    private readonly name: (user: T) => string,
    private readonly invalid: () => string,
    private readonly language: () => string,
  ) {}

  /** A user a search has offered. */
  user(id: string) {
    return this.offered.get(id);
  }

  /**
   * A search that leaves out the users in `excluded`. A user is offered only when the name shown
   * contains the text, since the server also matches a name the screen does not show.
   */
  excluding(excluded: ReadonlySet<string>): FindOptions {
    return async (typed, signal) => {
      const text = typed.trim();
      const query = folded(text, this.language());
      const users = await usersNamed<T>(
        this.api,
        text,
        (user) => !excluded.has(user["@id"]) && folded(this.name(user), this.language()).includes(query),
        // One more than the picker lists, by which it knows to say that there are more.
        pickerOptionLimit + 1,
        this.invalid(),
        signal,
      );
      for (const user of users) this.offered.set(user["@id"], user);
      return users.map((user) => ({ id: user["@id"], label: this.name(user) }));
    };
  }
}
