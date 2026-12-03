"use client";

import { useState } from "react";
import DocumentEvaluator from "@/components/DocumentEvaluator";
import { RequireAuth } from "@/components/RequireAuth";
import { Disclosure, Page, PageHeader, rowListClass } from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";

const sampleDocument = `# 2. Frends-prosessien dokumentaatio

## 2.1 Yleiskuvaus

Tämä prosessi suorittaa tietojen siirron asiakastietokannasta CRM-järjestelmään automaattisesti.

**Prosessin tarkoitus:**
- Synkronoi asiakastiedot reaaliaikaisesti
- Varmistaa tietojen eheys siirron aikana
- Minimoi manuaalisen työn tarve

**Syöttötiedot:**
- Asiakastietokanta (MySQL)
- Konfiguraatiotiedot

**Tulostetiedot:**
- CRM-järjestelmä (Salesforce)
- Lokitiedot

## 2.2 Prosessin rakenne ja vaiheet

### 2.2.1 Alustus
1. **Yhteyden muodostus**
   - Avataan yhteys MySQL-tietokantaan
   - Kirjaudutaan Salesforce-järjestelmään
   - Ladataan konfiguraatioparametrit

2. **Tietojen validointi**
   - Tarkistetaan lähtötietojen eheys
   - Varmistetaan kohteen saavutettavuus

### 2.2.2 Tietojen haku
1. Haetaan muuttuneet asiakastiedot viimeisen suorituksen jälkeen
2. Suodatetaan tiedot business-logiikan mukaan
3. Muunnetaan tiedot kohdeformaattiin

### 2.2.3 Tietojen siirto
1. Luodaan uudet asiakkaat Salesforceen
2. Päivitetään olemassa olevat tiedot
3. Tarkistetaan siirron onnistuminen

## 2.3 Tekninen toteutus

### 2.3.1 Tietokantayhteydet
- **Lähde:** MySQL 8.0, connection string käyttää ympäristömuuttujia
- **Kohde:** Salesforce REST API v54.0
- **Timeout:** 30 sekuntia per operaatio

### 2.3.2 Virheiden käsittely
- Automaattinen uudelleenyritys 3 kertaa
- Exponentiaalinen viive (1s, 2s, 4s)
- Lokitus virhetilanteista

### 2.3.3 Muunnokset
- **Asiakastyyppi:** Henkilöasiakas -> Person Account
- **Osoitetiedot:** Finnish -> International format
- **Puhelinnumerot:** National -> E.164 format

### 2.3.4 Suorituskyvyn optimointi
- Batch-käsittely 500 riviä kerrallaan
- Rinnakkainen käsittely 4 threadilla
- Connection pooling käytössä`;

const CRITERIA = [
  { key: "criterionAccuracy", hint: "hintAccuracy" },
  { key: "criterionCompleteness", hint: "hintCompleteness" },
  { key: "criterionClarity", hint: "hintClarity" },
  { key: "criterionTechnicalValue", hint: "hintTechnicalValue" },
  { key: "criterionLanguageQuality", hint: "hintLanguageQuality" },
] as const;

export default function EvaluateDocumentPage() {
  return (
    <RequireAuth>
      <EvaluateDocumentContent />
    </RequireAuth>
  );
}

function EvaluateDocumentContent() {
  const t = useT("evaluate");
  const [documentText, setDocumentText] = useState("");
  const [originalInput, setOriginalInput] = useState("");

  return (
    <Page>
      <PageHeader title={t("title")} description={t("description")} />

      <div className="space-y-6">
        <DocumentEvaluator
          document={documentText}
          onDocumentChange={setDocumentText}
          originalInput={originalInput}
          onOriginalInputChange={setOriginalInput}
          sampleDocument={sampleDocument}
        />

        <Disclosure summary={t("howTitle")}>
          <dl className={rowListClass}>
            {CRITERIA.map((c) => (
              <div
                key={c.key}
                className="grid gap-x-6 gap-y-0.5 py-3 sm:grid-cols-[12rem_1fr]"
              >
                <dt className="text-sm font-medium text-ink">{t(c.key)}</dt>
                <dd className="text-sm text-ink-2">{t(c.hint)}</dd>
              </div>
            ))}
          </dl>
        </Disclosure>
      </div>
    </Page>
  );
}
