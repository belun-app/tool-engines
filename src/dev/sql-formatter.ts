/**
 * Client-side SQL formatter and minifier.
 *
 * A hand-written tokenizer splits SQL into words, strings, comments, numbers, operators,
 * placeholders and punctuation, then a printer lays those tokens out in a block-indent
 * style (top-level clauses on their own line, arguments indented beneath, the columns of
 * CREATE TABLE one per line). Nothing here parses a full grammar: it works on token shape,
 * so the dialect matters only where the same characters mean different things — MySQL
 * `#` comments and back-slash escapes, PostgreSQL $tag$ strings and #> / @> operators,
 * SQL Server [brackets], #temp tables and N'…' strings. The text of every token is
 * written back exactly as it was read; only the blanks between tokens and, when asked,
 * the letter case of keywords change.
 */

export type SqlDialect = "standard" | "mysql" | "postgresql" | "sqlserver";
export type KeywordCase = "upper" | "lower" | "preserve";

export interface SqlFormatOptions {
  dialect?: SqlDialect;
  /** Indentation string per level. Defaults to two spaces. */
  indent?: string;
  keywordCase?: KeywordCase;
  /** Remove comments when minifying. Ignored by formatSql. */
  removeComments?: boolean;
}

/** What is wrong with the input; the page turns the code into words in its language. */
export type SqlErrorCode =
  | "unbalanced"
  | "unterminated-string"
  | "unterminated-comment"
  | "unterminated-ident"
  | "no-statement";

export interface SqlResult {
  output: string;
  lines: number;
  characters: number;
  keywords: number;
  valid: boolean;
  /** English message for `code`. */
  error?: string;
  code?: SqlErrorCode;
}

export const SQL_ERROR_MESSAGES: Record<SqlErrorCode, string> = {
  unbalanced: "Unbalanced parentheses or brackets.",
  "unterminated-string": "Unterminated string literal.",
  "unterminated-comment": "Unterminated block comment.",
  "unterminated-ident": "Unterminated quoted identifier.",
  "no-statement": "No SQL statement found: the text has no SELECT, INSERT, UPDATE or other clause.",
};

type TokenType =
  | "word"
  | "number"
  | "string"
  | "ident" // quoted identifier: "x", `x`, [x], or a SQL Server #temp name
  | "op"
  | "punct"
  | "comment-line"
  | "comment-block"
  | "param";

interface Token {
  type: TokenType;
  text: string;
  /** Uppercase canonical form for keyword matching (word tokens only). */
  canon: string;
  keyword: boolean;
  /** Whitespace or a comment stood before this token in the source. */
  gap: boolean;
  /** A line break stood before this token in the source. */
  nl?: boolean;
  /** A + or - sign in front of an operand (-5, = -x), printed without a space after it. */
  unary?: boolean;
}

/* ------------------------------------------------------------------ *
 * Keyword tables
 * ------------------------------------------------------------------ */

// Clauses that begin a new logical line at the current indent, with their
// arguments printed one level deeper.
const TOP_LEVEL = new Set([
  "SELECT",
  "FROM",
  "WHERE",
  "GROUP BY",
  "HAVING",
  "ORDER BY",
  "LIMIT",
  "OFFSET",
  "VALUES",
  "SET",
  "RETURNING",
  "UNION",
  "UNION ALL",
  "EXCEPT",
  "EXCEPT ALL",
  "INTERSECT",
  "INTERSECT ALL",
  "MINUS",
  "INSERT INTO",
  "REPLACE INTO",
  "UPDATE",
  "DELETE FROM",
  "WITH",
  "WITH RECURSIVE",
  "INTO",
  "ON DUPLICATE KEY UPDATE",
]);

// Clauses that begin a new line at the clause indent and keep their arguments beside them.
const CLAUSE_INLINE = new Set([
  "ON CONFLICT",
  "FOR UPDATE",
  "FOR SHARE",
  "FOR NO KEY UPDATE",
  "FOR KEY SHARE",
]);

// Words that start a new line at the argument indent without deepening it.
const NEWLINE_KW = new Set([
  "JOIN",
  "INNER JOIN",
  "LEFT JOIN",
  "RIGHT JOIN",
  "FULL JOIN",
  "CROSS JOIN",
  "NATURAL JOIN",
  "LEFT OUTER JOIN",
  "RIGHT OUTER JOIN",
  "FULL OUTER JOIN",
  "CROSS APPLY",
  "OUTER APPLY",
  "AND",
  "OR",
]);

// Phrases collapsed into one keyword token before printing. Some only make sense after a
// particular keyword: `OR REPLACE` after CREATE, `SET NULL` after ON DELETE / ON UPDATE.
const PHRASES = new Map<string, readonly string[] | null>([
  ["ON DUPLICATE KEY UPDATE", null],
  ["FOR NO KEY UPDATE", null],
  ["IS NOT DISTINCT FROM", null],
  ["IS DISTINCT FROM", null],
  ["LEFT OUTER JOIN", null],
  ["RIGHT OUTER JOIN", null],
  ["FULL OUTER JOIN", null],
  ["FOR KEY SHARE", null],
  ["INNER JOIN", null],
  ["LEFT JOIN", null],
  ["RIGHT JOIN", null],
  ["FULL JOIN", null],
  ["CROSS JOIN", null],
  ["NATURAL JOIN", null],
  ["CROSS APPLY", null],
  ["OUTER APPLY", null],
  ["UNION ALL", null],
  ["EXCEPT ALL", null],
  ["INTERSECT ALL", null],
  ["GROUP BY", null],
  ["ORDER BY", null],
  ["PARTITION BY", null],
  ["INSERT INTO", null],
  ["REPLACE INTO", null],
  ["DELETE FROM", null],
  ["WITH RECURSIVE", null],
  ["ON CONFLICT", null],
  ["DO UPDATE", null],
  ["DO NOTHING", null],
  ["FOR UPDATE", null],
  ["FOR SHARE", null],
  ["ON DELETE", null],
  ["ON UPDATE", null],
  ["CHARACTER SET", null],
  ["OR REPLACE", ["CREATE", "INSERT"]],
  ["SET NULL", ["ON DELETE", "ON UPDATE"]],
  ["SET DEFAULT", ["ON DELETE", "ON UPDATE"]],
]);

