import { describe, expect, it } from "vitest";
import { formatSql, minifySql } from "./sql-formatter.js";

// Expected layouts follow the engine's documented block-indent style: each top-level
// clause on its own line, its arguments one level deeper, AND/OR/JOIN on new argument lines.

describe("formatSql", () => {
  it("lays out a simple SELECT and uppercases keywords", () => {
    const r = formatSql(
      "select id, name from users where age > 18 and active = 1 order by name limit 10",
    );
    expect(r.output).toBe(
      [
        "SELECT",
        "  id,",
        "  name",
        "FROM",
        "  users",
        "WHERE",
        "  age > 18",
        "  AND active = 1",
        "ORDER BY",
        "  name",
        "LIMIT",
        "  10",
      ].join("\n"),
    );
    expect(r.lines).toBe(12);
    expect(r.characters).toBe(r.output.length);
    // SELECT FROM WHERE AND ORDER BY LIMIT
    expect(r.keywords).toBe(6);
    expect(r.valid).toBe(true);
    expect(r.error).toBeUndefined();
  });

  it("indents subqueries and keeps inline parens on one line", () => {
    expect(formatSql("SELECT * FROM (SELECT id FROM t) AS s WHERE x IN (1, 2)").output).toBe(
      [
        "SELECT",
        "  *",
        "FROM",
        "  (",
        "    SELECT",
        "      id",
        "    FROM",
        "      t",
        "  ) AS s",
        "WHERE",
        "  x IN (1, 2)",
      ].join("\n"),
    );
  });

  it("keeps function calls tight and handles GROUP BY / HAVING", () => {
    expect(
      formatSql("SELECT COUNT(*), MAX(price) FROM items GROUP BY cat HAVING COUNT(*) > 1").output,
    ).toBe(
      "SELECT\n  COUNT(*),\n  MAX(price)\nFROM\n  items\nGROUP BY\n  cat\nHAVING\n  COUNT(*) > 1",
    );
  });

  it("handles UPDATE with parameters and doubled-quote string escapes", () => {
    expect(formatSql("UPDATE t SET a = 1, b = 'it''s' WHERE id = $1").output).toBe(
      "UPDATE\n  t\nSET\n  a = 1,\n  b = 'it''s'\nWHERE\n  id = $1",
    );
  });

  it("keeps PostgreSQL casts tight and line comments in place", () => {
    expect(formatSql("select x::int from t -- note\nwhere y = 1").output).toBe(
      "SELECT\n  x::INT\nFROM\n  t -- note\nWHERE\n  y = 1",
    );
  });

  it("separates statements with a blank line", () => {
    expect(formatSql("select 1; select 2").output).toBe("SELECT\n  1;\n\nSELECT\n  2");
  });

  it("supports lower/preserve keyword case and custom indent", () => {
    expect(formatSql("SELECT a FROM t", { keywordCase: "lower" }).output).toBe(
      "select\n  a\nfrom\n  t",
    );
    expect(formatSql("SeLeCt a FROM t", { keywordCase: "preserve", indent: "\t" }).output).toBe(
      "SeLeCt\n\ta\nFROM\n\tt",
    );
  });

  it("passes dialect identifiers through untouched", () => {
    expect(formatSql("SELECT `order` FROM `my table`", { dialect: "mysql" }).output).toBe(
      "SELECT\n  `order`\nFROM\n  `my table`",
    );
    expect(formatSql("SELECT [Order Id] FROM [dbo].[T]", { dialect: "sqlserver" }).output).toBe(
      "SELECT\n  [Order Id]\nFROM\n  [dbo].[T]",
    );
    expect(formatSql('SELECT "Name" FROM t').output).toBe('SELECT\n  "Name"\nFROM\n  t');
  });

  it("reports unbalanced parentheses and unterminated literals without throwing", () => {
    expect(formatSql("SELECT (1 FROM t")).toMatchObject({
      valid: false,
      error: "Unbalanced parentheses or brackets.",
      code: "unbalanced",
    });
    expect(formatSql("SELECT 1) FROM t").valid).toBe(false);
    expect(formatSql("SELECT 'abc FROM t").error).toBe("Unterminated string literal.");
    expect(formatSql('SELECT "abc FROM t').error).toBe("Unterminated quoted identifier.");
    expect(formatSql("SELECT 1 /* open").error).toBe("Unterminated block comment.");
  });

  it("returns an empty, valid result for blank input", () => {
    expect(formatSql("  \n ")).toEqual({
      output: "",
      lines: 0,
      characters: 0,
      keywords: 0,
      valid: true,
    });
  });

  it("keeps Unicode inside string literals", () => {
    expect(formatSql("SELECT a FROM t WHERE city = 'Москва 😀'").output).toBe(
      "SELECT\n  a\nFROM\n  t\nWHERE\n  city = 'Москва 😀'",
    );
  });

  it("keeps non-ASCII (Cyrillic) identifiers intact", () => {
    expect(formatSql("SELECT имя FROM пользователи WHERE город = 'Москва'").output).toBe(
      "SELECT\n  имя\nFROM\n  пользователи\nWHERE\n  город = 'Москва'",
    );
  });

  it("puts LEFT OUTER JOIN on its own line as one phrase", () => {
    expect(formatSql("SELECT a FROM t1 LEFT OUTER JOIN t2 ON t1.id = t2.id").output).toBe(
      "SELECT\n  a\nFROM\n  t1\n  LEFT OUTER JOIN t2 ON t1.id = t2.id",
    );
  });

  it("treats backslash literally in standard SQL strings", () => {
    const r = formatSql("SELECT 'C:\\' AS p FROM t");
    expect(r.valid).toBe(true);
    expect(formatSql("SELECT 'C:\\' AS p FROM t", { dialect: "postgresql" }).valid).toBe(true);
  });

  it("still treats backslash as an escape in MySQL and PostgreSQL E-strings", () => {
    expect(formatSql("SELECT 'it\\'s' FROM t", { dialect: "mysql" }).valid).toBe(true);
    expect(formatSql("SELECT E'it\\'s' FROM t", { dialect: "postgresql" }).valid).toBe(true);
  });
});

