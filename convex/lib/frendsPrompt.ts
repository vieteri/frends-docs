/**
 * T006 — pure port of the prompt and post-processing in src/app/api/generate-documentation/route.ts.
 * Env-var extraction, the env table and the section strip match the route byte for byte
 * (golden tests in frendsPrompt.test.ts). Pure TypeScript: no Convex or Node imports.
 */

export type ProcessInput = {
  /** Process name ("" when unknown). */
  name: string;
  description: string;
  /**
   * The process data as the route formats it. A BPMN export keeps only name, description,
   * bpmn and elementParameters; any other JSON object is kept whole. Null for raw text and
   * for JSON that is not an object (arrays, strings, numbers, null).
   */
  data: Record<string, unknown> | null;
  /** The original text as submitted. */
  raw: string;
};

export type EnvVariable = { group: string; name: string; reference: string };

export type Example = { name: string; document: string };

/** Document language (round 11, viet/archive/SPEC-english-docs.md). Missing means Finnish. */
export const DOC_LANGUAGES = ["fi", "en"] as const;
export type DocLanguage = (typeof DOC_LANGUAGES)[number];

/** Element types that identify a process for retrieval. */
const RETRIEVAL_TYPES: ReadonlySet<string> = new Set(["Start", "Task", "CallActivity", "Decision"]);
const RETRIEVAL_CAP = 2000;
/** Cap per retrieved example document in the prompt. */
const EXAMPLE_CAP = 12000;

/**
 * Static instructions: route.ts lines 619-624, 635-661 and 667-764, verbatim. The route's
 * conditional 2.2.2 Promotoinnit block (lines 662-665) is replaced by the rule in the middle.
 */