// Keywords and type names cased by the Keywords option: reserved words of standard SQL,
// MySQL, PostgreSQL and SQL Server that show up in everyday queries and DDL. Function
// names (count, sum, now) are left as typed, except the ones that are reserved words.
const KEYWORDS = new Set([
  ...TOP_LEVEL,
  ...NEWLINE_KW,
  ...CLAUSE_INLINE,
  ...[...PHRASES.keys()].flatMap((p) => p.split(" ")),
  ..."ADD AFTER ALL ALTER ANALYZE ANY ARRAY AS ASC AUTHORIZATION AUTO_INCREMENT BEFORE BEGIN BETWEEN BIGINT BINARY BIT BLOB BOOLEAN BOTH BY CALL CASCADE CASE CAST CHAR CHARACTER CHECK CLUSTERED COALESCE COLLATE COLUMN COMMIT CONCURRENTLY CONSTRAINT CONVERT CREATE CROSS CURRENT CURRENT_DATE CURRENT_TIME CURRENT_TIMESTAMP CURRENT_USER CURSOR DATABASE DATE DATETIME DATETIME2 DEALLOCATE DECIMAL DECLARE DEFAULT DEFERRABLE DELETE DESC DESCRIBE DISTINCT DO DOUBLE DROP EACH ELSE ELSEIF END ESCAPE EXCEPT EXEC EXECUTE EXISTS EXPLAIN FALSE FETCH FILTER FLOAT FOLLOWING FOR FOREIGN FROM FULL FUNCTION GO GRANT GROUP HAVING IDENTITY IF IGNORE ILIKE IN INDEX INNER INSERT INSTEAD INT INTEGER INTERSECT INTERVAL INTO IS ISNULL JOIN KEY LANGUAGE LATERAL LEADING LEFT LIKE LIMIT LOCK MATCHED MATERIALIZED MERGE MINUS NATURAL NCHAR NEXT NOLOCK NONCLUSTERED NOT NOTHING NOTNULL NOWAIT NULL NULLS NUMERIC NVARCHAR OF OFFSET ON ONLY OR ORDER OUTER OUTPUT OVER PARTITION PRECEDING PRIMARY PRINT PROCEDURE RANGE REAL RECURSIVE REFERENCES REGEXP RENAME REPLACE RESTRICT RETURN RETURNING RETURNS REVOKE RIGHT ROLLBACK ROLLUP ROW ROWS SAVEPOINT SCHEMA SELECT SEQUENCE SERIAL SET SHOW SIMILAR SMALLINT SOME TABLE TEMP TEMPORARY TEXT THEN TIES TIME TIMESTAMP TIMESTAMPTZ TINYINT TO TOP TRAILING TRANSACTION TRIGGER TRUE TRUNCATE UNBOUNDED UNION UNIQUE UNSIGNED UPDATE USE USING VACUUM VALUES VARCHAR VARYING VIEW WHEN WHERE WHILE WINDOW WITH WITHIN ZONE".split(
    " ",
  ),
]);

// Words that start a statement or a clause: input with none of them is not SQL.
const STATEMENT_WORDS = new Set([
  ...TOP_LEVEL,
  ...NEWLINE_KW,
  ...CLAUSE_INLINE,
  ..."ALTER ANALYZE BEGIN CALL COMMIT CREATE DECLARE DELETE DESCRIBE DROP EXEC EXECUTE EXPLAIN GRANT INSERT MERGE PRINT REVOKE ROLLBACK SAVEPOINT TRUNCATE USE VACUUM".split(
    " ",
  ),
]);
STATEMENT_WORDS.delete("AND");
STATEMENT_WORDS.delete("OR");

// Statements that begin with a word the Keywords option leaves alone, or with a keyword
// that means something else mid-statement (DESC, DO, SHOW): they count only as the first
// word of a statement.
const STATEMENT_START = new Set(
  "ALTER ANALYZE BACKUP BEGIN CALL CHECKPOINT CLOSE CLUSTER COMMENT COMMIT COPY CREATE DBCC DEALLOCATE DECLARE DELETE DESC DESCRIBE DISCARD DO DROP EXEC EXECUTE EXPLAIN FETCH FLUSH GRANT HANDLER INSERT KILL LISTEN LOAD LOCK MERGE NOTIFY OPEN OPTIMIZE PREPARE PRINT RAISERROR REFRESH REINDEX RELEASE RENAME REPAIR REPLACE RESET RESTORE REVOKE ROLLBACK SAVEPOINT SELECT SET SHOW START TABLE THROW TRUNCATE UNLOCK UPDATE USE VACUUM VALUES WAITFOR WITH".split(
    " ",
  ),
);

// Keywords after which a + or - is an operand's sign and not subtraction.
const VALUE_KEYWORDS = new Set([
  "NULL",
  "TRUE",
  "FALSE",
  "END",
  "CURRENT_DATE",
  "CURRENT_TIME",
  "CURRENT_TIMESTAMP",
  "CURRENT_USER",
]);

