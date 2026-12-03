import { describe, expect, it } from "vitest";
import { answerLanguageNote, detectLanguage, languageShare, sentencesOf, stripNeutral } from "./language";

const NAMES = ["INT901.01 Tilausten siirto verkkokaupasta ERP:hen", "INT904.01 Palautusilmoitusten kirjaus ERP:hen"];

describe("detectLanguage", () => {
  it("tells Finnish and English questions apart", () => {
    expect(detectLanguage("Mihin järjestelmään tilaukset lähetetään ja mitä tapahtuu virhetilanteissa?")).toBe("fi");
    expect(detectLanguage("Miten INT901.01 käynnistyy?")).toBe("fi");
    expect(detectLanguage("Which integrations use the ERP API, and what happens if an order fails?")).toBe("en");
    expect(detectLanguage("What does the integration INT901.01 do?")).toBe("en");
    expect(detectLanguage("Which integrations use ErpApi?")).toBe("en");
  });

  it("returns null without enough evidence", () => {
    expect(detectLanguage("ErpApi")).toBeNull();
    expect(detectLanguage("INT901.01")).toBeNull();
    expect(detectLanguage("")).toBeNull();
  });
});

describe("languageShare", () => {
  it("counts the Finnish sentences an English answer copied from its sources", () => {
    const answer = [
      "**Integrations that use the ERP API**",
      "- INT901.01 (web shop orders to ERP): Step 5 creates the sales order in the ERP with a POST call.[4]",
      "- The order is not acknowledged to the web shop. Prosessi kuittaa verkkokauppaan ERP:n tilausnumeron vasta, kun myyntitilaus on tallentunut.[1]",
      "- If processing fails, virhe ohjataan virheilmoitusprosessiin ja tilaus jää käsittelemättömäksi.[1]",
    ].join("\n");
    const share = languageShare(answer, "en", NAMES)!;
    expect(share).toBeGreaterThan(0.4);
    expect(share).toBeLessThan(0.9);
  });

  it("is 1 for a clean English answer that names Finnish documents", () => {
    const answer = `Four integrations use the ErpApi environment group:\n- ${NAMES[0]} — variables: ApiKey, Url [1]\n- ${NAMES[1]} — it uses the ERP for returns, and the documents list its variables.[2]`;
    expect(languageShare(answer, "en", NAMES)).toBe(1);
  });

  it("is 0 for a wholly Finnish answer to an English question, and 1 against Finnish", () => {
    const answer = "Web shop API -riippuvuus on kahdessa integraatiossa, ja toinen niistä kirjoittaa siihen.\nDokumenteissa ei ole muita integraatioita, jotka käyttäisivät verkkokaupan API:a.";
    expect(languageShare(answer, "en")).toBe(0);
    expect(languageShare(answer, "fi")).toBe(1);
  });

  it("is null when nothing can be classified", () => {
    expect(languageShare("`#env.ErpApi.Url`\n[1]", "en")).toBeNull();
  });
});

describe("helpers", () => {
  it("strips code, env references, markers and archive names", () => {
    const out = stripNeutral(`Uses \`x\` and #env.ErpApi.Url in ${NAMES[0]}.[3]`, NAMES);
    expect(out).not.toMatch(/ErpApi|Tilausten|\[3\]|`/);
  });

  it("splits lines and sentences", () => {
    expect(sentencesOf("One. Two!\n- Three? four")).toEqual(["One.", "Two!", "- Three? four"]);
  });
});

describe("answerLanguageNote", () => {
  it("names English for an English question and Finnish for a Finnish one", () => {
    expect(answerLanguageNote("Which integrations use ErpApi?")).toMatch(/^Write the whole answer in English/);
    expect(answerLanguageNote("Mitkä integraatiot käyttävät ErpApi-ryhmää?")).toMatch(/^Kirjoita koko vastaus suomeksi/);
  });

  it("adds nothing when the language isn't clear", () => {
    expect(answerLanguageNote("ErpApi")).toBeNull();
  });
});
