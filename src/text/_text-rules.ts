/**
 * Mistakes a dictionary cannot see, found by rules: -тся/-ться, joined, hyphenated and
 * separate spelling, set phrases, the surest commas (Russian), and spacing, doubled words,
 * brackets, quotes, stray capitals and letters from the wrong alphabet (any language).
 *
 * Every rule prefers silence to a false alarm: a rule fires only on contexts where the
 * other reading is practically impossible, and lists the exceptions it knows. A text
 * without findings is therefore not proven correct — punctuation in particular.
 */

export type IssueKind = "spelling" | "usage" | "punctuation" | "typography";

export type RuleId =
  | "spelling"
  | "homoglyph"
  | "mixed-case"
  | "tsya-infinitive"
  | "tsya-person"
  | "hyphen"
  | "together"
  | "apart"
  | "ne-ni"
  | "case"
  | "word"
  | "comma-conjunction"
  | "comma-clause"
  | "comma-intro"
  | "double-space"
  | "space-before"
  | "space-after"
  | "repeat"
  | "capital"
  | "double-mark"
  | "bracket";

export const RULE_KIND: Readonly<Record<RuleId, IssueKind>> = {
  spelling: "spelling",
  homoglyph: "spelling",
  "mixed-case": "spelling",
  "tsya-infinitive": "usage",
  "tsya-person": "usage",
  hyphen: "usage",
  together: "usage",
  apart: "usage",
  "ne-ni": "usage",
  case: "usage",
  word: "usage",
  "comma-conjunction": "punctuation",
  "comma-clause": "punctuation",
  "comma-intro": "punctuation",
  "double-space": "typography",
  "space-before": "typography",
  "space-after": "typography",
  repeat: "typography",
  capital: "typography",
  "double-mark": "typography",
  bracket: "typography",
};

export interface TextIssue {
  kind: IssueKind;
  rule: RuleId;
  offset: number;
  length: number;
  /** The text at `offset`, as typed. */
  text: string;
  /** Replacements for `text`, best first; "" deletes it. Empty when there is no sure fix. */
  suggestions: string[];
  /** The word before, for showing an inserted comma in context; empty when not needed. */
  before: string;
  /** The first suggestion is a guess, not to be applied unseen. */
  unsure?: boolean;
  /** Suggestions not worked out yet (spelling only, see `CheckOptions.deadline`). */
  pending?: boolean;
}

/** Is this Russian word form in the dictionary? Without one, rules that need it stay silent. */
export type KnownWord = (word: string) => boolean;

/** Start and end of a word: a hyphen counts as part of it. */
const B = "(?<![\\p{L}\\p{N}_-])";
const E = "(?![\\p{L}\\p{N}_-])";
/** A gap between words on one line. Bounded, so a long run of spaces is not rescanned. */
const S = "[ \\t\\u00a0]{1,4}";

const isUpper = (s: string) => s === s.toUpperCase() && s !== s.toLowerCase();
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** `to` in the capitalisation of `from`. */
function sameCase(from: string, to: string): string {
  const letters = from.replace(/[^\p{L}]/gu, "");
  if (letters.length > 1 && isUpper(letters)) return to.toUpperCase();
  return isUpper(letters.charAt(0)) ? capitalize(to) : to;
}

const set = (words: string) => new Set(words.split(" "));
const alt = (words: string) => words.split(" ").join("|");

interface PhraseRule {
  rule: RuleId;
  /** Pattern without the outer word boundaries; `~` stands for a gap between words. */
  re: string;
  /** Replacements, best first; $1… are the groups. */
  to: string | string[];
  /** What must not stand right before / right after, as regex source. */
  notBefore?: string;
  notAfter?: string;
  /** What must follow. */
  after?: string;
}

const TIME_UNITS =
  "(?:секунды?|минуты?|часа|часов|дня|дней|суток|недели|недель|месяца|месяцев|квартала|полугода|" +
  "года|лет|века|веков|столетия|десятилетия|времени|срока|периода|вечера|утра|ночи|лета|зимы|" +
  "осени|весны|урока|занятия|матча|разговора|встречи|сезона|урока)";
const BEFORE_UNIT =
  "(?:~(?:всего|всей|этого|этой|этих|одного|одной|двух|трёх|трех|четырёх|четырех|пяти|шести|" +
  "семи|восьми|девяти|десяти|нескольких|многих|последнего|последней|последних|следующего|" +
  "следующей|следующих|ближайшего|ближайшей|ближайших|целого|целой|первого|первой|первых|" +
  "рабочего|рабочих|календарных|учебного|длительного|долгого|некоторого|\\d{1,4})){0,3}";

const COMPARATIVES = alt(
  "лучше хуже больше меньше выше ниже раньше позже быстрее медленнее дороже дешевле легче " +
    "сложнее проще сильнее слабее интереснее важнее удобнее красивее",
);

const CLOTHES = alt(
  "куртку шапку пальто платье штаны брюки джинсы футболку рубашку кофту свитер обувь ботинки " +
    "туфли сапоги кроссовки носки колготки шарф перчатки варежки очки маску кольцо шлем костюм " +
    "халат форму юбку пижаму тапочки галстук",
);