// Multi-character operators of MySQL, SQL Server and standard SQL, longest first. Anything
// else is read one character at a time, so `=-1` is `=` then `-1`, never an unknown `=-`.
const OPERATORS = [
  "->>",
  "<=>",
  "->",
  "&&",
  "||",
  "::",
  ":=",
  "=>",
  "<=",
  ">=",
  "<>",
  "!=",
  "!<",
  "!>",
  "<<",
  ">>",
  "**",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "&=",
  "^=",
  "|=",
];

// PostgreSQL operators that standard-dialect input may use too (jsonb, arrays, ranges, text
// search, geometry). MySQL and SQL Server never read them: there `<@x` is `<` and `@x`.
const PG_OPERATORS = [
  "!~~*",
  "#>>",
  "~~*",
  "!~~",
  "!~*",
  "<<=",
  ">>=",
  "||/",
  "<->",
  "@-@",
  "-|-",
  "#>",
  "#-",
  "@>",
  "<@",
  "@@",
  "~*",
  "!~",
  "~~",
  "|/",
  "&<",
  "&>",
  "##",
];
const STANDARD_OPERATORS = [...OPERATORS, ...PG_OPERATORS].sort((x, y) => y.length - x.length);

// Characters PostgreSQL builds operator names from; a run of them is one operator.
const PG_OP_CHARS = new Set("+-*/<>=~!@#%^&|`?".split(""));
const PG_OP_SPECIAL = /[~!@#%^&|`?]/;
// PostgreSQL operators that end in @ and may stand right before a name (a<@b, s^@prefix,
// doc@@query).
const PG_AT_OPERATORS = new Set(["<@", "^@", "@@", "@@@", "@-@"]);
// Python DB-API / printf placeholders: %s, %d, %(name)s.
const PLACEHOLDER_PERCENT = /^%(?:\([\p{L}\p{N}_]+\))?[sdifbr](?![\p{L}\p{N}_])/u;

/* ------------------------------------------------------------------ *
 * Tokenizer
 * ------------------------------------------------------------------ */

const OP_CHARS = new Set("+-*/%=<>!|&^~:#@?".split(""));
const PUNCT = new Set([",", ";", "(", ")", ".", "[", "]"]);

function isSpace(c: string): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";
}

// Letters of any script: Cyrillic (and other non-ASCII) identifiers are valid in
// PostgreSQL, MySQL and SQL Server and must stay one token.
function isWordStart(c: string): boolean {
  return /[\p{L}_]/u.test(c);
}

function isWordPart(c: string): boolean {
  return /[\p{L}\p{M}\p{N}_$]/u.test(c);
}

const DOLLAR_TAG = /^\$(?:[\p{L}_][\p{L}\p{N}_]*)?\$/u;

interface TokenizeResult {
  tokens: Token[];
  code?: SqlErrorCode;
}

