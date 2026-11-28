/**
 * Property tests for the SQL guards in src/db.ts: `singleStatement` and the identifier quoting
 * every other guard relies on.
 *
 * SECURITY.md puts "a way to make sqlite_query write, or to reach a statement outside
 * SELECT/WITH/VALUES" and "a way to execute SQL that the schema validation should have rejected as
 * an identifier" at the top of its scope. The table tests in scripts/db.test.ts pin the cases we
 * thought of; these tests state the properties that must hold for every input, then check them
 * over a few hundred generated strings. The generator is a seeded PRNG, so a failure is
 * reproducible from the seed alone and CI stays deterministic.
 *
 * The properties:
 *
 *   1. Transparency — any one-statement SELECT the generator can build is accepted, and the
 *      statement it returns runs and yields the value that went in, including through quoted
 *      identifiers full of quotes, semicolons and commas.
 *   2. No smuggling — a valid statement, a semicolon, then any second statement is always
 *      rejected, whatever the casing or spacing, in both the read and the write context.
 *   3. Tail noise — whitespace, extra semicolons and comments after the statement are accepted
 *      and never turn into a second statement.
 *   4. Invariants — what the guard returns is trimmed, non-empty, ends where its own scanner says
 *      its first statement ends, and passing it back through the guard changes nothing.
 *   5. Identifiers — `quoteIdent` round-trips any name through a real SQLite database, and a name
 *      crafted to look like injection creates a table instead of running a statement.
 *   6. Keywords — a statement behind any leading comment is still read as SELECT.
 *
 * No new dependency: mulberry32 generates the inputs and SQLite itself, in memory, is the oracle.
 *
 * Run with: bun run test
 */
/// <reference types="bun" />
import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { firstStatementEnd, leadingKeyword, quoteIdent, singleStatement } from "../src/db.js";

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

/** Deterministic PRNG, so every run walks the same inputs and a seed reproduces a failure. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED = 0x5eed1234;

type Random = () => number;

function lengthBetween(random: Random, min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}

function pick<T>(random: Random, items: readonly T[]): T {
  return items[Math.floor(random() * items.length)]!;
}

function fromAlphabet(random: Random, alphabet: string, min: number, max: number): string {
  // Code points, not UTF-16 units: indexing the string would split an emoji into two lone
  // surrogates, and SQLite would then store a replacement character instead of the name.
  const symbols = Array.from(alphabet);
  const length = lengthBetween(random, min, max);
  let value = "";
  for (let i = 0; i < length; i += 1) value += symbols[Math.floor(random() * symbols.length)]!;
  return value;
}

/** Everything that can end a string, start a comment, or confuse an identifier, in one alphabet. */
const NASTY = "abZ09'\";-/*; \n\t(),.$\\é😀";

/** Comment bodies keep `*` and `'` out, so a generated comment never ends before its marker. */
const COMMENT_BODY = "abcXYZ019 ;\"(),.-_";

/** A nasty random string, never empty, and never containing the NUL byte SQLite rejects. */
function nastyString(random: Random, min = 1, max = 12): string {
  return fromAlphabet(random, NASTY, min, max);
}

/** `value` as a SQL string literal; single quotes are doubled, which is SQLite's own escape. */
function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function commentBody(random: Random): string {
  return fromAlphabet(random, COMMENT_BODY, 0, 8);
}

// ---------------------------------------------------------------------------
// 1. Transparency: a single statement is accepted and still means what it said
// ---------------------------------------------------------------------------

test(`singleStatement accepts any generated single statement (seed ${SEED})`, () => {
  const random = mulberry32(SEED + 1);
  const memory = new DatabaseSync(":memory:");
  try {
    for (let i = 0; i < 200; i += 1) {
      const value = nastyString(random, 0, 12);
      const alias = nastyString(random);
      const gap = pick(random, ["", " ", "\n  ", "\t"]);
      const sql = `SELECT${gap}${sqlLiteral(value)} AS ${quoteIdent(alias)};${pick(random, ["", " ", "-- done"])}`;

      const statement = singleStatement(sql, "read");
      const prepared = memory.prepare(statement);
      const rows = prepared.all() as Record<string, unknown>[];

      // The guard must not have rewritten the query: the value and the column name survive.
      expect(rows).toHaveLength(1);
      expect(rows[0]![alias]).toBe(value);
      expect(prepared.columns().map((column) => column.name)).toEqual([alias]);
    }
  } finally {
    memory.close();
  }
});

// ---------------------------------------------------------------------------
// 2. No smuggling: a second statement is always refused
// ---------------------------------------------------------------------------

const SECOND_STATEMENTS = [
  "SELECT 2",
  "DROP TABLE sentinel",
  "CREATE TABLE evil (x TEXT)",
  "UPDATE sentinel SET v = 'x'",
  "PRAGMA writable_schema = 1",
  "ATTACH DATABASE ':memory:' AS other",
  "delete from sentinel"
];

const READ_HEADS = ["SELECT 1", "SELECT 'a;b'", "WITH x AS (SELECT 1) SELECT * FROM x"];

test(`singleStatement rejects a statement followed by any second statement (seed ${SEED})`, () => {
  const random = mulberry32(SEED + 2);
  for (let i = 0; i < 200; i += 1) {
    const tail = pick(random, SECOND_STATEMENTS);
    const gap = pick(random, ["", " ", "\n", "\n\t"]);
    const head = pick(random, READ_HEADS);

    // In the read context the second-statement refusal has to fire, not the keyword one: a
    // PRAGMA tail would otherwise be reported as the wrong kind of error.
    expect(() => singleStatement(`${head}${gap};${gap}${tail}`, "read")).toThrow(/Only one SQL statement/);
    expect(() => singleStatement(`UPDATE sentinel SET v = 'x'${gap};${gap}${tail}`, "write")).toThrow(
      /Only one SQL statement/
    );
  }
});