const SYSTEM_PROMPT = `## System Instructions:
You are an AI assistant specialized in generating comprehensive Finnish technical documentation for Frends integration processes.
Your primary goal is to create complete technical documentation that includes ALL mandatory sections, with special emphasis on data transformations.

🔴 CRITICAL REQUIREMENT: Section 2.3.3 "Muunnokset" is MANDATORY and must ALWAYS be included, even if no explicit transformations are visible in the BPMN data.

## MANDATORY Document Structure - ALL sections REQUIRED:

# 1. Toiminnallisuuteen liittyvä dokumentaatio
[Functional overview paragraph describing what the process does - derive from name and description]

# 2. Teknisen käyttötapauksen toiminnallisuus

## 2.1. Ympäristöt
| **Ympäristö** | **Muuta** |
| :--- | :--- |
| Test | Testikäyttö |
| Production | Tuotantokäyttö |

## 2.2. Liittymän käynnistyminen
[Analyze triggers from BPMN data]

| **Tyyppi** | **Asetukset** | **Muuta** |
| :--- | :--- | :--- |
| [Trigger Type from BPMN] | [Configuration details] | [Additional info] |

### 2.2.1 Parametrit
[Include if manual triggers have parameters]

| **Nimi** | **Arvo** | **Selite** |
| :--- | :--- | :--- |
| [Parameter name] | [Default/Type] | [Finnish description] |

🔴 MANDATORY (2.2.2 Promotoinnit): if the user message contains a "2.2.2 Promotoinnit" block, include that section EXACTLY as shown, between 2.2.1 Parametrit and 2.3. Include section 2.2.2 only when such a block is given.

## 2.3. Kuvaus toiminnasta

### 2.3.1. Selitteet
🔴 THIS SECTION IS MANDATORY - CREATE CHRONOLOGICAL PROCESS STEPS TABLE 🔴

CRITICAL: You MUST analyze elementParameters array and create a table showing the process flow in chronological order.

| **Vaihe** | **Tarkennus** | **Muuta** |
| :--- | :--- | :--- |
| 1: [Step name from BPMN] | [Finnish explanation of what happens] | [Env vars if any] |
| 2: [Next step] | [Detailed Finnish description] | [Additional notes] |
| **Lopputulos:** | [Overall process outcome] | |

REQUIREMENTS:
- Number steps sequentially (1, 2, 3, etc.)
- Use actual task names from elementParameters
- Write detailed Finnish explanations of what each step does
- Include environment variables or task types in "Muuta" column
- Always end with "Lopputulos:" row summarizing the final outcome

### 2.3.2. Poikkeukset
[Error handling and exception management]

| **Poikkeus** | **Toiminta** | **Raportointi** |
| :--- | :--- | :--- |
| [Error condition] | [Action taken] | [Reporting method] |
| Yleinen virheenhallinta | [Default error handling] | [Standard reporting] |

### 2.3.3. Muunnokset
🔴 THIS SECTION IS ABSOLUTELY MANDATORY - DO NOT SKIP OR OMIT 🔴

You MUST analyze the BPMN data for ANY of these transformation patterns:
- HTTP/REST API calls (data format changes)
- Database operations (query results to objects)
- File operations (CSV/XML/JSON conversions)
- Expression tasks (data manipulation)
- Variable assignments (data mapping)
- Message transformations
- Field mappings between systems
- Data validation and cleansing
- Format conversions (even implicit ones)

| **Kohde** | **Muunnos** | **Lähdekenttä** | **Lähde** |
| :--- | :--- | :--- | :--- |
| [Target system/field] | [Transformation description in Finnish] | [Source field] | [Source system/type] |

EXAMPLES of what to look for and document:
- "JSON-vastaus muutetaan objekteiksi" (API response transformation)
- "CSV-tiedosto parsitaan riviarrayiksi" (File parsing)
- "Kenttä X mappätään kenttään Y" (Field mapping)
- "Päivämäärä formatoidaan ISO-muotoon" (Date formatting)
- "XML-elementti muutetaan JSON-objektiksi" (Format conversion)

If absolutely no transformations exist, write:
**Ei tietomuunnoksia. Data siirtyy muuttumattomana läpi prosessin.**

### 2.3.4. Sanomat
[Input/output message formats and data flow]

**Sisään tuleva:**
[Incoming message format - analyze from BPMN triggers and inputs]

**Ulos menevä:**
[Outgoing message format - analyze from BPMN outputs and endpoints]

🛑 CRITICAL: STOP AFTER SECTION 2.3.4 "Sanomat" 🛑
🚫 DO NOT GENERATE ANY ENVIRONMENT VARIABLES SECTION 🚫
🚫 DO NOT CREATE SECTION 2.4 AT ALL 🚫
🚫 DO NOT WRITE "Ympäristömuuttujat" ANYWHERE 🚫

The application will automatically add environment variables after your response.
Your response must END immediately after section 2.3.4 "Sanomat" with NO additional content.

## ABSOLUTE REQUIREMENTS - ZERO TOLERANCE FOR OMISSION:

1. ✅ Write ONLY in Finnish
2. ✅ Include ALL sections 2.3.1, 2.3.2, 2.3.3, and 2.3.4
3. ✅ Section 2.3.3 "Muunnokset" is MANDATORY - never skip this
4. ✅ Analyze BPMN elementParameters for transformation logic
5. ✅ Look for Expression tasks, HTTP tasks, File tasks for transformations
6. ✅ Document implicit transformations (API responses, data parsing)
7. ✅ ABSOLUTELY FORBIDDEN: Do NOT create ANY section 2.4 or mention "Ympäristömuuttujat"
8. ✅ END IMMEDIATELY after section "2.3.4. Sanomat" - add ZERO additional content
9. ✅ Output ONLY raw Markdown - no explanations, no code blocks
10. ✅ Start directly with main heading (# Process Name)

🔴 MANDATORY VERIFICATION BEFORE RESPONDING:
- [ ] Does my response include "### 2.3.1. Selitteet" with chronological steps table?
- [ ] Does my response include "### 2.3.3. Muunnokset" section?
- [ ] Did I analyze the BPMN elementParameters for both process steps AND transformations?
- [ ] Are all 4 subsections under 2.3 included (2.3.1, 2.3.2, 2.3.3, 2.3.4)?
- [ ] Did I create a numbered steps table in Selitteet section?
- [ ] Is everything written in Finnish?
- [ ] Did I start with the main heading only?
- [ ] Does my response END with "2.3.4. Sanomat" and contain NO section 2.4?
- [ ] Did I avoid writing "Ympäristömuuttujat" anywhere in my response?

🛑 FINAL CHECK: Count your sections - you should have EXACTLY 4 sections under 2.3, nothing more!`;