function tokenize(sql: string, dialect: SqlDialect): TokenizeResult {
  const tokens: Token[] = [];
  const n = sql.length;
  let i = 0;
  let code: SqlErrorCode | undefined;
  let gap = false;
  let nl = false;

  const push = (type: TokenType, text: string) => {
    const canon = type === "word" ? text.toUpperCase() : "";
    tokens.push({ type, text, canon, keyword: false, gap, nl });
    gap = type === "comment-line" || type === "comment-block";
    nl = type === "comment-line";
  };
  const fail = (c: SqlErrorCode) => {
    code ??= c;
  };

  // End index of a quoted run that starts with the quote at `q`. A doubled quote is an
  // escaped quote; `backslash` makes \ escape the next character as well.
  const readQuoted = (q: number, quote: string, backslash: boolean): number => {
    let j = q + 1;
    while (j < n) {
      const ch = sql[j];
      if (ch === "\\" && backslash) {
        j += 2;
        continue;
      }
      if (ch === quote) {
        if (sql[j + 1] === quote) {
          j += 2;
          continue;
        }
        return j + 1;
      }
      j++;
    }
    return -1;
  };

  // PostgreSQL's own rule: an operator is the longest run of operator characters, stopping
  // before -- or /*; a name of two or more characters cannot end in + or - unless it also
  // holds one of ~ ! @ # % ^ & | ` ?, so `=-1` is `=` then `-1`. A ? is a placeholder, so it
  // joins a run only right after @ (the jsonb @? operator) or at its head (?| and ?&).
  // PostgreSQL operator names are at most 63 characters (NAMEDATALEN - 1); the cap also keeps
  // a long run of + and - from being rescanned at every character.
  const readPgOperator = (at: number): string => {
    let j = at;
    while (j < n && j - at < 63 && PG_OP_CHARS.has(sql[j])) {
      const ch = sql[j];
      if (j > at && ((ch === "-" && sql[j + 1] === "-") || (ch === "/" && sql[j + 1] === "*"))) {
        break;
      }
      if (ch === "?" && j > at && sql[j - 1] !== "@") break;
      if (j > at && sql[j - 1] === "?" && j - 1 > at) break;
      // A client placeholder written tight against an operator is not part of it: id=%s,
      // name=%(name)s, b=#{b}, id=@id (Npgsql, Dapper). An @ before a name stays in the run
      // only when the run is a real PostgreSQL operator: a<@b, doc@@query.
      if (j > at && ch === "%" && PLACEHOLDER_PERCENT.test(sql.slice(j, j + 80))) break;
      if (j > at && ch === "#" && sql[j + 1] === "{") break;
      if (
        j > at &&
        ch === "@" &&
        isWordStart(sql[j + 1] ?? "") &&
        !PG_AT_OPERATORS.has(sql.slice(at, j + 1))
      ) {
        break;
      }
      j++;
    }
    const op = sql.slice(at, j);
    if (op.length < 2 || PG_OP_SPECIAL.test(op)) return op;
    let end = op.length;
    while (end > 1 && (op[end - 1] === "+" || op[end - 1] === "-")) end--;
    return op.slice(0, end);
  };

  // The last token read ends an operand: a name, a literal, a placeholder, ) or ].
  const afterOperand = (): boolean => {
    for (let k = tokens.length - 1; k >= 0; k--) {
      const t = tokens[k];
      if (t.type === "comment-line" || t.type === "comment-block") continue;
      if (t.type === "word") return !KEYWORDS.has(t.canon) || VALUE_KEYWORDS.has(t.canon);
      if (t.type === "punct") return t.text === ")" || t.text === "]";
      return t.type !== "op";
    }
    return false;
  };

  while (i < n) {
    const c = sql[i];
    const next = sql[i + 1] ?? "";

    if (isSpace(c)) {
      gap = true;
      if (c === "\n") nl = true;
      i++;
      continue;
    }

    // Line comments: -- always, and # for MySQL. MySQL needs a blank or control character
    // after --, so there `5--1` is 5 minus -1. MyBatis #{id} stays a placeholder.
    const dashComment =
      c === "-" &&
      next === "-" &&
      (dialect !== "mysql" || i + 2 >= n || sql.charCodeAt(i + 2) <= 32);
    if (dashComment || (c === "#" && dialect === "mysql" && next !== "{")) {
      let j = i;
      while (j < n && sql[j] !== "\n") j++;
      push("comment-line", sql.slice(i, j).trimEnd());
      i = j;
      continue;
    }

    // Block comments.
    if (c === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      if (end === -1) {
        fail("unterminated-comment");
        push("comment-block", sql.slice(i));
        break;
      }
      push("comment-block", sql.slice(i, end + 2));
      i = end + 2;
      continue;
    }

    // PostgreSQL dollar-quoted string: $$…$$ or $tag$…$tag$, read verbatim (function
    // bodies with their own semicolons and quotes).
    if (c === "$" && dialect !== "mysql" && dialect !== "sqlserver") {
      const tag = DOLLAR_TAG.exec(sql.slice(i, i + 66))?.[0];
      if (tag) {
        const end = sql.indexOf(tag, i + tag.length);
        if (end === -1) {
          fail("unterminated-string");
          push("string", sql.slice(i));
          break;
        }
        push("string", sql.slice(i, end + tag.length));
        i = end + tag.length;
        continue;
      }
    }

    // String with a prefix that belongs to it: N'…' (national), E'…' (PostgreSQL escapes),
    // X'…' and B'…' (hex and bit strings), U&'…' (Unicode escapes).
    if (/[nNeExXbBuU]/.test(c) && !isWordPart(sql[i - 1] ?? "")) {
      const amp = (c === "u" || c === "U") && next === "&" && sql[i + 2] === "'";
      const quote = amp ? i + 2 : next === "'" && !/[uU]/.test(c) ? i + 1 : -1;
      if (quote !== -1) {
        const backslash =
          dialect === "mysql" || ((c === "e" || c === "E") && dialect !== "sqlserver");
        const end = readQuoted(quote, "'", backslash);
        if (end === -1) fail("unterminated-string");
        const j = end === -1 ? n : end;
        push("string", sql.slice(i, j));
        i = j;
        continue;
      }
    }

    // Single-quoted string with the '' escape. A backslash escapes only in MySQL (and in
    // E'…' above); standard SQL, ordinary PostgreSQL strings and SQL Server read it
    // literally, so 'C:\' is complete.
    if (c === "'") {
      const end = readQuoted(i, "'", dialect === "mysql");
      if (end === -1) fail("unterminated-string");
      const j = end === -1 ? n : end;
      push("string", sql.slice(i, j));
      i = j;
      continue;
    }

    // Double quotes: an identifier (a string in MySQL, with back-slash escapes there).
    if (c === '"') {
      const end = readQuoted(i, '"', dialect === "mysql");
      if (end === -1) fail(dialect === "mysql" ? "unterminated-string" : "unterminated-ident");
      const j = end === -1 ? n : end;
      push("ident", sql.slice(i, j));
      i = j;
      continue;
    }

    // MySQL back-tick identifier (`` is an escaped back-tick).
    if (c === "`") {
      const end = readQuoted(i, "`", false);
      if (end === -1) fail("unterminated-ident");
      const j = end === -1 ? n : end;
      push("ident", sql.slice(i, j));
      i = j;
      continue;
    }

    // SQL Server bracket identifier (]] is an escaped bracket).
    if (c === "[" && dialect === "sqlserver") {
      const end = readQuoted(i, "]", false);
      if (end === -1) fail("unterminated-ident");
      const j = end === -1 ? n : end;
      push("ident", sql.slice(i, j));
      i = j;
      continue;
    }

    // SQL Server temporary tables: #local and ##global (PostgreSQL reads # as an operator).
    if (c === "#" && dialect !== "postgresql" && next !== "{") {
      let j = i + 1;
      if (sql[j] === "#") j++;
      if (isWordStart(sql[j] ?? "")) {
        while (j < n && isWordPart(sql[j])) j++;
        push("ident", sql.slice(i, j));
        i = j;
        continue;
      }
    }

    // Template and client-library placeholders: {{ var }}, ${v}, #{v}, {name}.
    if (c === "{" || ((c === "$" || c === "#") && next === "{")) {
      const double = c === "{" && next === "{";
      const close = double ? "}}" : "}";
      const near = sql.slice(i, i + 200);
      const end = near.indexOf(close, 1);
      if (end !== -1 && !near.slice(0, end).includes("\n")) {
        push("param", near.slice(0, end + close.length));
        i += end + close.length;
        continue;
      }
    }

    // Python DB-API / printf placeholders: %s, %d, %(name)s.
    if (c === "%") {
      const m = PLACEHOLDER_PERCENT.exec(sql.slice(i, i + 80));
      if (m) {
        push("param", m[0]);
        i += m[0].length;
        continue;
      }
    }

    // Template variables: $name.
    if (c === "$" && isWordStart(next)) {
      let j = i + 1;
      while (j < n && isWordPart(sql[j])) j++;
      push("param", sql.slice(i, j));
      i = j;
      continue;
    }

    // Positional placeholders: ?, ?1, $1. Only PostgreSQL has the ?| and ?& operators, and
    // only after an operand: `x like ?||'%'` and `flags&?&1` hold a placeholder.
    const pgQuestionOp =
      c === "?" &&
      dialect === "postgresql" &&
      (next === "|" || next === "&") &&
      sql[i + 2] !== next &&
      afterOperand();
    if ((c === "?" && !pgQuestionOp) || (c === "$" && /[0-9]/.test(next))) {
      let j = i + 1;
      while (j < n && /[0-9]/.test(sql[j])) j++;
      push("param", sql.slice(i, j));
      i = j;
      continue;
    }

    // Named parameters and variables: :name, @name, @@rowcount (not PostgreSQL's @@
    // text-search operator).
    if (c === "@" && next === "@" && dialect !== "postgresql" && isWordStart(sql[i + 2] ?? "")) {
      let j = i + 2;
      while (j < n && (isWordPart(sql[j]) || (sql[j] === "." && isWordStart(sql[j + 1] ?? ""))))
        j++;
      push("param", sql.slice(i, j));
      i = j;
      continue;
    }
    if ((c === ":" || c === "@") && isWordStart(next)) {
      let j = i + 1;
      while (j < n && isWordPart(sql[j])) j++;
      push("param", sql.slice(i, j));
      i = j;
      continue;
    }

    // Numbers (including decimals, hex, and scientific notation).
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(next))) {
      let j = i;
      if (c === "0" && (next === "x" || next === "X")) {
        j = i + 2;
        while (j < n && /[0-9a-fA-F]/.test(sql[j])) j++;
      } else {
        while (j < n && /[0-9.]/.test(sql[j])) j++;
        if ((sql[j] === "e" || sql[j] === "E") && /[0-9+-]/.test(sql[j + 1] ?? "")) {
          j++;
          if (sql[j] === "+" || sql[j] === "-") j++;
          while (j < n && /[0-9]/.test(sql[j])) j++;
        }
      }
      push("number", sql.slice(i, j));
      i = j;
      continue;
    }

    // Words (keywords and identifiers).
    if (isWordStart(c)) {
      let j = i + 1;
      while (j < n && isWordPart(sql[j])) j++;
      push("word", sql.slice(i, j));
      i = j;
      continue;
    }

    // Punctuation.
    if (PUNCT.has(c)) {
      push("punct", c);
      i++;
      continue;
    }

    // Operators: PostgreSQL's lexing rule there; elsewhere the longest operator of the
    // dialect, else one character. In standard SQL a PostgreSQL operator never takes the @
    // or # of a name after it: `id<@max` is `<` then `@max`.
    if (dialect === "postgresql" && PG_OP_CHARS.has(c)) {
      const op = readPgOperator(i);
      push("op", op);
      i += op.length;
      continue;
    }
    if (OP_CHARS.has(c)) {
      const table = dialect === "standard" ? STANDARD_OPERATORS : OPERATORS;
      const op =
        table.find(
          (o) =>
            sql.startsWith(o, i) &&
            !(/[@#]$/.test(o) && isWordStart(sql[i + o.length] ?? "") && !OPERATORS.includes(o)),
        ) ?? c;
      push("op", op);
      i += op.length;
      continue;
    }

    // Anything else (a currency sign, a stray brace) — keep it verbatim.
    push("op", c);
    i++;
  }

  return { tokens, code };
}

