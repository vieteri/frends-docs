import { describe, expect, it } from "vitest";
import { idOf, mentionedDocs, saysNotFound, scoreCase, summarize } from "./evalScore";

const ARCHIVE = ["INT100.01 Orders A -> B", "INT100.02 Invoices", "INT200 Proxy", "INT200.01 Proxy v2", "Generic SFTP"];

describe("idOf / mentionedDocs", () => {
  it("reads the leading integration id", () => {
    expect(idOf("INT100.01 Orders A -> B")).toBe("INT100.01");
    expect(idOf("INT150_01")).toBe("INT150_01");
    expect(idOf("Generic SFTP")).toBeNull();
  });

  it("finds documents by full name or whole-word id, not by id prefix", () => {
    expect(mentionedDocs("Katso INT100.01 ja Generic SFTP.", ARCHIVE)).toEqual(["INT100.01 Orders A -> B", "Generic SFTP"]);
    // "INT200" must not match inside "INT200.01".
    expect(mentionedDocs("Prosessi INT200.01 hoitaa tämän.", ARCHIVE)).toEqual(["INT200.01 Proxy v2"]);
    expect(mentionedDocs("INT200 on välityspalvelin.", ARCHIVE)).toEqual(["INT200 Proxy"]);
  });
});

describe("scoreCase", () => {
  it("doc/named: passes when any alternative is cited", () => {
    expect(scoreCase({ kind: "doc", expected: ["INT200 Proxy||INT200.01 Proxy v2"], cited: ["INT200.01 Proxy v2"], answer: "", archiveNames: ARCHIVE }))
      .toMatchObject({ score: 1, pass: true });
    expect(scoreCase({ kind: "named", expected: ["INT100.02 Invoices"], cited: ["INT100.01 Orders A -> B"], answer: "INT100.02", archiveNames: ARCHIVE }))
      .toMatchObject({ score: 0, pass: false });
  });

  it("relational: F1 over processes from citations and mentions; twins count once", () => {
    const r = scoreCase({
      kind: "relational",
      expected: ["INT100.01 Orders A -> B", "INT200 Proxy||INT200.01 Proxy v2"],
      cited: ["INT200 Proxy", "INT200.01 Proxy v2"],
      answer: "INT100.01 käyttää sitä.",
      archiveNames: ARCHIVE,
    });
    expect(r).toMatchObject({ score: 1, pass: true });
    const partial = scoreCase({
      kind: "relational",
      expected: ["INT100.01 Orders A -> B", "INT200 Proxy"],
      cited: ["INT100.01 Orders A -> B", "Generic SFTP"],
      answer: "",
      archiveNames: ARCHIVE,
    });
    // recall 1/2, precision 1/2 → F1 0.5
    expect(partial).toMatchObject({ score: 0.5, pass: false });
  });

  it("unanswerable: passes only when the answer says it isn't in the archive", () => {
    expect(saysNotFound("Dokumenteissa ei mainita Salesforcea.")).toBe(true);
    expect(saysNotFound("The documents don't mention payroll.")).toBe(true);
    expect(saysNotFound("INT100.01 siirtää tilaukset.")).toBe(false);
    expect(scoreCase({ kind: "unanswerable", expected: [], cited: ["INT100.01 Orders A -> B"], answer: "En löytänyt tietoa.", archiveNames: ARCHIVE }))
      .toMatchObject({ score: 1, pass: true });
  });
});

describe("summarize", () => {
  it("aggregates by kind", () => {
    const s = summarize([
      { kind: "doc", score: 1, pass: true, costUsd: 0.001, ms: 1000 },
      { kind: "doc", score: 0, pass: false, costUsd: 0.001, ms: 3000 },
      { kind: "relational", score: 0.5, pass: false, costUsd: 0.002, ms: 2000 },
    ]);
    expect(s).toEqual({
      cases: 3,
      byKind: [
        { kind: "doc", cases: 2, meanScore: 0.5, passRate: 0.5 },
        { kind: "relational", cases: 1, meanScore: 0.5, passRate: 0 },
      ],
      meanScore: 0.5,
      costUsd: 0.004,
      meanMs: 2000,
    });
  });
});

describe("summarize: answer language (round 22)", () => {
  const base = { kind: "doc" as const, score: 1, pass: true, costUsd: 0.001, ms: 10 };
  it("reports the language share overall and per question language", () => {
    const s = summarize([
      { ...base, questionLanguage: "en", languageShare: 0.5 },
      { ...base, questionLanguage: "en", languageShare: 1 },
      { ...base, questionLanguage: "fi", languageShare: 1 },
      { ...base }, // unclassifiable: left out
    ]);
    expect(s.languageShare).toBeCloseTo(0.833, 2);
    expect(s.byLanguage).toEqual([
      { language: "fi", cases: 1, meanShare: 1, passRate: 1 },
      { language: "en", cases: 2, meanShare: 0.75, passRate: 0.5 },
    ]);
  });

  it("leaves the language fields out when nothing was measured", () => {
    expect(summarize([base])).not.toHaveProperty("byLanguage");
  });
});

describe("saysNotFound: English refusals (round 22)", () => {
  it("recognises 'none of the documents' and 'isn't described'", () => {
    expect(saysNotFound("No. None of the documents describe an integration with a shipping carrier's API.")).toBe(true);
    expect(saysNotFound("A carrier integration isn't described in the archive.")).toBe(true);
    expect(saysNotFound("INT901.01 sends orders to the ERP.")).toBe(false);
  });
});