const PHRASES: readonly PhraseRule[] = [
  // Through a hyphen.
  { rule: "hyphen", re: "из~(за|под)", to: "из-$1" },
  {
    rule: "hyphen",
    re: `(${alt(
      "кто что кого чего кому чему кем чем ком какой какая какое какие какого каких какому каким " +
        "какую каком какими как где куда откуда когда почему зачем чей сколько",
    )})~нибудь`,
    to: "$1-нибудь",
  },
  {
    rule: "hyphen",
    re: `(${alt(
      "кто какой какая какое какие какого каких какому каким какую каком какими почему зачем откуда",
    )})~то`,
    to: "$1-то",
    notAfter: "(?:,|~(?:же|самое|что|ли|есть)(?!\\p{L}))",
  },
  { rule: "hyphen", re: "(вс[её]|опять|довольно|так)~таки", to: "$1-таки" },
  {
    rule: "hyphen",
    re: `по~(${alt(
      "русски английски немецки французски испански итальянски китайски японски польски " +
        "украински белорусски казахски турецки человечески дружески детски",
    )})`,
    to: "по-$1",
  },
  { rule: "hyphen", re: "по~(моему|твоему|вашему|нашему|видимому)", to: "по-$1", after: "," },
  {
    rule: "hyphen",
    re: "во~(первых|вторых)",
    to: "во-$1",
    after: "(?:,|~(?:не|это|я|мы|вы|он|она|они|мне|нам|вам|ему|ей|им|у|нужно|надо)(?!\\p{L}))",
  },
  { rule: "hyphen", re: "в~(третьих|четв[её]ртых|пятых)", to: "в-$1", after: "," },
  {
    rule: "hyphen",
    re: `пол~(${alt("лимона яблока апельсина арбуза огурца литра лица листа одиннадцатого")})`,
    to: "пол-$1",
  },
  {
    rule: "hyphen",
    re: `кое~(${alt("кто что кого чего кому чему кем чем как где куда какой какая какие каких")})`,
    to: "кое-$1",
  },
  // In one word.
  {
    rule: "together",
    re: `пол~(${alt(
      "часа года дня ночи века минуты секунды метра километра килограмма стакана ложки пути " +
        "страницы сотни тысячи миллиона часика",
    )})`,
    to: "пол$1",
  },
  {
    rule: "together",
    re: "не~смотря~на",
    to: "несмотря на",
    notAfter: `~(?:${alt(
      "меня него неё нее них тебя нас вас себя друг часы экран дорогу телефон собеседника календарь",
    )})(?!\\p{L})`,
  },
  { rule: "together", re: "не~взирая~на", to: "невзирая на" },
  { rule: "together", re: "в~последствии", to: "впоследствии" },
  { rule: "together", re: "в~кратце", to: "вкратце" },
  {
    rule: "together",
    re: "в~виду~(того|отсутствия|болезни|невозможности|необходимости)",
    to: "ввиду $1",
  },
  { rule: "together", re: `на~много~(${COMPARATIVES})`, to: "намного $1" },
  {
    rule: "together",
    re: `по~(${alt("больше лучше меньше ближе дальше раньше позже чаще реже проще быстрее дешевле громче тише")})`,
    to: "по$1",
    notAfter: "~(?:чем|половины)(?!\\p{L})",
  },
  {
    rule: "together",
    re: "(для|вместо|ради|кроме|без|из-за)~того~что~бы",
    to: "$1 того чтобы",
  },
  {
    rule: "together",
    re: "по~этому",
    to: "поэтому",
    after: "~(?:мы|я|он|она|они|вы|ты|пришлось|решил\\p{L}{0,3})(?!\\p{L})",
  },
  // In separate words.
  {
    rule: "apart",
    re: "(име(?:ть|ю|ешь|ет|ем|ете|ют|л|ла|ли|я)|имей(?:те)?)~ввиду",
    to: "$1 в виду",
  },
  {
    rule: "apart",
    re: "(име(?:ть|ю|ешь|ет|ем|ете|ют|л|ла|ли|я)|имей(?:те)?)~(это|вас|тебя|его|её|их)~ввиду",
    to: "$1 $2 в виду",
  },
  { rule: "apart", re: "тоже~самое", to: "то же самое" },
  { rule: "apart", re: "одно~и~тоже", to: "одно и то же" },
  { rule: "apart", re: "в~тоже~время", to: "в то же время" },
  { rule: "apart", re: "точно~также", to: "точно так же" },
  {
    rule: "apart",
    re: "также~как",
    to: "так же как",
    notBefore: "(?:а|известн\\p{L}{2,3}|называ\\p{L}{2,4}|называемого)~",
  },
  { rule: "apart", re: "так-(же|как)", to: "так $1" },
  { rule: "apart", re: "то-есть", to: "то есть" },
  { rule: "apart", re: "то-же", to: ["то же", "тоже"] },
  { rule: "apart", re: "что-бы", to: ["чтобы", "что бы"] },
  { rule: "apart", re: "(потому|оттого)-что", to: "$1 что" },
  { rule: "apart", re: "(как|что)-будто", to: "$1 будто" },
  { rule: "apart", re: "(как|если|хотя|кто|где|лишь)-бы", to: "$1 бы" },
  { rule: "apart", re: "вс[её]-(равно|время)", to: "всё $1" },
  { rule: "apart", re: "в-(общем|целом|принципе|течение)", to: "в $1" },
  { rule: "apart", re: "может-быть", to: "может быть" },
  { rule: "apart", re: "друг-(друга|другу|другом)", to: "друг $1" },
  { rule: "apart", re: "до-свидания", to: "до свидания" },
  // Case after a preposition.
  { rule: "case", re: `в~течении(?=${BEFORE_UNIT}~${TIME_UNITS}(?!\\p{L}))`, to: "в течение" },
  {
    rule: "case",
    re: `в~продолжении(?=${BEFORE_UNIT}~${TIME_UNITS}(?!\\p{L}))`,
    to: "в продолжение",
  },
  {
    rule: "case",
    re: "в~заключении(?=~(?:хочу|хочется|хотелось|следует|отмечу|отметим|скажу|добавлю)(?!\\p{L}))",
    to: "в заключение",
  },
  { rule: "case", re: "по~приезду", to: "по приезде" },
  {
    rule: "case",
    re: "по~(окончани|прибыти|завершени|истечени|возвращени)ю",
    to: "по $1и",
    notAfter: "~(?:слова|глагола|существительного|прилагательного)(?!\\p{L})",
  },
  { rule: "case", re: "согласно~(приказ|договор|закон|график|план|устав)а", to: "согласно $1у" },
  { rule: "case", re: "согласно~расписания", to: "согласно расписанию" },
  { rule: "case", re: "согласно~правил", to: "согласно правилам" },
  { rule: "case", re: "согласно~данных", to: "согласно данным" },
  {
    rule: "case",
    re: "согласно~(постановлени|распоряжени|положени|решени|требовани|соглашени|заявлени)я",
    to: "согласно $1ю",
  },
  { rule: "case", re: "до~свидание", to: "до свидания" },
  {
    rule: "case",
    re: "(опла(?:тить|чивать|тите|тил|тила|тили|чу|чиваю|чивает))~за~(проезд|обучение|квартиру|услуги|заказ|покупку|товар|доставку|интернет|сч[её]т)",
    to: "$1 $2",
  },
  // Не and ни.
  { rule: "ne-ni", re: "не~разу", to: "ни разу" },
  { rule: "ne-ni", re: "не~при~ч[её]м", to: "ни при чём" },
  { rule: "ne-ni", re: "бы~то~не~(был|была|было|были|стало)", to: "бы то ни $1" },
  // Words outside the literary norm that the dictionary nevertheless lists.
  { rule: "word", re: "придти", to: "прийти" },
  { rule: "word", re: "ихн(?:ий|яя|ее|ие|его|ей|им|их|ими|юю|ему)", to: "их" },
  { rule: "word", re: "ложить", to: "класть" },
  { rule: "word", re: "ложит", to: "кладёт" },
  { rule: "word", re: "ложат", to: "кладут" },
  { rule: "word", re: "ложил(а|и|о|)", to: "клал$1" },
  { rule: "word", re: `более~(${COMPARATIVES})`, to: "$1" },
  {
    rule: "word",
    re: `о(де(?:ть|л|ла|ли|ну|нет|нешь|нут|нь|ньте|вать|ваю|вает|вают|вал|вала|вали))(?=~(?:(?:свою|своё|свои|новую|новое|новые|т[её]плую|т[её]плые)~)?(?:${CLOTHES})(?!\\p{L}))`,
    to: "на$1",
  },
  {
    rule: "word",
    re: "игра(ет|ют|ть|л|ла|ло|ли)(?=~(?:(?:большое|важное|огромное|главное|решающее|особое)~)?значение(?!\\p{L}))",
    to: "име$1",
  },
];

