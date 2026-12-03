// Generator for demo/documents.json (T140): fictional company Tuuli Retail Oy. Run `node demo/build-demo.mjs` after editing.
import { writeFileSync } from "node:fs";

const OUT = new URL("./documents.json", import.meta.url);

const GUID = {
  901: "8f2c4a61-1d3b-4c7e-a5f0-6b9e2d1c4a01",
  902: "2b6e9d14-7a50-4f38-8c2d-94e1a7b3c502",
  903: "c41f0b8a-3e27-4d96-b1e4-5a7c8d2f0603",
  904: "6d9a2e57-0c14-47b8-9f3e-e2a5b8c17d04",
  905: "a0e3c7f2-9b61-4d25-8e7a-3c4f1b9d2e05",
  906: "47b5d8e1-6f20-4a9c-b3d7-8e1a0c5f4b06",
  907: "e9c1a3b6-2d8f-4b05-a7e9-1f6c3d8b5a07",
  908: "13d7f5c9-8e4a-4b2d-9c16-7a0e5f3d2b08",
};
const SUB_903 = "INT903.01 Asiakkaan tietojen haku CRM:stä";
const SUB_907 = "INT907.01 Virheilmoitusten lähetys sähköpostiin";
const TASK_TYPE = "/ProcessTask/0b9c8d7e-1111-4222-8333-444455556666/v4";

const T = (value) => ({ mode: "text", value });
const C = (value) => ({ mode: "csharp", value });
const task = (id, name, parameters) => ({ id, type: "Task", name, selectedTypeId: TASK_TYPE, parameters });
const expr = (id, name, expression) => ({ id, type: "Expression", name, selectedTypeId: "Expression", parameters: { expression: C(expression) } });
const callSub = (id) => ({ id, type: "CallActivity", name: SUB_903, selectedTypeId: GUID[903], parameters: {} });
const handler = (id) => ({ id, type: "GlobalErrorHandler", name: SUB_907, selectedTypeId: GUID[907], parameters: {} });

