import { describe, expect, it } from "vitest";
import { answerSearch } from "./answer-search";

describe("The answer search for a search of titles", () => {
  it.each([
    ["Former Smoker", '[pv]"Former Smoker"'],
    ["  female  ", '[pv]"female"'],
    ['"Eye and Orbit"', '[pv]"Eye and Orbit"'],
    // Lower-case and, or and not are words, and so is an operator inside another word.
    ["eye and orbit", '[pv]"eye and orbit"'],
    ["ORAL cavity", '[pv]"ORAL cavity"'],
    // Punctuation the query syntax gives no meaning is text.
    ["p<0.05", '[pv]"p<0.05"'],
    ["mg/dL", '[pv]"mg/dL"'],
    ["50%", '[pv]"50%"'],
    ["non-smoker", '[pv]"non-smoker"'],
    // Inside quotation marks a colon is text too.
    ['"ratio: 2"', '[pv]"ratio: 2"'],
    ["Dohányzó", '[pv]"Dohányzó"'],
  ])("looks for the text of %s", (search, expected) => {
    expect(answerSearch(search)).toBe(expected);
  });

  it.each([
    null,
    "",
    "   ",
    '""',
    "%",
    "*",
    "smok*",
    "fem?le",
    "title:statistics",
    "https://purl.obolibrary.org/obo/DOID_9256",
    '"Eye and Orbit" lens',
    '"unfinished',
    "male OR female",
    "smoking AND never",
    "injury NOT template",
    "NOT template",
    "male && female",
    "male || female",
    "+male female",
    "injury -template",
    "!template",
    "(male female)",
    "ratio\\:2",
    '[pv]"Former Smoker"',
    "[PV]=female",
    "smoking [pv]never",
  ])("offers none for %s", (search) => {
    expect(answerSearch(search)).toBeUndefined();
  });
});
