import { n, of } from "./format.ts";

const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });

export function ProofScorecard({
  proven,
  total,
  missed,
  incorrect,
  precision,
  recall,
}: {
  proven: number;
  total: number;
  missed: number;
  incorrect: number;
  precision: number | null;
  recall: number | null;
}) {
  const figures = [
    ["Culprits proven", of(proven, total)],
    ["Missed", n(missed)],
    ["Incorrect attributions", n(incorrect)],
    ["Precision", precision === null ? "—" : percent.format(precision)],
    ["Recall", recall === null ? "—" : percent.format(recall)],
  ];
  return (
    <dl className="my-6 grid grid-cols-2 gap-4 border-y border-line py-4 sm:grid-cols-3 lg:grid-cols-5">
      {figures.map(([label, value]) => (
        <div key={label}>
          <dt className="text-sm text-muted">{label}</dt>
          <dd className="num mt-1 text-xl font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
