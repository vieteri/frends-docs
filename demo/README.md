# Demo dataset

`documents.json` is a fictional archive for **Tuuli Retail Oy**, a Finnish retailer that does not exist. It holds eight integration processes (INT901.01 to INT908.01) across a webshop (Shopify), an ERP (SAP S/4HANA), a WMS over SFTP, a CRM (Salesforce), payroll and mail alerts. Hosts are `*.example.com`, and no real company, person or customer appears.

Each row has a Finnish markdown `document` in the generator's section layout, and a synthetic Frends `bpmn` export that the dependency graph reads. Five env groups (`ErpApi`, `WebshopApi`, `WmsSftp`, `CrmApi`, `MailSettings`) link the processes, and two processes are subprocesses that others call.

To load it into a local Convex deployment:

```
bun run demo:seed
```

That runs `bun scripts/import-supabase.ts --documents demo/documents.json` against the deployment in `.env.local`.

- Indexing calls Claude, about $0.02 for the eight documents. Run `ANTHROPIC_API_KEY=sk-ant-... bun run demo:setup` first; it also sets the auth keys and the `demo@example.com` allowlist (see the main README).
- The import appends. A second run adds the eight documents again.

To change the data, edit `demo/build-demo.mjs` and run `node demo/build-demo.mjs`; `scripts/demoData.test.ts` checks the result.
