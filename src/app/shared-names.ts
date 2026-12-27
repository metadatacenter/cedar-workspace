/** Someone a list names. */
interface Listed {
  "@id": string;
  email?: string | null;
}

/**
 * The email addresses that tell apart the people on a list who have the same name, by their
 * identifiers. Someone whose name nobody else on the list has is left out, and so is someone whose
 * address the server did not give.
 */
export function emailsForSharedNames<T extends Listed>(people: readonly T[], nameOf: (person: T) => string) {
  const times = new Map<string, number>();
  for (const person of people) times.set(nameOf(person), (times.get(nameOf(person)) ?? 0) + 1);
  const emails = new Map<string, string>();
  for (const person of people)
    if (person.email && times.get(nameOf(person))! > 1) emails.set(person["@id"], person.email);
  return emails;
}