describe("minifySql", () => {
  it("collapses whitespace and drops comments by default", () => {
    expect(minifySql("SELECT  a ,\n b -- c\nFROM t /* x */ WHERE f ( 1 )")).toMatchObject({
      output: "SELECT a, b FROM t WHERE f(1)",
      lines: 1,
      valid: true,
    });
  });

  it("keeps comments as block comments when asked, preserving keyword case by default", () => {
    expect(minifySql("select  a -- c\nFROM t", { removeComments: false }).output).toBe(
      "select a /*c*/ FROM t",
    );
    expect(minifySql("select a", { keywordCase: "upper" }).output).toBe("SELECT a");
  });

  it("treats # as a comment only in MySQL", () => {
    expect(minifySql("SELECT 1 # note\nFROM t", { dialect: "mysql" }).output).toBe(
      "SELECT 1 FROM t",
    );
  });

  it("returns an empty, valid result for blank input", () => {
    expect(minifySql("").output).toBe("");
  });
});

describe("formatSql on large input", () => {
  it("lays out tens of thousands of lines in linear time", () => {
    const n = 40_000;
    const r = formatSql(`select ${"a,".repeat(n)} x`);
    expect(r.lines).toBe(n + 2);
    expect(r.output.endsWith("  a,\n  x")).toBe(true);
    expect(formatSql(`select ${",".repeat(n)} x`).lines).toBe(n + 1);
  }, 20_000);

  it("trims trailing blanks without rescanning long runs inside a line", () => {
    const spaces = " ".repeat(40_000);
    expect(formatSql(`select '${spaces}x'  -- c${spaces}`).output).toBe(
      `SELECT\n  '${spaces}x' -- c`,
    );
    expect(formatSql(`select '${spaces}\nx' from t`).output).toBe(
      `SELECT\n  '${spaces}\nx'\nFROM\n  t`,
    );
  }, 20_000);
});