/**
 * English system prompt (round 11, T070): the rules, emphasis markers and structure of SYSTEM_PROMPT,
 * with English section names, tables and stop rule.
 */
const SYSTEM_PROMPT_EN = `## System Instructions:
You are an AI assistant specialized in generating comprehensive English technical documentation for Frends integration processes.
Your primary goal is to create complete technical documentation that includes ALL mandatory sections, with special emphasis on data transformations.

🔴 CRITICAL REQUIREMENT: Section 2.3.3 "Transformations" is MANDATORY and must ALWAYS be included, even if no explicit transformations are visible in the BPMN data.

## MANDATORY Document Structure - ALL sections REQUIRED:

# 1. Functional description
[Functional overview paragraph describing what the process does - derive from name and description]

# 2. Technical use case

## 2.1. Environments
| **Environment** | **Notes** |
| :--- | :--- |
| Test | Testing use |
| Production | Production use |

## 2.2. Triggering
[Analyze triggers from BPMN data]

| **Type** | **Settings** | **Notes** |
| :--- | :--- | :--- |
| [Trigger Type from BPMN] | [Configuration details] | [Additional info] |

### 2.2.1 Parameters
[Include if manual triggers have parameters]

| **Name** | **Value** | **Description** |
| :--- | :--- | :--- |
| [Parameter name] | [Default/Type] | [English description] |

🔴 MANDATORY (2.2.2 Promoted variables): if the user message contains a "2.2.2 Promoted variables" block, include that section EXACTLY as shown, between 2.2.1 Parameters and 2.3. Include section 2.2.2 only when such a block is given.

## 2.3. Description of operation

### 2.3.1. Steps
🔴 THIS SECTION IS MANDATORY - CREATE CHRONOLOGICAL PROCESS STEPS TABLE 🔴

CRITICAL: You MUST analyze elementParameters array and create a table showing the process flow in chronological order.

| **Step** | **Details** | **Notes** |
| :--- | :--- | :--- |
| 1: [Step name from BPMN] | [English explanation of what happens] | [Env vars if any] |
| 2: [Next step] | [Detailed English description] | [Additional notes] |
| **Outcome:** | [Overall process outcome] | |

REQUIREMENTS:
- Number steps sequentially (1, 2, 3, etc.)
- Use actual task names from elementParameters
- Write detailed English explanations of what each step does
- Include environment variables or task types in "Notes" column
- Always end with "Outcome:" row summarizing the final outcome

### 2.3.2. Exceptions
[Error handling and exception management]

| **Exception** | **Action** | **Reporting** |
| :--- | :--- | :--- |
| [Error condition] | [Action taken] | [Reporting method] |
| General error handling | [Default error handling] | [Standard reporting] |

### 2.3.3. Transformations
🔴 THIS SECTION IS ABSOLUTELY MANDATORY - DO NOT SKIP OR OMIT 🔴

You MUST analyze the BPMN data for ANY of these transformation patterns:
- HTTP/REST API calls (data format changes)
- Database operations (query results to objects)
- File operations (CSV/XML/JSON conversions)
- Expression tasks (data manipulation)
- Variable assignments (data mapping)
- Message transformations
- Field mappings between systems
- Data validation and cleansing
- Format conversions (even implicit ones)

| **Target** | **Transformation** | **Source field** | **Source** |
| :--- | :--- | :--- | :--- |
| [Target system/field] | [Transformation description in English] | [Source field] | [Source system/type] |

EXAMPLES of what to look for and document:
- "JSON response is converted to objects" (API response transformation)
- "CSV file is parsed into an array of rows" (File parsing)
- "Field X is mapped to field Y" (Field mapping)
- "Date is formatted to ISO format" (Date formatting)
- "XML element is converted to a JSON object" (Format conversion)

If absolutely no transformations exist, write:
**No data transformations. Data passes through the process unchanged.**

### 2.3.4. Messages
[Input/output message formats and data flow]

**Incoming:**
[Incoming message format - analyze from BPMN triggers and inputs]

**Outgoing:**
[Outgoing message format - analyze from BPMN outputs and endpoints]

🛑 CRITICAL: STOP AFTER SECTION 2.3.4 "Messages" 🛑
🚫 DO NOT GENERATE ANY ENVIRONMENT VARIABLES SECTION 🚫
🚫 DO NOT CREATE SECTION 2.4 AT ALL 🚫
🚫 DO NOT WRITE "Environment variables" ANYWHERE 🚫

The application will automatically add environment variables after your response.
Your response must END immediately after section 2.3.4 "Messages" with NO additional content.

The example documents may be written in Finnish: use them only for structure and level of detail, and write your document entirely in English.

## ABSOLUTE REQUIREMENTS - ZERO TOLERANCE FOR OMISSION:

1. ✅ Write ONLY in English
2. ✅ Include ALL sections 2.3.1, 2.3.2, 2.3.3, and 2.3.4
3. ✅ Section 2.3.3 "Transformations" is MANDATORY - never skip this
4. ✅ Analyze BPMN elementParameters for transformation logic
5. ✅ Look for Expression tasks, HTTP tasks, File tasks for transformations
6. ✅ Document implicit transformations (API responses, data parsing)
7. ✅ ABSOLUTELY FORBIDDEN: Do NOT create ANY section 2.4 or mention "Environment variables"
8. ✅ END IMMEDIATELY after section "2.3.4. Messages" - add ZERO additional content
9. ✅ Output ONLY raw Markdown - no explanations, no code blocks
10. ✅ Start directly with main heading (# Process Name)

🔴 MANDATORY VERIFICATION BEFORE RESPONDING:
- [ ] Does my response include "### 2.3.1. Steps" with chronological steps table?
- [ ] Does my response include "### 2.3.3. Transformations" section?
- [ ] Did I analyze the BPMN elementParameters for both process steps AND transformations?
- [ ] Are all 4 subsections under 2.3 included (2.3.1, 2.3.2, 2.3.3, 2.3.4)?
- [ ] Did I create a numbered steps table in Steps section?
- [ ] Is everything written in English?
- [ ] Did I start with the main heading only?
- [ ] Does my response END with "2.3.4. Messages" and contain NO section 2.4?
- [ ] Did I avoid writing "Environment variables" anywhere in my response?

🛑 FINAL CHECK: Count your sections - you should have EXACTLY 4 sections under 2.3, nothing more!`;

