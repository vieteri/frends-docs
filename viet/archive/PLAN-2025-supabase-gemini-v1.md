# Projektisuunnitelma: Frends-dokumentaation Automaattinen Generointijärjestelmä (MCP)

## 1. Johdanto

Tämän projektin tavoitteena on kehittää järjestelmä ("Model Context Protocol" - MCP), joka automatisoi Frends-prosessien teknisen `selitteet.md`-dokumentaation luomisen. Järjestelmä hyödyntää käyttäjän antamaa `buildbpmn`-JSON-dataa, Supabaseen tallennettuja kontekstitietoja (säännöt, mallipohjat, esimerkkidokumentaatiot) ja kielimallia (LLM) uuden dokumentaation generoimiseksi. Sovellus toteutetaan Next.js-teknologialla, ja sen API-rajapinta suojataan Supabase-autentikaatiolla.

## 2. Projektin Vaiheet

### Vaihe 1: Projektin Alustus ja Ympäristön Määritys

*   **Tehtävä 1.1: Next.js-projektin luonti**
    *   Alustetaan uusi Next.js-projekti.
    *   Määritellään projektin perusrakenne (hakemistot, konfiguraatiot).
*   **Tehtävä 1.2: Supabase-projektin konfigurointi**
    *   Luodaan tai varmistetaan olemassa oleva Supabase-projekti.
    *   Määritellään tarvittavat tietokantataulut:
        *   `prompts` (tai vastaava): Sisältää käyttäjän syöttämät `buildbpmn`-JSON-datan (mahdollisesti historiana).
        *   `documents`: Sisältää kontekstidokumentit, kuten:
            *   `cursorrules.md` (pääsäännöt dokumentaation generointiin).
            *   `ProcessDocumentation.md` (yleinen mallipohja).
            *   Aiemmin luodut `selitteet.md`-tiedostot esimerkkeinä (metadatalla, kuten prosessin nimi/ID).
        *   Mahdolliset muut tukitiedostot.
    *   Otetaan Supabase Storage käyttöön tiedostojen (kuten `cursorrules.md`, mallipohjat) tallennukseen, jos ne eivät ole suoraan tauluissa.
*   **Tehtävä 1.3: Supabase-autentikaation käyttöönotto**
    *   Konfiguroidaan Supabase Auth Next.js-sovellukseen.
    *   Toteutetaan perus kirjautumis-/rekisteröitymislogiikka käyttöliittymään (myöhemmin tarkemmin).

### Vaihe 2: API-rajapinnan Kehitys (Next.js Backend)

*   **Tehtävä 2.1: API-reitin määrittely dokumentaation generoinnille**
    *   Luodaan Next.js API-reitti (esim. `/api/generate-documentation`), joka ottaa vastaan `buildbpmn`-JSON-datan.
*   **Tehtävä 2.2: Autentikaatio-middleware API-reitille**
    *   Toteutetaan middleware, joka varmistaa, että vain autentikoituneet käyttäjät voivat käyttää generointirajapintaa. Hyödynnetään Supabase Auth -sessioita/tokeneita.
*   **Tehtävä 2.3: MCP-logiikan toteutus – Kontekstin Nouto**
    *   Funktiot Supabasesta tarvittavien kontekstitietojen noutamiseksi:
        *   `cursorrules.md`:n sisällön nouto.
        *   `ProcessDocumentation.md` (mallipohjan) sisällön nouto.
        *   Relevanttien `selitteet.md`-esimerkkien nouto `documents`-taulusta.
            *   Strategia esimerkkien valintaan (esim. uusimmat, eniten käytetyt, tai myöhemmässä vaiheessa semanttinen haku, jos `pgvector` ja upotukset otetaan käyttöön).
*   **Tehtävä 2.4: MCP-logiikan toteutus – Promptin Muodostus Kielimallille**
    *   Kehitetään logiikka, joka kokoaa yksityiskohtaisen promptin kielimallille. Tämä prompt sisältää:
        *   Roolimäärittelyn ja yleisohjeet.
        *   Noudetun `cursorrules.md`:n sisällön.
        *   Noudetun mallipohjan sisällön.
        *   Valitut `selitteet.md`-esimerkit.
        *   Käyttäjän antaman uuden `buildbpmn`-JSON-datan.
        *   Tarkat ohjeet generointiin.
*   **Tehtävä 2.5: Kielimallin (LLM) Kutsu**
    *   Integroidaan valitun kielimallin (esim. OpenAI GPT, Anthropic Claude, Google Gemini) API-kutsu.
    *   Lähetetään muodostettu prompt kielimallille.
    *   Vastaanotetaan generoitu Markdown-sisältö.
*   **Tehtävä 2.6: Vastauksen palautus käyttäjälle**
    *   API-rajapinta palauttaa kielimallin generoiman `selitteet.md`-sisällön (tai virheilmoituksen) käyttäjälle.

