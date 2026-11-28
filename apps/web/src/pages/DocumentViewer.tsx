import { Link, useParams } from "react-router";
import { z } from "zod";
import { Document, EvidenceItem } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { Async } from "../Layout.tsx";
import { PdfViewer } from "../pdf/PdfViewer.tsx";

const DocumentResponse = z.object({ document: Document, evidence: z.array(EvidenceItem) });

function EvidenceList({ evidence }: { evidence: EvidenceItem[] }) {
  if (!evidence.length) return <p className="muted">No evidence extracted from this record yet.</p>;
  return (
    <table>
      <thead>
        <tr>
          <th>Field</th>
          <th>Value</th>
          <th>Compared to</th>
          <th>Quote</th>
        </tr>
      </thead>
      <tbody>
        {evidence.map((e) => (
          <tr key={e.evidence_id} className={e.stance}>
            <td>{e.field}</td>
            <td>{e.extracted_value}</td>
            <td>{e.compared_to && `${e.compared_to.value} (${e.compared_to.source})`}</td>
            <td>“{e.quote}”</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function DocumentViewer() {
  const { documentId } = useParams();
  const state = useApi(`/api/documents/${documentId}`, DocumentResponse);
  return (
    <Async state={state}>
      {({ document, evidence }) => (
        <div className="grid gap-5 lg:grid-cols-2">
          {document.content_type === "application/pdf" ? (
            <PdfViewer
              url={`/api/documents/${encodeURIComponent(document.document_id)}/raw`}
              name={document.filename}
              highlights={evidence.map((item) => item.quote)}
              className="h-[70vh]"
            />
          ) : (
            <iframe
              sandbox=""
              className="h-[70vh] w-full rounded-lg border border-line"
              title={document.filename}
              src={`/api/documents/${encodeURIComponent(document.document_id)}/raw`}
            />
          )}
          <div>
            <h1>{document.filename}</h1>
            <p>
              Entries:{" "}
              {document.tx_ids.map((t) => (
                <Link key={t} to={`/app/entry/${t}`}>
                  {t}{" "}
                </Link>
              ))}
            </p>
            <EvidenceList evidence={evidence} />
          </div>
        </div>
      )}
    </Async>
  );
}