const processes = [
  {
    n: 901,
    name: "INT901.01 Tilausten siirto verkkokaupasta ERP:hen",
    description: "Siirtää verkkokaupan uudet tilaukset SAP S/4HANA -järjestelmän myyntitilauksiksi.",
    rank: 9,
    updated_at: "2026-11-24T09:12:00Z",
    version: 3,
    isSubprocess: false,
    elements: [
      { id: "start-order-webhook", type: "Start", name: "Tilausilmoitus verkkokaupasta", selectedTypeId: "HttpApiTrigger", parameters: { routeTemplate: "api/tuuli/v1/orders", httpMethod: "POST" } },
      task("task-get-order", "Hae tilauksen tiedot", { input: { Url: C('#env.WebshopApi.Url + "/admin/orders/" + #var.orderId + ".json"'), Method: T("get") }, options: { accessToken: T("#env.WebshopApi.AccessToken") } }),
      callSub("call-crm-customer"),
      expr("expr-sales-lines", "Muodosta myyntitilauksen rivit", "#var.salesOrder = BuildSalesOrder(#var.order, #var.customerId)"),
      task("task-create-sales-order", "Luo myyntitilaus ERP:hen", { input: { Url: C('#env.ErpApi.Url + "/API_SALES_ORDER_SRV/A_SalesOrder"'), Method: T("post") }, options: { apiKey: T("APIKey #env.ErpApi.ApiKey"), company: T("#env.ErpApi.CompanyCode") } }),
      task("task-ack-webshop", "Kuittaa tilaus verkkokauppaan", { input: { Url: C('#env.WebshopApi.Url + "/admin/orders/" + #var.orderId + "/fulfillments.json"'), Method: T("post") }, options: { accessToken: T("#env.WebshopApi.AccessToken") } }),
      handler("error-handler"),
    ],
    doc: {
      purpose: [
        "Prosessi vastaanottaa Tuuli Retail Oy:n verkkokaupasta (Shopify) tilausilmoitukset ja luo niistä myyntitilaukset SAP S/4HANA -järjestelmään. Ilmoitus sisältää tilaustunnuksen, joten tilauksen rivit haetaan verkkokaupan hallintarajapinnasta.",
        "Asiakkaan tiedot haetaan CRM:stä aliprosessilla INT903.01. Jos käsittely epäonnistuu, virhe ohjataan virheilmoitusprosessiin INT907.01 ja verkkokaupan tilaus jää käsittelemättömäksi, jolloin se voidaan ajaa uudelleen.",
        "Prosessi kuittaa verkkokauppaan ERP:n tilausnumeron vasta, kun myyntitilaus on tallentunut onnistuneesti ERP:hen.",
      ],
      triggers: [["HTTP API", "POST /api/tuuli/v1/orders", "Verkkokaupan tilauswebhook"]],
      steps: [
        ["1: Tilausilmoitus vastaanotetaan", "HTTP API -trigger ottaa vastaan tilaustunnuksen ja hylkää muut kuin POST-pyynnöt.", "HttpApiTrigger"],
        ["2: Tilauksen tiedot haetaan", "Tilaus haetaan verkkokaupan hallintarajapinnasta tilaustunnuksella.", "#env.WebshopApi.Url, #env.WebshopApi.AccessToken"],
        ["3: Asiakas haetaan CRM:stä", "Kutsutaan aliprosessia INT903.01, joka palauttaa asiakastietueen ja segmentin.", "Aliprosessi (CallActivity)"],
        ["4: Myyntitilauksen rivit muodostetaan", "Tilausrivit muunnetaan ERP:n myyntitilausrakenteeseen ja yhdistetään asiakkaan tietoihin.", "Expression"],
        ["5: Myyntitilaus luodaan ERP:hen", "POST-kutsu ERP:n myyntitilausrajapintaan. Vastauksen tilausnumero tallennetaan prosessin muuttujaan.", "#env.ErpApi.Url, #env.ErpApi.ApiKey, #env.ErpApi.CompanyCode"],
        ["6: Tilaus kuitataan verkkokauppaan", "Verkkokauppaan lähetetään ERP:n tilausnumero kuittauksena.", "#env.WebshopApi.Url, #env.WebshopApi.AccessToken"],
      ],
      lastStep: "Tilaus on luotu ERP:hen ja verkkokaupan tilaus on kuitattu. Virhetilanteessa tilaus jää käsittelemättömäksi.",
      exceptions: [
        ["Tilausta ei löydy verkkokaupasta (404)", "Prosessi pysähtyy eikä luo myyntitilausta.", "Virhe kirjataan lokiin ja ilmoitus lähetetään INT907.01:llä."],
        ["ERP ei vastaa tai palauttaa 5xx-virheen", "Kutsu yritetään uudelleen kolme kertaa viiveellä 30 s, 2 min ja 10 min.", "Viimeisen yrityksen jälkeen ilmoitus lähetetään sähköpostilla."],
        ["Asiakasta ei löydy CRM:stä", "Tilaus luodaan ilman asiakastietuetta ostajan sähköpostiosoitteella.", "Lokimerkintä WARN-tasolla."],
        ["Yleinen virheenhallinta", "Globaali virheenkäsittelijä keskeyttää ajon ja tallentaa virheen.", "Sähköposti-ilmoitus INT907.01:n kautta."],
      ],
      transforms: [
        ["ERP, myyntitilauksen rivi", "Rivin hinta muunnetaan sentistä euroiksi ja pyöristetään kahteen desimaaliin.", "line_items[].price", "Verkkokauppa (Shopify)"],
        ["ERP, myyntitilauksen ostaja", "Ostajan nimi ja toimitusosoite yhdistetään CRM-tietueesta, tyhjät kentät jätetään pois.", "customer.first_name, default_address", "CRM (Salesforce)"],
        ["ERP, ulkoinen viite", "Tilausnumeron eteen lisätään etuliite WEB-.", "order.name", "Verkkokauppa (Shopify)"],
        ["ERP, päivämäärä", "Tilauksen aikaleima muunnetaan ISO 8601 -muotoon Helsingin ajassa.", "created_at", "Verkkokauppa (Shopify)"],
      ],
      inbound: [
        "- Verkkokaupan webhook-viesti JSON-muodossa.",
        "- order-objekti: id, name ja created_at.",
        "- customer-objekti ja line_items-taulukko.",
      ],
      outbound: [
        "- ERP:n myyntitilausrajapinnalle JSON-runko (SoldToParty ja to_Item-taulukko).",
        "- Verkkokaupan kuittaukseen fulfillment-kuvaus, jossa on ERP:n tilausnumero.",
      ],
    },
  },
  {
    n: 902,
    name: "INT902.01 Varastosaldon synkronointi WMS:ltä verkkokauppaan",
    description: "Päivittää WMS:n varastosaldot verkkokaupan myytävissä olevaan saldoon joka yö.",
    rank: 7,
    updated_at: "2026-11-18T14:40:00Z",
    version: 2,
    isSubprocess: false,
    elements: [
      { id: "start-nightly", type: "Start", name: "Yöajo", selectedTypeId: "ScheduleTrigger", parameters: { startTime: "04:30", cycleType: "Daily", repeatDelay: 1 } },
      task("task-read-stock-file", "Lue saldotiedosto WMS:stä", { connection: { Address: C("#env.WmsSftp.Host"), Username: C("#env.WmsSftp.Username") }, options: { remotePath: T("#env.WmsSftp.InboundDir") } }),
      expr("expr-parse-stock", "Jäsennä saldo-CSV", "#var.stockRows = ParseCsv(#var.stockFile, ';')"),
      task("task-update-webshop", "Päivitä varastosaldot verkkokauppaan", { input: { Url: C('#env.WebshopApi.Url + "/inventory_levels/set.json"'), Method: T("post") }, options: { accessToken: T("#env.WebshopApi.AccessToken") } }),
      task("task-archive-file", "Siirrä käsitelty tiedosto arkistoon", { connection: { Address: C("#env.WmsSftp.Host"), Username: C("#env.WmsSftp.Username") }, options: { targetDir: T("#env.WmsSftp.ArchiveDir") } }),
      handler("error-handler"),
    ],
    doc: {
      purpose: [
        "Prosessi hakee joka yö varastonhallintajärjestelmän (WMS) saldotiedoston SFTP-palvelimelta ja päivittää saldot verkkokauppaan. Saldo on myytävissä oleva määrä, josta on vähennetty varaukset.",
        "Käsitelty tiedosto siirretään arkistokansioon, jotta seuraava ajo ei lue samaa tiedostoa uudelleen. Virheet ohjataan INT907.01-prosessille.",
        "Saldot päivitetään 500 rivin erissä. Jos tiedostossa on tuntemattomia SKU-koodeja, ne ohitetaan ja luetellaan ajon yhteenvedossa.",
      ],
      triggers: [["Ajastus", "Päivittäin klo 04:30", "Yöajo, kerran vuorokaudessa"]],
      steps: [
        ["1: Saldotiedosto luetaan", "Yhteys WMS:n SFTP-palvelimeen avataan ja tiedosto haetaan saapuvasta kansiosta.", "#env.WmsSftp.Host, #env.WmsSftp.Username, #env.WmsSftp.InboundDir"],
        ["2: Rivit jäsennetään", "Puolipisteellä erotetut rivit muunnetaan SKU- ja määrätiedoiksi. Otsikkorivi ohitetaan.", "Expression"],
        ["3: Saldot päivitetään", "Verkkokaupan saldorajapintaan lähetetään rivit 500 rivin erissä.", "#env.WebshopApi.Url, #env.WebshopApi.AccessToken"],
        ["4: Tiedosto arkistoidaan", "Käsitelty tiedosto siirretään arkistokansioon, ja nimeen lisätään ajopäivä.", "#env.WmsSftp.ArchiveDir"],
      ],
      lastStep: "Verkkokaupan saldot vastaavat ajohetkellä WMS:n tilannetta. Tyhjä tiedosto ei päivitä mitään.",
      exceptions: [
        ["SFTP-yhteys katkeaa", "Yhteys yritetään uudelleen kerran minuutin kuluttua.", "Virhe ilmoitetaan INT907.01:n kautta."],
        ["Saldotiedostoa ei ole kansiossa", "Ajo päättyy onnistuneesti ilman päivityksiä, koska WMS ei ole toimittanut tiedostoa.", "Lokimerkintä INFO-tasolla."],
        ["Saldorivin SKU on tuntematon", "Rivi ohitetaan ja se lisätään ajon virhelistaan.", "Yhteenveto ajon lopussa sähköpostilla."],
        ["Yleinen virheenhallinta", "Globaali virheenkäsittelijä keskeyttää ajon.", "Sähköposti-ilmoitus."],
      ],
      transforms: [
        ["Verkkokaupan saldo", "Saldon määrä muunnetaan kokonaisluvuksi, negatiiviset arvot nollataan.", "Quantity", "WMS (SFTP, CSV)"],
        ["Verkkokaupan myyntipaikka", "WMS:n varastokoodi muunnetaan verkkokaupan sijaintitunnukseksi taulukon mukaan.", "LocationCode", "WMS (SFTP, CSV)"],
        ["Päivityserä", "Tyhjät saldorivit suodatetaan pois ennen lähetystä.", "Quantity", "Expression"],
        ["Päivityserän aikaleima", "WMS:n UpdatedAt-aika muunnetaan UTC-ajasta Helsingin aikaan.", "UpdatedAt", "WMS (SFTP, CSV)"],
      ],
      inbound: [
        "- WMS:n CSV-tiedosto, jonka ensimmäinen rivi on otsikko.",
        "- Sarakkeet: SKU;LocationCode;Quantity;UpdatedAt. Merkistö on UTF-8.",
      ],
      outbound: [
        "- Verkkokaupan saldorajapinnalle JSON-taulukko.",
        "- Jokaisella rivillä on sku, location_id ja available-määrä.",
      ],
    },
  },
  {
    n: 903,
    name: SUB_903,
    description: "Hakee asiakkaan tiedot ja segmentin CRM:stä muille prosesseille aliprosessina.",
    rank: 7,
    updated_at: "2026-11-09T08:05:00Z",
    version: 4,
    isSubprocess: true,
    elements: [
      task("task-find-contact", "Hae asiakas sähköpostilla", { input: { Url: C('#env.CrmApi.Url + "/services/data/v60.0/query?q=" + #var.soql'), Method: T("get") }, options: { bearerToken: T("Bearer #env.CrmApi.AccessToken") } }),
      expr("expr-pick-account", "Valitse aktiivinen asiakastietue", "#var.customer = FirstOrDefault(#var.contacts, c => c.IsActive)"),
      task("task-get-segment", "Hae asiakassegmentti", { input: { Url: C('#env.CrmApi.Url + "/services/data/v60.0/sobjects/Contact/" + #var.customer.Id'), Method: T("get") } }),
    ],
    doc: {
      purpose: [
        "Aliprosessi hakee asiakkaan tiedot CRM:stä sähköpostiosoitteen tai asiakastunnuksen perusteella. Se palauttaa aktiivisen asiakastietueen tunnisteen, nimen ja segmentin kutsuvalle prosessille.",
        "Prosessilla ei ole omaa käynnistystä. Sitä kutsutaan CallActivity-elementillä prosesseista INT901.01 ja INT905.01, ja tulokset palautuvat kutsujalle muuttujina.",
      ],
      triggers: [["Aliprosessi", "Kutsutaan CallActivity-elementillä", "Kutsujat: INT901.01 ja INT905.01"]],
      steps: [
        ["1: Asiakas haetaan sähköpostilla", "CRM:n kyselyrajapintaan lähetetään SOQL-haku sähköpostiosoitteella.", "#env.CrmApi.Url, #env.CrmApi.AccessToken"],
        ["2: Aktiivinen tietue valitaan", "Jos haku palauttaa useita tietueita, valitaan viimeisin aktiivinen.", "Expression"],
        ["3: Segmentti haetaan", "Asiakastietueen tunnisteella haetaan segmentti ja myyntialue.", "#env.CrmApi.Url"],
      ],
      lastStep: "Kutsuja saa asiakastietueen tunnisteen, nimen ja segmentin. Jos asiakasta ei löydy, tulos on tyhjä.",
      exceptions: [
        ["Hakutulos on tyhjä", "Palautetaan tyhjä asiakastieto, ja kutsuja päättää jatkosta.", "Ei ilmoitusta."],
        ["CRM palauttaa 401 (token on vanhentunut)", "Prosessi pysähtyy ja palauttaa virheen kutsujalle.", "Kutsujan virheenkäsittelijä ilmoittaa INT907.01:n kautta."],
        ["CRM:n vastaus ylittää 2 000 tietuetta", "Haku rajataan sivutuksella ja ajetaan kahdessa erässä.", "Lokimerkintä WARN-tasolla."],
        ["Yleinen virheenhallinta", "Virhe palautetaan kutsujalle sellaisenaan.", "Kutsujan virheenkäsittelijä."],
      ],
      transforms: [
        ["Asiakastunnus", "CRM:n tietueen tunnus muunnetaan kutsujan ulkoiseksi asiakasviitteeksi.", "Id", "CRM (Salesforce)"],
        ["Asiakkaan nimi", "Etu- ja sukunimi yhdistetään yhdeksi nimeksi, väli keskelle.", "FirstName, LastName", "CRM (Salesforce)"],
        ["Asiakassegmentti", "Segmentin koodi muunnetaan suomenkieliseksi nimeksi taulukosta.", "Segment__c", "CRM (Salesforce)"],
        ["Haun ehdot", "Sähköpostiosoite muunnetaan pieniksi kirjaimiksi ennen kyselyä.", "email", "Kutsuva prosessi"],
      ],
      inbound: [
        "- Kutsujan syöte: email (merkkijono) tai contactId (merkkijono).",
        "- Vähintään toinen kentistä on pakollinen.",
      ],
      outbound: [
        "- Palautetaan muuttujat customerId, customerName, segment ja found (totuusarvo).",
        "- Kutsuja lukee tulokset CallActivity-elementin tuloksena.",
      ],
    },
  },
  {
    n: 904,
    name: "INT904.01 Palautusilmoitusten kirjaus ERP:hen",
    description: "Kirjaa verkkokaupan palautusilmoitukset ERP:hen ja lähettää palautuskuitin varastolle.",
    rank: 6,
    updated_at: "2026-11-27T11:30:00Z",
    version: 2,
    isSubprocess: false,
    elements: [
      { id: "start-returns-webhook", type: "Start", name: "Palautusilmoitus verkkokaupasta", selectedTypeId: "HttpApiTrigger", parameters: { routeTemplate: "api/tuuli/v1/returns", httpMethod: "POST" } },
      expr("expr-return-lines", "Muodosta palautusrivit", "#var.returnLines = MapReturnLines(#var.request.lines, #var.salesOrder)"),
      task("task-create-return", "Luo palautus ERP:hen", { input: { Url: C('#env.ErpApi.Url + "/API_RETURN_SRV/A_Return"'), Method: T("post") }, options: { apiKey: T("APIKey #env.ErpApi.ApiKey") } }),
      task("task-send-receipt", "Lähetä palautuskuitti WMS:lle", { connection: { Address: C("#env.WmsSftp.Host"), Username: C("#env.WmsSftp.Username") }, options: { outboundDir: T("#env.WmsSftp.OutboundDir") } }),
      handler("error-handler"),
    ],
    doc: {
      purpose: [
        "Prosessi vastaanottaa verkkokaupan palautusilmoitukset ja kirjaa ne SAP S/4HANA -järjestelmään palautuksina. Palautusrivit kohdistetaan alkuperäiseen myyntitilaukseen tilausnumeron perusteella.",
        "Kun ERP on kirjannut palautuksen, prosessi lähettää WMS:lle kuittitiedoston SFTP:llä, jotta varasto voi vastaanottaa tavaran. Kuittitiedoston nimessä on palautusnumero.",
        "Palautusta ei kirjata kahdesti. Jos ERP on jo kirjannut saman palautusnumeron, uusi pyyntö hylätään ja kutsuja saa alkuperäisen numeron.",
      ],
      triggers: [["HTTP API", "POST /api/tuuli/v1/returns", "Verkkokaupan palautuspyyntö"]],
      steps: [
        ["1: Palautusilmoitus vastaanotetaan", "HTTP API ottaa vastaan palautuspyynnön ja alkuperäisen tilausnumeron.", "HttpApiTrigger"],
        ["2: Palautusrivit muodostetaan", "Palautetut rivit yhdistetään alkuperäisen tilauksen riveihin määrän ja syyn mukaan.", "Expression"],
        ["3: Palautus luodaan ERP:hen", "POST-kutsu ERP:n palautusrajapintaan.", "#env.ErpApi.Url, #env.ErpApi.ApiKey"],
        ["4: Kuitti lähetetään varastolle", "Kuittitiedosto kirjoitetaan WMS:n lähtevään kansioon.", "#env.WmsSftp.Host, #env.WmsSftp.Username, #env.WmsSftp.OutboundDir"],
      ],
      lastStep: "ERP:ssä on palautus, varasto on saanut kuitin ja kutsuja saa palautusnumeron vastauksessa.",
      exceptions: [
        ["Alkuperäistä tilausta ei löydy ERP:stä", "Palautus hylätään 422-vastauksella ilman kirjausta.", "Kutsuja saa virheilmoituksen."],
        ["ERP ei vastaa", "Kutsu yritetään uudelleen kolme kertaa.", "Lopuksi virhe lähetetään INT907.01:lle."],
        ["SFTP-kirjoitus epäonnistuu", "ERP-palautus säilyy, ja kuitti yritetään uudelleen seuraavassa ajossa.", "Lokimerkintä ERROR-tasolla."],
        ["Yleinen virheenhallinta", "Globaali virheenkäsittelijä keskeyttää ajon.", "Sähköposti-ilmoitus."],
      ],
      transforms: [
        ["ERP-palautusrivi", "Palautetun määrän merkki käännetään negatiiviseksi ERP:n myyntirivin mukaisesti.", "quantity", "Verkkokauppa (Shopify)"],
        ["ERP-palautusrivi, syy", "Palautussyyn koodi muunnetaan ERP:n syykoodiksi taulukosta.", "reason", "Verkkokauppa (Shopify)"],
        ["Kuittitiedosto", "Rivit kirjoitetaan puolipiste-erotettuina CSV-tiedostoon.", "lines[]", "Expression"],
        ["Kuittitiedoston nimi", "Tiedostonimi muodostetaan etuliitteellä RET- ja palautusnumerolla.", "return_id", "Verkkokauppa (Shopify)"],
      ],
      inbound: [
        "- Verkkokaupan palautusviesti: return_id ja order_name.",
        "- lines-taulukko: sku, quantity ja reason.",
      ],
      outbound: [
        "- ERP:n palautusrajapinnalle JSON-runko.",
        "- WMS:lle CSV-kuittitiedosto nimellä RET-palautusnumero.csv.",
      ],
    },
  },
  {
    n: 905,
    name: "INT905.01 Asiakaspalautteiden siirto CRM:ään",
    description: "Siirtää asiakaspalautteet ja tukipyynnöt CRM:ään käsin käynnistettävänä eränä.",
    rank: 8,
    updated_at: "2026-11-20T16:22:00Z",
    version: 2,
    isSubprocess: false,
    elements: [
      { id: "start-manual", type: "Start", name: "Manuaalinen käynnistys", selectedTypeId: "ManualTrigger", parameters: { fromDate: T("2026-11-01"), queue: T("support") } },
      callSub("call-crm-customer"),
      task("task-create-case", "Luo tukitapaus CRM:ään", { input: { Url: C('#env.CrmApi.Url + "/services/data/v60.0/sobjects/Case"'), Method: T("post") }, options: { bearerToken: T("Bearer #env.CrmApi.AccessToken"), queue: T("#var.queue") } }),
      task("task-notify-agent", "Ilmoita käsittelijälle sähköpostilla", { input: { Url: C("#env.MailSettings.Url"), Method: T("post") }, options: { sender: T("#env.MailSettings.SenderAddress") } }),
      handler("error-handler"),
    ],
    doc: {
      purpose: [
        "Prosessi siirtää asiakaspalautteet ja tukipyynnöt CRM:ään. Se käynnistetään käsin, kun tiimi haluaa siirtää kertyneen erän, esimerkiksi viikon palautteet.",
        "Jokaiselle tukipyynnölle haetaan asiakas aliprosessilla INT903.01, luodaan CRM:n tukitapaus ja ilmoitetaan vastuukäsittelijälle sähköpostilla.",
      ],
      triggers: [["Manuaalinen", "Käynnistetään Frends-käyttöliittymästä", "Vaatii kaksi parametria"]],
      params: [
        ["fromDate", "2026-11-01", "Ensimmäinen päivä, jolta palautteet haetaan (ISO 8601)"],
        ["queue", "support", "CRM:n jono, johon tukitapaukset luodaan"],
      ],
      steps: [
        ["1: Palautteet luetaan erässä", "Palautteet haetaan lähdejärjestelmästä alkaen parametrin fromDate päivästä.", "fromDate, queue"],
        ["2: Asiakas haetaan", "Kutsutaan aliprosessia INT903.01 jokaiselle palautteelle.", "Aliprosessi (CallActivity)"],
        ["3: Tukitapaus luodaan", "POST-kutsu CRM:n tapausrajapintaan jonoon, joka on parametri queue.", "#env.CrmApi.Url, #env.CrmApi.AccessToken"],
        ["4: Käsittelijälle ilmoitetaan", "Sähköposti lähetetään vastuukäsittelijälle tapauksen linkillä.", "#env.MailSettings.Url, #env.MailSettings.SenderAddress"],
      ],
      lastStep: "Jokaisesta palautteesta on CRM:ssä tukitapaus ja käsittelijä on saanut ilmoituksen. Ajon yhteenveto kirjataan lokiin.",
      exceptions: [
        ["Parametrin fromDate muoto on väärä", "Ajo pysähtyy ennen lähdekutsua.", "Käyttöliittymä näyttää virheen."],
        ["Asiakasta ei löydy CRM:stä", "Tapaus luodaan ilman asiakastunnusta ja merkitään tarkistettavaksi.", "Lokimerkintä WARN-tasolla."],
        ["CRM ei vastaa", "Tapaus yritetään luoda uudelleen kolme kertaa.", "Lopuksi virhe lähetetään INT907.01:lle."],
        ["Yleinen virheenhallinta", "Globaali virheenkäsittelijä keskeyttää ajon.", "Sähköposti-ilmoitus."],
      ],
      transforms: [
        ["CRM-tapauksen kuvaus", "Palautteen teksti katkaistaan 32 000 merkkiin CRM:n kenttärajan vuoksi.", "description", "Palautejärjestelmä"],
        ["CRM-tapauksen prioriteetti", "Arvosana 1 tai 2 muunnetaan prioriteetiksi High, muut Normal.", "rating", "Palautejärjestelmä"],
        ["Ilmoitussähköposti", "Luontiaika muunnetaan Helsingin paikalliseksi kellonajaksi.", "createdAt", "Palautejärjestelmä"],
        ["CRM-tapauksen jono", "Jonon nimi luetaan parametrista queue ja kirjoitetaan tapauksen jonokenttään.", "queue", "Käyttäjän syöte"],
      ],
      inbound: [
        "- Manuaalinen käynnistys, parametrit fromDate ja queue.",
        "- Palautteet luetaan lähdejärjestelmän listalta.",
      ],
      outbound: [
        "- CRM:n tapausrajapinnalle JSON: Subject, Description, Priority, AccountId ja Queue.",
        "- Vastuukäsittelijälle sähköposti tekstimuodossa.",
      ],
    },
  },
  {
    n: 906,
    name: "INT906.01 Työaikatietojen siirto palkanlaskentaan",
    description: "Lähettää kuukauden työaikakirjaukset palkanlaskentaan kuukausiajona.",
    rank: 6,
    updated_at: "2026-11-12T07:48:00Z",
    version: 3,
    isSubprocess: false,
    elements: [
      { id: "start-monthly", type: "Start", name: "Kuukausiajo", selectedTypeId: "ScheduleTrigger", parameters: { startTime: "06:15", cycleType: "Monthly", repeatDelay: 1 } },
      task("task-get-timesheets", "Hae työaikakirjaukset ERP:stä", { input: { Url: C('#env.ErpApi.Url + "/API_TIMESHEET_SRV/TimeSheetEntries?period=" + #var.periodEnd'), Method: T("get") }, options: { apiKey: T("APIKey #env.ErpApi.ApiKey") } }),
      expr("expr-payroll-rows", "Muunna palkanlaskennan rivimuotoon", "#var.payrollRows = TimesheetRows(#var.entries, #var.wageCodes)"),
      task("task-send-payroll", "Lähetä työaikarivit palkanlaskentaan", { input: { Url: T("https://payroll.example.com/api/v1/timesheets"), Method: T("post") } }),
      task("task-notify-payroll", "Ilmoita palkkahallinnolle", { input: { Url: C("#env.MailSettings.Url"), Method: T("post") }, options: { sender: T("#env.MailSettings.SenderAddress") } }),
      handler("error-handler"),
    ],
    doc: {
      purpose: [
        "Prosessi siirtää kuukauden työaikakirjaukset ERP:stä palkanlaskentaan. Ajo tehdään kuukausittain klo 06.15, jolloin edellisen kauden kirjaukset ovat lukittuina.",
        "Palkanlaskenta kirjaa rivit palkkakauteen. Ajon jälkeen palkkahallinto saa sähköpostin, jossa on rivimäärä ja kokonaistunnit. Virheet ohjataan INT907.01-prosessille.",
      ],
      triggers: [["Ajastus", "Kuukausittain klo 06:15", "Ajo kuukauden 25. päivänä"]],
      steps: [
        ["1: Kauden kirjaukset haetaan", "Haetaan ERP:n työaikakirjaukset kauden päättymispäivän mukaan.", "#env.ErpApi.Url, #env.ErpApi.ApiKey"],
        ["2: Rivit muunnetaan palkanlaskennan muotoon", "Kirjaukset ryhmitellään työntekijän ja palkkalajin mukaan.", "Expression"],
        ["3: Rivit lähetetään palkanlaskentaan", "POST-kutsu palkanlaskennan rajapintaan. Vastauksen eränumero tallennetaan lokiin.", "payroll.example.com"],
        ["4: Palkkahallinnolle ilmoitetaan", "Sähköposti kauden rivimäärästä ja kokonaistunneista lähetetään palkkahallinnolle.", "#env.MailSettings.Url, #env.MailSettings.SenderAddress"],
      ],
      lastStep: "Palkanlaskenta on saanut kauden rivit ja palkkahallinto tietää eräkohtaisen tuloksen.",
      exceptions: [
        ["Kausi on jo lukittu palkanlaskennassa", "Lähetys hylätään, ja palkkahallinnolle lähetetään ilmoitus.", "Sähköposti palkkahallinnolle."],
        ["ERP-haku palauttaa tyhjän listan", "Ajo päättyy ilman lähetystä, koska kirjauksia ei ole.", "Lokimerkintä INFO-tasolla."],
        ["Palkanlaskennan rajapinta vastaa 5xx-virheellä", "Kutsu yritetään uudelleen viiden minuutin kuluttua, enintään kolme kertaa.", "Virhe lähetetään INT907.01:lle."],
        ["Yleinen virheenhallinta", "Globaali virheenkäsittelijä keskeyttää ajon ja tallentaa virheen.", "Sähköposti-ilmoitus."],
      ],
      transforms: [
        ["Palkanlaskennan kesto", "Kesto muunnetaan minuuteista desimaalitunneiksi kahden desimaalin tarkkuudella.", "DurationMinutes", "ERP (työaikakirjaus)"],
        ["Palkkalaji", "ERP:n työaikatyyppi muunnetaan palkkalajikoodiksi taulukosta.", "TimeType", "ERP (työaikakirjaus)"],
        ["Työntekijätunnus", "Henkilönumero muunnetaan palkanlaskennan tunnukseksi etuliitteellä TL-.", "EmployeeNumber", "ERP (työaikakirjaus)"],
        ["Kausi", "Kauden päättymispäivä muunnetaan muotoon YYYY-MM.", "PeriodEnd", "ERP (työaikakirjaus)"],
      ],
      inbound: [
        "- ERP:n OData-vastaus, jossa on TimeSheetEntries-lista.",
        "- Kentät: EmployeeNumber, PeriodEnd, DurationMinutes ja TimeType.",
      ],
      outbound: [
        "- Palkanlaskennan rajapinnalle JSON-taulukko rivejä: employee, period, hours ja wageCode.",
        "- Palkkahallinnolle sähköposti tekstimuodossa.",
      ],
    },
  },
  {
    n: 907,
    name: SUB_907,
    description: "Muodostaa ja lähettää virheilmoitukset sähköpostilla, kun prosessi epäonnistuu.",
    rank: 7,
    updated_at: "2026-11-05T10:15:00Z",
    version: 5,
    isSubprocess: true,
    elements: [
      expr("expr-error-text", "Muodosta virheviesti", "#var.mailBody = FormatError(#var.processName, #var.elementName, #var.errorMessage)"),
      task("task-send-error-mail", "Lähetä virheilmoitus sähköpostilla", { input: { Url: C("#env.MailSettings.Url"), Method: T("post") }, options: { sender: T("#env.MailSettings.SenderAddress"), recipients: T("#env.MailSettings.ErrorRecipients") } }),
    ],
    doc: {
      purpose: [
        "Aliprosessi on globaali virheenkäsittelijä, jonka muut prosessit kutsuvat virhetilanteessa. Se muodostaa virheilmoituksen, johon tulee prosessin nimi, elementti ja virheen teksti, ja lähettää sen sähköpostilla.",
        "Ilmoitus lähetetään MailSettings-ryhmän virheosoitteisiin. Viestiin ei kirjata henkilötietoja, vaan ainoastaan prosessin tunniste ja virhekoodi.",
      ],
      triggers: [["Aliprosessi", "Globaali virheenkäsittelijä", "Kutsujat: INT901.01, INT902.01, INT904.01, INT905.01, INT906.01 ja INT908.01"]],
      steps: [
        ["1: Virhe vastaanotetaan", "Virheenkäsittelijä saa kutsuvan prosessin nimen, elementin nimen ja virheviestin.", "Global error handler"],
        ["2: Viesti muodostetaan", "Viestin runko kootaan suomenkieliseksi tekstiksi ja siihen lisätään aikaleima.", "Expression"],
        ["3: Sähköposti lähetetään", "Viesti lähetetään sähköpostirajapinnan kautta virheosoitteisiin.", "#env.MailSettings.Url, #env.MailSettings.SenderAddress, #env.MailSettings.ErrorRecipients"],
      ],
      lastStep: "Virheilmoitus on lähetetty vastaanottajille. Alkuperäinen virhe säilyy kutsujan lokissa.",
      exceptions: [
        ["Sähköpostirajapinta ei vastaa", "Viesti tallennetaan lokiin ja yritetään uudelleen seuraavassa ajossa.", "Lokimerkintä ERROR-tasolla."],
        ["Vastaanottajalista on tyhjä", "Viesti lähetetään tiimin yleisosoitteeseen.", "Lokimerkintä WARN-tasolla."],
        ["Virheviesti on yli 10 000 merkkiä", "Viesti katkaistaan 10 000 merkkiin.", "Katkaisu merkitään viestin loppuun."],
        ["Virheenkäsittelijän oma virhe", "Virheenkäsittelijää ei kutsuta uudelleen, jotta silmukkaa ei synny.", "Prosessi päättyy ja virhe kirjataan lokiin."],
      ],
      transforms: [
        ["Virheen aikaleima", "Aikaleima muunnetaan Helsingin paikalliseksi ajaksi.", "timestamp", "Kutsuva prosessi"],
        ["Prosessin tunniste", "Prosessin tunniste lyhennetään ensimmäisiin kahdeksaan merkkiin lokiviitettä varten.", "processId", "Kutsuva prosessi"],
        ["Virheen teksti", "HTML-merkit poistetaan, ja viesti muutetaan pelkäksi tekstiksi.", "errorMessage", "Kutsuva prosessi"],
        ["Otsikko", "Sähköpostin otsikko muodostetaan muodossa Frends-virhe: prosessin nimi.", "processName", "Kutsuva prosessi"],
      ],
      inbound: [
        "- Virheenkäsittelijän syöte: processName, elementName, errorMessage ja timestamp.",
        "- Syötteen antaa kutsuva prosessi.",
      ],
      outbound: [
        "- Sähköposti tekstimuodossa.",
        "- Vastaanottajat tulevat MailSettings-ryhmän ErrorRecipients-asetuksesta.",
      ],
    },
  },
  {
    n: 908,
    name: "INT908.01 Tuotetietojen synkronointi ERP:stä verkkokauppaan",
    description: "Päivittää ERP:n tuotetiedot ja hinnat verkkokauppaan joka yö.",
    rank: 8,
    updated_at: "2026-11-30T13:02:00Z",
    version: 2,
    isSubprocess: false,
    elements: [
      { id: "start-daily", type: "Start", name: "Yöajo", selectedTypeId: "ScheduleTrigger", parameters: { startTime: "02:30", cycleType: "Daily", repeatDelay: 1 } },
      task("task-get-materials", "Hae tuotemasterit ERP:stä", { input: { Url: C('#env.ErpApi.Url + "/API_PRODUCT_SRV/A_Product?$top=500"'), Method: T("get") }, options: { apiKey: T("APIKey #env.ErpApi.ApiKey") } }),
      expr("expr-merge-prices", "Yhdistä hinnat ja varastoyksiköt", "#var.products = MergePrices(#var.materials, #var.priceList)"),
      task("task-update-products", "Päivitä tuotteet verkkokauppaan", { input: { Url: C('#env.WebshopApi.Url + "/products.json"'), Method: T("put") }, options: { accessToken: T("#env.WebshopApi.AccessToken") } }),
      handler("error-handler"),
    ],
    doc: {
      purpose: [
        "Prosessi päivittää ERP:n tuotemasterit ja hinnat verkkokauppaan joka yö klo 02.30. Tuotteet haetaan ERP:n tuoterajapinnasta, ja hinnat yhdistetään hinnastosta tuotenumeron perusteella.",
        "Verkkokauppa pitää tuotteen myynnissä vain, kun ERP:ssä on voimassa oleva hinta. Passivoituja tuotteita ei poisteta, vaan ne piilotetaan verkkokaupasta.",
      ],
      triggers: [["Ajastus", "Päivittäin klo 02:30", "Yöajo"]],
      steps: [
        ["1: Tuotemasterit haetaan", "ERP:n tuoterajapinnasta haetaan tuotteet 500 tuotteen sivuissa.", "#env.ErpApi.Url, #env.ErpApi.ApiKey"],
        ["2: Hinnat yhdistetään", "Tuotteet yhdistetään hinnastoon ja varastoyksikköön tuotenumeron perusteella.", "Expression"],
        ["3: Tuotteet päivitetään", "PUT-kutsu verkkokaupan tuoterajapintaan. Passivoidut tuotteet merkitään piilotetuiksi.", "#env.WebshopApi.Url, #env.WebshopApi.AccessToken"],
      ],
      lastStep: "Verkkokaupan tuotetiedot ja hinnat vastaavat ERP:tä ajohetkellä. Virheen sattuessa ajo päättyy, ja virheestä ilmoitetaan.",
      exceptions: [
        ["Tuotteella ei ole voimassa olevaa hintaa", "Tuote piilotetaan verkkokaupasta eikä sitä päivitetä hinnalla.", "Yhteenveto ajon lopussa."],
        ["Verkkokaupan rajapinta hylkää erän (422)", "Erä jaetaan kahtia ja yritetään uudelleen.", "Lokimerkintä WARN-tasolla."],
        ["ERP-tuoterajapinta ei vastaa", "Kutsu yritetään uudelleen kolme kertaa.", "Virhe lähetetään INT907.01:lle."],
        ["Yleinen virheenhallinta", "Globaali virheenkäsittelijä keskeyttää ajon.", "Sähköposti-ilmoitus."],
      ],
      transforms: [
        ["Verkkokaupan tuotteen otsikko", "ERP:n tuotenimi muunnetaan verkkokaupan otsikoksi.", "ProductDescription", "ERP (tuotemaster)"],
        ["Verkkokaupan hinta", "Hinta pyöristetään sentin tarkkuuteen.", "Price", "ERP (hinnasto)"],
        ["Verkkokaupan varastoyksikkö", "Varastoyksikkö muunnetaan kappaleiksi, muut yksiköt hylätään.", "BaseUnit", "ERP (tuotemaster)"],
        ["Verkkokaupan näkyvyys", "Tuote merkitään piilotetuksi, jos hinta puuttuu tai on nolla.", "Price", "ERP (hinnasto)"],
      ],
      inbound: [
        "- ERP:n tuoteluettelo OData-muodossa: Product, ProductDescription ja BaseUnit.",
        "- Erillinen hinnasto: Product ja Price.",
      ],
      outbound: [
        "- Verkkokaupan tuoterajapinnalle JSON-taulukko.",
        "- Kentät: sku, title, price, available ja published.",
      ],
    },
  },
];

