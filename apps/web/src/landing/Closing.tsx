import { Link } from "react-router";
import { Mark } from "../components/Brand.tsx";
import { Arrow, Heading, PILL, WRAP } from "./ui.tsx";

const COLUMNS: { title: string; items: ([string, string] | string)[] }[] = [
  {
    title: "Product",
    items: [
      ["Open the workbench", "/login"],
      ["Request access", "/signup"],
      ["Explore the data", "/app/intake"],
      ["Red flags", "#red-flags"],
    ],
  },
  {
    title: "The challenge",
    items: [["Audit Clue docs", "https://audit-clue.exe.xyz/docs"], "Cortea track", "Big Berlin Hack 2026"],
  },
  { title: "Built on", items: ["ClickHouse", "Gemini", "Vonage", "Aikido"] },
  {
    title: "Legal",
    items: [
      ["Terms and privacy", "/legal"],
      ["Source code", "https://github.com/adminleo/audit-clue"],
    ],
  },
];

function FooterLink({ label, to }: { label: string; to: string }) {
  const cls = "text-paper/75 hover:text-paper";
  if (to.startsWith("http"))
    return (
      <a href={to} className={cls} target="_blank" rel="noreferrer">
        {label}
      </a>
    );
  if (to.startsWith("#"))
    return (
      <a href={to} className={cls}>
        {label}
      </a>
    );
  return (
    <Link to={to} className={cls}>
      {label}
    </Link>
  );
}

export function Closing() {
  return (
    <footer className="on-coal bg-coal text-paper">
      <div className={`${WRAP} grid items-center gap-12 pb-20 pt-20 sm:pb-24 sm:pt-28 lg:grid-cols-[1.2fr_1fr]`}>
        <Heading className="text-[52px] leading-[1.02] sm:text-[72px]">
          Stop sampling.
          <br />
          <span className="text-paper/55">Start proving.</span>
        </Heading>
        <div>
          <p className="max-w-[28rem] text-[17px] leading-relaxed text-paper/75">
            Open the workbench on the Practice data, or ask for an account and an admin lets you in.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/login" className={`${PILL} bg-paper text-coal hover:bg-white`}>
              Open the workbench <Arrow />
            </Link>
            <Link to="/signup" className={`${PILL} border border-paper/30 text-paper hover:border-paper`}>
              Request access
            </Link>
          </div>
        </div>
      </div>

      <div className={`${WRAP} grid gap-12 border-t border-paper/10 py-16 md:grid-cols-[1.4fr_repeat(4,1fr)]`}>
        <div>
          <p className="flex items-center gap-2.5">
            <Mark inverse className="h-7 w-7" />
            <span className="font-serif text-[22px] font-medium tracking-[-0.02em]">Audit Clue</span>
          </p>
          <p className="mt-4 max-w-[17rem] text-[14px] leading-relaxed text-paper/65">
            Finds who cooked the books, and proves it on the page.
          </p>
        </div>
        {COLUMNS.map((c) => (
          <div key={c.title}>
            <p className="text-[14px] font-medium">{c.title}</p>
            <ul className="mt-4 space-y-3 text-[14px]">
              {c.items.map((item) =>
                typeof item === "string" ? (
                  <li key={item} className="text-paper/65">
                    {item}
                  </li>
                ) : (
                  <li key={item[0]}>
                    <FooterLink label={item[0]} to={item[1]} />
                  </li>
                ),
              )}
            </ul>
          </div>
        ))}
      </div>
      <div className={`${WRAP} border-t border-paper/10 py-7 text-[13px] text-paper/60`}>
        © 2026 Audit Clue · Big Berlin Hack 2026 · Every company and person in the challenge data is fictional.
      </div>
    </footer>
  );
}
