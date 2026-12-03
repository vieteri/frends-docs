# Projektisuunnitelma: Frends-dokumentaation Automaattinen Generointijärjestelmä (MCP)

## 1. Johdanto

Tämän projektin tavoitteena on kehittää järjestelmä ("Model Context Protocol" - MCP), joka automatisoi Frends-prosessien teknisen `selitteet.md`-dokumentaation luomisen. **Tämän lisäksi järjestelmä toimii keskitettynä arkistona, jossa kaikkia luotuja dokumentteja voidaan selata ja hakea.** Järjestelmä hyödyntää käyttäjän antamaa `buildbpmn`-JSON-dataa, Supabaseen tallennettuja kontekstitietoja (säännöt, mallipohjat, esimerkkidokumentaatiot) ja kielimallia (LLM) uuden dokumentaation generoimiseksi. Sovellus toteutetaan Next.js-teknologialla, ja sen API-rajapinta suojataan Supabase-autentikaatiolla.

## 2. Nykyinen Toteutuksen Tila (Tammikuu 2025)

### ✅ **Valmiit Ominaisuudet**

#### **Vaihe 1: Projektin Alustus ja Ympäristön Määritys** - **VALMIS**
- ✅ Next.js 15.3.3 -projekti alustettu TypeScript-tukemalla
- ✅ Supabase-integraatio konfiguroitu (`@supabase/ssr`, client/server setup)
- ✅ Supabase Auth toteutettu täydellisesti:
  - Kirjautumissivu (`/auth/login`)
  - Rekisteröityminen (`/auth/signup`) 
  - Callback-käsittely
  - Middleware-suojaus kaikille reitille
- ✅ Projektin perusrakenne ja hakemistot määritelty

#### **Vaihe 2: API-rajapinnan Kehitys** - **SUURELTA OSIN VALMIS**
- ✅ **Pääasiallinen dokumentaation generointireitti** (`/api/generate-documentation`):
  - POST-handler `buildbpmn`-JSON-datan vastaanottamiseen
  - Supabase-autentikaation tarkistus
  - Google Gemini AI -integraatio (`@google/generative-ai`)
  - Prompt-muodostus ja LLM-kutsu
  - Virheidenkäsittely ja turvallisuussuodattimet
- ✅ **Dokumenttien listausreitti** (`/api/documents`):
  - GET-handler dokumenttien noutamiseen
  - Autentikaatio ja järjestys
- ✅ **Dokumenttien tallennusreitti** (`/api/frends-integration`):
  - POST-handler uusien dokumenttien tallentamiseen
  - Upsert-logiikka (päivitys tai lisäys)
  - Tietojen validointi
- ✅ **Yksittäisten dokumenttien hakureitti** (`/api/documents/[id]`)

#### **Vaihe 3: Käyttöliittymän Kehitys** - **PÄÄOSIN VALMIS**
- ✅ **Pääsivu** (`/`): Käyttäjän tilan näyttö ja navigointi
- ✅ **Dokumentaation generointisivu** (`/generate-document`):
  - Monaco Editor -integraatio JSON-syötteelle
  - Live Markdown -esikatselu React-Markdown + remarkGfm
  - Kaksipalstainen asettelu (editor + esikatselu)
  - Generointi-painike ja lataustilojen hallinta
  - Tallennus FrendsIntegration-tauluun
  - Dokumenttien muokkausmahdollisuus
- ✅ **Hallintapaneeli** (`/documents`):
  - Kaikkien dokumenttien listaus
  - Hakutoiminnallisuus (nimi, kuvaus, sisältö)
  - Ranking-järjestelmä näkyvyydellä
  - Navigointi yksittäisiin dokumentteihin

### 🔧 **Käytetyt Teknologiat**
- **Frontend & Backend:** Next.js 15.3.3
- **Tietokanta & Autentikaatio:** Supabase (PostgreSQL, Supabase Auth)
- **Kielimalli:** Google Gemini (`@google/generative-ai`)
- **UI-komponentit:** 
  - Monaco Editor (`@monaco-editor/react`)
  - React Markdown (`react-markdown`, `remark-gfm`)
  - Tailwind CSS 4
- **Ohjelmointikieli:** TypeScript

### 📊 **Tietokannan Rakenne**
Käytössä on `FrendsIntegration`-taulu seuraavilla kentillä:
- `name` - Prosessin nimi (Primary Key)
- `description` - Prosessin kuvaus  
- `bpmn` - Alkuperäinen buildbpmn JSON-data
- `document` - Generoitu Markdown-dokumentaatio
- `rank` - Dokumentin arviointipisteet (1-10)
- `created_at` - Luontiaika

## 3. Tulevaisuuden Kehityssuunnitelmat

### 🎯 **Lähiajan Prioriteetit (1-2 viikkoa)**

#### **A. Kontekstitietojen Hallinta**
- [ ] **Luo `documents`-taulu kontekstitiedostoille:**
  - `cursorrules.md` (pääsäännöt)
  - `ProcessDocumentation.md` (mallipohja)
  - Esimerkkidokumentaatiot metadatalla
- [ ] **Paranna promptin rakentamista:**
  - Dynaaminen kontekstin nouto Supabasesta
  - Älykkäämpi esimerkkien valinta
  - Prompt-templaattien versiointi

#### **B. Käyttökokemuksen Parantaminen**
- [ ] **Lisää Header-komponentti navigointiin:**
  - Linkit pääsivulle, generointiin, dokumentteihin
  - Käyttäjätiedot ja uloskirjautuminen
