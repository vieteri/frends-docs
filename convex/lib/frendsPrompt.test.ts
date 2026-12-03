/// <reference types="vite/client" />
/* eslint-disable @typescript-eslint/no-explicit-any -- the legacy helpers are copied verbatim from the route */
import { describe, expect, it } from "vitest";
import fixtureText from "./frendsPrompt.fixture.json?raw";
import {
  buildGenerationPrompt,
  documentLanguage,
  extractEnvVariables,
  parseProcessInput,
  postProcessDocument,
  retrievalText,
  type Example,
  type ProcessInput,
} from "./frendsPrompt";

// ── Legacy reference ────────────────────────────────────────────────────────
// route.ts lines 199-352, copied verbatim. Only the function names gained a `legacy` prefix.
function legacyExtractEnvironmentVariables(processedInput: unknown): Array<{ryhmä: string, nimi: string}> {
  const envVars = new Set<string>();

  function extractFromValue(value: any) {
    if (typeof value === 'string') {
      // Match full environment variable patterns: #env.GROUP.VARIABLE
      const envMatches = value.match(/#env\.\w+\.\w+/g);
      if (envMatches) {
        envMatches.forEach(match => {
          envVars.add(match);
        });
      }
    } else if (typeof value === 'object' && value !== null) {
      // Recursively search through nested objects
      Object.values(value).forEach(nestedValue => {
        extractFromValue(nestedValue);
      });
    }
  }

  if (typeof processedInput === 'object' && processedInput !== null && 'elementParameters' in processedInput) {
    const elementParameters = (processedInput as any).elementParameters;
    
    if (Array.isArray(elementParameters)) {
      elementParameters.forEach((element: any) => {
        if (element.parameters && typeof element.parameters === 'object') {
          // Recursively extract from all parameter values
          extractFromValue(element.parameters);
        }
      });
    }
  }

  // Parse and group the environment variables
  const result = Array.from(envVars).map(envVar => {
    // Extract group and variable from #env.GROUP.VARIABLE
    const match = envVar.match(/#env\.(\w+)\.(\w+)/);
    if (match) {
      return {
        ryhmä: match[1], // GROUP
        nimi: match[2]   // VARIABLE
      };
    }
    // Fallback for malformed patterns
    return {
      ryhmä: 'Yleinen',
      nimi: envVar.replace('#env.', '')
    };
  });

  // Sort by group, then by variable name for consistent output
  return result.sort((a, b) => {
    if (a.ryhmä !== b.ryhmä) {
      return a.ryhmä.localeCompare(b.ryhmä);
    }
    return a.nimi.localeCompare(b.nimi);
  });
}

// Extract promotable variables from BPMN data
function legacyExtractPromotableVariables(processedInput: unknown): Array<{nimi: string, selite: string}> {
  const promotions: Array<{nimi: string, selite: string}> = [];

  if (typeof processedInput === 'object' && processedInput !== null && 'elementParameters' in processedInput) {
    const elementParameters = (processedInput as any).elementParameters;
    
    if (Array.isArray(elementParameters)) {
      elementParameters.forEach((element: any) => {
        // Check for promoteResultAs property
        if (element.promoteResultAs && element.promoteResultAs !== '') {
          const promotedName = element.promoteResultAs;
          
          // Generate Finnish description based on element type and name
          let description = '';
          
          if (element.type === 'Expression') {
            // More specific descriptions based on variable name patterns
            const varName = element.parameters?.variableName || promotedName;
            if (varName.toLowerCase().includes('id')) {
              description = `Yksilöivä tunnus, joka haetaan syöttötiedoista`;
            } else if (varName.toLowerCase().includes('token')) {
              description = `Valtuutustunnus API-kutsujen tekemiseen`;
            } else if (varName.toLowerCase().includes('response')) {
              description = `API-kutsun vastausdata`;
            } else if (varName.toLowerCase().includes('data')) {
              description = `Käsitelty data-objekti`;
            } else if (varName.toLowerCase().includes('filename')) {
              description = `Generoitu tiedostonimi`;
            } else {
              description = `Lauseke-elementin tulos: ${element.name || 'nimetön lauseke'}`;
            }
          } else if (element.type === 'Task') {
            description = `Tehtävän tulos: ${element.name || 'nimetön tehtävä'}`;
          } else if (element.type === 'CallActivity') {
            description = `Alaprosessin tulos: ${element.name || 'nimetön alaprosessi'}`;
          } else {
            description = `${element.type}-elementin tulos: ${element.name || 'nimetön elementti'}`;
          }
          
          promotions.push({
            nimi: promotedName,
            selite: description
          });
        }
      });
    }
  }

  // Sort promotions by name for consistent output
  return promotions.sort((a, b) => a.nimi.localeCompare(b.nimi));
}

// Generate promotable variables table
function legacyGeneratePromotableVariablesTable(promotions: Array<{nimi: string, selite: string}>): string {
  if (promotions.length === 0) {
    return ''; // Don't generate section if no promotions
  }
  
  const tableRows = promotions.map(promo => 
    `| ${promo.nimi} | ${promo.selite} |`
  ).join('\n');
  
  return `

### 2.2.2 Promotoinnit

Prosessi promootaa seuraavat muuttujat kutsuvalle prosessille:

| **Nimi** | **Selite** |
| :--- | :--- |
${tableRows}
`;
}

// Generate environment variables table
function legacyGenerateEnvironmentVariablesTable(envVars: Array<{ryhmä: string, nimi: string}>): string {
  if (envVars.length === 0) {
    return `
## 2.4. Ympäristömuuttujat

Ei ympäristömuuttujia.`;
  }

  const tableRows = envVars.map(envVar => 
    `| ${envVar.ryhmä} | ${envVar.nimi} |  |  |`
  ).join('\n');

  return `
## 2.4. Ympäristömuuttujat

| **Ryhmä** | **Muuttuja** | **TEST** | **PROD** |
| :----------- |:----------- | :--- | :--- |
${tableRows}`;
}

/** route.ts lines 540-565: input handling, without the truncation that is not ported. */
function legacyProcessedInput(userInput: string): any {
  let parsedInput: any;
  try {
    parsedInput = typeof userInput === "string" ? JSON.parse(userInput) : userInput;
  } catch {
    parsedInput = userInput;
  }
  let processedInput: any = parsedInput;
  if (
    typeof parsedInput === "object" &&
    parsedInput !== null &&
    "bpmn" in parsedInput &&
    "elementParameters" in parsedInput
  ) {
    processedInput = {
      name: parsedInput.name,
      description: parsedInput.description,
      bpmn: parsedInput.bpmn,
      elementParameters: parsedInput.elementParameters,
    };
  }
  return processedInput;
}

/** route.ts lines 829-850: strip the model's environment sections, trim, append the generated table. */
function legacyPostProcess(modelText: string, processedInput: unknown): string {
  let cleanedResponse = modelText;
  cleanedResponse = cleanedResponse.replace(/## 2\.4\..*Ympäristömuuttujat[\s\S]*$/i, "");
  cleanedResponse = cleanedResponse.replace(/###?\s*Ympäristömuuttujat[\s\S]*?(?=###?|$)/gi, "");
  cleanedResponse = cleanedResponse.replace(/\|[^|]*Ympäristömuuttujat[^|]*\|[\s\S]*?(?=\n\n|###?|$)/gi, "");
  cleanedResponse = cleanedResponse.replace(/.*Ei ympäristömuuttujia.*\n?/gi, "");
  cleanedResponse = cleanedResponse.trim();
  const envVarsTable = legacyGenerateEnvironmentVariablesTable(legacyExtractEnvironmentVariables(processedInput));
  return cleanedResponse + envVarsTable;
}

/** Env references as the route computes them, in the route's own shape. */
function legacyEnv(raw: string): Array<{ ryhmä: string; nimi: string }> {
  return legacyExtractEnvironmentVariables(legacyProcessedInput(raw));
}

/** The route's cleaned-up env list, in our shape, for direct comparison. */
function ourEnv(raw: string): Array<{ ryhmä: string; nimi: string }> {
  return extractEnvVariables(parseProcessInput(raw)).map((v) => ({ ryhmä: v.group, nimi: v.name }));
}

const fixture: ProcessInput = parseProcessInput(fixtureText);
const EXAMPLES_HEADING =
  "## Esimerkkejä aiemmista dokumenteista (käytä rakenteen ja tyylin mallina, älä kopioi sisältöä):";
const PROMOTIONS_INSTRUCTION = "🔴 MANDATORY: Include the following 2.2.2 Promotoinnit section EXACTLY as shown:";
const ENV_HEADING = "## 2.4. Ympäristömuuttujat";
const NO_ENV_TABLE = "\n## 2.4. Ympäristömuuttujat\n\nEi ympäristömuuttujia.";

/** A minimal BPMN-export JSON string around the given elements. */
function processJson(elementParameters: unknown[], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ name: "Testiprosessi", description: "Kuvaus", bpmn: "<bpmn/>", elementParameters, ...extra });
}

describe("parseProcessInput", () => {
  it("keeps only name, description, bpmn and elementParameters from a BPMN export, in the route's key order", () => {
    const parsed = parseProcessInput(fixtureText);
    expect(parsed.name).toBe("Tilausten siirto ERP-järjestelmästä CRM-järjestelmään");
    expect(parsed.description).toMatch(/^Hakee avoimet tilaukset/);
    expect(parsed.raw).toBe(fixtureText);
    expect(Object.keys(parsed.data!)).toEqual(["name", "description", "bpmn", "elementParameters"]);
    expect(parsed.data).not.toHaveProperty("version");
    expect(JSON.stringify(parsed.data, null, 2)).toBe(
      JSON.stringify(legacyProcessedInput(fixtureText), null, 2),
    );
  });

  it("uses `in` for presence, so an empty bpmn still makes a BPMN export and extra keys are dropped", () => {
    const raw = '{"bpmn":"","elementParameters":[],"extra":1}';
    const parsed = parseProcessInput(raw);
    expect(parsed.data).not.toHaveProperty("extra");
    expect(JSON.stringify(parsed.data)).toBe('{"bpmn":"","elementParameters":[]}');
    expect(JSON.stringify(parsed.data)).toBe(JSON.stringify(legacyProcessedInput(raw)));
  });

  it("gives empty name and description when they are missing, and leaves them out of data", () => {
    const raw = '{"bpmn":"<x/>","elementParameters":[]}';
    const parsed = parseProcessInput(raw);
    expect(parsed.name).toBe("");
    expect(parsed.description).toBe("");
    expect(JSON.stringify(parsed.data)).toBe('{"bpmn":"<x/>","elementParameters":[]}');
  });

  it("treats a non-string name as missing but keeps the raw value in data, as the route does", () => {
    const raw = '{"name":5,"description":null,"bpmn":"x","elementParameters":[]}';
    const parsed = parseProcessInput(raw);
    expect(parsed.name).toBe("");
    expect(parsed.description).toBe("");
    expect(parsed.data).toMatchObject({ name: 5, description: null });
    expect(JSON.stringify(parsed.data)).toBe(JSON.stringify(legacyProcessedInput(raw)));
  });

  it("passes another JSON object through whole when it has no bpmn", () => {
    const raw = '{"name":"Testi","elementParameters":[{"type":"Start"}],"extra":1}';
    const parsed = parseProcessInput(raw);
    expect(parsed.name).toBe("Testi");
    expect(parsed.description).toBe("");
    expect(parsed.data).toEqual({ name: "Testi", elementParameters: [{ type: "Start" }], extra: 1 });
    expect(JSON.stringify(parsed.data)).toBe(JSON.stringify(legacyProcessedInput(raw)));
  });

  it("passes a generic JSON object through as data", () => {
    const parsed = parseProcessInput('{"foo":"bar"}');
    expect(parsed.data).toEqual({ foo: "bar" });
    expect(parsed.name).toBe("");
  });

  it("gives null data for JSON arrays, strings, numbers and null", () => {
    for (const raw of ["[1,2]", '"text"', "42", "null", "true"]) {
      const parsed = parseProcessInput(raw);
      expect(parsed.data).toBeNull();
      expect(parsed.name).toBe("");
      expect(parsed.raw).toBe(raw);
    }
  });

  it("gives null data for non-JSON text, keeps it raw, and treats empty input as non-JSON", () => {
    const text = "Tee dokumentti tilaussiirrosta, ota huomioon virheet.";
    expect(parseProcessInput(text)).toEqual({ name: "", description: "", data: null, raw: text });
    expect(parseProcessInput("")).toEqual({ name: "", description: "", data: null, raw: "" });
  });
});

describe("retrievalText", () => {
  it("joins name, description and the names and selectedTypeIds of Start/Task/CallActivity/Decision elements", () => {
    expect(retrievalText(fixture)).toBe(
      [
        "Tilausten siirto ERP-järjestelmästä CRM-järjestelmään",
        "Hakee avoimet tilaukset ERP-järjestelmän tietokannasta, muuntaa ne CRM-rajapinnan muotoon ja lähettää ne. Virhetilanteessa lähetetään ilmoitus.",
        "Start",
        "HttpTrigger",
        "Hae avoimet tilaukset",
        "Frends.Sql.ExecuteQuery",
        "Onko tilauksia?",
        "Decision",
        "Lähetä tilaukset CRM:ään",
        "Frends.HTTP.HttpRequest",
        "Kirjaa lokiin",
        "Frends.Process.CallProcess",
        "Ilmoita virheestä",
        "Frends.Email.SendEmail",
      ].join("\n"),
    );
  });

  it("leaves out Expression and End elements and parameter values", () => {
    const text = retrievalText(fixture);
    expect(text).not.toContain("Muunna tilaukset");
    expect(text).not.toContain("Valmis");
    expect(text).not.toContain("SELECT");
    expect(text).not.toContain("#env.");
  });

  it("caps the text at 2000 characters", () => {
    const long = parseProcessInput(processJson([], { description: "x".repeat(5000) }));
    const text = retrievalText(long);
    expect(text).toHaveLength(2000);
    expect(text.startsWith("Testiprosessi\nxxx")).toBe(true);
  });

  it("does not end the cap on a lone high surrogate", () => {
    // Without a name the text is the description alone; unit 2000 is the high half of 😀.
    const parsed = parseProcessInput(JSON.stringify({ description: "a".repeat(1999) + "😀b", elementParameters: [] }));
    expect(retrievalText(parsed)).toBe("a".repeat(1999));
  });

  it("uses the first 2000 characters of raw text when the input is not a JSON object", () => {
    const raw = "Tilaus ".repeat(1000);
    expect(retrievalText(parseProcessInput(raw))).toBe(raw.slice(0, 2000));
    expect(retrievalText(parseProcessInput(""))).toBe("");
  });
});

describe("buildGenerationPrompt", () => {
  it("puts the route's section headings and rules in the system prompt, in template order", () => {
    const { system } = buildGenerationPrompt(fixture, []);
    const headings = [
      "## System Instructions:",
      "🔴 CRITICAL REQUIREMENT: Section 2.3.3 \"Muunnokset\" is MANDATORY",
      "## MANDATORY Document Structure - ALL sections REQUIRED:",
      "# 1. Toiminnallisuuteen liittyvä dokumentaatio",
      "# 2. Teknisen käyttötapauksen toiminnallisuus",
      "## 2.1. Ympäristöt",
      "## 2.2. Liittymän käynnistyminen",
      "### 2.2.1 Parametrit",
      "## 2.3. Kuvaus toiminnasta",
      "### 2.3.1. Selitteet",
      "### 2.3.2. Poikkeukset",
      "### 2.3.3. Muunnokset",
      "### 2.3.4. Sanomat",
      "🛑 CRITICAL: STOP AFTER SECTION 2.3.4",
      "## ABSOLUTE REQUIREMENTS - ZERO TOLERANCE FOR OMISSION:",
      "🔴 MANDATORY VERIFICATION BEFORE RESPONDING:",
      "🛑 FINAL CHECK: Count your sections",
    ];
    let position = -1;
    for (const heading of headings) {
      const index = system.indexOf(heading);
      expect(index, heading).toBeGreaterThan(position);
      position = index;
    }
    expect(system).toContain("1. ✅ Write ONLY in Finnish");
    expect(system).toContain("🚫 DO NOT CREATE SECTION 2.4 AT ALL 🚫");
  });

  it("keeps the Promotoinnit rule in the system prompt between 2.2.1 and 2.3", () => {
    const { system } = buildGenerationPrompt(fixture, []);
    const rule = system.indexOf("MANDATORY (2.2.2 Promotoinnit)");
    expect(rule).toBeGreaterThan(system.indexOf("### 2.2.1 Parametrit"));
    expect(rule).toBeLessThan(system.indexOf("## 2.3. Kuvaus toiminnasta"));
    expect(system).toContain("include that section EXACTLY as shown");
    expect(system).toContain("Include section 2.2.2 only when such a block is given.");
  });

  it("gives the same system prompt for every input and example set, and never includes the process data", () => {
    const other = parseProcessInput(processJson([{ type: "Start", name: "Eri" }]));
    const examples: Example[] = [{ name: "Esimerkki", document: "# Dokumentti" }];
    const a = buildGenerationPrompt(fixture, []).system;
    expect(buildGenerationPrompt(other, examples).system).toBe(a);
    expect(a).not.toContain("Tilausten siirto");
    expect(a).not.toContain("## User Input");
    expect(a).not.toContain(EXAMPLES_HEADING);
  });

  it("puts the route's data block in the user message, byte for byte", () => {
    const { user } = buildGenerationPrompt(fixture, []);
    expect(user.startsWith("## User Input (BPMN Data):\n```json\n")).toBe(true);
    expect(user).toContain(
      `## User Input (BPMN Data):\n\`\`\`json\n${JSON.stringify(legacyProcessedInput(fixtureText), null, 2)}\n\`\`\``,
    );
  });

  it("puts non-JSON input raw in the data block", () => {
    const raw = "Tee dokumentti tilaussiirrosta.";
    const { user } = buildGenerationPrompt(parseProcessInput(raw), []);
    expect(user).toContain(`## User Input (BPMN Data):\n\`\`\`json\n${raw}\n\`\`\``);
  });

  it("ends the user message with the closing line", () => {
    expect(buildGenerationPrompt(fixture, []).user.endsWith("Generate the complete documentation now:")).toBe(true);
  });

  it("adds the promotions block as the route generates it for the fixture", () => {
    const { user } = buildGenerationPrompt(fixture, []);
    const table = legacyGeneratePromotableVariablesTable(legacyExtractPromotableVariables(legacyProcessedInput(fixtureText)));
    expect(table).toContain("### 2.2.2 Promotoinnit");
    expect(user).toContain(`${PROMOTIONS_INSTRUCTION}${table}`);
  });

  it("describes each promoted result by the route's rules (Expression word order, Task, CallActivity, other types)", () => {
    const { user } = buildGenerationPrompt(fixture, []);
    for (const row of [
      "| authToken | Valtuutustunnus API-kutsujen tekemiseen |",
      "| customerId | Yksilöivä tunnus, joka haetaan syöttötiedoista |",
      "| responseData | API-kutsun vastausdata |",
      "| orderPayload | Lauseke-elementin tulos: Muunna tilaukset |",
      "| openOrders | Tehtävän tulos: Hae avoimet tilaukset |",
      "| hasOrders | Decision-elementin tulos: Onko tilauksia? |",
      "| logResult | Alaprosessin tulos: Kirjaa lokiin |",
      "| crmResult | Tehtävän tulos: Lähetä tilaukset CRM:ään |",
    ]) {
      expect(user).toContain(row);
    }
    expect(user).not.toContain("| Ilmoita virheestä |");
  });

  it("has no promotions block when nothing is promoted, including an empty promoteResultAs", () => {
    const none = parseProcessInput(processJson([{ type: "Start", name: "Alku", parameters: { Method: "GET" } }]));
    const empty = parseProcessInput(processJson([{ type: "Task", name: "T", promoteResultAs: "" }]));
    for (const input of [none, empty]) {
      const { user } = buildGenerationPrompt(input, []);
      expect(user).not.toContain("### 2.2.2 Promotoinnit");
      expect(user).not.toContain(PROMOTIONS_INSTRUCTION);
    }
  });

  it("includes no examples section when there are no examples", () => {
    const { user } = buildGenerationPrompt(fixture, []);
    expect(user).not.toContain(EXAMPLES_HEADING);
    expect(user).not.toContain("### Esimerkki");
  });

  it("lists each example's name and document after the data, in the order given", () => {
    const examples: Example[] = [
      { name: "Tilausten vienti", document: "# Tilausten vienti\n\n## 2.3. Kuvaus toiminnasta" },
      { name: "Laskujen haku", document: "# Laskut" },
    ];
    const { user } = buildGenerationPrompt(fixture, examples);
    expect(user).toContain(`${EXAMPLES_HEADING}`);
    expect(user).toContain("### Esimerkki 1: Tilausten vienti\n```markdown\n# Tilausten vienti\n\n## 2.3. Kuvaus toiminnasta\n```");
    expect(user).toContain("### Esimerkki 2: Laskujen haku\n```markdown\n# Laskut\n```");
    const data = user.indexOf("## User Input");
    const heading = user.indexOf(EXAMPLES_HEADING);
    expect(heading).toBeGreaterThan(data);
    expect(user.indexOf("### Esimerkki 1")).toBeLessThan(user.indexOf("### Esimerkki 2"));
    expect(user.endsWith("Generate the complete documentation now:")).toBe(true);
  });

  it("caps each example document at 12000 characters, and keeps a document of exactly 12000", () => {
    const over: Example = { name: "Pitkä", document: "A".repeat(12000) + "TAIL" };
    const exact: Example = { name: "Täsmälleen", document: "B".repeat(12000) };
    const { user } = buildGenerationPrompt(fixture, [over, exact]);
    expect(user).toContain("A".repeat(12000));
    expect(user).not.toContain("TAIL");
    expect(user).toContain("B".repeat(12000));
  });
});

describe("extractEnvVariables matches the route", () => {
  it("returns the fixture's references, unique and sorted by group then name, as the route does", () => {
    expect(ourEnv(fixtureText)).toEqual(legacyEnv(fixtureText));
    expect(extractEnvVariables(fixture).map((v) => [v.group, v.name, v.reference])).toEqual([
      ["CRM", "ApiKey", "#env.CRM.ApiKey"],
      ["CRM", "ClientId", "#env.CRM.ClientId"],
      ["CRM", "ClientSecret", "#env.CRM.ClientSecret"],
      ["CRM", "Host", "#env.CRM.Host"],
      ["ERP", "ConnectionString", "#env.ERP.ConnectionString"],
      ["Logging", "Level", "#env.Logging.Level"],
      ["Notify", "Recipient", "#env.Notify.Recipient"],
    ]);
  });

  it("returns nothing for a process without env references", () => {
    const raw = processJson([{ type: "Start", name: "Alku", parameters: { Method: "POST", Retries: 2 } }]);
    expect(ourEnv(raw)).toEqual(legacyEnv(raw));
    expect(ourEnv(raw)).toEqual([]);
  });

  it("finds references in nested objects and arrays and stops at the third segment", () => {
    const raw = processJson([
      {
        type: "Task",
        name: "Syvä",
        parameters: {
          level1: { level2: { level3: [{ deep: "#env.Deep.One" }, "x #env.Deep.Two.Extra"] } },
          list: ["#env.List.Item", 7, null, true],
          mixed: "#env.Group-Name.Var #env.Ok.Yes",
        },
      },
    ]);
    expect(ourEnv(raw)).toEqual(legacyEnv(raw));
    expect(ourEnv(raw).map((v) => `${v.ryhmä}.${v.nimi}`)).toEqual(["Deep.One", "Deep.Two", "List.Item", "Ok.Yes"]);
  });

  it("collapses duplicate references across elements and within one string", () => {
    const raw = processJson([
      { type: "Task", name: "A", parameters: { url: "#env.A.B and #env.A.B", other: "#env.A.C" } },
      { type: "Task", name: "B", parameters: { url: "#env.A.B" } },
    ]);
    expect(ourEnv(raw)).toEqual(legacyEnv(raw));
    expect(ourEnv(raw)).toEqual([
      { ryhmä: "A", nimi: "B" },
      { ryhmä: "A", nimi: "C" },
    ]);
  });

  it("scans only element parameters, not bpmn, descriptions, element names or string-valued parameters", () => {
    const raw = JSON.stringify({
      name: "#env.Name.Ignored",
      description: "#env.Desc.Ignored",
      bpmn: "<x>#env.Bpmn.Ignored</x>",
      elementParameters: [
        { type: "Task", name: "#env.Elem.Ignored", parameters: "#env.Str.Ignored" },
        { type: "Task", name: "Taulukko", parameters: ["#env.Arr.Used"] },
      ],
    });
    expect(ourEnv(raw)).toEqual(legacyEnv(raw));
    expect(ourEnv(raw)).toEqual([{ ryhmä: "Arr", nimi: "Used" }]);
  });

  it("finds nothing in raw text or in JSON that is not an object", () => {
    for (const raw of ["Kirjoita #env.Raw.Text dokumenttiin", "[{\"parameters\":{\"x\":\"#env.A.B\"}}]"]) {
      expect(ourEnv(raw)).toEqual(legacyEnv(raw));
      expect(ourEnv(raw)).toEqual([]);
    }
  });

  it("sorts groups with localeCompare, mixed case included, as the route does", () => {
    const raw = processJson([
      { type: "Task", name: "A", parameters: { a: "#env.crm.Zed", b: "#env.CRM.Beta", c: "#env.api.Alpha", d: "#env.Api.Gamma", e: "#env.crm.Alpha" } },
    ]);
    expect(ourEnv(raw)).toEqual(legacyEnv(raw));
  });
});

describe("postProcessDocument matches the route", () => {
  const modelWithSection =
    "# 1. Toiminnallisuuteen liittyvä dokumentaatio\n\nProsessi siirtää tilaukset.\n\n### 2.3.4. Sanomat\n\nSisään: JSON\n\n## 2.4. Ympäristömuuttujat\n\n| **Ryhmä** | **Muuttuja** |\n| :--- | :--- |\n| Malli | Keksitty |\n";

  it("replaces the model's '## 2.4. Ympäristömuuttujat' section with the generated table", () => {
    const out = postProcessDocument(modelWithSection, fixture);
    expect(out).toBe(legacyPostProcess(modelWithSection, legacyProcessedInput(fixtureText)));
    expect(out).not.toContain("Keksitty");
    expect(out.endsWith("| Notify | Recipient |  |  |")).toBe(true);
    expect(out).toContain("| **Ryhmä** | **Muuttuja** | **TEST** | **PROD** |\n| :----------- |:----------- | :--- | :--- |\n| CRM | ApiKey |  |  |");
  });

  it("removes a '### Ympäristömuuttujat' section up to the next heading", () => {
    const model = "# Otsikko\n\n### Ympäristömuuttujat\n\n| a | b |\n| :--- | :--- |\n| x | y |\n\n## Lisätiedot\n\nTeksti.";
    const out = postProcessDocument(model, fixture);
    expect(out).toBe(legacyPostProcess(model, legacyProcessedInput(fixtureText)));
    expect(out).toContain("## Lisätiedot\n\nTeksti.");
    expect(out).not.toContain("| x | y |");
  });

  it("removes a table that mentions Ympäristömuuttujat, up to the blank line after it", () => {
    const model = "Alku.\n\n| Ympäristömuuttujat | kuvaus |\n| :--- | :--- |\n| a | b |\n\nLoppu.";
    const out = postProcessDocument(model, fixture);
    expect(out).toBe(legacyPostProcess(model, legacyProcessedInput(fixtureText)));
    expect(out).toContain("Alku.");
    expect(out).toContain("Loppu.");
    expect(out).not.toContain("| a | b |");
  });

  it("drops lines that say 'Ei ympäristömuuttujia'", () => {
    const model = "Teksti.\nEi ympäristömuuttujia tässä prosessissa.\nJatkoa.";
    const out = postProcessDocument(model, fixture);
    expect(out).toBe(legacyPostProcess(model, legacyProcessedInput(fixtureText)));
    expect(out).not.toContain("Ei ympäristömuuttujia tässä");
  });

  it("keeps '## 2.4 Ympäristömuuttujat' without the dot, as the route does (legacy quirk, pinned)", () => {
    const model = "Teksti.\n\n## 2.4 Ympäristömuuttujat\n\n| x | y |\n";
    const out = postProcessDocument(model, fixture);
    expect(out).toBe(legacyPostProcess(model, legacyProcessedInput(fixtureText)));
    expect(out).toContain("## 2.4 Ympäristömuuttujat");
    expect(out.endsWith("| Notify | Recipient |  |  |")).toBe(true);
  });

  it("trims a model text with no section and appends the table", () => {
    const model = "\n\n  # Otsikko\n\nTeksti.  \n\n";
    const out = postProcessDocument(model, fixture);
    expect(out).toBe(legacyPostProcess(model, legacyProcessedInput(fixtureText)));
    expect(out.startsWith("# Otsikko")).toBe(true);
  });

  it("appends the 'Ei ympäristömuuttujia' table when the process has no env references", () => {
    const raw = processJson([{ type: "Start", name: "Alku", parameters: { Method: "GET" } }]);
    const model = "# Otsikko\n\nTeksti.";
    const out = postProcessDocument(model, parseProcessInput(raw));
    expect(out).toBe(legacyPostProcess(model, legacyProcessedInput(raw)));
    expect(out).toBe(`# Otsikko\n\nTeksti.${NO_ENV_TABLE}`);
    expect(out).toContain(ENV_HEADING);
  });

  it("appends the empty table for non-JSON input too", () => {
    const raw = "Kirjoita dokumentti.";
    const model = "# Otsikko";
    const out = postProcessDocument(model, parseProcessInput(raw));
    expect(out).toBe(legacyPostProcess(model, legacyProcessedInput(raw)));
    expect(out).toBe(`# Otsikko${NO_ENV_TABLE}`);
  });

  it("gives the same result for an empty model text as the route", () => {
    expect(postProcessDocument("", fixture)).toBe(legacyPostProcess("", legacyProcessedInput(fixtureText)));
  });
});

// ── English documentation (round 11, T070) ──────────────────────────────────
const EN_EXAMPLES_HEADING =
  "## Examples of earlier documents (use them as a model for structure and style, do not copy content):";
const EN_PROMOTIONS_INSTRUCTION = "🔴 MANDATORY: Include the following 2.2.2 Promoted variables section EXACTLY as shown:";
const EN_ENV_HEAD = "| **Group** | **Variable** | **TEST** | **PROD** |\n| :----------- |:----------- | :--- | :--- |";
const EN_NO_ENV_TABLE = "\n## 2.4. Environment variables\n\nNo environment variables.";

/** The English 2.4 table for the input, built from the extractor's rows. */
function englishEnvTable(input: ProcessInput): string {
  const rows = extractEnvVariables(input)
    .map((envVar) => `| ${envVar.group} | ${envVar.name} |  |  |`)
    .join("\n");
  return `\n## 2.4. Environment variables\n\n${EN_ENV_HEAD}\n${rows}`;
}

describe("language defaults", () => {
  it("gives the Finnish prompt for 'fi' and for no language, identical to each other", () => {
    const examples: Example[] = [{ name: "Esimerkki", document: "# Dokumentti" }];
    for (const set of [[], examples]) {
      const byDefault = buildGenerationPrompt(fixture, set);
      expect(buildGenerationPrompt(fixture, set, "fi")).toEqual(byDefault);
      expect(byDefault.system).toContain("## MANDATORY Document Structure - ALL sections REQUIRED:");
    }
    expect(buildGenerationPrompt(fixture, examples, "fi").user).toContain(
      `${EXAMPLES_HEADING}\n\n### Esimerkki 1: Esimerkki`,
    );
  });
});

describe("buildGenerationPrompt in English", () => {
  it("puts each English section heading and rule in the system prompt, in template order", () => {
    const { system } = buildGenerationPrompt(fixture, [], "en");
    const headings = [
      "## System Instructions:",
      "# 1. Functional description",
      "# 2. Technical use case",
      "## 2.1. Environments",
      "## 2.2. Triggering",
      "### 2.2.1 Parameters",
      "🔴 MANDATORY (2.2.2 Promoted variables)",
      "## 2.3. Description of operation",
      "### 2.3.1. Steps",
      "### 2.3.2. Exceptions",
      "### 2.3.3. Transformations",
      "### 2.3.4. Messages",
      "🛑 CRITICAL: STOP AFTER SECTION 2.3.4",
      "## ABSOLUTE REQUIREMENTS - ZERO TOLERANCE FOR OMISSION:",
      "🛑 FINAL CHECK: Count your sections",
    ];
    let position = -1;
    for (const heading of headings) {
      const index = system.indexOf(heading);
      expect(index, heading).toBeGreaterThan(position);
      position = index;
    }
    expect(system).toContain("1. ✅ Write ONLY in English");
    expect(system).toContain("🚫 DO NOT CREATE SECTION 2.4 AT ALL 🚫");
    expect(system).toContain('🚫 DO NOT WRITE "Environment variables" ANYWHERE 🚫');
    expect(system).toContain("| **Step** | **Details** | **Notes** |");
    expect(system).toContain("| **Target** | **Transformation** | **Source field** | **Source** |");
    expect(system).toContain("| **Outcome:** | [Overall process outcome] | |");
    expect(system).toContain("**Incoming:**");
    expect(system).toContain("**No data transformations. Data passes through the process unchanged.**");
    expect(system).toContain(
      "The example documents may be written in Finnish: use them only for structure and level of detail, and write your document entirely in English.",
    );
  });

  it("keeps Finnish section names out of the English system prompt", () => {
    const { system } = buildGenerationPrompt(fixture, [], "en");
    const finnishWords = [
      "Selitteet",
      "Ympäristömuuttujat",
      "Ympäristöt",
      "Poikkeukset",
      "Muunnokset",
      "Sanomat",
      "Promotoinnit",
      "Parametrit",
    ];
    for (const word of finnishWords) {
      expect(system, word).not.toContain(word);
    }
  });

  it("uses the English examples heading and numbers the examples in English, with the data block and closing line", () => {
    const examples: Example[] = [
      { name: "Tilausten vienti", document: "# Tilausten vienti" },
      { name: "Laskujen haku", document: "# Laskut" },
    ];
    const { user } = buildGenerationPrompt(fixture, examples, "en");
    expect(user.startsWith("## User Input (BPMN Data):\n```json\n")).toBe(true);
    expect(user).toContain(EN_EXAMPLES_HEADING);
    expect(user).toContain("### Example 1: Tilausten vienti\n```markdown\n# Tilausten vienti\n```");
    expect(user).toContain("### Example 2: Laskujen haku\n```markdown\n# Laskut\n```");
    expect(user).not.toContain("Esimerkki");
    expect(user.endsWith("Generate the complete documentation now:")).toBe(true);
  });

  it("adds the English promotions block with English descriptions for a promoting element, and none without one", () => {
    const { user } = buildGenerationPrompt(fixture, [], "en");
    expect(user).toContain(
      `${EN_PROMOTIONS_INSTRUCTION}\n\n### 2.2.2 Promoted variables\n\nThe process promotes the following variables to the calling process:\n\n| **Name** | **Description** |\n| :--- | :--- |\n| authToken | Authorization token for API calls |\n`,
    );
    for (const row of [
      "| customerId | Unique identifier taken from the input data |",
      "| responseData | API call response data |",
      "| orderPayload | Expression result: Muunna tilaukset |",
      "| openOrders | Task result: Hae avoimet tilaukset |",
      "| hasOrders | Decision element result: Onko tilauksia? |",
      "| logResult | Subprocess result: Kirjaa lokiin |",
      "| crmResult | Task result: Lähetä tilaukset CRM:ään |",
    ]) {
      expect(user).toContain(row);
    }
    for (const finnish of ["Promotoinnit", "Yksilöivä tunnus", "Valtuutustunnus", "elementin tulos", "Tehtävän tulos"]) {
      expect(user, finnish).not.toContain(finnish);
    }
    const none = parseProcessInput(processJson([{ type: "Start", name: "Alku", parameters: { Method: "GET" } }]));
    expect(buildGenerationPrompt(none, [], "en").user).not.toContain("2.2.2 Promoted variables");
  });

  it("describes the other promoted results in English: data, file name, and the unnamed fallbacks", () => {
    const input = parseProcessInput(
      processJson([
        {
          type: "Expression",
          name: "Käsittele",
          promoteResultAs: "outData",
          parameters: { variableName: "processedData" },
        },
        { type: "Expression", name: "Nimeä", promoteResultAs: "outFile", parameters: { variableName: "fileName" } },
        { type: "Expression", promoteResultAs: "plain", parameters: { variableName: "other" } },
        { type: "Task", promoteResultAs: "t1" },
        { type: "CallActivity", promoteResultAs: "c1" },
        { type: "Decision", promoteResultAs: "d1" },
      ]),
    );
    const { user } = buildGenerationPrompt(input, [], "en");
    for (const row of [
      "| outData | Processed data object |",
      "| outFile | Generated file name |",
      "| plain | Expression result: unnamed expression |",
      "| t1 | Task result: unnamed task |",
      "| c1 | Subprocess result: unnamed subprocess |",
      "| d1 | Decision element result: unnamed element |",
    ]) {
      expect(user).toContain(row);
    }
  });
});

describe("postProcessDocument in English", () => {
  it("appends the English environment table after the model text", () => {
    const model = "# Title\n\nText.";
    const out = postProcessDocument(model, fixture, "en");
    expect(out).toBe(`# Title\n\nText.${englishEnvTable(fixture)}`);
    expect(out).toContain("| CRM | ApiKey |  |  |");
    expect(out.endsWith("| Notify | Recipient |  |  |")).toBe(true);
    expect(out).not.toContain("Ympäristö");
  });

  it("says 'No environment variables.' when the process has no references, for JSON and for raw text", () => {
    const raw = processJson([{ type: "Start", name: "Alku", parameters: { Method: "GET" } }]);
    expect(postProcessDocument("# Title\n\nText.", parseProcessInput(raw), "en")).toBe(
      `# Title\n\nText.${EN_NO_ENV_TABLE}`,
    );
    expect(postProcessDocument("# Title", parseProcessInput("Write a document."), "en")).toBe(
      `# Title${EN_NO_ENV_TABLE}`,
    );
  });

  it("strips a model-written '2.4. Environment variables' section and its 'No environment variables.' line", () => {
    const model =
      "# Title\n\n### 2.3.4. Messages\n\n**Incoming:** JSON\n\n## 2.4. Environment variables\n\n| **Group** | **Variable** |\n| :--- | :--- |\n| Model | Invented |\n\nNo environment variables.\n";
    expect(postProcessDocument(model, fixture, "en")).toBe(
      `# Title\n\n### 2.3.4. Messages\n\n**Incoming:** JSON${englishEnvTable(fixture)}`,
    );
  });

  it("strips a model-written Finnish 2.4 section and Finnish 'no variables' line too, when writing English", () => {
    const model = "# Otsikko\n\n## 2.4. Ympäristömuuttujat\n\n| **Ryhmä** | **Muuttuja** |\n| :--- | :--- |\n| Malli | Keksitty |\n";
    expect(postProcessDocument(model, fixture, "en")).toBe(`# Otsikko${englishEnvTable(fixture)}`);
    expect(postProcessDocument("Teksti.\nEi ympäristömuuttujia tässä prosessissa.\nJatkoa.", fixture, "en")).toBe(
      `Teksti.\nJatkoa.${englishEnvTable(fixture)}`,
    );
  });

  it("leaves English sections alone in Finnish output, and 'fi' matches the default", () => {
    const model =
      "# Title\n\n## 2.4. Environment variables\n\n| **Group** | **Variable** |\n| :--- | :--- |\n| Model | Invented |\n\nNo environment variables.\n";
    const out = postProcessDocument(model, fixture, "fi");
    expect(out).toContain("| Model | Invented |");
    expect(out).toContain("No environment variables.");
    expect(out.endsWith("| Notify | Recipient |  |  |")).toBe(true);
    expect(out).toBe(postProcessDocument(model, fixture));
  });
});

describe("documentLanguage", () => {
  it("gives 'fi' for a Finnish document", () => {
    const finnish =
      "# 1. Toiminnallisuuteen liittyvä dokumentaatio\n\nProsessi.\n\n# 2. Teknisen käyttötapauksen toiminnallisuus\n\n## 2.1. Ympäristöt\n\n## 2.3. Kuvaus toiminnasta\n\n### 2.3.1. Selitteet\n\n### 2.3.3. Muunnokset\n\n## 2.4. Ympäristömuuttujat\n";
    expect(documentLanguage(finnish)).toBe("fi");
  });

  it("gives 'en' for an English document", () => {
    const english =
      "# 1. Functional description\n\nThe process.\n\n# 2. Technical use case\n\n## 2.1. Environments\n\n## 2.3. Description of operation\n\n### 2.3.1. Steps\n\n### 2.3.2. Exceptions\n\n### 2.3.3. Transformations\n\n### 2.3.4. Messages\n\n## 2.4. Environment variables\n";
    expect(documentLanguage(english)).toBe("en");
  });

  it("gives 'fi' for empty text and for text with no heading lines", () => {
    expect(documentLanguage("")).toBe("fi");
    expect(documentLanguage("Steps, Messages and Environment variables are in this plain sentence.")).toBe("fi");
  });

  it("gives 'fi' when Finnish headings outnumber English ones", () => {
    const mixed = "# 1. Toiminnallisuuteen liittyvä dokumentaatio\n## 2.3. Kuvaus toiminnasta\n### 2.3.1. Selitteet\n### 2.3.2. Steps\n## 2.4. Environment variables\n";
    expect(documentLanguage(mixed)).toBe("fi");
  });

  it("gives 'en' when English headings outnumber Finnish ones", () => {
    const mixed = "# 1. Functional description\n## 2.3. Description of operation\n### 2.3.1. Steps\n### 2.3.2. Selitteet\n";
    expect(documentLanguage(mixed)).toBe("en");
  });

  it("gives 'fi' on a tie, and matches markers case-insensitively", () => {
    expect(documentLanguage("## Steps\n## Selitteet\n")).toBe("fi");
    expect(documentLanguage("## 2.4. ENVIRONMENT VARIABLES\n### 2.3.1. steps\n")).toBe("en");
  });

  it("recognises the prompts' own headings: the English prompt is 'en' and the Finnish prompt is 'fi'", () => {
    expect(documentLanguage(buildGenerationPrompt(fixture, [], "en").system)).toBe("en");
    expect(documentLanguage(buildGenerationPrompt(fixture, [], "fi").system)).toBe("fi");
  });
});

describe("English strip keeps table rows that mention environment variables", () => {
  it("removes model-written 2.4 sections but not Notes cells", () => {
    const input = parseProcessInput(JSON.stringify({ name: "Sample", elementParameters: [] }));
    const model = [
      "# Sample",
      "### 2.3.1. Steps",
      "",
      "| **Step** | **Details** | **Notes** |",
      "| :--- | :--- | :--- |",
      "| 1: Read config | Reads settings | Environment variables: CRM.ApiKey |",
      "| **Outcome:** | Done | |",
      "",
      "### 2.3.2. Exceptions",
      "No environment variables are used in error handling.",
      "| General error handling | Logs | No environment variables needed |",
      "",
      "## 2.4. Environment variables",
      "",
      "| CRM | ApiKey | | |",
    ].join("\n");
    const out = postProcessDocument(model, input, "en");
    expect(out).toContain("| 1: Read config | Reads settings | Environment variables: CRM.ApiKey |");
    expect(out).toContain("| **Outcome:** | Done | |");
    expect(out).toContain("| General error handling | Logs | No environment variables needed |");
    expect(out).not.toContain("No environment variables are used");
    expect(out.match(/## 2\.4\. Environment variables/g)).toHaveLength(1);
    expect(out.endsWith("No environment variables.")).toBe(true);
  });
});