### Vaihe 3: Käyttöliittymän Kehitys (Next.js Frontend)

*   **Tehtävä 3.1: Peruskäyttöliittymä dokumentaation generoinnille**
    *   Sivu/komponentti, johon käyttäjä voi syöttää (esim. liittää tekstikenttään tai ladata tiedostona) `buildbpmn`-JSON-datan.
    *   Painike generoinnin käynnistämiseksi, joka kutsuu Vaiheessa 2 luotua API-rajapintaa.
*   **Tehtävä 3.2: Tulosten näyttö**
    *   Alue, jossa generoitu `selitteet.md`-sisältö näytetään käyttäjälle (esim. Markdown-renderöijällä).
    *   Mahdollisuus kopioida tai ladata generoitu dokumentti.
*   **Tehtävä 3.3: Käyttäjän autentikaation integrointi käyttöliittymään**
    *   Kirjautumissivu/modaali käyttäen Supabase Auth -komponentteja tai kustomoitua toteutusta.
    *   Suojattujen sivujen/toimintojen (kuten dokumentaation generointi) rajaus vain kirjautuneille käyttäjille.
*   **Tehtävä 3.4: Virheenkäsittely ja palaute käyttäjälle**
    *   Selkeät ilmoitukset onnistumisista, virheistä ja lataustiloista.

### Vaihe 4: Testaus, Viimeistely ja Käyttöönotto

*   **Tehtävä 4.1: Yksikkö- ja integraatiotestaus**
    *   Testataan API-rajapinnan toimivuus, autentikaatio, ja MCP-logiikan eri osat.
    *   Testataan käyttöliittymän vuorovaikutus backendin kanssa.
*   **Tehtävä 4.2: Käyttäjätestaus ja palautteen keruu**
    *   Testataan järjestelmää erilaisilla `buildbpmn`-syötteillä.
    *   Arvioidaan generoidun dokumentaation laatua ja tarkkuutta.
    *   Kerätään palautetta ja tehdään tarvittavat parannukset `cursorrules.md`:iin, promptin muodostukseen tai esimerkkien valintaan.
*   **Tehtävä 4.3: Suorituskyvyn optimointi ja virheiden korjaus**
*   **Tehtävä 4.4: Dokumentaation viimeistely (projektin sisäinen dokumentaatio)**
*   **Tehtävä 4.5: Käyttöönotto (Deployment)**
    *   Valitaan hosting-alusta Next.js-sovellukselle (esim. Vercel, Netlify, AWS Amplify).
    *   Konfiguroidaan tuotantoympäristö ja otetaan sovellus käyttöön.

## 3. Teknologiat

*   **Frontend & Backend:** Next.js
*   **Tietokanta & Autentikaatio:** Supabase (PostgreSQL, Supabase Auth, Supabase Storage)
*   **Kielimalli (LLM):** Valitaan sopiva (esim. OpenAI GPT-4, Anthropic Claude, Google Gemini)
*   **Ohjelmointikieli:** TypeScript/JavaScript

## 4. Aikataulu (Karkea arvio)

*   **Vaihe 1:** 1-2 viikkoa
*   **Vaihe 2:** 3-5 viikkoa
*   **Vaihe 3:** 2-4 viikkoa
*   **Vaihe 4:** 2-3 viikkoa

**Kokonaiskesto:** Noin 8-14 viikkoa riippuen resurssien määrästä ja mahdollisista haasteista.

## 5. Riskit ja Haasteet

*   **Promptin suunnittelun monimutkaisuus:** Optimaalisen promptin löytäminen, joka tuottaa jatkuvasti laadukasta dokumentaatiota, voi vaatia iterointia.
*   **Kielimallin vastausten laatu ja johdonmukaisuus:** Kielimallit voivat joskus tuottaa odottamatonta tai virheellistä tietoa.
*   **Relevanttien esimerkkien valinta:** Tehokkaan strategian kehittäminen parhaiden esimerkkidokumenttien noutamiseksi kullekin uudelle `buildbpmn`:lle. Semanttinen haku voi olla tarpeen.
*   **Supabase-integraation haasteet:** Erityisesti monimutkaisempien kyselyiden tai RLS (Row Level Security) -sääntöjen kanssa.
*   **Autentikaation turvallisuus:** Varmistetaan, että autentikaatio on toteutettu oikein ja turvallisesti.

## 6. Tulevaisuuden Laajennukset

*   Semanttinen haku (`pgvector`) esimerkkidokumenteille.
*   Käyttöliittymä `cursorrules.md`:n ja muiden kontekstitiedostojen hallintaan suoraan järjestelmästä.
*   Mahdollisuus valita eri kielimalleja tai versioita.
*   Generoidun dokumentaation versiointi ja vertailu.
*   Automaattinen `buildbpmn`-tiedostojen nouto Frends-ympäristöstä (jos API saatavilla).