// Every case is input the old engine turned into a different or broken query.
describe("the query stays the same query", () => {
  const f = (sql: string, o = {}) => formatSql(sql, o).output;

  it("a line comment never swallows the comma, bracket or semicolon after it", () => {
    expect(f("select a -- first column\n, b -- second\n, c\nfrom t")).toBe(
      "SELECT\n  a -- first column\n  , b -- second\n  , c\nFROM\n  t",
    );
    expect(f("select count(\n  a -- counted\n) from t")).toBe(
      "SELECT\n  count(a -- counted\n  )\nFROM\n  t",
    );
    expect(f("select 1 -- one\n;\nselect 2;")).toBe("SELECT\n  1 -- one\n;\n\nSELECT\n  2;");
    // Every comma, bracket and semicolon is still outside the comments.
    const code = (sql: string) =>
      sql
        .split("\n")
        .map((l) => l.replace(/--.*$/, ""))
        .join("")
        .replace(/[^,();]/g, "");
    const src = "select f(a -- x\n, b -- y\n) , ( c -- z\n) -- w\n;";
    expect(code(f(src))).toBe(code(src));
  });

  it("PostgreSQL dollar-quoted bodies are copied verbatim", () => {
    const body = "$$ begin\n  return 1;  \n\n\n end; $$";
    expect(
      f(`create function f() returns int as ${body} language plpgsql`, { dialect: "postgresql" }),
    ).toBe(`CREATE FUNCTION f() RETURNS INT AS ${body} LANGUAGE plpgsql`);
    expect(f("select $tag$it's; select$tag$ as s", { dialect: "postgresql" })).toBe(
      "SELECT\n  $tag$it's; select$tag$ AS s",
    );
    expect(formatSql("select $$ open", { dialect: "postgresql" }).code).toBe("unterminated-string");
  });

  it("PostgreSQL operators and E'' strings stay whole", () => {
    expect(
      f(
        "select data #> '{a,b}', data #>> '{a}', tags @> array['x','y'], doc @@ to_tsquery('a'), a <@ b, e'tab\\t', arr[1]",
        { dialect: "postgresql" },
      ),
    ).toBe(
      "SELECT\n  data #> '{a,b}',\n  data #>> '{a}',\n  tags @> ARRAY['x', 'y'],\n  doc @@ to_tsquery('a'),\n  a <@ b,\n  e'tab\\t',\n  arr[1]",
    );
  });

  it("SQL Server N'' strings, @@variables and #temp tables stay whole", () => {
    const o = { dialect: "sqlserver" };
    expect(f("select N'Привет', @@rowcount where n like N'%а%'", o)).toBe(
      "SELECT\n  N'Привет',\n  @@rowcount\nWHERE\n  n LIKE N'%а%'",
    );
    expect(f("insert into #temp select * from ##global", o)).toBe(
      "INSERT INTO\n  #temp\nSELECT\n  *\nFROM\n  ##global",
    );
    expect(f("select * from t with (nolock) where a = 1", o)).toBe(
      "SELECT\n  *\nFROM\n  t WITH (NOLOCK)\nWHERE\n  a = 1",
    );
  });

  it("keyword functions keep the source's tight bracket; VALUES() is a function", () => {
    const o = { dialect: "mysql" };
    expect(f("select cast(a as unsigned), left(name, 3), x in (1)", o)).toBe(
      "SELECT\n  CAST(a AS UNSIGNED),\n  LEFT(name, 3),\n  x IN (1)",
    );
    expect(f("insert into t (a) values (1) on duplicate key update a = values(a)", o)).toBe(
      "INSERT INTO\n  t (a)\nVALUES\n  (1)\nON DUPLICATE KEY UPDATE\n  a = VALUES(a)",
    );
  });

  it("client-library and template placeholders stay one token", () => {
    expect(
      f(
        "select * from t where id = %s and n = %(name)s and w = {{ var }} and v = ${v} and m = #{m}",
      ),
    ).toBe(
      "SELECT\n  *\nFROM\n  t\nWHERE\n  id = %s\n  AND n = %(name)s\n  AND w = {{ var }}\n  AND v = ${v}\n  AND m = #{m}",
    );
    // A real modulo operator is still an operator.
    expect(f("select a % 2 from t")).toBe("SELECT\n  a % 2\nFROM\n  t");
  });

  it("CREATE TABLE gets one column per line", () => {
    expect(
      f(
        "create table if not exists users (id bigint primary key, name varchar(255) not null default '', constraint fk foreign key (org_id) references orgs (id) on delete set null) engine=InnoDB;",
        { dialect: "mysql" },
      ),
    ).toBe(
      [
        "CREATE TABLE IF NOT EXISTS users (",
        "  id BIGINT PRIMARY KEY,",
        "  name VARCHAR(255) NOT NULL DEFAULT '',",
        "  CONSTRAINT fk FOREIGN KEY (org_id) REFERENCES orgs (id) ON DELETE SET NULL",
        ") engine = InnoDB;",
      ].join("\n"),
    );
  });

  it("CREATE OR REPLACE, FOR UPDATE, BETWEEN … AND, ON CONFLICT stay together", () => {
    expect(f("create or replace view v as select a from t")).toBe(
      "CREATE OR REPLACE VIEW v AS\nSELECT\n  a\nFROM\n  t",
    );
    expect(f("select a from t where id = 1 for update")).toBe(
      "SELECT\n  a\nFROM\n  t\nWHERE\n  id = 1\nFOR UPDATE",
    );
    expect(f("select a from t where d between '2026-01-01' and '2026-12-31' and x = 1")).toBe(
      "SELECT\n  a\nFROM\n  t\nWHERE\n  d BETWEEN '2026-01-01' AND '2026-12-31'\n  AND x = 1",
    );
    expect(
      f("insert into t (id) values (1) on conflict (id) do update set a = 1", {
        dialect: "postgresql",
      }),
    ).toBe("INSERT INTO\n  t (id)\nVALUES\n  (1)\nON CONFLICT (id) DO UPDATE\nSET\n  a = 1");
  });

  it("a sign stays on its number", () => {
    expect(f("select a=-1, 1-1, a - -1 from t where delta < -5")).toBe(
      "SELECT\n  a = -1,\n  1 - 1,\n  a - -1\nFROM\n  t\nWHERE\n  delta < -5",
    );
    expect(minifySql("select a=-1 where b<-5").output).toBe("select a = -1 where b < -5");
    // Two signs never fuse into a -- comment.
    expect(f("select - -1, -(-1) from t")).toBe("SELECT\n  - -1,\n  -(-1)\nFROM\n  t");
    expect(minifySql("select - -1").output).toBe("select - -1");
  });

  it("UPPERCASE covers DDL and window words, never a name after a dot", () => {
    expect(f("alter table users add column age int after name")).toBe(
      "ALTER TABLE users ADD COLUMN age INT AFTER name",
    );
    expect(f("truncate table logs")).toBe("TRUNCATE TABLE logs");
    expect(f("select sum(x) over (rows between unbounded preceding and current row) from t")).toBe(
      "SELECT\n  sum(x) OVER (ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)\nFROM\n  t",
    );
    expect(f("select u.key, u.index, t.end from t")).toBe(
      "SELECT\n  u.key,\n  u.index,\n  t.end\nFROM\n  t",
    );
  });

  it("prose is reported as not SQL instead of 'formatted'", () => {
    expect(formatSql("Hello, this is not SQL at all.")).toMatchObject({
      valid: false,
      code: "no-statement",
    });
    expect(formatSql("where a = 1").valid).toBe(true);
  });

  it("every warning has a code the page can translate", () => {
    expect(formatSql("select 'abc").code).toBe("unterminated-string");
    expect(formatSql("select a /* x").code).toBe("unterminated-comment");
    expect(formatSql('select "abc').code).toBe("unterminated-ident");
    expect(formatSql("select [abc", { dialect: "sqlserver" }).code).toBe("unterminated-ident");
    expect(formatSql("select a[1 from t").code).toBe("unbalanced");
  });

  it("formatting its own output changes nothing", () => {
    const once = f(
      "select a, -- c\n b from t where x between 1 and 2 and y in (select id from u) order by a",
    );
    expect(f(once)).toBe(once);
  });
});

