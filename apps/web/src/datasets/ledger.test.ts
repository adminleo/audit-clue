/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { Check, LedgerResult } from "./protocol.ts";
import { isLedgerHeader, ledgerColumns, missingLedgerColumns, readLedger } from "./ledger.ts";
import { rejection } from "./test-util.ts";

const enc = new TextEncoder();

/** The text as a byte stream cut into small chunks, as a file read from disk would arrive. */
function byteStream(input: string | Uint8Array, chunk = 4096): ReadableStream<Uint8Array> {
  const bytes = typeof input === "string" ? enc.encode(input) : input;
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(at, at + chunk));
      at += chunk;
    },
  });
}

async function gzipStream(text: string): Promise<ReadableStream<Uint8Array>> {
  const packed = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
  return byteStream(new Uint8Array(packed), 4096);
}

const gunzipText = (blob: Blob) => new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).text();

const read = (text: string, opts: { gzip?: boolean } = {}) =>
  opts.gzip
    ? gzipStream(text).then((s) => readLedger(s, { gzip: true }))
    : readLedger(byteStream(text), { gzip: false });

const check = (r: LedgerResult, pattern: RegExp): Check => {
  const found = r.checks.find((c) => pattern.test(c.text));
  if (!found) throw new Error(`no check matching ${pattern}: ${JSON.stringify(r.checks)}`);
  return found;
};

const HEADER = "Entry number,Line,Posting date,Account,Debit,Credit,Preparer,Approver,Company,Memo";

const SMALL = [
  HEADER,
  'E1,1,01/31/2025,Cash,"1,234.56",,Ann,Bob,"Acme, Inc.",Sale',
  'E1,2,01/31/2025,Revenue,,1234.56,Ann,Bob,"Acme, Inc.","Sale ""big"""',
  'E2,1,02/01/2025,Cash,100,,Cy,Bob,"Acme, Inc.",',
  'E2,2,02/01/2025,Revenue,,90.00,Cy,Bob,"Acme, Inc.",',
  "E3,1,02/02/2025,Cash,0.1,,Cy,,Acme,",
  "E3,2,02/02/2025,Cash,0.2,,Cy,,Acme,",
  'E3,3,02/02/2025,Revenue,,0.3,Cy,,Acme,"two\nlines"',
  'E4,1,02/03/2025,Cash,(12.00),,Ann,Bob,"Acme, Inc.",',
  'E4,2,02/03/2025,Revenue,,-12.00,Ann,Bob,"Acme, Inc.",',
  "",
].join("\n");

describe("ledgerColumns", () => {
  test("finds the Practice-style header", () => {
    const header =
      "Entry number,Line,Line ID,Parent line ID,Posting date,Source,Document number,Memo,Account,Debit,Credit,Preparer,Approver,Status,Company,Company code,Preparer ID,Approver ID".split(
        ",",
      );
    expect(ledgerColumns(header)).toEqual({
      entry: 0,
      line: 1,
      date: 4,
      memo: 7,
      account: 8,
      debit: 9,
      credit: 10,
      preparer: 11,
      approver: 12,
      company: 14,
    });
    expect(isLedgerHeader(header)).toBe(true);
  });

  test("matches synonyms ignoring case, spaces and punctuation", () => {
    expect(
      ledgerColumns(["JE Number", "Date", "GL Account", "DR", "CR", "Prepared By", "Approved by", "Entity"]),
    ).toEqual({
      entry: 0,
      date: 1,
      account: 2,
      debit: 3,
      credit: 4,
      preparer: 5,
      approver: 6,
      company: 7,
    });
    expect(ledgerColumns(["journal_number", "TRANSACTION DATE", "account-number", "Debit", "Credit"])).toMatchObject({
      entry: 0,
      date: 1,
      account: 2,
    });
  });

  test("prefers an exact entry number over a document number, and never uses a column twice", () => {
    const cols = ledgerColumns(["Document number", "Entry number", "Posting date", "Account", "Debit", "Credit"]);
    expect(cols?.entry).toBe(1);
    // With only a document number, that is the entry column.
    expect(ledgerColumns(["Document number", "Date", "Account", "Debit", "Credit"])?.entry).toBe(0);
    // "Date" cannot be both the posting date and something else.
    const used = Object.values(ledgerColumns(["Entry", "Date", "Account", "Debit", "Credit", "Memo"])!);
    expect(new Set(used).size).toBe(used.length);
  });

  test("is null, and names what is missing, when a required column is absent", () => {
    expect(ledgerColumns(["Record", "Staff directory"])).toBeNull();
    expect(isLedgerHeader(["Entry", "Date", "Account", "Debit"])).toBe(false);
    expect(missingLedgerColumns(["Entry", "Date", "Account", "Debit"])).toEqual(["credit"]);
    expect(missingLedgerColumns(["Name", "Title"])).toEqual([
      "entry number",
      "posting date",
      "account",
      "debit",
      "credit",
    ]);
  });
});