const gaps = (s: string) => s.replace(/~/g, S);

const COMPILED = PHRASES.map((p) => ({
  rule: p.rule,
  to: typeof p.to === "string" ? [p.to] : p.to,
  re: new RegExp(
    B +
      (p.notBefore ? `(?<!${gaps(p.notBefore)})` : "") +
      gaps(p.re) +
      E +
      (p.notAfter ? `(?!${gaps(p.notAfter)})` : "") +
      (p.after ? `(?=${gaps(p.after)})` : ""),
    "giu",
  ),
}));

/** Words after which the verb is an infinitive: «нужно учиться», «не могу дождаться». */
const MODALS = set(
  "могу можешь можем можете могут мог могла могло могли смогу сможешь сможет сможем сможете " +
    "смогут смог смогла смогли надо нужно можно нельзя необходимо пора хочу хочешь хочет хотим " +
    "хотите хотят хотел хотела хотели хочется хотелось буду будешь будет будем будете будут " +
    "должен должна должно должны стал стала стали начал начала начали начинает начинают начну " +
    "начнёт начнет начнут перестал перестала перестали продолжает продолжают продолжал пытаюсь " +
    "пытается пытаются пытался пыталась пытались собираюсь собирается собираются собирался решил " +
    "решила решили умею умеет умеют умел умела люблю любит любят любил любила стараюсь старается " +
    "стараются готов готова готовы обязан обязана обязаны пришлось придётся придется приходится " +
    "давай давайте чтобы удалось удаётся удается советую рекомендую рекомендуется прошу разрешается запрещается следует",
);
/** What may stand between the modal and its infinitive. */
const BETWEEN = set(
  "не бы ли ещё еще уже всегда тоже быстро хорошо часто снова больше только просто дальше лучше " +
    "так легко самостоятельно нормально потом сразу скоро обязательно постоянно спокойно усердно " +
    "серьёзно серьезно вместе мне тебе ему ей нам вам им",
);
/** «может» is also a parenthesis («завтра, может, получится»): only after these is it a verb. */
const MAY_SUBJECT = set("не он она оно кто никто каждый человек ребёнок ребенок");
const PERSON = set("он она оно они");
const DATIVE = set("мне тебе ему ей нам вам им");
const DATIVE_VERBS = set("нравиться сниться понравиться присниться");
const INTENSIFIER = set("не очень всегда тоже так больше всё все это совсем уже ещё еще часто");
/** Any of these in the clause means the -ться form may well be an infinitive. */
const NEEDS_INFINITIVE =
  /^(?:мог|мож|смо|хо[тч]|бу[дт]|долж|над|нуж|нел|стал|стан|нач|пыта|уме|собир|реш|люб|продолж|перест|готов|пош|поех|при[шехйд]|отказ|привы|бо[ия]|бро|обяз|стара|пора|уч|дав|меша|помо|прос|запре|разреш|оста|поб|уш|уех|спеш|мечт|план|жела|намер|ст[оы]|смысл|вын|заст|забы|велел|приказ|предл|обещ|соглас|спосо|рад|мастер|лен)/;