// PostgreSQL operators read in other dialects, and the layout notes.
describe("dialect operators and layout notes", () => {
  const f = (sql: string, o = {}) => formatSql(sql, o).output;
  const m = (sql: string, o = {}) => minifySql(sql, o).output;
  const others = ["standard", "mysql", "sqlserver"] as const;

  it("a variable after < is not read as PostgreSQL's <@ outside PostgreSQL", () => {
    for (const dialect of others) {
      expect(f("select a<@x", { dialect })).toBe("SELECT\n  a < @x");
      expect(m("select a<@x", { dialect })).toBe("select a < @x");
    }
    expect(
      f("select * from orders where created<@end and created>=@start", {
        dialect: "sqlserver",
      }),
    ).toBe("SELECT\n  *\nFROM\n  orders\nWHERE\n  created < @end\n  AND created >= @start");
    expect(f("select a<@b", { dialect: "postgresql" })).toBe("SELECT\n  a <@ b");
  });

  it("a ? placeholder before || or & stays a placeholder", () => {
    for (const dialect of [...others, "postgresql"] as const) {
      expect(f("select * from t where name like ?||'%'", { dialect })).toContain(
        "name LIKE ? || '%'",
      );
      expect(m("select '%'||?||'%'", { dialect })).toBe("select '%' || ? || '%'");
      expect(f("select flags&?&1", { dialect })).toBe("SELECT\n  flags & ? & 1");
    }
    // After a value in PostgreSQL, ?| and ?& are the jsonb key operators.
    expect(f("select d ?| array['a'], d?&array['b']", { dialect: "postgresql" })).toBe(
      "SELECT\n  d ?| ARRAY['a'],\n  d ?& ARRAY['b']",
    );
    expect(f("select d ?| array['a']", { dialect: "mysql" })).toContain("d ? | ARRAY['a']");
  });

  it("a placeholder written tight against an operator stays whole in every dialect", () => {
    const all = [...others, "postgresql"] as const;
    const cases: [string, string][] = [
      ["id=%s", "id = %s"],
      ["a>=%s", "a >= %s"],
      ["a<%s", "a < %s"],
      ["a||%s", "a || %s"],
      ["a+%s", "a + %s"],
      ["name=%(name)s", "name = %(name)s"],
      ["id=@id", "id = @id"],
      ["a>=@a", "a >= @a"],
      ["b<>@b", "b <> @b"],
      ["d+@d", "d + @d"],
      ["e||@e", "e || @e"],
      ["id=:name", "id = :name"],
      ["id=$1", "id = $1"],
      ["id=?", "id = ?"],
      ["b=#{b}", "b = #{b}"],
      ["c<>#{c}", "c <> #{c}"],
    ];
    for (const dialect of all) {
      for (const [input, want] of cases) {
        expect(f(`select * from t where ${input}`, { dialect })).toBe(
          `SELECT\n  *\nFROM\n  t\nWHERE\n  ${want}`,
        );
        expect(m(`select * from t where ${input}`, { dialect })).toBe(
          `select * from t where ${want}`,
        );
      }
    }
    expect(f("update t set a=%s,b=%s where id=%s", { dialect: "postgresql" })).toBe(
      "UPDATE\n  t\nSET\n  a = %s,\n  b = %s\nWHERE\n  id = %s",
    );
    expect(m("select * from t where id=@id and d+@d>0", { dialect: "postgresql" })).toBe(
      "select * from t where id = @id and d + @d > 0",
    );
    // Real PostgreSQL operators that end in @ still take a name after them.
    expect(m("select a<@b, s^@pre, doc@@q, c@-@p, x%y", { dialect: "postgresql" })).toBe(
      "select a <@ b, s ^@ pre, doc @@ q, c @-@ p, x % y",
    );
  });

  it("PostgreSQL reads a run of operator characters as one operator, as its lexer does", () => {
    expect(
      m("select v<#>w, v<+>w, j@?'$.a', s^@'a', p~=q, a=-1, b<>-1, c*-2, r-|-s, x=?", {
        dialect: "postgresql",
      }),
    ).toBe(
      "select v <#> w, v <+> w, j @? '$.a', s ^@ 'a', p ~= q, a = -1, b <> -1, c * -2, r -|- s, x = ?",
    );
    // Operator characters written together stay together in other dialects too.
    expect(m("select a<#>b, c~=d")).toBe("select a <#> b, c ~= d");
  });

  it("a minus with a blank after it is subtraction, also after a keyword-like name", () => {
    expect(f("select date - 1, x -1, -2")).toBe("SELECT\n  DATE - 1,\n  x - 1,\n  -2");
  });

  it("MySQL reads -- as a comment only before a blank", () => {
    expect(m("select 5--1, a from t", { dialect: "mysql" })).toBe("select 5 - -1, a from t");
    expect(m("select 5 -- c\n, a from t", { dialect: "mysql" })).toBe("select 5, a from t");
    expect(m("select 5--1, a from t")).toBe("select 5");
  });

  it("statements without a SELECT-style clause are not reported as 'no SQL'", () => {
    for (const sql of [
      "SHOW TABLES;",
      "desc users;",
      "start transaction;",
      "comment on table t is 'x';",
      "kill 42;",
      "lock tables t write;",
      "rename table a to b;",
    ]) {
      expect(formatSql(sql, { dialect: "mysql" }).valid).toBe(true);
    }
    expect(formatSql("DO $$ begin perform 1; end $$;", { dialect: "postgresql" }).valid).toBe(true);
    expect(formatSql("sel").code).toBe("no-statement");
  });

  it("a comment after a comma stays on the comma's line; one on its own line stays there", () => {
    expect(f("create table t (id int, -- the id\nname text)")).toBe(
      "CREATE TABLE t (\n  id INT, -- the id\n  name TEXT\n)",
    );
    expect(f("select a, -- first\nb\n-- own line\nfrom t")).toBe(
      "SELECT\n  a, -- first\n  b\n  -- own line\nFROM\n  t",
    );
  });

  it("MySQL SET('a', 'b') is a column type inside CREATE TABLE", () => {
    expect(f("create table t (s set('a','b'), z int)", { dialect: "mysql" })).toBe(
      "CREATE TABLE t (\n  s SET('a', 'b'),\n  z INT\n)",
    );
  });

  it("BETWEEN keeps its AND after a subquery", () => {
    expect(f("select 1 from t where x between (select 1) and 5 and y = 2")).toBe(
      "SELECT\n  1\nFROM\n  t\nWHERE\n  x BETWEEN (\n    SELECT\n      1\n  ) AND 5\n  AND y = 2",
    );
  });

  it("ALTER … SET, MERGE and trigger heads are not split into clauses", () => {
    expect(f("alter table t alter column c set not null")).toBe(
      "ALTER TABLE t ALTER COLUMN c SET NOT NULL",
    );
    expect(
      f(
        "merge into t using s on t.id=s.id when matched and s.x=1 then update set t.a=s.a when not matched then insert (id) values (s.id);",
        { dialect: "sqlserver" },
      ),
    ).toBe(
      "MERGE INTO t\nUSING s ON t.id = s.id\nWHEN MATCHED AND s.x = 1 THEN UPDATE\nSET\n  t.a = s.a\nWHEN NOT MATCHED THEN INSERT (id)\nVALUES\n  (s.id);",
    );
    expect(
      f("create trigger trg before insert or update of a on t for each row execute function f()", {
        dialect: "postgresql",
      }),
    ).toBe(
      "CREATE TRIGGER trg BEFORE INSERT OR UPDATE OF a ON t FOR EACH ROW EXECUTE FUNCTION f()",
    );
  });
});
