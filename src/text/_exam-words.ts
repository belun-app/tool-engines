/**
 * Word count by the rules of the Russian school exams, ЕГЭ and ОГЭ, which differ from what a
 * word processor counts. Sources (2026):
 *  - ФИПИ, «Методические рекомендации обучающимся… ЕГЭ 2026 года. Русский язык», pp. 6–7
 *    https://doc.fipi.ru/navigator-podgotovki/navigator-ege/MR_rus_yaz_ege_2026.pdf
 *  - ФИПИ, «Методические материалы для предметных комиссий… ОГЭ 2026. Русский язык»
 *    https://doc.fipi.ru/oge/dlya-predmetnyh-komissiy-subektov-rf/2026/mr_oge_russkiy_yazyk_2026.pdf
 *
 * Counted: every word, function words included; a hyphenated word is one; initials with a
 * surname are one word («А.С. Пушкин»). Not counted: figures («22 года» is one word),
 * punctuation, shortened words («т. д.»), service words such as the heading «Сочинение» or
 * «смотрите на обороте». A hero named by one letter («А.») is counted.
 *
 * What the code cannot see: crossed-out words, and a text that is half quotation or more
 * (the quotation is then left out of the count).
 */

import { splitWords } from "./_text-stats.js";

export type ExamSkip = "number" | "initials" | "abbreviation" | "sign" | "service";

export interface ExamCount {
  words: number;
  /** What was left out, in the order of the text. */
  skipped: { kind: ExamSkip; text: string }[];
}

/** Shortened words, written with a dot (lower case; the dot is required). */
const DOTTED = new Set(
  (
    "т д п е др пр г гг в вв н э ул стр с рис см ср напр руб коп тыс им проф акад гл табл " +
    "чел мин сек экз обл кв тов"
  ).split(" "),
);
/** Shortened words, written without a dot. */
const PLAIN = new Set("млн млрд кг км см мм мг га руб".split(" "));

const EDGE_START = /^[^\p{L}\p{Nd}]+/u;
const EDGE_END = /[^\p{L}\p{Nd}]+$/u;
/** A basic Latin or Russian letter, by code. */
function isLetter(c: number): boolean {
  return (
    (c >= 0x430 && c <= 0x44f) ||
    (c >= 97 && c <= 122) ||
    (c >= 0x410 && c <= 0x42f) ||
    (c >= 65 && c <= 90) ||
    c === 0x451 ||
    c === 0x401
  );
}

/** The longest entry of PLAIN. */
const PLAIN_MAX = 4;

/** А. / А.С. / А.-Б. — nothing but capital letters, each with a dot. */
const INITIALS = /^(?:\p{Lu}\.[-–]?)+$/u;
/** А.С.Пушкин — initials typed without a space. */
const CAPITALISED = /^\p{Lu}\p{Ll}/u;
/** т.д. / т.п. / т.е. / н.э. typed without a space. */
const DOTTED_RUN = /^(?:\p{Ll}\.){2,}$/u;
const SERVICE_LINE = /^(?:сочинение|изложение|(?:смотрите|смотри|см\.) на обороте)[.!]?$/iu;

/** The token without brackets and quotes around it, its own final dot kept. */
function bare(token: string): string {
  return token.replace(EDGE_START, "").replace(/[»”"'’)\],;:!?…]+$/u, "");
}

function isAbbreviation(token: string): boolean {
  const t = bare(token);
  if (DOTTED_RUN.test(t)) return true;
  if (t.endsWith(".") && DOTTED.has(t.slice(0, -1))) return true;
  return PLAIN.has(t.replace(/\.$/, ""));
}

/** Counts a text the way the ЕГЭ and ОГЭ experts are told to. */
export function countExamWords(text: string): ExamCount {
  const skipped: ExamCount["skipped"] = [];
  let words = 0;

  for (const line of text.split(/\r\n|\r|\n/)) {
    const tokens = splitWords(line);
    if (!tokens.length) continue;
    if (line.length < 60 && SERVICE_LINE.test(line.trim())) {
      skipped.push({ kind: "service", text: line.trim() });
      continue;
    }
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      // Most tokens are plain words: a letter at both ends, so no dot and no initials.
      if (
        isLetter(token.charCodeAt(0)) &&
        isLetter(token.charCodeAt(token.length - 1)) &&
        (token.length > PLAIN_MAX || !PLAIN.has(token))
      ) {
        words++;
        continue;
      }
      const core = token.replace(EDGE_START, "").replace(EDGE_END, "");
      if (core === "") {
        skipped.push({ kind: "sign", text: token });
      } else if (!/\p{L}/u.test(core)) {
        skipped.push({ kind: "number", text: core });
      } else if (INITIALS.test(bare(token))) {
        // Initials belong to the surname after them («А. С. Пушкин») or, when there are two,
        // before them («Пушкин А. С.»). A single «А.» on its own is a hero's name.
        let end = i;
        while (end + 1 < tokens.length && INITIALS.test(bare(tokens[end + 1]))) end++;
        const letters =
          tokens
            .slice(i, end + 1)
            .join("")
            .match(/\p{Lu}/gu)?.length ?? 0;
        const after = CAPITALISED.test((tokens[end + 1] ?? "").replace(EDGE_START, ""));
        const before =
          letters > 1 && i > 0 && CAPITALISED.test(tokens[i - 1].replace(EDGE_START, ""));
        if (after || before) {
          skipped.push({ kind: "initials", text: tokens.slice(i, end + 1).join(" ") });
        } else {
          words += end - i + 1;
        }
        i = end;
      } else if (isAbbreviation(token)) {
        skipped.push({ kind: "abbreviation", text: bare(token) });
      } else {
        words++;
      }
    }
  }
  return { words, skipped };
}
