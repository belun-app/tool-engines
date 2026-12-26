import { describe, expect, it } from "vitest";
import { SQL_DIALECTS, type SqlDialect, formatSql, minifySql } from "./sql-formatter.js";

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

describe("CASE expressions", () => {
  it("a CASE with several branches gets a line per WHEN and ELSE, END under CASE", () => {
    expect(
      formatSql(
        "select id, case when a > 1 and b < 2 then 'x' when a < 0 or c = 1 then 'y' else 'z' end as c from t",
      ).output,
    ).toBe(
      [
        "SELECT",
        "  id,",
        "  CASE",
        "    WHEN a > 1 AND b < 2 THEN 'x'",
        "    WHEN a < 0 OR c = 1 THEN 'y'",
        "    ELSE 'z'",
        "  END AS c",
        "FROM",
        "  t",
      ].join("\n"),
    );
  });

  it("AND and OR inside a short CASE stay on its line", () => {
    expect(formatSql("select case when a and b then 1 end x from t").output).toBe(
      "SELECT\n  CASE WHEN a AND b THEN 1 END x\nFROM\n  t",
    );
  });

  it("a CASE inside a function call gets a line per branch too, END before the bracket", () => {
    expect(
      formatSql("select sum(case when s = 'a' then 1 when s = 'b' then 2 else 0 end) n from t")
        .output,
    ).toBe(
      [
        "SELECT",
        "  sum(CASE",
        "    WHEN s = 'a' THEN 1",
        "    WHEN s = 'b' THEN 2",
        "    ELSE 0",
        "  END) n",
        "FROM",
        "  t",
      ].join("\n"),
    );
    expect(formatSql("select max(case when a then 1 end) m from t").output).toBe(
      "SELECT\n  max(CASE WHEN a THEN 1 END) m\nFROM\n  t",
    );
  });

  it("with leading commas the branches and END line up under the item, not the comma", () => {
    const r = formatSql(
      "select a, case when b = 1 then 'x' when b = 2 then 'y' end c, sum(case when d then 1 when e then 2 end) s from t",
      { commaPosition: "leading" },
    );
    expect(r.output).toBe(
      [
        "SELECT",
        "  a",
        "  , CASE",
        "      WHEN b = 1 THEN 'x'",
        "      WHEN b = 2 THEN 'y'",
        "    END c",
        "  , sum(CASE",
        "      WHEN d THEN 1",
        "      WHEN e THEN 2",
        "    END) s",
        "FROM",
        "  t",
      ].join("\n"),
    );
  });

  it("thousands of unclosed CASEs are laid out in linear time and size", () => {
    const sql = `select ${"case when a then ".repeat(40_000)}1 from t`;
    const started = performance.now();
    const r = formatSql(sql);
    expect(performance.now() - started).toBeLessThan(3000);
    expect(r.output.startsWith("SELECT\n  CASE")).toBe(true);
    // Nesting deeper than 40 levels stays at the 40th indent.
    expect(r.output.length).toBeLessThan(sql.length * 100);
    const deepest = r.output
      .split("\n")
      .reduce((most, l) => Math.max(most, l.length - l.trimStart().length), 0);
    expect(deepest).toBe(80);
  });

  it("a nested CASE is laid out one level deeper and closes its own END", () => {
    expect(
      formatSql(
        "select case when a = 1 then case when b = 1 then 'x' when b = 2 then 'y' end else 'z' end from t",
      ).output,
    ).toBe(
      [
        "SELECT",
        "  CASE",
        "    WHEN a = 1 THEN CASE",
        "      WHEN b = 1 THEN 'x'",
        "      WHEN b = 2 THEN 'y'",
        "    END",
        "    ELSE 'z'",
        "  END",
        "FROM",
        "  t",
      ].join("\n"),
    );
  });
});

describe("comma position", () => {
  it("leading commas start each item's line in SELECT lists and CREATE TABLE", () => {
    const opts = { commaPosition: "leading" } as const;
    expect(formatSql("select a, b, c from t", opts).output).toBe(
      "SELECT\n  a\n  , b\n  , c\nFROM\n  t",
    );
    expect(formatSql("create table t (id int, name text)", opts).output).toBe(
      "CREATE TABLE t (\n  id INT\n  , name TEXT\n)",
    );
  });

  it("leading commas leave inline lists and commented commas alone", () => {
    const opts = { commaPosition: "leading" } as const;
    expect(formatSql("select f(a, b) from t where x in (1, 2)", opts).output).toBe(
      "SELECT\n  f(a, b)\nFROM\n  t\nWHERE\n  x IN (1, 2)",
    );
    expect(formatSql("select a, -- first\n b from t", opts).output).toBe(
      "SELECT\n  a, -- first\n  b\nFROM\n  t",
    );
  });

  it("minify ignores the comma position", () => {
    expect(minifySql("select a,\n b from t", { commaPosition: "leading" } as never).output).toBe(
      "select a, b from t",
    );
  });
});

