import { describe, expect, it } from "vitest";
import { buildIndex, findEntities, renderFacts, type FactEdge } from "./graphFacts";

const P1 = "process:p1";
const P2 = "process:p2";
const SUB = "process:sub";
const edge = (processKey: string, rel: string, toKey: string, toLabel: string, group?: string): FactEdge => ({
  processKey,
  rel,
  toKey,
  toLabel,
  group,
  elementNames: ["step"],
});

const index = buildIndex(
  [
    { name: "INT100.01 Orders", processKey: P1, updatedAt: 2 },
    { name: "INT100_01", processKey: P1, updatedAt: 1 },
    { name: "INT200 Invoices", processKey: P2, updatedAt: 1 },
  ],
  [
    edge(P1, "TRIGGERED_BY", "trigger:schedule", "ScheduleTrigger"),
    edge(P1, "USES_ENV_GROUP", "envg:PlannerAPI", "PlannerAPI", "PlannerAPI"),
    edge(P1, "USES_ENV", "env:PlannerAPI.Url", "PlannerAPI.Url", "PlannerAPI"),
    edge(P2, "USES_ENV_GROUP", "envg:PlannerAPI", "PlannerAPI", "PlannerAPI"),
    edge(P2, "USES_ENV", "env:PlannerAPI.Token_url", "PlannerAPI.Token_url", "PlannerAPI"),
    edge(P1, "CALLS_SUBPROCESS", SUB, "Get D365 Access token"),
    edge(P2, "CALLS_SUBPROCESS", SUB, "Get D365 Access token"),
    edge(P2, "USES_ENV_GROUP", "envg:D365", "D365", "D365"),
    edge(P2, "CALLS_HTTP", "host:api.example.com", "api.example.com"),
  ],
  [{ group: "D365", name: "Microsoft Dynamics 365", status: "confirmed" }],
);

describe("findEntities", () => {
  it("finds named documents (twins resolve to one process)", () => {
    expect(findEntities("Mitä INT100_01 tekee?", index)).toEqual([{ type: "process", key: P1, label: "INT100.01 Orders" }]);
  });

  it("finds env groups by name, by a word that starts the group, and by confirmed system name", () => {
    expect(findEntities("Which integrations use PlannerAPI?", index).map((e) => e.key)).toEqual(["envg:PlannerAPI"]);
    expect(findEntities("Mitkä integraatiot puhuvat Plannerin kanssa?", index).map((e) => e.key)).toEqual(["envg:PlannerAPI"]);
    expect(findEntities("Who sends data to Microsoft Dynamics 365?", index).map((e) => e.key)).toEqual(["envg:D365"]);
  });

  it("finds subprocesses and hosts; nothing for unrelated questions", () => {
    expect(findEntities('Who calls "Get D365 Access token"?', index).map((e) => e.key)).toContain(SUB);
    expect(findEntities("Kuka kutsuu api.example.com-osoitetta?", index).map((e) => e.key)).toEqual(["host:api.example.com"]);
    expect(findEntities("Mikä on palkanlaskennan aikataulu?", index)).toEqual([]);
  });
});

describe("renderFacts", () => {
  it("lists every integration using an env group with its variables", () => {
    const text = renderFacts([{ type: "envGroup", key: "envg:PlannerAPI", label: "PlannerAPI" }], index);
    expect(text).toContain("Environment group PlannerAPI is used by 2 integration(s)");
    expect(text).toContain("INT100.01 Orders (also documented as INT100_01) — variables: Url");
    expect(text).toContain("INT200 Invoices — variables: Token_url");
  });

  it("names confirmed systems, subprocess callers and a process's connections", () => {
    expect(renderFacts([{ type: "envGroup", key: "envg:D365", label: "D365" }], index)).toContain("D365 (system: Microsoft Dynamics 365)");
    const sub = renderFacts([{ type: "subprocess", key: SUB, label: "Get D365 Access token" }], index);
    expect(sub).toContain("(not in the archive) is called by 2 integration(s)");
    const proc = renderFacts([{ type: "process", key: P2, label: "INT200 Invoices" }], index);
    expect(proc).toContain("- environment groups: PlannerAPI, D365 (system: Microsoft Dynamics 365)");
    expect(proc).toContain("- outbound calls: HTTP → api.example.com");
  });

  it("splits outbound calls by data direction when known", () => {
    const idx = buildIndex(
      [{ name: "INT9", processKey: "process:9", updatedAt: 1 }],
      [
        { ...edge("process:9", "CALLS_HTTP", "envg:A", "A", "A"), direction: "reads" },
        { ...edge("process:9", "CALLS_HTTP", "envg:B", "B", "B"), direction: "writes" },
        { ...edge("process:9", "CALLS_SFTP", "envg:C", "C", "C"), direction: "unknown" },
      ],
      [],
    );
    const text = renderFacts([{ type: "process", key: "process:9", label: "INT9" }], idx);
    expect(text).toContain("- reads from: HTTP → A");
    expect(text).toContain("- writes to: HTTP → B");
    expect(text).toContain("- other outbound calls: SFTP → C");
  });
});