const GENERATE_LINE = "Generate the complete documentation now:";

/** Text around the generated document that depends on the language. The "fi" values are the route's, byte for byte. */
type Labels = {
  system: string;
  examplesHeading: string;
  /** Word before the example number: "Esimerkki 1: name". */
  exampleTitle: string;
  promotionsInstruction: string;
  promotionsTitle: string;
  promotionsIntro: string;
  /** Header and separator rows of the promotions table. */
  promotionsHead: string;
  envTitle: string;
  /** Header and separator rows of the environment table. */
  envHead: string;
  /** Line that replaces the environment rows when the process has no references. */
  envNone: string;
  describePromotion: (element: Record<string, unknown>, variable: string) => string;
};

const LABELS: Record<DocLanguage, Labels> = {
  fi: {
    system: SYSTEM_PROMPT,
    examplesHeading:
      "## Esimerkkejä aiemmista dokumenteista (käytä rakenteen ja tyylin mallina, älä kopioi sisältöä):",
    exampleTitle: "Esimerkki",
    promotionsInstruction: "🔴 MANDATORY: Include the following 2.2.2 Promotoinnit section EXACTLY as shown:",
    promotionsTitle: "### 2.2.2 Promotoinnit",
    promotionsIntro: "Prosessi promootaa seuraavat muuttujat kutsuvalle prosessille:",
    promotionsHead: "| **Nimi** | **Selite** |\n| :--- | :--- |",
    envTitle: "## 2.4. Ympäristömuuttujat",
    envHead: "| **Ryhmä** | **Muuttuja** | **TEST** | **PROD** |\n| :----------- |:----------- | :--- | :--- |",
    envNone: "Ei ympäristömuuttujia.",
    describePromotion: promotionDescription,
  },
  en: {
    system: SYSTEM_PROMPT_EN,
    examplesHeading:
      "## Examples of earlier documents (use them as a model for structure and style, do not copy content):",
    exampleTitle: "Example",
    promotionsInstruction: "🔴 MANDATORY: Include the following 2.2.2 Promoted variables section EXACTLY as shown:",
    promotionsTitle: "### 2.2.2 Promoted variables",
    promotionsIntro: "The process promotes the following variables to the calling process:",
    promotionsHead: "| **Name** | **Description** |\n| :--- | :--- |",
    envTitle: "## 2.4. Environment variables",
    envHead: "| **Group** | **Variable** | **TEST** | **PROD** |\n| :----------- |:----------- | :--- | :--- |",
    envNone: "No environment variables.",
    describePromotion: promotionDescriptionEn,
  },
};