describe("SQLite, Oracle and BigQuery", () => {
  it("lists every dialect the tokenizer knows", () => {
    expect(SQL_DIALECTS).toEqual([
      "standard",
      "mysql",
      "postgresql",
      "sqlserver",
      "sqlite",
      "oracle",
      "bigquery",
    ]);
  });

  it("BigQuery: double-quoted, raw, bytes and triple-quoted strings stay whole", () => {
    const r = formatSql("select r'\\d+' re, b'ab', \"it's\", '''two\nlines''', rb\"x\\y\" from t", {
      dialect: "bigquery",
    });
    expect(r.valid).toBe(true);
    expect(r.output).toContain("r'\\d+' re");
    expect(r.output).toContain('"it\'s"');
    expect(r.output).toContain("'''two\nlines'''");
    expect(r.output).toContain('rb"x\\y"');
  });

  it("BigQuery: an escaped quote does not end a string; # starts a comment", () => {
    const r = formatSql("select 'a\\'b' x # note\nfrom t", { dialect: "bigquery" });
    expect(r.output).toBe("SELECT\n  'a\\'b' x # note\nFROM\n  t");
    expect(r.valid).toBe(true);
  });

  it("BigQuery: ARRAY<…> and STRUCT<…> types, back-tick paths and QUALIFY", () => {
    expect(
      formatSql(
        "select cast(x as array<int64>) from `proj.ds.t` qualify row_number() over (order by d) = 1",
        { dialect: "bigquery" },
      ).output,
    ).toBe(
      [
        "SELECT",
        "  CAST(x AS ARRAY<int64>)",
        "FROM",
        "  `proj.ds.t`",
        "QUALIFY",
        "  row_number() OVER (ORDER BY d) = 1",
      ].join("\n"),
    );
    expect(
      formatSql("create table ds.t (tags array<string>, m struct<a string, b array<int64>>)", {
        dialect: "bigquery",
      }).output,
    ).toBe("CREATE TABLE ds.t (\n  tags ARRAY<string>,\n  m STRUCT<a string, b array<int64>>\n)");
  });

  it("BigQuery: a < comparison is still spaced out", () => {
    expect(formatSql("select a from t where a<b", { dialect: "bigquery" }).output).toBe(
      "SELECT\n  a\nFROM\n  t\nWHERE\n  a < b",
    );
  });

  it("Oracle: q'[…]' strings, # in names and :1 binds stay whole", () => {
    const r = formatSql(
      "select emp#, v$session.sid, q'[it's]', nq'{да}', q'!a'b!' from emp where id = :1 and n = :name",
      { dialect: "oracle" },
    );
    expect(r.valid).toBe(true);
    for (const piece of ["emp#", "v$session.sid", "q'[it's]'", "nq'{да}'", "q'!a'b!'"]) {
      expect(r.output).toContain(piece);
    }
    expect(r.output).toContain("id = :1\n  AND n = :name");
  });

  it("Oracle: an unclosed q-quote is reported", () => {
    expect(formatSql("select q'[abc from t", { dialect: "oracle" }).code).toBe(
      "unterminated-string",
    );
  });

  it("SQLite: [brackets], ?1, :1 and $name stay whole", () => {
    expect(
      formatSql("select [order], ?1, :1, $x from [my table] where a == 1", { dialect: "sqlite" })
        .output,
    ).toBe("SELECT\n  [order],\n  ?1,\n  :1,\n  $x\nFROM\n  [my table]\nWHERE\n  a == 1");
  });

  it("# is a temp table only in SQL Server and standard SQL", () => {
    expect(formatSql("select * from #t", { dialect: "sqlserver" }).output).toContain("  #t");
    expect(formatSql("select emp# from t", { dialect: "oracle" }).output).toContain("  emp#\n");
  });
});

describe("spacing details", () => {
  it("a schema-qualified table keeps the blank before its column list", () => {
    expect(formatSql("insert into s.t (a, b) values (1, 2)").output).toBe(
      "INSERT INTO\n  s.t (a, b)\nVALUES\n  (1, 2)",
    );
    expect(formatSql("create table s.t (a int)").output).toBe("CREATE TABLE s.t (\n  a INT\n)");
  });

  it("a PostgreSQL array slice keeps its colon tight and never becomes a parameter", () => {
    const r = formatSql("select arr[1:2], arr[lo:hi], arr[:3] from t where id = :id", {
      dialect: "postgresql",
    });
    expect(r.output).toBe(
      "SELECT\n  arr[1:2],\n  arr[lo:hi],\n  arr[:3]\nFROM\n  t\nWHERE\n  id = :id",
    );
    expect(formatSql(r.output, { dialect: "postgresql" }).output).toBe(r.output);
  });
});

