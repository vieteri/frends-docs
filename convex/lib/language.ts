/**
 * Round 22 (viet/archive/SPEC-answer-language.md): Finnish or English, by word evidence.
 * Used to tell Claude which language to answer in, and by the eval to measure whether it did.
 * Deterministic and cheap: common function words of each language, plus ä/ö as Finnish evidence.
 */

export type Language = "fi" | "en";

// Words frequent in one language and absent from the other ("on" and "se" are left out: both exist in English text).
const FINNISH = new Set(
  "ja ei että mitä mikä mitkä miten mihin missä mistä milloin miksi kuka ketkä onko ovatko voiko kun jos tai sekä eikä myös vain ovat oli olla tämä tämän nämä joka jotka jonka niiden sen niitä siihen siitä kautta jälkeen ennen aina kaikki mutta koska kuin vai niin eli jo vielä".split(" "),
);
const ENGLISH = new Set(
  "the and is are was were of to in which what how does do did it its that this these those when where who why if or with for from not by be been an a uses use used calls call sent sends then also only after before each every their there into than but because can should would will".split(" "),
);

/** Words of a text, lower case, Finnish letters kept. */
const words = (text: string) => text.toLowerCase().match(/[a-zåäö]+/g) ?? [];

/** "fi", "en", or null when the text has too little evidence either way. */
export function detectLanguage(text: string): Language | null {
  let fi = 0;
  let en = 0;
  for (const w of words(text)) {
    if (FINNISH.has(w) || /[äö]/.test(w)) fi++;
    else if (ENGLISH.has(w)) en++;
  }
  if (fi + en < 2 || fi === en) return null;
  return fi > en ? "fi" : "en";
}

/** Removes what is the same in any answer language: code, env references, markdown, links, archive names. */
export function stripNeutral(text: string, names: string[] = []): string {
  let out = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/#env\.[\w.]+/g, " ")
    .replace(/\]\([^)]*\)/g, "]")
    .replace(/\[\d+\]/g, " ");
  // Longest names first, so "INT901.01 Tilausten siirto" goes before a shorter name inside it.
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    if (name.trim()) out = out.split(name).join(" ");
  }
  return out.replace(/[*_#>|]/g, " ");
}

/** Sentences and lines of an answer (table rows and list items count as one each). */
export function sentencesOf(text: string): string[] {
  return text
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!?])\s+(?=[A-ZÅÄÖ])/))
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Share of the answer's classifiable sentences that are in `language` (0..1), or null when no sentence
 * could be classified. `names` (document names, usually Finnish) are ignored wherever they appear.
 */
export function languageShare(answer: string, language: Language, names: string[] = []): number | null {
  let classified = 0;
  let matching = 0;
  for (const sentence of sentencesOf(stripNeutral(answer, names))) {
    const lang = detectLanguage(sentence);
    if (!lang) continue;
    classified++;
    if (lang === language) matching++;
  }
  return classified === 0 ? null : matching / classified;
}

/**
 * The instruction sent right after the question (round 22, measured in viet/archive/SPEC-answer-language.md).
 * The system prompt's "same language as the question" wasn't enough: with citations on, Haiku copies
 * Finnish source sentences into English answers. Naming the language next to the question raised the share of
 * English sentences in English answers from 0.88 to 0.97 on the demo eval (same in the system prompt too: no better).
 */
export function answerLanguageNote(question: string): string | null {
  const lang = detectLanguage(question);
  if (lang === "en") {
    return "Write the whole answer in English. The documents are mostly in Finnish: translate every fact you take from them, including cited ones, and never copy a Finnish sentence. Names of integrations stay as they are.";
  }
  if (lang === "fi") {
    return "Kirjoita koko vastaus suomeksi. Käännä englanninkieliset lähteet (esimerkiksi Connections-faktat) suomeksi. Integraatioiden nimet pysyvät ennallaan.";
  }
  return null;
}