/** Words that start another clause even when the comma before them is missing. */
const CLAUSE_START = set("но а зато что чтобы если потому хотя когда поэтому");

interface Word {
  text: string;
  lower: string;
  at: number;
  end: number;
}

const WORDS = /[\p{L}\p{M}]+(?:[-’'][\p{L}\p{M}]+)*/gu;

/** Everything that is decided word by word: -тся/-ться and doubled words. */
function wordRules(text: string, known: KnownWord | undefined, add: Add): void {
  const words: Word[] = [];
  for (const m of text.matchAll(WORDS)) {
    words.push({
      text: m[0],
      lower: m[0].toLowerCase(),
      at: m.index,
      end: m.index + m[0].length,
    });
  }
  /** Only spaces between the words `i` and `i + 1`? */
  const adjoins = (i: number) => {
    const a = words[i];
    const b = words[i + 1];
    if (!a || !b || b.at - a.end > 4) return false;
    return /^[^\S\r\n]+$/.test(text.slice(a.end, b.at));
  };
  const clauseHasModal = (i: number) => {
    for (let k = i, n = 0; k > 0 && n < 8 && adjoins(k - 1); k--, n++) {
      if (CLAUSE_START.has(words[k - 1].lower)) break;
      if (NEEDS_INFINITIVE.test(words[k - 1].lower)) return true;
    }
    for (let k = i, n = 0; n < 8 && adjoins(k); k++, n++) {
      if (CLAUSE_START.has(words[k + 1].lower)) break;
      if (NEEDS_INFINITIVE.test(words[k + 1].lower)) return true;
    }
    return false;
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (known && w.lower.endsWith("тся") && w.lower.length > 4) {
      const infinitive = `${w.text.slice(0, -2)}${isUpper(w.text) ? "ЬСЯ" : "ься"}`;
      let k = i - 1;
      for (let n = 0; n < 2 && k >= 0 && adjoins(k) && BETWEEN.has(words[k].lower); n++) k--;
      const head = k >= 0 && adjoins(k) ? words[k].lower : "";
      const modal =
        MODALS.has(head) ||
        (head === "может" && adjoins(k - 1) && MAY_SUBJECT.has(words[k - 1].lower));
      if (modal && known(infinitive.toLowerCase())) {
        add("tsya-infinitive", w.at, w.end, [infinitive]);
      }
    } else if (known && w.lower.endsWith("ться") && w.lower.length > 5 && i > 0) {
      const person = `${w.text.slice(0, -3)}${isUpper(w.text) ? "СЯ" : "ся"}`;
      let k = i - 1;
      for (let n = 0; n < 2 && k >= 0 && adjoins(k) && INTENSIFIER.has(words[k].lower); n++) k--;
      const head = k >= 0 && adjoins(k) ? words[k].lower : "";
      const subject =
        PERSON.has(head) || (DATIVE.has(head) && DATIVE_VERBS.has(w.lower.replace("ё", "е")));
      if (subject && !clauseHasModal(i) && known(person.toLowerCase())) {
        add("tsya-person", w.at, w.end, [person]);
      }
    }
    // «в в», «что что», "the the" — but not «да да», "had had".
    const next = words[i + 1];
    const column = next !== undefined && text.slice(w.end, next.at).includes("\t");
    if (next && next.lower === w.lower && !column && adjoins(i) && !REPEAT_OK.has(w.lower)) {
      const single = w.text.length === 1;
      const initial = single && text[next.end] === "."; // «Брокгауза и И. А. Ефрона»
      if (!initial && (!single || /^[авиксоуяa]$/i.test(w.text)))
        add("repeat", w.end, next.end, [""]);
    }
  }
}

const REPEAT_OK = set(
  "чуть еле едва очень долго далеко ну да нет вот так ха хи хе бла ой ай ох ах эх тик тук много мало " +
    "давно скоро быстро тихо больше дальше все всё ждал ждала шёл шел иди стой ля ку мяу гав " +
    "синий тихий белый огромный had that bye so very ha no blah knock is do",
);

type Add = (
  rule: RuleId,
  start: number,
  end: number,
  suggestions: string[],
  before?: string,
) => void;

/** The word that ends at `end`, read backwards (at most 30 letters). */
function wordBefore(text: string, end: number): string {
  let i = end;
  while (i > 0 && end - i < 30 && /[\p{L}\p{M}-]/u.test(text[i - 1])) i--;
  return text.slice(i, end);
}

/** A gap after a word, a closing quote or a bracket: no mark stands there. */
const AFTER_WORD = "(?<=[\\p{L}\\p{N}»”)])";

const CONJUNCTION = new RegExp(`${AFTER_WORD}(${S})(но|а|зато)(?=${S}[\\p{L}«"\\d])`, "gu");
const NOT_BEFORE_A = set(
  "вариант буква букву буквы буквой пункт пункта пункте подпункт группа группы витамин витамина " +
    "гепатит класс класса класс класса от до на и или а но литера литеру точка точки да у к с в о " +
    "серии серия корпус квартира школа",
);
const NOT_BEFORE_NO = set("и или но а никаких одно это все всё своё свое есть без да");

const CLAUSE = new RegExp(
  `${AFTER_WORD}(${S})(чтобы|потому${S}что|если|хотя)(?=${S}[\\p{L}«"\\d])`,
  "gu",
);
const NOT_BEFORE_CLAUSE = set(
  "и или а но да не ни только лишь именно даже того тем затем вместо для так то что как разве " +
    "особенно просто отчасти может возможно вероятно видимо наверное хотя если чтобы бы ли же чем однако " +
    "потому когда это лишь едва пусть как-то ведь всё все " +
    "достаточно исключительно главным скорее ну вот",
);

const PREPOSITION = alt(
  "в во на с со у к ко о об от из за по до для без при под над через про между после перед из-за",
);
const WHICH = new RegExp(
  `${AFTER_WORD}(${S})((?:(?:${PREPOSITION})${S})?котор(?:ый|ая|ое|ые|ую|ого|ой|ому|ым|ом|ых|ыми))(?=${S}[\\p{L}«"\\d])(?!${S}(?:раз|час|год|день|месяц|неделю|по|из)(?!\\p{L}))`,
  "gu",
);
const NOT_BEFORE_WHICH = set("и или а но да не только лишь уже ещё еще это вот именно");

const THAT = new RegExp(
  `${B}(${alt(
    "думаю считаю знаю надеюсь уверен уверена уверены говорят сказал сказала сказали понимаю понял " +
      "поняла вижу помню верю полагаю известно очевидно понятно жаль рад рада оказалось думает " +
      "считает знает говорит считают знают утверждает сообщаем сообщаю напоминаем напоминаю " +
      "надеемся считаем думаем знаем понимаем решил решила узнал узнала написал написала",
  )})(${S})что(?=${S}\\p{L})(?!${S}(?:попало|угодно|ли|бы|же|то|за|ж|почём|нибудь|либо)(?!\\p{L}))`,
  "giu",
);

const INTRO = new RegExp(
  `(?<=^|[.!?…][ \\t]{1,3}|[.!?…]»[ \\t]{1,3})(${[
    "во-первых",
    "во-вторых",
    "в-третьих",
    "к~сожалению",
    "к~счастью",
    "к~примеру",
    "например",
    "кстати",
    "итак",
    "как~правило",
    "короче~говоря",
    "честно~говоря",
    "откровенно~говоря",
    "иначе~говоря",
    "кстати~говоря",
    "по-моему",
    "по-видимому",
    "безусловно",
    "конечно",
    "вероятно",
    "наверное",
    "скорее~всего",
  ]
    .map(gaps)
    .sort((a, b) => b.length - a.length)
    .join(
      "|",
    )})(?=${S}\\p{L})(?!${S}(?:же|ли|бы|и|а|но|говоря|сказать|нет|да|не${S}может|если|когда|пришлось|пришёлся|пришлась)(?!\\p{L}))`,
  "gimu",
);

const MID_INTRO = new RegExp(
  `${AFTER_WORD}${S}(к${S}(?:сожалению|счастью))${S}(?=[\\p{L}«])`,
  "gu",
);

/** Commas that are certain enough to ask for. */
function commaRules(text: string, add: Add): void {
  for (const m of text.matchAll(CONJUNCTION)) {
    const prev = wordBefore(text, m.index);
    const low = prev.toLowerCase();
    if (m[2] === "а") {
      // A letter of the alphabet («вариант а», «б а в») rather than a conjunction.
      if (
        NOT_BEFORE_A.has(low) ||
        prev.length < 2 ||
        /[\d]$/.test(text.slice(0, m.index).slice(-1))
      )
        continue;
    } else if (NOT_BEFORE_NO.has(low)) continue;
    add("comma-conjunction", m.index, m.index + m[0].length, [`, ${m[2]}`], prev);
  }
  for (const m of text.matchAll(CLAUSE)) {
    const prev = wordBefore(text, m.index);
    if (NOT_BEFORE_CLAUSE.has(prev.toLowerCase())) continue;
    if (
      m[2] === "хотя" &&
      /^[^\S\r\n]+(?:бы|и)(?!\p{L})/u.test(
        text.slice(m.index + m[0].length, m.index + m[0].length + 8),
      )
    )
      continue;
    add("comma-clause", m.index, m.index + m[0].length, [`, ${m[2]}`], prev);
  }
  for (const m of text.matchAll(WHICH)) {
    const prev = wordBefore(text, m.index);
    if (NOT_BEFORE_WHICH.has(prev.toLowerCase())) continue;
    // «, один из которых», «дом, крыша которого»: the comma already stands a few words before.
    const clause = text.slice(Math.max(0, m.index - 60), m.index);
    if (/[,;:(—–-]\s*(?:[^\s,;:(—–]{1,20}\s+){0,2}[^\s,;:(—–]{1,20}$/.test(clause)) continue;
    // «которого», «которых» after a noun depend on it («крыша которого»): no comma between.
    if (!/[^\S\r\n]/.test(m[2]) && !/^котор(?:ый|ая|ое|ые|ую)$/.test(m[2])) continue;
    add("comma-clause", m.index, m.index + m[0].length, [`, ${m[2]}`], prev);
  }
  for (const m of text.matchAll(THAT)) {
    const at = m.index + m[1].length;
    add("comma-clause", at, m.index + m[0].length, [", что"], m[1]);
  }
  for (const m of text.matchAll(INTRO)) {
    add("comma-intro", m.index, m.index + m[0].length, [`${m[0]},`]);
  }
  for (const m of text.matchAll(MID_INTRO)) {
    const prev = wordBefore(text, m.index);
    if (prev.toLowerCase() === "а") continue;
    add("comma-intro", m.index, m.index + m[0].length, [`, ${m[1]}, `], prev);
  }
}

/** Abbreviations after which a sentence need not end. */
const ABBREVIATIONS = set(
  "тыс млн млрд трлн руб коп стр табл рис илл гл ред изд соч см ср напр например др пр проч обл " +
    "пос дер пер просп наб корп тел доб доп акад проф доц инж мин макс кв куб шт экз обр гор " +
    "нач кон сер англ нем франц лат греч рус сокр прим etc vs approx dept inc ltd fig min max est " +
    "pers mrs misc incl испр крат сост вступ совр долл букв кит яп араб лит нид устар предисл гос науч моск чел атм след " +
    "спец полит техн хим физ мат мед юр ист геогр раст букв досл перен разг прост посл лат",
);

/** The line around `at`, at most 200 characters each way. */
function lineAt(text: string, at: number): string {
  const before = text.slice(Math.max(0, at - 200), at);
  const after = text.slice(at, at + 200);
  return before.slice(before.lastIndexOf("\n") + 1) + (after.split("\n", 1)[0] ?? "");
}

/** Spacing, marks and brackets; the same in every language. */
function typographyRules(text: string, isWord: KnownWord, add: Add): void {
  for (const m of text.matchAll(/(?<=\S)[^\S\r\n]{2,}(?=\S)/gu)) {
    if (/\t/.test(m[0])) continue; // columns
    const next = text[m.index + m[0].length];
    if (/[,;.!?:»]/.test(next)) continue; // space-before removes it whole
    add("double-space", m.index, m.index + m[0].length, [" "]);
  }
  // «слово ,» — but not « :)», « .5», « ...».
  for (const m of text.matchAll(
    /(?<=[\p{L}\p{N}»”")])[^\S\r\n]+([,;!?:](?![)(\-DPdp:/|])|\.(?=\s|$))/gu,
  )) {
    // « : » and « ; » are correct in bibliographies (ГОСТ 7.1).
    if (/[:;]/.test(m[1]) && /\/\/|ISBN|\[|\. — /.test(lineAt(text, m.index))) continue;
    // «слово ,слово»: the space belongs on the other side.
    const tight = /\p{L}/u.test(text[m.index + m[0].length] ?? "") ? " " : "";
    add("space-before", m.index, m.index + m[0].length, [m[1] + tight], wordBefore(text, m.index));
  }
  for (const m of text.matchAll(/(?<=«|(?<![:;=(-])\()[^\S\r\n]+(?=[\p{L}\p{N}])/gu)) {
    add("space-before", m.index, m.index + m[0].length, [""]);
  }
  for (const m of text.matchAll(/(?<=[\p{L}\p{N}])[^\S\r\n]+(?=»)/gu)) {
    add("space-before", m.index, m.index + m[0].length, [""]);
  }
  // «слово,слово», «дом.Он».
  for (const m of text.matchAll(
    /(?<=\p{L}{2}|\p{Script=Cyrillic})([,;!?])(?=\p{Script=Cyrillic}|\p{L}{2})/gu,
  )) {
    add("space-after", m.index, m.index + 1, [`${m[1]} `], wordBefore(text, m.index));
  }
  for (const m of text.matchAll(/(?<=\p{Script=Cyrillic}{2}):(?=\p{Script=Cyrillic})/gu)) {
    add("space-after", m.index, m.index + 1, [": "], wordBefore(text, m.index));
  }
  for (const m of text.matchAll(/(?<=\p{Ll}{3})\.(?=\p{Lu}(?:\p{Ll}|[^\S\r\n]\p{Ll}))/gu)) {
    if (wordBefore(text, m.index) === "Яндекс") continue;
    add("space-after", m.index, m.index + 1, [". "], wordBefore(text, m.index));
  }
  // A sentence that starts with a small letter.
  for (const m of text.matchAll(/(?<=\p{Ll}{3})\.[^\S\r\n]{1,3}(?=\p{Ll}{2}|[авиксоуя][ \t])/gu)) {
    const prev = wordBefore(text, m.index).toLowerCase();
    // Only after a real word: «ср. лит. mazgas» is a chain of abbreviations.
    if (ABBREVIATIONS.has(prev) || !isWord(prev)) continue;
    const at = m.index + m[0].length;
    const word = /^[\p{L}\p{M}'’-]{1,40}/u.exec(text.slice(at, at + 40))?.[0] ?? "";
    // iPhone, eBay: a name that is meant to start small.
    if (!word || word !== word.toLowerCase() || text[at + word.length] === ".") continue;
    if (/\p{Script=Latin}/u.test(word) && /\p{Script=Cyrillic}/u.test(prev)) continue;
    add("capital", at, at + word.length, [capitalize(word)]);
  }
  // «,,», «..», «, .» — an ellipsis and "!!" are left alone.
  for (const m of text.matchAll(
    /(?<=[\p{L}\p{N}»")])(?:,(?:[ \t]?,)+|\.\.(?![./\\])|;[ \t]?;|,[ \t]?\.(?!\.))/gu,
  )) {
    const prev = wordBefore(text, m.index);
    // «1924 г..», «изд..», «−5..−10», «.su, .ru»: not a slip, or not the end of a sentence.
    if (m[0].endsWith(".")) {
      if (prev.length < 4 || !isWord(prev)) continue;
      if (/[\p{L}\p{N}]/u.test(text[m.index + m[0].length] ?? "")) continue;
    }
    const fix = m[0].endsWith(".") ? "." : m[0][0];
    add("double-mark", m.index, m.index + m[0].length, [fix], prev);
  }
  // «Wait..what»: neither a full stop nor an ellipsis. «1..10» and «a..b» are ranges.
  for (const m of text.matchAll(/(?<=\p{L}{3})\.\.(?=\p{L}{3})/gu)) {
    const prev = wordBefore(text, m.index);
    const at = m.index + m[0].length;
    const next = /^\p{L}{1,40}/u.exec(text.slice(at, at + 40))?.[0] ?? "";
    if (!isWord(prev) || !isWord(next)) continue;
    const fixes = isUpper(next.charAt(0)) ? [". ", "... "] : ["... ", ". "];
    add("double-mark", m.index, at, fixes, prev);
  }
  bracketRule(text, add);
  quoteRule(text, add);
}

/** The first bracket or quote of each kind that has no pair. */
function bracketRule(text: string, add: Add): void {
  const open = { "(": [] as number[], "«": [] as number[], "[": [] as number[] };
  const pair: Record<string, keyof typeof open> = { ")": "(", "»": "«", "]": "[" };
  let strayQuote = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(" || c === "«" || c === "[") {
      if (c === "(" && /[:;=-]/.test(text[i - 1] ?? "")) continue; // :(
      open[c].push(i);
    } else if (c === ")" || c === "»" || c === "]") {
      const stack = open[pair[c]];
      if (stack.length) stack.pop();
      else if (c === "»" && strayQuote < 0) strayQuote = i;
    }
  }
  for (const stack of Object.values(open)) {
    const at = stack[0];
    // «((» is a sad smiley too.
    if (
      at !== undefined &&
      !(text[at] === "(" && (text[at + 1] === "(" || /^\s*$/.test(text.slice(at + 1, at + 40))))
    )
      add("bracket", at, at + 1, []);
  }
  if (strayQuote >= 0) add("bracket", strayQuote, strayQuote + 1, []);
}

/** Quote marks “…” and "…" without a pair, one per paragraph. */
function quoteRule(text: string, add: Add): void {
  const lines = text.split("\n");
  let start = 0;
  lines.forEach((line, n) => {
    const at = unpairedQuote(line);
    if (at >= 0) {
      // A quotation of several paragraphs opens in each of them and closes in the last.
      const opensLine = line.slice(0, at).trim() === "" && line.trim().length > 1;
      const next = lines.slice(n + 1, n + 3).find((l) => l.trim() !== "");
      const goesOn = opensLine && /^\s*["“]/.test(next ?? "");
      if (!goesOn) add("bracket", start + at, start + at + 1, []);
    }
    start += line.length + 1;
  });
}

function unpairedQuote(line: string): number {
  let open = -1;
  let stray = -1;
  let inches = false;
  for (let i = line.indexOf('"'); i >= 0; i = line.indexOf('"', i + 1)) {
    const before = line[i - 1] ?? " ";
    const after = line[i + 1] ?? " ";
    if (open >= 0) {
      // A second opening quote: the first one was left open.
      if (/[\s(]/.test(before) && /[\p{L}\p{N}]/u.test(after)) return open;
      open = -1;
    } else if (/\d/.test(before)) {
      inches = true; // 5"
    } else if (/[\p{L}\p{N}.,!?…]/u.test(before) && /[\s.,;:!?)]/.test(after)) {
      if (stray < 0) stray = i;
    } else open = i;
  }
  if (open >= 0) return open;
  if (stray >= 0 && !inches) return stray;
  if (line.includes("„")) return -1; // „…“, where “ closes
  const curly = line.lastIndexOf("“");
  return curly >= 0 && !line.includes("”", curly) ? curly : -1;
}

/** Capitals inside an ordinary word: the shift key held too long (THe) or too late (tHe). */
function mixedCaseRule(text: string, known: Partial<Record<"ru" | "en", KnownWord>>, add: Add) {
  const re = new RegExp(`${B}(?:\\p{Lu}{2}\\p{Ll}+|\\p{Ll}\\p{Lu}\\p{Ll}+)${E}`, "gu");
  for (const m of text.matchAll(re)) {
    const word = m[0];
    const lower = word.toLowerCase();
    const isWord = /\p{Script=Cyrillic}/u.test(word) ? known.ru : known.en;
    // IDs, TVs; eBook, iPad, xBox.
    if (/^\p{Lu}{2}s$/u.test(word) || /^[eimx]/.test(word) || !isWord?.(lower)) continue;
    const first = /(?:^|[.!?…\n])["«“(]?\s*$/.test(text.slice(Math.max(0, m.index - 40), m.index));
    const fixes = [capitalize(lower), lower];
    if (!first && !isUpper(word.charAt(0))) fixes.reverse();
    add("mixed-case", m.index, m.index + word.length, fixes);
  }
}

const LATIN_TO_CYRILLIC: Readonly<Record<string, string>> = {
  a: "а",
  c: "с",
  e: "е",
  o: "о",
  p: "р",
  x: "х",
  y: "у",
  k: "к",
  A: "А",
  B: "В",
  C: "С",
  E: "Е",
  H: "Н",
  K: "К",
  M: "М",
  O: "О",
  P: "Р",
  T: "Т",
  X: "Х",
  Y: "У",
};
const CYRILLIC_TO_LATIN: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(LATIN_TO_CYRILLIC).map(([lat, cyr]) => [cyr, lat]),
);

/** The word in one alphabet when it mixes Latin and Cyrillic look-alikes, else null. */
export function unmixAlphabets(word: string): { ru: string | null; en: string | null } | null {
  const hasLatin = /\p{Script=Latin}/u.test(word);
  if (!hasLatin || !/\p{Script=Cyrillic}/u.test(word)) return null;
  const ru = [...word].map((c) => LATIN_TO_CYRILLIC[c] ?? c).join("");
  const en = [...word].map((c) => CYRILLIC_TO_LATIN[c] ?? c).join("");
  return {
    ru: /\p{Script=Latin}/u.test(ru) ? null : ru,
    en: /\p{Script=Cyrillic}/u.test(en) ? null : en,
  };
}

/** Words that mix Latin and Cyrillic letters which look the same («cлово» with a Latin c). */
function homoglyphRule(text: string, known: Partial<Record<"ru" | "en", KnownWord>>, add: Add) {
  for (const m of text.matchAll(/\p{L}+/gu)) {
    const fixed = unmixAlphabets(m[0]);
    if (!fixed) continue;
    const fix =
      fixed.ru && known.ru?.(fixed.ru)
        ? fixed.ru
        : fixed.en && known.en?.(fixed.en)
          ? fixed.en
          : (fixed.ru ?? fixed.en);
    if (fix) add("homoglyph", m.index, m.index + m[0].length, [fix]);
  }
}

export interface RuleOptions {
  /** Dictionary lookups; without the Russian one -тся/-ться is not checked. */
  known?: Partial<Record<"ru" | "en", KnownWord>>;
  /** Ranges never reported on: web and e-mail addresses. Sorted, not overlapping. */
  masked?: readonly (readonly [number, number])[];
}

/** Everything the rules find, sorted by position and without overlaps. */
export function findRuleIssues(text: string, options: RuleOptions = {}): TextIssue[] {
  const found: TextIssue[] = [];
  const add: Add = (rule, start, end, suggestions, before = "") => {
    found.push({
      kind: RULE_KIND[rule],
      rule,
      offset: start,
      length: end - start,
      text: text.slice(start, end),
      suggestions,
      before,
    });
  };

  homoglyphRule(text, options.known ?? {}, add);
  mixedCaseRule(text, options.known ?? {}, add);
  for (const p of COMPILED) {
    for (const m of text.matchAll(p.re)) {
      const suggestions = p.to.map((to) =>
        sameCase(
          m[0],
          to.replace(/\$(\d)/g, (_, i) => m[Number(i)] ?? ""),
        ),
      );
      add(p.rule, m.index, m.index + m[0].length, suggestions);
    }
  }
  wordRules(text, options.known?.ru, add);
  if (/\p{Script=Cyrillic}/u.test(text)) commaRules(text, add);
  const { ru, en } = options.known ?? {};
  typographyRules(text, (w) => (ru?.(w) ?? false) || (en?.(w) ?? false), add);

  return withoutOverlaps(found, options.masked ?? []);
}

/** Earlier kinds win where two findings overlap. */
const PRIORITY: Readonly<Record<IssueKind, number>> = {
  usage: 0,
  spelling: 1,
  punctuation: 2,
  typography: 3,
};

/** Sorts by position; of two overlapping findings keeps the more meaningful one. */
export function withoutOverlaps(
  issues: readonly TextIssue[],
  masked: readonly (readonly [number, number])[] = [],
): TextIssue[] {
  const order = (i: TextIssue) => (i.rule === "homoglyph" ? -1 : PRIORITY[i.kind]);
  const sorted = [...issues].sort(
    (a, b) => a.offset - b.offset || order(a) - order(b) || b.length - a.length,
  );
  const out: TextIssue[] = [];
  let at = 0;
  for (const issue of sorted) {
    const end = issue.offset + issue.length;
    while (at < masked.length && masked[at][1] <= issue.offset) at++;
    if (at < masked.length && masked[at][0] < end) continue;
    const last = out[out.length - 1];
    if (last && issue.offset < last.offset + last.length) {
      if (order(issue) < order(last)) {
        const before = out[out.length - 2];
        if (!before || before.offset + before.length <= issue.offset) out[out.length - 1] = issue;
      }
      continue;
    }
    out.push(issue);
  }
  return out;
}

/** The text with the first suggestion of every issue applied, except where it is a guess. */
export function applyFixes(text: string, issues: readonly TextIssue[]): string {
  let out = "";
  let at = 0;
  for (const issue of [...issues].sort((a, b) => a.offset - b.offset)) {
    const fix = issue.suggestions[0];
    if (fix === undefined || issue.unsure || issue.offset < at) continue;
    out += text.slice(at, issue.offset) + fix;
    at = issue.offset + issue.length;
  }
  return out + text.slice(at);
}