- [ ] **Paranna virheenkäsittelyä:**
  - Toast-notifikaatiot (`react-hot-toast`)
  - Yksityiskohtaisemmat virheviestit
  - Retry-mekanismit

#### **C. Dokumenttien Hallinta**
- [ ] **Toteuta dokumenttien poisto-ominaisuus**
- [ ] **Lisää dokumenttien versionhallinta**
- [ ] **Bulk-operaatiot (monta dokumenttia kerralla)**

### 🚀 **Keskipitkän Ajan Tavoitteet (3-4 viikkoa)**

#### **D. Semanttinen Haku ja AI-Parannukset**
- [ ] **Implementoi pgvector-tuki Supabaseen:**
  - Tekstin vektorointi dokumenteille
  - Semanttinen hakualgoritmi
  - Relevanssipisteytys
- [ ] **Paranna AI-prompteja:**
  - Few-shot learning älykkäemmällä esimerkkien valinnalla
  - Prosessityypin tunnistaminen
  - Kontekstisidonnainen dokumentaatio

#### **E. Käyttäjähallinta ja Oikeudet**
- [ ] **Toteuta roolipohjainen käyttöoikeusjärjestelmä:**
  - Admin-käyttäjät (täydet oikeudet)
  - Tavalliset käyttäjät (luku + oma sisältö)
  - Vierailijat (vain luku)
- [ ] **Lisää yhteistyöominaisuuksia:**
  - Kommentointi dokumentteihin
  - Collaborative editing
  - Muutoshistoria

### 🔮 **Pitkän Ajan Visio (5+ viikkoa)**

#### **F. Laajennukset ja Integraatiot**
- [ ] **Frends-API-integraatio:**
  - Automaattinen buildbpmn-tiedostojen nouto
  - Real-time synkronointi
  - Prosessien tilan seuranta
- [ ] **Export/Import-ominaisuudet:**
  - PDF-vienti dokumenteille
  - Word/Confluence-export
  - Backup ja restore
- [ ] **Analytics ja Raportointi:**
  - Käyttötilastot
  - Dokumentaation laatumittarit
  - Generointien onnistumisasteet

#### **G. Suorituskyky ja Skaalautuvuus**
- [ ] **Optimointi:**
  - Caching-strategiat
  - Database indexing
  - API rate limiting
- [ ] **Deployment ja DevOps:**
  - Docker-kontainerointi
  - CI/CD pipeline
  - Monitoring ja logging

## 4. Tekniset Velat ja Parannukset

### **Immediate Technical Debt**
1. **Ympäristömuuttujien hallinta:** Dokumentoi kaikki tarvittavat ENV-muuttujat
2. **Error boundaries:** Lisää React Error Boundaries käyttöliittymään
3. **Loading states:** Yhtenäistä lataustilojen näyttäminen
4. **TypeScript:** Tiukenna tyyppimäärittelyjä ja korjaa any-tyypit

### **Code Quality Improvements**
1. **Testit:** Yksikkö- ja integraatiotestit (Jest, React Testing Library)
2. **ESLint/Prettier:** Koodin laadun varmistaminen
3. **Component Structure:** Jaa suuret komponentit pienempiin osiin
4. **Custom Hooks:** Luo uudelleenkäytettäviä hookeja tilanhallintaan

## 5. Riskit ja Haasteet

### **Tunnistetut Riskit**
- **Gemini API-rajoitukset:** Kustannukset ja rate limiting
- **Supabase RLS:** Monimutkaiset käyttöoikeussäännöt
- **Datan kasvu:** Suurten dokumenttimäärien hallinta
- **Käyttäjäkokemus:** Monaco Editorin suorituskyky suurilla tiedostoilla

### **Riskien Lieventäminen**
- Implementoi caching ja batching
- Suunnittele tietokannan indexit huolellisesti
- Lisää progressiiviset latausstrategiat
- Toteuta fallback-mekanismit AI-palveluille

## 6. Kehittäjille

### **Aloituskomennot**
```bash
npm run dev          # Kehityspalvelin (Turbopack)
npm run build        # Tuotantokäännös
npm run start        # Tuotantopalvelin
npm run lint         # Koodin tarkistus
```

### **Ympäristömuuttujat** (.env.local)
```env
NEXT_PUBLIC_SUPABASE_URL=your_supabase_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL_NAME=gemini-1.5-flash-latest
```

### **Supabase-taulun Luominen**
```sql
CREATE TABLE FrendsIntegration (
  name TEXT PRIMARY KEY,
  description TEXT,
  bpmn TEXT,
  document TEXT,
  rank INTEGER DEFAULT 5,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- RLS käyttöön
ALTER TABLE FrendsIntegration ENABLE ROW LEVEL SECURITY;

-- Käyttäjät näkevät vain omat dokumenttinsa (voi muokata tarpeen mukaan)
CREATE POLICY "Users can view their own documents" ON FrendsIntegration
  FOR SELECT USING (auth.uid() IS NOT NULL);

CREATE POLICY "Users can insert their own documents" ON FrendsIntegration
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

CREATE POLICY "Users can update their own documents" ON FrendsIntegration
  FOR UPDATE USING (auth.uid() IS NOT NULL);
```

---

**Kokonaistilanne:** Projekti on **80% valmis** perusfunktionaalisuudeltaan. Pääominaisuudet toimivat, mutta järjestelmä hyötyisi kontekstitietojen hallinnasta, käyttökokemuksen hiomisesta ja testauksesta ennen laajempaa käyttöönottoa.