describe("readLedger", () => {
  test("counts, exact totals and checks for a small ledger (plain and gzip give the same answer)", async () => {
    const plain = await read(SMALL);
    const packed = await read(SMALL, { gzip: true });
    for (const r of [plain, packed]) {
      expect(r.stats).toEqual({
        rows: 9,
        entries: 4,
        dateFrom: "2025-01-31",
        dateTo: "2025-02-03",
        // debits: 1234.56 + 100 + 0.1 + 0.2 + (-12); credits: 1234.56 + 90 + 0.3 + (-12). Only E2 is out, by 10.00.
        debit: "1322.86",
        credit: "1312.86",
        unbalancedEntries: 1,
        accounts: 2,
        preparers: 2,
        approvers: 1,
        company: "Acme, Inc.",
      });
    }
    expect(packed.stats).toEqual(plain.stats);
    expect(packed.checks).toEqual(plain.checks);
  });

  test("reports unequal totals as an error and unbalanced entries as a warning, in plain words", async () => {
    const r = await read(SMALL);
    const totals = check(r, /Debits and credits do not match/);
    expect(totals.level).toBe("error");
    expect(totals.text).toContain("1,322.86");
    expect(totals.text).toContain("1,312.86");
    expect(totals.text).toContain("difference of 10.00");
    const entries = check(r, /entries? does|entries do not balance/);
    expect(entries).toEqual({ level: "warn", text: "1 of 4 entries does not balance: the debits and credits differ." });
    expect(check(r, /Read 9 lines in 4 entries/).level).toBe("ok");
    expect(
      check(r, /^Read \d+ columns, including the entry number, posting date, account, debit and credit\.$/).level,
    ).toBe("ok");
    expect(check(r, /Dates run from 2025-01-31 to 2025-02-03/).level).toBe("ok");
    expect(check(r, /Every date and amount could be read/).level).toBe("ok");
    for (const c of r.checks) expect(c.text).not.toMatch(/\btests?\b|exception|\bunits?\b/i);
  });

  test("writes the normalised CSV: snake_case header, ISO dates, plain amounts, quoted where needed", async () => {
    const r = await read(SMALL);
    expect(r.sourceColumns).toEqual(HEADER.split(","));
    expect(r.columns).toEqual([
      "entry_number",
      "line",
      "posting_date",
      "account",
      "debit",
      "credit",
      "preparer",
      "approver",
      "company",
      "memo",
    ]);
    expect(await gunzipText(r.csv)).toBe(
      [
        "entry_number,line,posting_date,account,debit,credit,preparer,approver,company,memo",
        'E1,1,2025-01-31,Cash,1234.56,,Ann,Bob,"Acme, Inc.",Sale',
        'E1,2,2025-01-31,Revenue,,1234.56,Ann,Bob,"Acme, Inc.","Sale ""big"""',
        'E2,1,2025-02-01,Cash,100,,Cy,Bob,"Acme, Inc.",',
        'E2,2,2025-02-01,Revenue,,90.00,Cy,Bob,"Acme, Inc.",',
        "E3,1,2025-02-02,Cash,0.1,,Cy,,Acme,",
        "E3,2,2025-02-02,Cash,0.2,,Cy,,Acme,",
        'E3,3,2025-02-02,Revenue,,0.3,Cy,,Acme,"two\nlines"',
        'E4,1,2025-02-03,Cash,-12.00,,Ann,Bob,"Acme, Inc.",',
        'E4,2,2025-02-03,Revenue,,-12.00,Ann,Bob,"Acme, Inc.",',
        "",
      ].join("\n"),
    );
  });

  test("a balanced ledger says so", async () => {
    const r = await read(
      ["Journal,Date,Account,Debit,Credit", "J1,2025-03-01,Cash,10.50,", "J1,2025-03-01,Sales,,10.50"].join("\n"),
    );
    expect(check(r, /Debits equal credits/)).toEqual({ level: "ok", text: "Debits equal credits: both total 10.50." });
    expect(check(r, /Every entry balances/).level).toBe("ok");
    // A column found under another name is said so.
    expect(check(r, /columns, including/).text).toBe(
      'Read 5 columns, including the entry number, posting date, account, debit and credit ("Journal" read as the entry number, "Date" read as the posting date).',
    );
    expect(r.stats).toMatchObject({ rows: 2, entries: 1, unbalancedEntries: 0, debit: "10.50", credit: "10.50" });
    // Optional columns that are missing are said so, and counted as none.
    expect(check(r, /No preparer column/).level).toBe("warn");
    expect(check(r, /No approver column/).level).toBe("warn");
    expect(check(r, /No company column/).level).toBe("warn");
    expect(r.stats).toMatchObject({ preparers: 0, approvers: 0, company: null });
  });

  test("sums stay exact where floating point would drift", async () => {
    const lines = ["Entry number,Posting date,Account,Debit,Credit"];
    for (let i = 0; i < 1000; i++) lines.push("X,2025-01-01,Cash,0.1,");
    lines.push("X,2025-01-01,Sales,,100.00");
    lines.push("Y,2025-01-02,Cash,99999999999999999.99,");
    lines.push("Y,2025-01-02,Sales,,99999999999999999.99");
    const r = await read(lines.join("\n"));
    expect(r.stats.debit).toBe("100000000000000099.99");
    expect(r.stats.debit).toBe(r.stats.credit);
    expect(r.stats.unbalancedEntries).toBe(0);
    expect(check(r, /Debits equal credits/).level).toBe("ok");
    let naive = 0;
    for (let i = 0; i < 1000; i++) naive += 0.1;
    expect(naive).not.toBe(100); // the point: summing floats drifts
  });

  test("tiny differences are found", async () => {
    const r = await read(
      ["Entry number,Posting date,Account,Debit,Credit", "A,2025-01-01,Cash,0.10,", "A,2025-01-01,Sales,,0.09"].join(
        "\n",
      ),
    );
    expect(r.stats.unbalancedEntries).toBe(1);
    expect(check(r, /Debits and credits do not match/).text).toContain("difference of 0.01");
  });

  describe("dates", () => {
    const rows = (...dates: string[]) =>
      ["Entry number,Posting date,Account,Debit,Credit", ...dates.map((d, i) => `E${i},${d},Cash,1.00,`)].join("\n");

    test("a day above 12 in the first place settles day-first, including lines read before it", async () => {
      const r = await read(rows("01/02/2025", "03/04/2025", "25/12/2025", "02/03/2025"));
      expect(await gunzipText(r.csv)).toBe(
        [
          "entry_number,posting_date,account,debit,credit",
          "E0,2025-02-01,Cash,1.00,",
          "E1,2025-04-03,Cash,1.00,",
          "E2,2025-12-25,Cash,1.00,",
          "E3,2025-03-02,Cash,1.00,",
          "",
        ].join("\n"),
      );
      expect(r.stats.dateFrom).toBe("2025-02-01");
      expect(r.stats.dateTo).toBe("2025-12-25");
      expect(check(r, /Dates run from/).level).toBe("ok");
      expect(check(r, /Dates run from/).text).toContain("day/month/year");
    });

    test("a day above 12 in the second place settles month-first", async () => {
      const r = await read(rows("01/02/2025", "12/31/2025"));
      expect(await gunzipText(r.csv)).toContain("E0,2025-01-02,");
      expect(r.stats).toMatchObject({ dateFrom: "2025-01-02", dateTo: "2025-12-31" });
      expect(check(r, /Dates run from/).text).toContain("month/day/year");
      expect(check(r, /Dates run from/).level).toBe("ok");
    });

    test("when no date gives the order away it assumes month-first and says so", async () => {
      const r = await read(rows("05/06/2025", "07/08/2025", "01/02/2025"));
      expect(await gunzipText(r.csv)).toBe(
        [
          "entry_number,posting_date,account,debit,credit",
          "E0,2025-05-06,Cash,1.00,",
          "E1,2025-07-08,Cash,1.00,",
          "E2,2025-01-02,Cash,1.00,",
          "",
        ].join("\n"),
      );
      const dates = check(r, /Dates run from/);
      expect(dates.level).toBe("warn");
      expect(dates.text).toContain("2025-01-02 to 2025-07-08");
      expect(dates.text).toMatch(/could not be confirmed/);
      expect(dates.text).toContain("month/day/year");
    });

    test("held-back lines keep their place and their quoting when the order turns out day-first", async () => {
      const text = [
        "Memo,Posting date,Entry number,Account,Debit,Credit",
        '"a, b",03/04/2025,E1,Cash,1.00,',
        "plain,04/05/2025,E2,Cash,2.00,",
        '"x ""y""",30/06/2025,E3,Cash,3.00,',
        "last,05/06/2025,E4,Cash,4.00,",
      ].join("\n");
      expect(await gunzipText((await read(text)).csv)).toBe(
        [
          "memo,posting_date,entry_number,account,debit,credit",
          '"a, b",2025-04-03,E1,Cash,1.00,',
          "plain,2025-05-04,E2,Cash,2.00,",
          '"x ""y""",2025-06-30,E3,Cash,3.00,',
          "last,2025-06-05,E4,Cash,4.00,",
          "",
        ].join("\n"),
      );
    });

    test("a date in the first column is held and fixed in place too", async () => {
      const text = [
        "Posting date,Entry number,Account,Debit,Credit",
        "01/02/2025,E1,Cash,1.00,",
        "31/03/2025,E2,Cash,1.00,",
      ].join("\n");
      expect(await gunzipText((await read(text)).csv)).toBe(
        [
          "posting_date,entry_number,account,debit,credit",
          "2025-02-01,E1,Cash,1.00,",
          "2025-03-31,E2,Cash,1.00,",
          "",
        ].join("\n"),
      );
    });

    test("ISO, dotted and slash dates each say their own order", async () => {
      const r = await read(rows("2025-01-31", "31.01.2025", "2025/02/01 10:30:00", "2025-01-31T00:00:00"));
      expect(r.stats).toMatchObject({ dateFrom: "2025-01-31", dateTo: "2025-02-01" });
      expect(check(r, /Dates run from/)).toEqual({
        level: "ok",
        text: "Dates run from 2025-01-31 to 2025-02-01, written year-month-day and day.month.year.",
      });
    });

    test("dates that cannot be read are kept as written, counted, and warned about", async () => {
      const r = await read(
        rows("2025-01-31", "not a date", "31/02/2025", "13/13/2025", "", "2025-02-30", "02/29/2025"),
      );
      expect(r.stats.rows).toBe(7);
      expect(r.stats).toMatchObject({ dateFrom: "2025-01-31", dateTo: "2025-01-31" });
      const warn = check(r, /could not be read/);
      expect(warn.level).toBe("warn");
      expect(warn.text).toContain("6 lines have");
      expect(warn.text).toContain("6 dates, 0 amounts");
      const out = (await gunzipText(r.csv)).split("\n");
      expect(out[2]).toBe("E1,not a date,Cash,1.00,");
      expect(out[5]).toBe("E4,,Cash,1.00,");
    });

    test("a ledger with no readable date at all is an error check", async () => {
      const r = await read(rows("soon", "later"));
      expect(r.stats.dateFrom).toBeNull();
      expect(check(r, /No date in the ledger could be read/).level).toBe("error");
    });

    test("leap days are real dates only in leap years", async () => {
      const r = await read(rows("2024-02-29", "2023-02-29"));
      expect(r.stats).toMatchObject({ dateFrom: "2024-02-29", dateTo: "2024-02-29" });
    });
  });

  test("unreadable amounts are kept as written and counted", async () => {
    const r = await read(
      [
        "Entry number,Posting date,Account,Debit,Credit",
        "A,2025-01-01,Cash,12abc,",
        "A,2025-01-01,Cash,1.2345678,",
        'A,2025-01-01,Cash,"1,5",',
        "A,2025-01-01,Cash,1.50,",
        'A,2025-01-01,Cash,,"1,234.50"',
        "A,2025-01-01,Cash,,12.50-",
        "A,2025-01-01,Cash, 7 ,",
      ].join("\n"),
    );
    const warn = check(r, /could not be read/);
    expect(warn.text).toContain("3 lines have");
    expect(warn.text).toContain("0 dates, 3 amounts");
    expect(r.stats.debit).toBe("8.50");
    expect(r.stats.credit).toBe("1222.00");
    const out = (await gunzipText(r.csv)).split("\n");
    expect(out[1]).toBe("A,2025-01-01,Cash,12abc,");
    expect(out[3]).toBe('A,2025-01-01,Cash,"1,5",');
    expect(out[5]).toBe("A,2025-01-01,Cash,,1234.50");
    expect(out[6]).toBe("A,2025-01-01,Cash,,-12.50");
    expect(out[7]).toBe("A,2025-01-01,Cash,7,");
  });

  test("duplicate and symbol-only column names still get unique snake_case names", async () => {
    const r = await read(
      ["Entry number,Posting date,Account,Debit,Credit,Ref #,Ref #,#", "E,2025-01-01,A,1,,x,y,z"].join("\n"),
    );
    expect(r.columns).toEqual([
      "entry_number",
      "posting_date",
      "account",
      "debit",
      "credit",
      "ref",
      "ref_2",
      "column_8",
    ]);
    expect(r.sourceColumns).toHaveLength(8);
  });

  test("short and long lines are made as wide as the header, and the file is warned about", async () => {
    const r = await read(
      [
        "Entry number,Posting date,Account,Debit,Credit",
        "A,2025-01-01,Cash,1.00",
        "A,2025-01-01,Cash,,1.00,extra,more",
        ",2025-01-01,Cash,,",
        ",,,,",
        "",
        "  ",
      ].join("\n"),
    );
    expect(r.stats.rows).toBe(3); // blank rows are not lines
    expect((await gunzipText(r.csv)).split("\n").slice(1, 4)).toEqual([
      "A,2025-01-01,Cash,1.00,",
      "A,2025-01-01,Cash,,1.00",
      ",2025-01-01,Cash,,",
    ]);
    expect(check(r, /as many fields/).text).toContain("2 lines do not");
    expect(check(r, /no entry number/).text).toContain("1 line has");
    expect(r.stats.entries).toBe(1);
  });

  test("the most common company wins", async () => {
    const r = await read(
      [
        "Entry number,Posting date,Account,Debit,Credit,Company",
        "A,2025-01-01,Cash,1,,Small Co",
        "B,2025-01-01,Cash,1,,Big Co",
        "C,2025-01-01,Cash,1,,Big Co",
        "D,2025-01-01,Cash,1,,",
      ].join("\n"),
    );
    expect(r.stats.company).toBe("Big Co");
  });

  test("a header that is not a ledger fails in plain English, naming what is missing", async () => {
    const notLedger = await rejection(read("Name,Title,Department\nAnn,Operator,Production\n"));
    expect(notLedger.message).toMatch(
      /does not look like a ledger.*no entry number, posting date, account, debit and credit column/,
    );
    expect((await rejection(read("Entry,Date,Account,Debit\nE1,2025-01-01,Cash,1\n"))).message).toMatch(
      /no credit column/,
    );
    const records = await rejection(read("Record,Staff directory\nSource,Anron\n\nPerson ID,Name\n", { gzip: true }));
    expect(records.message).toMatch(/Its columns are/);
  });

  test("an empty file, a header-only file and damaged gzip fail clearly", async () => {
    expect((await rejection(read(""))).message).toMatch(/empty/);
    expect((await rejection(read("\n\n"))).message).toMatch(/empty/);
    expect((await rejection(read(`${HEADER}\n`))).message).toMatch(/no lines/);
    const notGzip = await rejection(readLedger(byteStream("this is not gzip data at all"), { gzip: true }));
    expect(notGzip.message).toMatch(/gzip data is damaged/);
  });

  test("handles a leading byte-order mark and CRLF line ends", async () => {
    const r = await read(
      "\uFEFFEntry number,Posting date,Account,Debit,Credit\r\nE1,2025-01-01,Cash,5,\r\nE1,2025-01-01,Sales,,5\r\n",
    );
    expect(r.sourceColumns[0]).toBe("Entry number");
    expect(r.stats).toMatchObject({ rows: 2, entries: 1, unbalancedEntries: 0 });
    expect(await gunzipText(r.csv)).toBe(
      "entry_number,posting_date,account,debit,credit\nE1,2025-01-01,Cash,5,\nE1,2025-01-01,Sales,,5\n",
    );
  });

  test("entries that are not next to each other are still balanced together", async () => {
    const r = await read(
      [
        "Entry number,Posting date,Account,Debit,Credit",
        "A,2025-01-01,Cash,5,",
        "B,2025-01-01,Cash,7,",
        "A,2025-01-01,Sales,,5",
        "B,2025-01-01,Sales,,6",
      ].join("\n"),
    );
    expect(r.stats).toMatchObject({ entries: 2, unbalancedEntries: 1 });
  });

  describe("progress and cancelling", () => {
    const many = (n: number) =>
      [
        "Entry number,Posting date,Account,Debit,Credit",
        ...Array.from({ length: n }, (_, i) => `E${i},2025-01-01,Cash,1.00,`),
      ].join("\n");

    test("reports progress at most every 5,000 rows", async () => {
      const seen: number[] = [];
      const r = await readLedger(byteStream(many(23_000), 8192), { gzip: false, onProgress: (n) => seen.push(n) });
      expect(r.stats.rows).toBe(23_000);
      expect(seen.length).toBeGreaterThanOrEqual(3);
      expect(seen.length).toBeLessThanOrEqual(4);
      for (let i = 0; i < seen.length; i++) {
        expect(seen[i]! - (seen[i - 1] ?? 0)).toBeGreaterThanOrEqual(5000);
      }
      expect(seen[seen.length - 1]!).toBeLessThanOrEqual(23_000);
    });

    test("stops with an AbortError when the signal fires", async () => {
      const controller = new AbortController();
      const promise = readLedger(byteStream(many(30_000), 8192), {
        gzip: false,
        signal: controller.signal,
        onProgress: () => controller.abort(),
      });
      expect((await rejection(promise)).name).toBe("AbortError");
    });

    test("an already-aborted signal stops before reading", async () => {
      const controller = new AbortController();
      controller.abort();
      const stopped = await rejection(readLedger(byteStream(many(10)), { gzip: false, signal: controller.signal }));
      expect(stopped.name).toBe("AbortError");
    });
  });
});