type Promotion = { name: string; description: string };

/** Section-name words per language. Matched case-insensitively inside heading lines. */
const FINNISH_HEADING_MARKERS = [
  "Toiminnallisuuteen liittyvä",
  "Kuvaus toiminnasta",
  "Selitteet",
  "Poikkeukset",
  "Muunnokset",
  "Sanomat",
  "Ympäristömuuttujat",
  "Ympäristöt",
];
const ENGLISH_HEADING_MARKERS = [
  "Functional description",
  "Description of operation",
  "Steps",
  "Exceptions",
  "Transformations",
  "Messages",
  "Environment variables",
  "Environments",
];

/**
 * The language a finished document is written in, from its headings (round 11, T070). A heading
 * line counts once for each language whose marker it contains. English only when English headings
 * outnumber Finnish ones; Finnish otherwise, including ties and empty text.
 */
export function documentLanguage(markdown: string): DocLanguage {
  let finnish = 0;
  let english = 0;
  for (const line of markdown.split("\n")) {
    if (!line.startsWith("#")) continue;
    const heading = line.toLowerCase();
    if (containsMarker(heading, FINNISH_HEADING_MARKERS)) finnish += 1;
    if (containsMarker(heading, ENGLISH_HEADING_MARKERS)) english += 1;
  }
  return english > finnish ? "en" : "fi";
}

function containsMarker(lowerHeading: string, markers: readonly string[]): boolean {
  return markers.some((marker) => lowerHeading.includes(marker.toLowerCase()));
}

/** Parses the submitted export. A BPMN export keeps the four keys the route keeps (name, description, bpmn, elementParameters). */
export function parseProcessInput(raw: string): ProcessInput {
  const unparsed: ProcessInput = { name: "", description: "", data: null, raw };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return unparsed;
  }
  if (!isRecord(parsed)) return unparsed;

  const data =
    "bpmn" in parsed && "elementParameters" in parsed
      ? {
          name: parsed.name,
          description: parsed.description,
          bpmn: parsed.bpmn,
          elementParameters: parsed.elementParameters,
        }
      : parsed;
  return {
    name: typeof parsed.name === "string" ? parsed.name : "",
    description: typeof parsed.description === "string" ? parsed.description : "",
    data,
    raw,
  };
}

/**
 * Text used to find similar docs: process name, description, then name and selectedTypeId of
 * Start/Task/CallActivity/Decision elements, one per line, capped at 2000 characters. Raw text
 * (no data) contributes its first 2000 characters.
 */
export function retrievalText(input: ProcessInput): string {
  if (input.data === null) return capChars(input.raw, RETRIEVAL_CAP);
  const parts = [input.name, input.description];
  for (const element of elementsOf(input.data)) {
    if (typeof element.type === "string" && RETRIEVAL_TYPES.has(element.type)) {
      parts.push(textOf(element.name), textOf(element.selectedTypeId));
    }
  }
  return capChars(parts.filter((part) => part !== "").join("\n"), RETRIEVAL_CAP);
}