/* ------------------------------------------------------------------ *
 * Post-processing: keyword flags, phrase merging, signs
 * ------------------------------------------------------------------ */

function isComment(t: Token | undefined): boolean {
  return t?.type === "comment-line" || t?.type === "comment-block";
}

function classify(tokens: Token[]): Token[] {
  // A word next to a dot is a name part (u.key, t.end, key.x), never a keyword.
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== "word" || !KEYWORDS.has(t.canon)) continue;
    const before = tokens[i - 1];
    const after = tokens[i + 1];
    if (before?.text === "." || after?.text === ".") continue;
    t.keyword = true;
  }

  const out: Token[] = [];
  const lastCanon = () => {
    for (let k = out.length - 1; k >= 0; k--) if (!isComment(out[k])) return out[k].canon;
    return "";
  };
  for (let i = 0; i < tokens.length; i++) {
    let merged = false;
    for (let len = 4; len >= 2 && !merged; len--) {
      const part = tokens.slice(i, i + len);
      if (part.length < len || part.some((t) => !t.keyword)) continue;
      const phrase = part.map((t) => t.canon).join(" ");
      if (!PHRASES.has(phrase)) continue;
      const after = PHRASES.get(phrase);
      if (after && !after.includes(lastCanon())) continue;
      out.push({
        type: "word",
        text: part.map((t) => t.text).join(" "),
        canon: phrase,
        keyword: true,
        gap: part[0].gap,
      });
      i += len - 1;
      merged = true;
    }
    if (!merged) out.push(tokens[i]);
  }

  // A + or - is a sign when nothing that ends an operand stands before it.
  // A sign hugs its operand, so a + or - with a blank after it, or written against another
  // operator character (<+>), is not one: `date - 1` stays subtraction.
  let prev: Token | undefined;
  for (let k = 0; k < out.length; k++) {
    const t = out[k];
    if (isComment(t)) continue;
    const after = out[k + 1];
    if (
      t.type === "op" &&
      (t.text === "-" || t.text === "+") &&
      after &&
      !after.gap &&
      after.type !== "op"
    ) {
      t.unary =
        !prev ||
        prev.type === "op" ||
        (prev.type === "punct" && (prev.text === "(" || prev.text === "," || prev.text === "[")) ||
        (prev.keyword && !VALUE_KEYWORDS.has(prev.canon));
    }
    prev = t;
  }
  return out;
}

