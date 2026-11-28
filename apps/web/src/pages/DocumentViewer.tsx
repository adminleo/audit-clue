import { Link, useParams } from "react-router";
import { z } from "zod";
import { Document, EvidenceItem } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { Async } from "../Layout.tsx";

const DocumentResponse = z.object({ document: Document, evidence: z.array(EvidenceItem) });
const ZipResponse = z.object({ zip_path: z.string(), evidence: z.array(EvidenceItem) });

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
        <div className="split">
          <iframe className="viewer" title={document.filename} src={`/api/documents/${document.document_id}/raw`} />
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

export function ZipViewer() {
  const zipPath = useParams()["*"] ?? "";
  const state = useApi(`/api/zip/${zipPath}`, ZipResponse);
  return (
    <Async state={state}>
      {({ evidence }) => (
        <div className="split">
          <iframe className="viewer" title={zipPath} src={`/api/zip/${zipPath}?raw=1`} />
          <div>
            <h1>{zipPath}</h1>
            <EvidenceList evidence={evidence} />
          </div>
        </div>
      )}
    </Async>
  );
}
