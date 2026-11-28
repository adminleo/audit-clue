import { Link } from "react-router";
import { DatasetMeta } from "./Layout.tsx";

export function Landing() {
  return (
    <div className="landing">
      <h1>Audit Clue</h1>
      <p className="lede">
        Who cooked the books? Rank suspects from the free data, prove it with as few document requests as possible.
      </p>
      <DatasetMeta />
      <div className="choices">
        <Link to="/app" className="choice primary">
          <strong>Open workbench</strong>
          <span>Leads, case files, document requests and accusations.</span>
        </Link>
        <Link to="/admin" className="choice">
          <strong>Admin dashboard</strong>
          <span>Explore the ledger, people, accounts and company records.</span>
        </Link>
      </div>
    </div>
  );
}
