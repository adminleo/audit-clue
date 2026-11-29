/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { CsvParser, parseCsv, splitRecordTable } from "./csv.ts";

/** Feeds `text` in the given pieces and returns every row. */
function parseIn(pieces: string[]): string[][] {
  const parser = new CsvParser();
  const rows: string[][] = [];
  for (const piece of pieces) rows.push(...parser.push(piece));
  rows.push(...parser.end());
  return rows;
}

const chars = (s: string) => Array.from(s);

describe("parseCsv", () => {
  test("plain rows, LF and CRLF, no extra row for a trailing newline", () => {
    expect(parseCsv("a,b,c\n1,2,3\n")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
    expect(parseCsv("a,b\r\n1,2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseCsv("a,b\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseCsv("a,b\r\n1,2\r\n\r\n")).toEqual([["a", "b"], ["1", "2"], [""]]);
  });

  test("quoted fields: commas, escaped quotes, line breaks", () => {
    expect(parseCsv('x,"Anron Manufacturing, Inc.",y\n')).toEqual([["x", "Anron Manufacturing, Inc.", "y"]]);
    expect(parseCsv('"say ""hi""",2\n')).toEqual([['say "hi"', "2"]]);
    expect(parseCsv('"line one\nline two",b\r\n"c\r\nd",e\n')).toEqual([
      ["line one\nline two", "b"],
      ["c\r\nd", "e"],
    ]);
    expect(parseCsv('"",a,""\n')).toEqual([["", "a", ""]]);
    expect(parseCsv('"""",x\n')).toEqual([['"', "x"]]);
  });

  test("empty fields, blank lines and a trailing comma", () => {
    expect(parseCsv("a,,c\n,,\n")).toEqual([
      ["a", "", "c"],
      ["", "", ""],
    ]);
    expect(parseCsv("a,b\n\nc,d\n")).toEqual([["a", "b"], [""], ["c", "d"]]);
    expect(parseCsv("a,b,")).toEqual([["a", "b", ""]]);
    expect(parseCsv("")).toEqual([]);
    expect(parseCsv("\n")).toEqual([[""]]);
  });

  test("leading byte-order mark is dropped", () => {
    expect(parseCsv("\uFEFFid,name\n1,x\n")).toEqual([
      ["id", "name"],
      ["1", "x"],
    ]);
    expect(parseCsv('\uFEFF"id",name\n')).toEqual([["id", "name"]]);
  });

  test("lenient with stray quotes and lone CR line ends", () => {
    expect(parseCsv('ab"c,d\n')).toEqual([['ab"c', "d"]]);
    expect(parseCsv('"abc"def,g\n')).toEqual([["abcdef", "g"]]);
    expect(parseCsv("a\rb\r")).toEqual([["a"], ["b"]]);
    // An unterminated quote keeps what it has.
    expect(parseCsv('a,"oops\nstill')).toEqual([["a", "oops\nstill"]]);
  });
});

describe("CsvParser chunking", () => {
  const tricky =
    '\uFEFFid,"na,me","q""uote"\r\n1,"multi\r\nline",x\r\n2,"",\r\n"""",\'a\',"end"\n\n3,y\rz,"last ""one"""\r\n,,';
  const expected = parseCsv(tricky);

  test("the tricky text parses as expected", () => {
    expect(expected).toEqual([
      ["id", "na,me", 'q"uote'],
      ["1", "multi\r\nline", "x"],
      ["2", "", ""],
      ['"', "'a'", "end"],
      [""],
      ["3", "y"],
      ["z", 'last "one"'],
      ["", "", ""],
    ]);
  });

  test("one character at a time gives the same rows", () => {
    expect(parseIn(chars(tricky))).toEqual(expected);
  });

  test("a single split at every position gives the same rows", () => {
    for (let at = 0; at <= tricky.length; at++) {
      expect(parseIn([tricky.slice(0, at), tricky.slice(at)])).toEqual(expected);
    }
  });

  test("random splits give the same rows", () => {
    // Small deterministic generator, so the test never flakes.
    let seed = 2024;
    const next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    for (let round = 0; round < 200; round++) {
      const pieces: string[] = [];
      let at = 0;
      while (at < tricky.length) {
        const len = 1 + Math.floor(next() * 7);
        pieces.push(tricky.slice(at, at + len));
        at += len;
      }
      if (next() < 0.3) pieces.splice(Math.floor(next() * pieces.length), 0, ""); // empty chunks are harmless
      expect(parseIn(pieces)).toEqual(expected);
    }
  });

  test("rows come back as soon as they are complete, and the parser can be reused after end()", () => {
    const parser = new CsvParser();
    expect(parser.push("a,b\n1,")).toEqual([["a", "b"]]);
    expect(parser.push("2\n3")).toEqual([["1", "2"]]);
    expect(parser.end()).toEqual([["3"]]);
    expect(parser.push("x,y\n")).toEqual([["x", "y"]]);
    expect(parser.end()).toEqual([]);
  });

  test("a CR at the end of one chunk and its LF at the start of the next is one line break", () => {
    expect(parseIn(["a,b\r", "\nc,d\r", "\n"])).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  test("a quote pair split across chunks stays one escaped quote", () => {
    expect(parseIn(['"a"', '"b",c\n'])).toEqual([['a"b', "c"]]);
    expect(parseIn(['"a"', ",c\n"])).toEqual([["a", "c"]]);
    expect(parseIn(['"a"', "\n"])).toEqual([["a"]]);
  });
});

describe("splitRecordTable", () => {
  test("preamble, blank row, header, then data", () => {
    const rows = parseCsv(
      'Record,Staff directory\nSource,"Anron Manufacturing, Inc."\nNumber,Staff directory\n\nPerson ID, Name ,Title\np-1,Ann,Operator\n\np-2,Bo,Clerk\n',
    );
    expect(splitRecordTable(rows)).toEqual({
      meta: [
        ["Record", "Staff directory"],
        ["Source", "Anron Manufacturing, Inc."],
        ["Number", "Staff directory"],
      ],
      columns: ["Person ID", "Name", "Title"],
      rows: [
        ["p-1", "Ann", "Operator"],
        ["p-2", "Bo", "Clerk"],
      ],
    });
  });

  test("without a blank row the first row is the header", () => {
    expect(splitRecordTable(parseCsv("path,kind,title\na.csv,x,One\nb.csv,y,Two\n"))).toEqual({
      meta: [],
      columns: ["path", "kind", "title"],
      rows: [
        ["a.csv", "x", "One"],
        ["b.csv", "y", "Two"],
      ],
    });
  });

  test("a trailing blank row is not a preamble boundary; empty input is empty", () => {
    expect(splitRecordTable(parseCsv("a,b\n1,2\n\n"))).toEqual({ meta: [], columns: ["a", "b"], rows: [["1", "2"]] });
    expect(splitRecordTable([])).toEqual({ meta: [], columns: [], rows: [] });
  });

  test("a leading blank row leaves no preamble; a header-only table has no rows", () => {
    expect(splitRecordTable(parseCsv("\nid,name\n1,x\n"))).toEqual({
      meta: [],
      columns: ["id", "name"],
      rows: [["1", "x"]],
    });
    expect(splitRecordTable(parseCsv("Record,Thing\n\nid,name\n"))).toEqual({
      meta: [["Record", "Thing"]],
      columns: ["id", "name"],
      rows: [],
    });
  });
});

describe("speed", () => {
  test("parses a few MB without trouble", () => {
    const line = 'GJ-2025-0000001,1,JEL-00000321,01/01/2025,"Anron Manufacturing, Inc.",56377012.32,,SYSTEM\n';
    const text = line.repeat(60_000); // about 5 MB
    const started = performance.now();
    const parser = new CsvParser();
    let rows = 0;
    for (let at = 0; at < text.length; at += 65_536) rows += parser.push(text.slice(at, at + 65_536)).length;
    rows += parser.end().length;
    expect(rows).toBe(60_000);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