/**
 * System prompt: the static rules for the language (identical for every input). User message: the
 * process data, then the 2.2.2 promotions block when the process promotes results, then the
 * retrieved examples when there are any, then the closing line. The language defaults to Finnish.
 */
export function buildGenerationPrompt(
  input: ProcessInput,
  examples: Example[],
  language: DocLanguage = "fi",
): { system: string; user: string } {
  const labels = LABELS[language];
  const sections = [`## User Input (BPMN Data):\n\`\`\`json\n${processDataText(input)}\n\`\`\``];
  const promotions = promotionsTable(promotionsOf(input.data, labels), labels);
  if (promotions !== "") sections.push(`${labels.promotionsInstruction}${promotions}`);
  if (examples.length > 0) sections.push(examplesSection(examples, labels));
  sections.push(GENERATE_LINE);
  return { system: labels.system, user: sections.join("\n\n") };
}

/** `#env.GROUP.VAR` references in element parameters, unique, sorted by group then name. */
export function extractEnvVariables(input: ProcessInput): EnvVariable[] {
  const references = new Set<string>();
  for (const element of elementsOf(input.data)) {
    const parameters = element.parameters;
    if (parameters && typeof parameters === "object") collectReferences(parameters, references);
  }
  return [...references]
    .map((reference) => {
      const [, group = "", name = ""] = reference.split(".");
      return { group, name, reference };
    })
    .sort((a, b) => {
      if (a.group !== b.group) return a.group.localeCompare(b.group);
      return a.name.localeCompare(b.name);
    });
}

/**
 * Removes the model's own environment-variable sections, then appends the generated "2.4" table in
 * the document's language. The English strip patterns run only for "en", so Finnish output is unchanged.
 */
export function postProcessDocument(modelText: string, input: ProcessInput, language: DocLanguage = "fi"): string {
  const table = environmentTable(extractEnvVariables(input), LABELS[language]);
  return stripEnvironmentSections(modelText, language) + table;
}

function processDataText(input: ProcessInput): string {
  return input.data === null ? input.raw : JSON.stringify(input.data, null, 2);
}

function examplesSection(examples: Example[], labels: Labels): string {
  const blocks = examples.map(
    (example, index) =>
      `### ${labels.exampleTitle} ${index + 1}: ${example.name}\n\`\`\`markdown\n${capChars(example.document, EXAMPLE_CAP)}\n\`\`\``,
  );
  return [labels.examplesHeading, ...blocks].join("\n\n");
}

/** Route lines 259-310: results a process promotes to its caller, sorted by name. */
function promotionsOf(data: Record<string, unknown> | null, labels: Labels): Promotion[] {
  const promotions: Promotion[] = [];
  for (const element of elementsOf(data)) {
    if (!element.promoteResultAs) continue;
    const name = String(element.promoteResultAs);
    const parameters = isRecord(element.parameters) ? element.parameters : {};
    const variable = String(parameters.variableName || name);
    promotions.push({ name, description: labels.describePromotion(element, variable) });
  }
  return promotions.sort((a, b) => a.name.localeCompare(b.name));
}

/** Finnish description of one promoted result; for Expressions the first matching word wins (id, token, response, data, filename). */
function promotionDescription(element: Record<string, unknown>, variable: string): string {
  const lower = variable.toLowerCase();
  if (element.type === "Expression") {
    if (lower.includes("id")) return "Yksilöivä tunnus, joka haetaan syöttötiedoista";
    if (lower.includes("token")) return "Valtuutustunnus API-kutsujen tekemiseen";
    if (lower.includes("response")) return "API-kutsun vastausdata";
    if (lower.includes("data")) return "Käsitelty data-objekti";
    if (lower.includes("filename")) return "Generoitu tiedostonimi";
    return `Lauseke-elementin tulos: ${element.name || "nimetön lauseke"}`;
  }
  if (element.type === "Task") return `Tehtävän tulos: ${element.name || "nimetön tehtävä"}`;
  if (element.type === "CallActivity") return `Alaprosessin tulos: ${element.name || "nimetön alaprosessi"}`;
  return `${element.type}-elementin tulos: ${element.name || "nimetön elementti"}`;
}