function applyCase(tok: Token, kc: KeywordCase): string {
  if (!tok.keyword || kc === "preserve") return tok.text;
  const words = tok.text.split(" ");
  return words.map((w) => (kc === "lower" ? w.toLowerCase() : w.toUpperCase())).join(" ");
}

// Tight spacing shared by the printer and the minifier.
const NO_SPACE_BEFORE = new Set([",", ";", ")", ".", "]"]);
const NO_SPACE_AFTER = new Set(["(", ".", "["]);
// After these words a name followed by "(" is a table with its column list: t (a, b).
const TABLE_INTRO = new Set([
  "INTO",
  "INSERT INTO",
  "REPLACE INTO",
  "TABLE",
  "VIEW",
  "EXISTS",
  "ON",
  "REFERENCES",
]);

function spaceBetween(a: Token | null, b: Token, beforeA: Token | null): boolean {
  if (!a) return false;
  // Two tokens must never fuse into a comment opener: - -1 is not --1, / * is not /*.
  if (
    (a.text.endsWith("-") && b.text.startsWith("-")) ||
    (a.text.endsWith("/") && b.text.startsWith("*"))
  )
    return true;
  // PostgreSQL cast operator hugs its operands: value::type, not value :: type.
  if (a.text === "::" || b.text === "::") return false;
  if (NO_SPACE_BEFORE.has(b.text)) return false;
  if (NO_SPACE_AFTER.has(a.text)) return false;
  if (a.type === "op" && a.unary) return false;
  // Operator characters written together stay together (pgvector <#>, ~= in standard SQL),
  // unless the second is a sign: = -1.
  if (a.type === "op" && b.type === "op" && !b.gap && !b.unary) return false;
  if (b.text === "[" && (a.type === "word" || a.type === "ident" || a.text === "]")) return false;
  if (b.text === "(") {
    // A keyword keeps the blank it had in the source: CAST(x AS int) stays tight, IN (1, 2)
    // keeps its space. MySQL reads CAST (… as a column name unless IGNORE_SPACE is set.
    if (a.keyword) return b.gap;
    if (a.type === "word" || a.type === "ident") {
      return b.gap && beforeA !== null && TABLE_INTRO.has(beforeA.canon);
    }
  }
  return true;
}

/* ------------------------------------------------------------------ *
 * Printer
 * ------------------------------------------------------------------ */

interface Frame {
  base: number;
  line: number;
  /** Indent of the line that opened the paren (column lists close there). */
  open: number;
  list: boolean;
  /** BETWEEN was waiting for its AND when the paren opened. */
  between: boolean;
}

/** Spaces and tabs removed from the end, in one pass from the end. */
function trimSpacesEnd(text: string): string {
  let end = text.length;
  while (end > 0 && (text[end - 1] === " " || text[end - 1] === "\t")) end--;
  return end === text.length ? text : text.slice(0, end);
}