describe("every dialect keeps every character of the query", () => {
  const samples: Record<SqlDialect, string> = {
    standard:
      "select a, case when b then 1 when c then 2 else 3 end x from s.t (a) where d between 1 and 2 and e = %s;",
    mysql: "insert into `t` (a) values ('it\\'s') on duplicate key update a = values(a) # note\n;",
    postgresql:
      "select data #>> '{a}', arr[1:2], x::int from t where tags @> array['x'] and body = $$ a; b $$;",
    sqlserver: "select top 5 N'да', @@rowcount, [a b] from #tmp where created<@end;",
    sqlite: "select [order], ?1, :1 from t where a == 1;",
    oracle: "select emp#, q'[it's]' from emp where id = :1 and rownum <= 10;",
    bigquery: "select r'\\d', \"x\", '''y''' from `p.d.t` where a = @a qualify x = 1;",
  };
  for (const dialect of SQL_DIALECTS) {
    it(`${dialect}: only blanks change with Preserve, in both layouts, and twice is once`, () => {
      const sql = samples[dialect];
      const squash = (s: string) => s.replace(/\s+/g, "");
      for (const commaPosition of ["trailing", "leading"] as const) {
        const r = formatSql(sql, { dialect, keywordCase: "preserve", commaPosition });
        expect(r.valid).toBe(true);
        expect(squash(r.output)).toBe(squash(sql));
        expect(
          formatSql(r.output, { dialect, keywordCase: "preserve", commaPosition }).output,
        ).toBe(r.output);
      }
      const m = minifySql(sql, { dialect, removeComments: false });
      expect(squash(m.output).replace(/\/\*note\*\//, "#note")).toBe(squash(sql));
    });
  }
});

describe("JOIN conditions", () => {
  it("an AND that continues a JOIN's ON goes one level under the JOIN", () => {
    expect(
      formatSql(
        "select * from a join b on b.id = a.id and b.x = 1 left join c on c.id = b.id where a.y = 2 and a.z = 3",
      ).output,
    ).toBe(
      [
        "SELECT",
        "  *",
        "FROM",
        "  a",
        "  JOIN b ON b.id = a.id",
        "    AND b.x = 1",
        "  LEFT JOIN c ON c.id = b.id",
        "WHERE",
        "  a.y = 2",
        "  AND a.z = 3",
      ].join("\n"),
    );
  });

  it("a joined subquery keeps its own AND layout and the ON after it", () => {
    expect(
      formatSql(
        "select * from a join (select id from b where p and q) s on s.id = a.id and s.k = 1",
      ).output,
    ).toBe(
      [
        "SELECT",
        "  *",
        "FROM",
        "  a",
        "  JOIN (",
        "    SELECT",
        "      id",
        "    FROM",
        "      b",
        "    WHERE",
        "      p",
        "      AND q",
        "  ) s ON s.id = a.id",
        "    AND s.k = 1",
      ].join("\n"),
    );
  });
});

describe("bind parameters and colons", () => {
  const binds = [
    ["select * from docs where docs match :q", "docs match :q"],
    ["select * from t order by a fetch first :n rows only", "FETCH FIRST :n ROWS ONLY"],
    ["select * from t order by a fetch first :1 rows only", "FETCH FIRST :1 ROWS ONLY"],
    ["select * from t where a rlike :re", "a rlike :re"],
    ["begin execute immediate :stmt using in :a, out :b; end;", "immediate :stmt"],
    ["begin execute immediate :stmt using in :a, out :b; end;", "out :b"],
  ] as const;
  for (const dialect of ["standard", "oracle", "sqlite", "postgresql"] as const) {
    it(`${dialect}: a :name or :1 bind after any word keeps its blank in format and minify`, () => {
      for (const [sql, kept] of binds) {
        expect(formatSql(sql, { dialect }).output).toContain(kept);
        expect(minifySql(sql, { dialect, keywordCase: "upper" }).output).toContain(kept);
      }
    });
  }

  it("a colon is a slice only inside brackets", () => {
    expect(
      formatSql("select a[1:2], b[i:j], c[:3], d[2:] from t", { dialect: "postgresql" }).output,
    ).toBe("SELECT\n  a[1:2],\n  b[i:j],\n  c[:3],\n  d[2:]\nFROM\n  t");
    expect(minifySql("select a[1:2] from t where x = :x and y = :1").output).toBe(
      "select a[1:2] from t where x = :x and y = :1",
    );
    expect(formatSql("select x::int, y from t").output).toContain("x::INT,");
  });

  it("psql :'var' and :\"var\" interpolations keep the colon on the quote", () => {
    const sql = "select * from :\"tbl\" where name = :'name'";
    expect(formatSql(sql, { dialect: "postgresql" }).output).toBe(
      "SELECT\n  *\nFROM\n  :\"tbl\"\nWHERE\n  name = :'name'",
    );
    expect(minifySql(sql, { dialect: "postgresql" }).output).toBe(sql);
  });

  it("a T-SQL label keeps its colon on the label", () => {
    expect(formatSql("label: select 1", { dialect: "sqlserver" }).output).toBe("label: SELECT 1");
  });

  it("Oracle substitution variables &name, &1 and &&name stay whole", () => {
    const r = formatSql("select * from t where id = &id and b = &1 and c = &&x", {
      dialect: "oracle",
    });
    expect(r.output).toContain("id = &id\n  AND b = &1\n  AND c = &&x");
    expect(minifySql("select a from t where id=&id", { dialect: "oracle" }).output).toBe(
      "select a from t where id = &id",
    );
  });
});

describe("BigQuery raw strings and table paths", () => {
  // In a raw string a backslash escapes nothing, but the quote after it does not end it.
  const raws = [
    String.raw`r"\"a  b\""`,
    String.raw`r'\'x  y\''`,
    String.raw`rb"\"q  w\""`,
    String.raw`r'''a \''' b  c'''`,
    String.raw`R"\\"`,
  ];
  it("a backslash-quote pair inside r'…', r\"…\", rb\"…\" and r'''…''' stays in the string", () => {
    for (const lit of raws) {
      const sql = `select regexp_contains(s, ${lit}) as c, 1 as d from t`;
      const f = formatSql(sql, { dialect: "bigquery" });
      expect(f.valid).toBe(true);
      expect(f.output).toContain(`regexp_contains(s, ${lit}) AS c`);
      expect(minifySql(sql, { dialect: "bigquery" }).output).toBe(sql);
    }
  });

  it("an unquoted project name with dashes stays one name in FROM and JOIN", () => {
    const r = formatSql(
      "select * from my-project-1.ds.events e join other-proj.ds.users u on u.id = e.uid where a-b > 1",
      { dialect: "bigquery" },
    );
    expect(r.output).toContain("my-project-1.ds.events e");
    expect(r.output).toContain("JOIN other-proj.ds.users u");
    expect(r.output).toContain("a - b > 1");
  });
});

describe("dialect clause words", () => {
  it("SQLite and MySQL INSERT OR IGNORE / OR REPLACE / IGNORE INTO stay one clause", () => {
    expect(formatSql("insert or ignore into t (a) values (1)", { dialect: "sqlite" }).output).toBe(
      "INSERT OR IGNORE INTO\n  t (a)\nVALUES\n  (1)",
    );
    expect(formatSql("insert or replace into t (a) values (1)", { dialect: "sqlite" }).output).toBe(
      "INSERT OR REPLACE INTO\n  t (a)\nVALUES\n  (1)",
    );
    expect(formatSql("insert ignore into t (a) values (1)", { dialect: "mysql" }).output).toBe(
      "INSERT IGNORE INTO\n  t (a)\nVALUES\n  (1)",
    );
  });

  it("Oracle START WITH / CONNECT BY PRIOR and FETCH FIRST start their own lines", () => {
    expect(
      formatSql(
        "select id from emp start with mgr is null connect by prior id = mgr order by id fetch first 10 rows only",
        { dialect: "oracle" },
      ).output,
    ).toBe(
      [
        "SELECT",
        "  id",
        "FROM",
        "  emp",
        "START WITH mgr IS NULL",
        "CONNECT BY PRIOR id = mgr",
        "ORDER BY",
        "  id",
        "FETCH FIRST 10 ROWS ONLY",
      ].join("\n"),
    );
  });

  it("FIRST, LAST, START and CONNECT alone are names and keep their case", () => {
    expect(
      formatSql("select first, last, start, connect from t order by a nulls last").output,
    ).toBe("SELECT\n  first,\n  last,\n  start,\n  connect\nFROM\n  t\nORDER BY\n  a NULLS LAST");
  });

  it("ClickHouse PREWHERE and ARRAY JOIN are laid out as clauses", () => {
    expect(
      formatSql("select a from events array join arr prewhere d = 1 where x = 2", {
        dialect: "mysql",
      }).output,
    ).toBe("SELECT\n  a\nFROM\n  events\n  ARRAY JOIN arr\nPREWHERE\n  d = 1\nWHERE\n  x = 2");
  });
});