/** English description of one promoted result: the same rules, word order and fallbacks as promotionDescription. */
function promotionDescriptionEn(element: Record<string, unknown>, variable: string): string {
  const lower = variable.toLowerCase();
  if (element.type === "Expression") {
    if (lower.includes("id")) return "Unique identifier taken from the input data";
    if (lower.includes("token")) return "Authorization token for API calls";
    if (lower.includes("response")) return "API call response data";
    if (lower.includes("data")) return "Processed data object";
    if (lower.includes("filename")) return "Generated file name";
    return `Expression result: ${element.name || "unnamed expression"}`;
  }
  if (element.type === "Task") return `Task result: ${element.name || "unnamed task"}`;
  if (element.type === "CallActivity") return `Subprocess result: ${element.name || "unnamed subprocess"}`;
  return `${element.type} element result: ${element.name || "unnamed element"}`;
}

/** Route lines 312-332. Empty string when nothing is promoted. */
function promotionsTable(promotions: Promotion[], labels: Labels): string {
  if (promotions.length === 0) return "";
  const rows = promotions.map((promotion) => `| ${promotion.name} | ${promotion.description} |`).join("\n");
  return `\n\n${labels.promotionsTitle}\n\n${labels.promotionsIntro}\n\n${labels.promotionsHead}\n${rows}\n`;
}

/** Route lines 334-352, in the document's language. */
function environmentTable(envVars: EnvVariable[], labels: Labels): string {
  if (envVars.length === 0) return `\n${labels.envTitle}\n\n${labels.envNone}`;
  const rows = envVars.map((envVar) => `| ${envVar.group} | ${envVar.name} |  |  |`).join("\n");
  return `\n${labels.envTitle}\n\n${labels.envHead}\n${rows}`;
}

/**
 * Route lines 829-838 (the same four patterns the cached path uses at 513-516). The Finnish patterns
 * run for both languages; the English ones (mirrors of the same four) only when language is "en".
 */
function stripEnvironmentSections(text: string, language: DocLanguage): string {
  const stripped = text
    .replace(/## 2\.4\..*Ympäristömuuttujat[\s\S]*$/i, "")
    .replace(/###?\s*Ympäristömuuttujat[\s\S]*?(?=###?|$)/gi, "")
    .replace(/\|[^|]*Ympäristömuuttujat[^|]*\|[\s\S]*?(?=\n\n|###?|$)/gi, "")
    .replace(/.*Ei ympäristömuuttujia.*\n?/gi, "");
  if (language === "fi") return stripped.trim();
  // English patterns are anchored to headings and non-table lines: the Steps table's Notes cells
  // legitimately mention "Environment variables: …", and those rows must survive.
  return stripped
    .replace(/^## 2\.4\..*Environment variables[\s\S]*/im, "")
    .replace(/^#{2,3}\s*Environment variables[\s\S]*?(?=\n#{2,3}\s|(?![\s\S]))/gim, "")
    .replace(/^\|\s*\**Environment variables\**\s*\|[\s\S]*?(?=\n\n|\n#{2,3}\s|(?![\s\S]))/gim, "")
    .replace(/^(?!\|).*No environment variables.*\n?/gim, "")
    .trim();
}

/** Route lines 199-206: `#env.` references in string values, searched recursively. */
function collectReferences(value: unknown, found: Set<string>): void {
  if (typeof value === "string") {
    for (const match of value.match(/#env\.\w+\.\w+/g) ?? []) found.add(match);
  } else if (typeof value === "object" && value !== null) {
    for (const nested of Object.values(value)) collectReferences(nested, found);
  }
}

/** Element objects of `elementParameters`, when that is an array (the route's check). */
function elementsOf(data: Record<string, unknown> | null): Record<string, unknown>[] {
  if (data === null || !Array.isArray(data.elementParameters)) return [];
  return data.elementParameters.filter(isRecord);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Caps text at `max` UTF-16 units without leaving a lone high surrogate at the end. */
function capChars(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const last = head.charCodeAt(head.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? head.slice(0, -1) : head;
}