function formatTokens(tokens: Token[], indent: string, kc: KeywordCase): string {
  // Finished lines plus the line being written. Trimming and appending touch only the
  // current line, so the output is built in linear time however many lines it has.
  const lines: string[] = [];
  let out = "";
  let lineStart = true;
  let curIndent = 0;
  let base = 0; // indent of top-level clause keywords in the current (sub)query
  let line = 0; // indent used for argument lines in the current clause
  let inlineParen = 0; // depth of function-call / grouping parens and [ ] brackets
  const stack: Frame[] = []; // saved state for block parens (subqueries, column lists)

  // Assigned inside remember(); the casts keep TypeScript from narrowing them to null.
  let prev = null as Token | null;
  let beforePrev = null as Token | null;
  let pendingBreak = false; // force a newline before the next visible token
  let pendingIndent = 0;
  let afterLineComment = false; // the current line ends in a -- comment
  let between = false; // BETWEEN seen: its AND stays on the line
  // Statement state: CREATE … TABLE opens a column list at its first paren.
  let stmtCreate = false;
  let stmtTable = false;
  let stmtGrant = false; // GRANT / REVOKE: a privilege list, kept on one line
  let stmtAlter = false; // ALTER: SET is part of the action (ALTER COLUMN c SET NOT NULL)
  let stmtMerge = false; // MERGE: USING and WHEN … THEN start lines, THEN UPDATE stays
  let triggerHead = false; // CREATE TRIGGER up to FOR EACH / AS: event words stay together
  let caseDepth = 0; // open CASE expressions: their WHEN is not MERGE's WHEN
  let mergeWhen = false; // MERGE's WHEN … THEN: its AND stays on the line
  let listOpened = false;

  const newline = (indentLevel: number) => {
    const level = Math.max(0, indentLevel);
    if (!lineStart) lines.push(trimSpacesEnd(out));
    out = indent.repeat(level);
    curIndent = level;
    lineStart = true;
    afterLineComment = false;
  };

  // Nothing may follow a line comment on its line: it would become part of the comment.
  const write = (text: string, spaceBefore: boolean) => {
    if (afterLineComment) {
      newline(pendingIndent);
      pendingBreak = false;
    }
    if (!lineStart && spaceBefore) out += " ";
    out += text;
    lineStart = false;
  };

  const nextVisible = (from: number): Token | null => {
    for (let k = from; k < tokens.length; k++) {
      if (!isComment(tokens[k])) return tokens[k];
    }
    return null;
  };

  const flushBreak = () => {
    if (pendingBreak) {
      newline(pendingIndent);
      pendingBreak = false;
    }
  };

  const remember = (tok: Token) => {
    beforePrev = prev;
    prev = tok;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];

    if (tok.type === "comment-line") {
      // A comment on a line of its own stays on its own line; one after code stays there.
      if (tok.nl) {
        if (pendingBreak) flushBreak();
        else if (!lineStart) newline(line);
      }
      write(tok.text, !lineStart);
      afterLineComment = true;
      pendingBreak = true;
      pendingIndent = line;
      continue;
    }
    if (tok.type === "comment-block") {
      flushBreak();
      write(tok.text, prev !== null);
      continue;
    }

    const canon = tok.canon;
    const clauseLevel = inlineParen === 0;
    if (tok.keyword && canon === "CREATE" && prev === null) stmtCreate = true;
    if (tok.keyword && (canon === "GRANT" || canon === "REVOKE") && prev === null) stmtGrant = true;
    if (tok.keyword && canon === "TABLE" && stmtCreate) stmtTable = true;
    if (tok.keyword && canon === "ALTER" && prev === null) stmtAlter = true;
    if (tok.keyword && canon === "MERGE" && prev === null) stmtMerge = true;
    if (tok.keyword && canon === "TRIGGER" && stmtCreate) triggerHead = true;
    if (triggerHead && tok.keyword && (canon === "EACH" || canon === "AS" || canon === "BEGIN")) {
      triggerHead = false;
    }
    if (tok.keyword && canon === "THEN") mergeWhen = false;
    if (tok.keyword && canon === "CASE") caseDepth++;
    if (tok.keyword && canon === "END" && caseDepth > 0) caseDepth--;
    const inList = stack.length > 0 && stack[stack.length - 1].list;

    // MERGE: USING and each WHEN … THEN branch start a line at the statement indent.
    if (
      stmtMerge &&
      clauseLevel &&
      caseDepth === 0 &&
      tok.keyword &&
      (canon === "USING" || canon === "WHEN")
    ) {
      mergeWhen = canon === "WHEN";
      newline(base);
      write(applyCase(tok, kc), false);
      line = base + 1;
      pendingBreak = false;
      between = false;
      remember(tok);
      continue;
    }

    // ---- Clause-level layout (only outside inline parens) ----
    // A clause word right after an operator is a function (a = VALUES(a)); WITH starts a
    // clause only at the head of a statement or subquery, not as a table hint.
    // Inside a CREATE TABLE column list a clause word is a type (MySQL SET('a', 'b')); in
    // ALTER, SET is part of the action; after a trigger's BEFORE / AFTER / OR, or MERGE's
    // THEN, UPDATE is an event or an action.
    const clauseStart =
      clauseLevel &&
      !stmtGrant &&
      !inList &&
      !(stmtAlter && canon === "SET") &&
      !(triggerHead && canon === "UPDATE") &&
      !(stmtMerge && canon === "UPDATE" && prev?.canon === "THEN") &&
      !(stmtMerge && canon === "INTO" && prev?.canon === "MERGE") &&
      tok.keyword &&
      TOP_LEVEL.has(canon) &&
      !(prev?.type === "op" && prev.text !== "*") &&
      prev?.text !== "," &&
      (!canon.startsWith("WITH") || prev === null || prev.text === "(" || prev.canon === "AS");
    if (clauseStart) {
      newline(base);
      write(applyCase(tok, kc), false);
      line = base + 1;
      pendingBreak = true;
      pendingIndent = line;
      between = false;
      listOpened = true;
      remember(tok);
      continue;
    }

    if (clauseLevel && !inList && tok.keyword && CLAUSE_INLINE.has(canon)) {
      newline(base);
      write(applyCase(tok, kc), false);
      line = base + 1;
      pendingBreak = false;
      remember(tok);
      continue;
    }

    if (
      clauseLevel &&
      !triggerHead &&
      !mergeWhen &&
      tok.keyword &&
      NEWLINE_KW.has(canon) &&
      !(between && canon === "AND")
    ) {
      newline(line);
      write(applyCase(tok, kc), false);
      pendingBreak = false;
      remember(tok);
      continue;
    }
    if (canon === "AND" && tok.keyword) between = false;
    if (clauseLevel && tok.keyword && canon === "BETWEEN") between = true;

    // ---- Parentheses and brackets ----
    if (tok.type === "punct" && (tok.text === "(" || tok.text === "[")) {
      const sub = tok.text === "(" && clauseLevel && nextVisible(i + 1)?.canon.startsWith("SELECT");
      const sub2 = tok.text === "(" && clauseLevel && nextVisible(i + 1)?.canon.startsWith("WITH");
      const list = tok.text === "(" && clauseLevel && stmtTable && !listOpened && !sub;
      flushBreak();
      write(tok.text, spaceBetween(prev, tok, beforePrev));
      if (sub || sub2) {
        stack.push({ base, line, open: curIndent, list: false, between });
        base = line + 1;
        line = base;
        pendingBreak = true;
        pendingIndent = base;
      } else if (list) {
        listOpened = true;
        stack.push({ base, line, open: curIndent, list: true, between });
        base = curIndent + 1;
        line = base;
        pendingBreak = true;
        pendingIndent = base;
      } else {
        inlineParen++;
      }
      remember(tok);
      continue;
    }

    if (tok.type === "punct" && (tok.text === ")" || tok.text === "]")) {
      if (inlineParen > 0) {
        inlineParen--;
        write(tok.text, false);
      } else if (tok.text === ")" && stack.length > 0) {
        const f = stack.pop() as Frame;
        base = f.base;
        line = f.line;
        between = f.between;
        newline(f.list ? f.open : line);
        write(")", false);
        pendingBreak = false;
      } else {
        write(tok.text, false);
      }
      remember(tok);
      continue;
    }

    // ---- Commas ----
    if (tok.type === "punct" && tok.text === ",") {
      // After a -- comment the comma starts the next line (leading-comma style).
      const leading = afterLineComment;
      write(",", false);
      // A comment written after the comma stays on the comma's line.
      const note = tokens[i + 1];
      const trailingNote = note?.type === "comment-line" && !note.nl;
      if (clauseLevel && !leading && !stmtGrant && !triggerHead && !trailingNote) {
        newline(line);
        pendingBreak = false;
      }
      remember(tok);
      continue;
    }

    // ---- Statement terminator ----
    if (tok.type === "punct" && tok.text === ";") {
      if (afterLineComment) newline(0);
      write(";", false);
      base = 0;
      line = 0;
      inlineParen = 0;
      stack.length = 0;
      between = false;
      stmtCreate = false;
      stmtTable = false;
      stmtGrant = false;
      stmtAlter = false;
      stmtMerge = false;
      triggerHead = false;
      caseDepth = 0;
      mergeWhen = false;
      listOpened = false;
      if (nextVisible(i + 1)) {
        newline(0);
        lines.push("");
      }
      pendingBreak = false;
      prev = null;
      beforePrev = null;
      continue;
    }

    // ---- Everything else ----
    flushBreak();
    write(applyCase(tok, kc), spaceBetween(prev, tok, beforePrev));
    remember(tok);
  }

  if (!lineStart) lines.push(trimSpacesEnd(out));
  // Only blanks the printer wrote are trimmed; the inside of strings and comments, with
  // their own line breaks and spaces, is copied as it was.
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n");
}