// ---------------------------------------------------------------------------
// 3. Tail noise after the statement is accepted
// ---------------------------------------------------------------------------

test(`singleStatement accepts whitespace, semicolons and comments after the statement (seed ${SEED})`, () => {
  const random = mulberry32(SEED + 3);
  const memory = new DatabaseSync(":memory:");
  try {
    for (let i = 0; i < 100; i += 1) {
      const suffix = pick(random, [
        "",
        ";",
        ";;",
        " ; ",
        "\n;\n",
        `; -- ${commentBody(random)}`,
        `; /* ${commentBody(random)} */`,
        `;; /* ${commentBody(random)} */ ;`,
        `\n-- ${commentBody(random)}\n`,
        "\t \n"
      ]);

      const statement = singleStatement(`SELECT 1${suffix}`, "read");
      const rows = memory.prepare(statement).all() as Record<string, unknown>[];
      expect(rows).toHaveLength(1);
      expect(Object.values(rows[0]!)).toEqual([1]);
    }
  } finally {
    memory.close();
  }
});

// ---------------------------------------------------------------------------
// 4. Invariants on whatever the guard returns
// ---------------------------------------------------------------------------

test(`singleStatement returns a trimmed, self-contained statement every time (seed ${SEED})`, () => {
  const random = mulberry32(SEED + 4);
  for (let i = 0; i < 200; i += 1) {
    const head = pick(random, READ_HEADS);
    const suffix = pick(random, ["", ";", " ; ", `; -- ${commentBody(random)}`, `;; /* ${commentBody(random)} */`]);
    const leading = pick(random, ["", " ", "\n\t"]);
    const statement = singleStatement(`${leading}${head}${suffix}`, "read");

    expect(statement).toBe(statement.trim());
    expect(statement.length).toBeGreaterThan(0);
    // Its own scanner sees the whole string as one statement, so feeding it back cannot drift.
    expect(firstStatementEnd(statement)).toBe(statement.length);
    expect(singleStatement(statement, "read")).toBe(statement);
  }
});

// ---------------------------------------------------------------------------
// 5. Identifiers: quoting survives anything a name can contain
// ---------------------------------------------------------------------------

const INJECTION_NAMES = [
  'books"; DROP TABLE sentinel; --',
  '" ; DROP TABLE sentinel; --',
  "x\", \"y",
  "'; DROP TABLE sentinel; --",
  'sentinel"',
  "two words",
  "semi;colon",
  "line\nbreak",
  "emoji 😀",
  "back\\slash",
  "percent%",
  "a,b"
];

test(`quoteIdent round-trips any name and never runs an injected statement (seed ${SEED})`, () => {
  const random = mulberry32(SEED + 5);
  const names: string[] = [...INJECTION_NAMES];
  for (let i = 0; i < 120; i += 1) names.push(nastyString(random));

  let exercised = 0;
  for (const name of names) {
    // One database per name: no collision between generated names can hide a failure.
    const memory = new DatabaseSync(":memory:");
    try {
      memory.exec("CREATE TABLE sentinel (v TEXT)");
      memory.prepare("INSERT INTO sentinel (v) VALUES (?)").run("kept");

      const quoted = quoteIdent(name);
      memory.exec(`CREATE TABLE ${quoted} (v TEXT)`);
      memory.prepare(`INSERT INTO ${quoted} (v) VALUES (?)`).run("row");

      // The stored name is the name that went in, character for character.
      const stored = memory.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
        name: string;
      }[];
      expect(stored.map((row) => row.name)).toContain(name);

      // The value round-trips through the quoted identifier.
      expect(memory.prepare(`SELECT v FROM ${quoted}`).all()).toEqual([{ v: "row" }]);

      // A quoted name containing `;` or `"` must not read as a second statement either: this is
      // the exact statement tableColumns() builds.
      const pragma = `PRAGMA table_info(${quoted})`;
      expect(firstStatementEnd(pragma)).toBe(pragma.length);
      expect(memory.prepare(pragma).all()).toHaveLength(1);

      // Nothing injected ran: the sentinel still exists with its row.
      expect(memory.prepare("SELECT count(*) AS n FROM sentinel").get()).toEqual({ n: 1 });
      exercised += 1;
    } finally {
      memory.close();
    }
  }
  expect(exercised).toBe(names.length);
});

// ---------------------------------------------------------------------------
// 6. A statement behind leading comments is still read as SELECT
// ---------------------------------------------------------------------------

test(`leadingKeyword reads through any leading comment (seed ${SEED})`, () => {
  const random = mulberry32(SEED + 6);
  for (let i = 0; i < 100; i += 1) {
    const leading = pick(random, [
      `-- ${commentBody(random)}\n`,
      `/* ${commentBody(random)} */`,
      `-- ${commentBody(random)}\n/* ${commentBody(random)} */`,
      `  /* ${commentBody(random)} */ -- ${commentBody(random)}\n`,
      " \n\t"
    ]);
    const statement = singleStatement(`${leading}select 1`, "read");
    expect(leadingKeyword(statement)).toBe("SELECT");
  }
});