function table(head, rows) {
  return [
    `| ${head.join(" | ")} |`,
    `| ${head.map(() => ":---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ];
}

/** Every #env.Group.Name reference in the element parameters, sorted by group then name (as extractEnvVariables). */
function envRefs(elements) {
  const found = new Set();
  const walk = (value) => {
    if (typeof value === "string") {
      for (const match of value.match(/#env\.\w+\.\w+/g) ?? []) found.add(match);
    } else if (value !== null && typeof value === "object") {
      Object.values(value).forEach(walk);
    }
  };
  elements.forEach((element) => walk(element.parameters));
  return [...found]
    .map((ref) => {
      const [, group, name] = ref.split(".");
      return { ref, group, name };
    })
    .sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
}

function renderDoc(p) {
  const d = p.doc;
  const lines = (value) => (Array.isArray(value) ? value : [value]);
  const blocks = [
    ["# 1. Toiminnallisuuteen liittyvä dokumentaatio"],
    ...d.purpose.map((text) => [text]),
    ["# 2. Teknisen käyttötapauksen toiminnallisuus"],
    ["## 2.1. Ympäristöt"],
    table(["**Ympäristö**", "**Muuta**"], [["Test", "Testikäyttö"], ["Production", "Tuotantokäyttö"]]),
    ["## 2.2. Liittymän käynnistyminen"],
    table(["**Tyyppi**", "**Asetukset**", "**Muuta**"], d.triggers),
    ...(d.params ? [["### 2.2.1 Parametrit"], table(["**Nimi**", "**Arvo**", "**Selite**"], d.params)] : []),
    ["## 2.3. Kuvaus toiminnasta"],
    ["### 2.3.1. Selitteet"],
    table(["**Vaihe**", "**Tarkennus**", "**Muuta**"], [...d.steps, ["**Lopputulos:**", d.lastStep, ""]]),
    ["### 2.3.2. Poikkeukset"],
    table(["**Poikkeus**", "**Toiminta**", "**Raportointi**"], d.exceptions),
    ["### 2.3.3. Muunnokset"],
    table(["**Kohde**", "**Muunnos**", "**Lähdekenttä**", "**Lähde**"], d.transforms),
    ["### 2.3.4. Sanomat"],
    ["**Sisään tuleva:**", ...lines(d.inbound)],
    ["**Ulos menevä:**", ...lines(d.outbound)],
    ["## 2.4. Ympäristömuuttujat"],
    [
      "| **Ryhmä** | **Muuttuja** | **TEST** | **PROD** |",
      "| :----------- |:----------- | :--- | :--- |",
      ...envRefs(p.elements).map((r) => `| ${r.group} | ${r.ref} |  |  |`),
    ],
  ];
  return blocks.map((block) => block.join("\n")).join("\n\n") + "\n";
}

const rows = processes.map((p) => {
  const bpmn = JSON.stringify({
    name: p.name,
    description: p.description,
    uniqueIdentifier: GUID[p.n],
    isSubprocess: p.isSubprocess,
    version: p.version,
    bpmn: "<bpmn:definitions></bpmn:definitions>",
    elementParameters: p.elements,
  });
  return {
    name: p.name,
    description: p.description,
    bpmn,
    document: renderDoc(p),
    rank: p.rank,
    updated_at: p.updated_at,
  };
});

writeFileSync(OUT, JSON.stringify(rows, null, 2) + "\n");
for (const r of rows) {
  console.log(String(r.document.replace(/\n+$/, "").split("\n").length).padStart(3), "lines", r.name);
}