/* ------------------------------------------------------------------ *
 * Minifier
 * ------------------------------------------------------------------ */

function minifyTokens(tokens: Token[], kc: KeywordCase, removeComments: boolean): string {
  let out = "";
  let prev: Token | null = null;
  let beforePrev: Token | null = null;

  for (const tok of tokens) {
    if (removeComments && isComment(tok)) continue;
    let text = applyCase(tok, kc);
    // A line comment kept on one line becomes a block comment; a */ inside it is split so
    // the block does not end early.
    if (tok.type === "comment-line") {
      text = `/*${tok.text
        .replace(/^(--|#)/, "")
        .replace(/\*\//g, "* /")
        .trim()}*/`;
    }

    let space: boolean;
    if (!prev) space = false;
    else if (isComment(tok) || isComment(prev)) space = true;
    else space = spaceBetween(prev, tok, beforePrev);

    if (space) out += " ";
    out += text;
    beforePrev = prev;
    prev = tok;
  }

  return out.trim();
}

/* ------------------------------------------------------------------ *
 * Public API
 * ------------------------------------------------------------------ */

function balanced(tokens: Token[]): boolean {
  const open: string[] = [];
  for (const t of tokens) {
    if (t.type !== "punct") continue;
    if (t.text === "(" || t.text === "[") open.push(t.text);
    else if (t.text === ")" || t.text === "]") {
      if (open.pop() !== (t.text === ")" ? "(" : "[")) return false;
    }
  }
  return open.length === 0;
}

function hasStatement(tokens: Token[]): boolean {
  let first = true;
  for (const t of tokens) {
    if (isComment(t)) continue;
    if (t.keyword && STATEMENT_WORDS.has(t.canon)) return true;
    if (first && t.type === "word" && STATEMENT_START.has(t.canon.split(" ")[0])) return true;
    first = t.text === ";";
  }
  return false;
}

function countKeywords(tokens: Token[]): number {
  return tokens.filter((t) => t.keyword).length;
}

function emptyResult(): SqlResult {
  return { output: "", lines: 0, characters: 0, keywords: 0, valid: true };
}

function stats(output: string, tokens: Token[], tokenCode?: SqlErrorCode): SqlResult {
  let code = tokenCode;
  if (!code && !balanced(tokens)) code = "unbalanced";
  if (!code && !hasStatement(tokens)) {
    code = "no-statement";
  }
  const result: SqlResult = {
    output,
    lines: output === "" ? 0 : output.split("\n").length,
    characters: output.length,
    keywords: countKeywords(tokens),
    valid: !code,
  };
  if (code) {
    result.code = code;
    result.error = SQL_ERROR_MESSAGES[code];
  }
  return result;
}

export function formatSql(sql: string, options: SqlFormatOptions = {}): SqlResult {
  if (!sql || !sql.trim()) return emptyResult();
  const dialect = options.dialect ?? "standard";
  const kc = options.keywordCase ?? "upper";
  const indent = options.indent ?? "  ";

  const { tokens: raw, code } = tokenize(sql, dialect);
  const tokens = classify(raw);
  const output = formatTokens(tokens, indent, kc);
  return stats(output, tokens, code);
}

export function minifySql(sql: string, options: SqlFormatOptions = {}): SqlResult {
  if (!sql || !sql.trim()) return emptyResult();
  const dialect = options.dialect ?? "standard";
  const kc = options.keywordCase ?? "preserve";
  const removeComments = options.removeComments ?? true;

  const { tokens: raw, code } = tokenize(sql, dialect);
  const tokens = classify(raw);
  const output = minifyTokens(tokens, kc, removeComments);
  return stats(output, tokens, code);
}
