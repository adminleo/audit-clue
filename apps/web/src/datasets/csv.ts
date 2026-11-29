/**
 * Streaming CSV (RFC 4180 style): quoted fields, `""` escapes, commas and line breaks inside quotes, CRLF / LF / lone CR,
 * a leading byte-order mark. Feed it text in any chunking (a quote or a CR may sit on a chunk boundary) and it returns the
 * rows completed so far. Fields are cut out of the chunk with `slice`, not built character by character. No DOM APIs.
 */

const FIELD_START = 0; // at the first character of a field
const UNQUOTED = 1; // inside a field that did not start with a quote
const QUOTED = 2; // inside a quoted field
const QUOTE_IN_QUOTED = 3; // saw a quote inside a quoted field, as the last character of a chunk: escape or close?
const AFTER_QUOTE = 4; // closed a quoted field, waiting for the comma or line break

const QUOTE = 34;
const COMMA = 44;
const LF = 10;
const CR = 13;
const BOM = 0xfeff;

export class CsvParser {
  private state = FIELD_START;
  /** Text of the current field carried over from earlier chunks (or from before an escaped quote). */
  private acc = "";
  private row: string[] = [];
  private atStart = true;
  /** The last row ended with CR as the last character of a chunk; a LF at the start of the next chunk belongs to it. */
  private skipLf = false;

  /** Feeds a chunk of text; returns the rows that are now complete. */
  push(chunk: string): string[][] {
    const out: string[][] = [];
    const n = chunk.length;
    if (n === 0) return out;

    let i = 0;
    if (this.atStart) {
      this.atStart = false;
      if (chunk.charCodeAt(0) === BOM) i = 1;
    }
    if (this.skipLf && i < n) {
      this.skipLf = false;
      if (chunk.charCodeAt(i) === LF) i++;
    }

    let start = i; // where the pending text of the current field begins in this chunk
    while (i < n) {
      switch (this.state) {
        case FIELD_START: {
          if (chunk.charCodeAt(i) === QUOTE) {
            this.state = QUOTED;
            i++;
            start = i;
          } else {
            this.state = UNQUOTED;
            start = i;
          }
          break;
        }

        case UNQUOTED: {
          let c = 0;
          while (i < n && (c = chunk.charCodeAt(i)) !== COMMA && c !== LF && c !== CR) i++;
          if (i === n) {
            this.acc += chunk.slice(start, n);
            break;
          }
          this.row.push(this.acc === "" ? chunk.slice(start, i) : this.acc + chunk.slice(start, i));
          this.acc = "";
          this.state = FIELD_START;
          if (c === COMMA) {
            i++;
          } else {
            i = this.endRow(out, chunk, i, c);
          }
          start = i;
          break;
        }

        case QUOTED: {
          const q = chunk.indexOf('"', i);
          if (q === -1) {
            this.acc += chunk.slice(start, n);
            i = n;
          } else if (q + 1 === n) {
            this.acc += chunk.slice(start, q);
            this.state = QUOTE_IN_QUOTED;
            i = n;
          } else if (chunk.charCodeAt(q + 1) === QUOTE) {
            this.acc += chunk.slice(start, q + 1); // keeps one of the two quotes
            i = q + 2;
            start = i;
          } else {
            this.acc += chunk.slice(start, q);
            this.state = AFTER_QUOTE;
            i = q + 1;
            start = i;
          }
          break;
        }

        case QUOTE_IN_QUOTED: {
          if (chunk.charCodeAt(i) === QUOTE) {
            this.acc += '"';
            this.state = QUOTED;
            i++;
            start = i;
          } else {
            this.state = AFTER_QUOTE;
          }
          break;
        }

        default: {
          // AFTER_QUOTE
          const c = chunk.charCodeAt(i);
          if (c === COMMA || c === LF || c === CR) {
            this.row.push(this.acc);
            this.acc = "";
            this.state = FIELD_START;
            i = c === COMMA ? i + 1 : this.endRow(out, chunk, i, c);
            start = i;
          } else {
            // Stray text after the closing quote: keep it as part of the field.
            this.state = UNQUOTED;
            start = i;
          }
          break;
        }
      }
    }
    return out;
  }

  /** Ends the input; returns the last row if the text did not end with a line break. */
  end(): string[][] {
    const out: string[][] = [];
    if (this.state === FIELD_START) {
      if (this.row.length > 0) {
        this.row.push(""); // the text ended right after a comma
        out.push(this.row);
      }
    } else {
      this.row.push(this.acc);
      out.push(this.row);
    }
    this.state = FIELD_START;
    this.acc = "";
    this.row = [];
    this.atStart = true;
    this.skipLf = false;
    return out;
  }

  /** Closes the current row at the line break `c` found at `i`; returns the index after the break. */
  private endRow(out: string[][], chunk: string, i: number, c: number): number {
    out.push(this.row);
    this.row = [];
    i++;
    if (c === CR) {
      if (i < chunk.length) {
        if (chunk.charCodeAt(i) === LF) i++;
      } else {
        this.skipLf = true;
      }
    }
    return i;
  }
}

/** Parses a whole CSV text. */
export function parseCsv(text: string): string[][] {
  const parser = new CsvParser();
  const rows = parser.push(text);
  for (const row of parser.end()) rows.push(row);
  return rows;
}

const isBlankRow = (row: string[]) => row.every((f) => f.trim() === "");

/**
 * Splits a records CSV: `key,value` rows up to the first blank row, then the header row, then the data rows (blank rows
 * dropped). Without a blank row the first row is the header and there is no preamble.
 */
export function splitRecordTable(rows: string[][]): { meta: [string, string][]; columns: string[]; rows: string[][] } {
  const blank = rows.findIndex(isBlankRow);
  const hasTableAfter = blank >= 0 && rows.slice(blank + 1).some((r) => !isBlankRow(r));
  const preamble = hasTableAfter ? rows.slice(0, blank) : [];
  const body = (hasTableAfter ? rows.slice(blank + 1) : rows).filter((r) => !isBlankRow(r));

  const meta = preamble.map((r): [string, string] => [(r[0] ?? "").trim(), r.slice(1).join(",").trim()]);
  const columns = (body[0] ?? []).map((c) => c.trim());
  return { meta, columns, rows: body.slice(1) };
}
