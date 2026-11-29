# Reviewing an expense claim

Start the API and web app with `bun run dev` from the repository root, then sign in to the workbench.
Open the workbench menu, choose **Evidence reviews**, and select a claim to compare the employee's form with the merchant receipt.
Each amount links to the original document. The entry number and the names link to the ledger and person case files.
In an expense review or a draft opened from **Report**, select the cited entries and documents, edit the reasoning, and choose **Validate draft**. Use **Copy JSON** to copy the locally validated payload for human review.
From **Requests**, open a suggested request or choose **Plan a request by ledger entry**. Review the entry numbers and the explanation under **Why is this document requested?** before approving. Cancel returns to the investigation without requesting records. Open **Investigation leads** from the menu to see detector results.

## Admin Evaluation

Run `bun run dev`, sign in as an admin, and open `/admin` directly.
**Refresh** reads the latest evaluation and can retry a failed load.
**Re-scan & update** reruns the local investigation and all six published synthetic companies. The synthetic results table links to each company's findings and shows when its evaluation finished.
On **Analyst**, select **Practice** to see detection coverage, precision and recall against the checker-confirmed people. Admin shows the same figures. Select a seeded company to inspect its latest score and supporting evidence.
Run `bun test apps/web/src/admin/Evaluation.test.tsx` to check that the Admin route renders on a direct visit.
