/**
 * Function words the word cloud leaves out, by language, and a guess at the language of a
 * text. English and Russian come from the list shared with the other text tools; English
 * gets a supplement of words that only get in the way in a picture ("also", "us", "every").
 */

import { STOP_WORDS } from "../text/_stop-words.js";

export type StopLanguage = "en" | "ru" | "uk" | "de" | "fr" | "es" | "it" | "pt" | "nl" | "pl";

const words = (list: string): string[] => list.trim().split(/\s+/);

const SHARED = [...STOP_WORDS];
const CYRILLIC = /[а-яё]/i;

const EN_EXTRA = words(`
  across almost along already also although always among another anyone anything around
  away became become becomes behind beside besides beyond came come comes despite done else
  enough etc even ever every everyone everything get gets getting given gives go goes going
  gone got however i'd it'd it'll less let like made make makes making many may maybe might
  much near never nobody none nothing often one onto per perhaps quite rather really said say
  says see seem seemed seems shall since someone something sometimes still take takes tell
  therefore though thus together took toward towards unless upon us use used uses using
  usually via want wants went whether whose within without yes yet
`);

const UK = words(`
  а або абощо адже аж але б без би більш більше був була були було бути в вам вами вас ваш
  ваша ваше ваші вже ви від він вона вони воно все всі всіх вся втім де для до дуже є ж же за
  звідки зі з і із інших й його її їй їм їх із-за коли крім куди лише мене мені ми між мій моя
  моє мої на над нам нами нас наш наша наше наші не него неї немає ним них ні ніж ніхто нічого
  ну о один однак ось от перед під по при про саме свій своя своє свої себе серед собі та так
  такий така таке такі там те теж тим тих то тобі тобто того той тому треба тут ти у хоч хто
  це цей ця цього цій цьому ці цю через чи чого чому ще що щоб щось я як яка яке який які якщо
`);

const DE = words(`
  aber alle allem allen aller alles als also am an ander andere anderen auch auf aus bei beim
  bereits bin bis bist da dabei dadurch dafür damit danach dann daran darauf darum das dass
  dazu dein deine dem den denn der deren des deshalb dessen die dies diese diesem diesen dieser
  dieses doch dort du durch ein eine einem einen einer eines einige einmal er es etwa etwas
  euch euer für gegen gibt hab habe haben hat hatte hatten hier hin hinter ich ihm ihn ihnen
  ihr ihre ihrem ihren ihrer im immer in ins ist ja jede jedem jeden jeder jedes jedoch jetzt
  kann kein keine keinem keinen keiner können könnte mal man manche mehr mein meine meinem
  meinen meiner mich mir mit muss müssen nach nicht nichts noch nun nur ob oder ohne schon sehr
  sein seine seinem seinen seiner seit sich sie sind so sogar solche soll sollen sollte sondern
  sonst über um und uns unser unsere unter viel viele vom von vor war waren was weil welche
  welcher welches wenn wer werde werden wie wieder will wir wird wo wurde wurden zu zum zur
  zwar zwischen
`);

const FR = words(`
  a ai ainsi alors après au aucun aucune aussi autre autres aux avait avant avec avoir beaucoup
  c'est car ce ceci cela celle celles celui ces cet cette ceux chaque chez comme comment d'un
  d'une dans de depuis des donc dont du elle elles en encore entre es est et était étaient été
  être eu eux fait faire il ils j'ai je l'on la là le les leur leurs lors lui ma mais me même
  mes moi moins mon n'est ne ni nos notre nous on ont ou où par parce pas pendant peu peut plus
  pour pourquoi qu'il qu'on quand que quel quelle quelles quels qui quoi sa sans se sera ses si
  sinon soi sommes son sont sous sur ta te tes toi ton tous tout toute toutes très trop tu un
  une vers vos votre vous y
`);

const ES = words(`
  a al algo algunas algunos ante antes aquel aquella así aún aunque cada como cómo con contra
  cual cuál cuales cuando cuándo de del desde donde dónde dos durante e el él ella ellas ellos
  en entre era eran es esa esas ese eso esos esta está estaba estado están estar estas este
  esto estos fue fueron ha había habían hace hacia han hasta hay la las le les lo los más me mi
  mí mis mismo mucho muchos muy nada ni no nos nosotros nuestra nuestro o os otra otras otro
  otros para pero poco por porque pues que qué quien quién se sea ser si sí sido sin sobre son
  soy su sus tal también tan tanto te tiene tienen todas todo todos tu tú tus un una unas uno
  unos usted y ya yo
`);

const IT = words(`
  a abbiamo ai al alcuni all alla alle allo altra altre altri altro anche ancora aveva avere c'è
  che chi ci cioè come con contro cosa così cui da dagli dai dal dalla dalle dei degli del dell
  della delle dello di dopo dove due e è ed era erano essere fa fare fino fra già gli ha hai
  hanno ho i il in io la le lei li lo loro lui ma me mentre mi mia mie miei mio molto ne negli
  nei nel nella nelle nello no noi non nostra nostro o ogni ognuno per perché però più poi
  prima può qualche quale quali quando quanto quella quelle quelli quello questa queste questi
  questo qui sarà se sempre senza si sia siamo solo sono sono su sua sue sugli sul sulla suo
  suoi te ti tra tu tua tuo tutta tutte tutti tutto un una uno vi voi
`);

const PT = words(`
  a à ao aos as às até cada com como da das de dela delas dele deles depois do dos e é ela elas
  ele eles em entre era eram essa essas esse esses esta está estão estas estava este estes eu
  foi foram há isso isto já lhe lhes lo mais mas me mesma mesmo meu meus minha minhas muita
  muito muitos na não nas nem no nos nós nossa nosso num numa o onde os ou para pela pelas pelo
  pelos por porque qual quando que quem são se sem ser será seu seus só sob sobre sua suas
  também tão te tem têm tenho ter teu tinha toda todas todo todos tu tua um uma umas uns vai
  você vocês
`);

const NL = words(`
  aan al alle alles als altijd andere ben bij daar dan dat de deze die dit doch doen door dus
  een en er ge geen geweest haar had heb hebben heeft hem het hier hij hoe hun iemand iets ik
  in is ja je jij jou jouw kan kon kunnen maar me meer men met mij mijn moet na naar niet niets
  nog nu of om omdat onder ons onze ook op over reeds te tegen toch toen tot u uit uw van veel
  voor want waren was wat we wel welke werd wezen wie wij wil worden wordt ze zei zelf zich zij
  zijn zo zonder zou zullen
`);

const PL = words(`
  a aby albo ale ani aż bardzo bez bo być był była było były będzie będą chce choć ci co coś
  czy czyli dla do gdy gdzie go i ich ile im inne inny ja jak jaka jakie jako je jeden jednak
  jego jej jest jestem jeszcze jeśli już ją każdy kiedy kto która które którego której który
  których którzy lub ma mają mam mi mnie może można mu my na nad nam nas nasz nasze nawet nic
  nich nie niego niej nim niż no o od on ona one oni ono oraz po pod ponieważ poza przed przez
  przy raz się są ta tak taki także tam te tego tej ten też to tu tutaj ty tych tylko tym u w
  we wam was wasz wiele więc wszystkie wszystko z za ze że
`);

/** Every list in lower case, apostrophes straight, as the counter looks words up. */
export const STOP_LISTS: Readonly<Record<StopLanguage, ReadonlySet<string>>> = {
  en: new Set([...SHARED.filter((w) => !CYRILLIC.test(w)), ...EN_EXTRA]),
  ru: new Set(SHARED.filter((w) => CYRILLIC.test(w))),
  uk: new Set(UK),
  de: new Set(DE),
  fr: new Set(FR),
  es: new Set(ES),
  it: new Set(IT),
  pt: new Set(PT),
  nl: new Set(NL),
  pl: new Set(PL),
};

export const STOP_LANGUAGES = Object.keys(STOP_LISTS) as StopLanguage[];

const LATIN: readonly StopLanguage[] = ["en", "de", "fr", "es", "it", "pt", "nl", "pl"];
/** How many words the guess looks at: enough to be sure, little enough to be instant. */
const SAMPLE = 4000;
const UK_LETTERS = /[іїєґ]/;

export interface DetectedStops {
  /** Language of the Latin-script words (English when there is too little to tell). */
  latin: StopLanguage;
  /** Language of the Cyrillic words. */
  cyrillic: StopLanguage;
}

/**
 * Guesses the language of a list of lower-case words by how many of them are in each
 * function-word list. Another Latin language wins over English only with a clear lead
 * (a tenth of the words, and a fifth more hits), because the lists share short words.
 */
export function detectStopLanguages(lowerWords: readonly string[]): DetectedStops {
  const sample = lowerWords.length > SAMPLE ? lowerWords.slice(0, SAMPLE) : lowerWords;
  const hits = new Map<StopLanguage, number>();
  let latinWords = 0;
  let ukrainian = 0;
  let cyrillicWords = 0;
  for (const raw of sample) {
    const w = raw.replace(/’/g, "'");
    if (CYRILLIC.test(w) || UK_LETTERS.test(w)) {
      cyrillicWords++;
      if (UK_LETTERS.test(w)) ukrainian++;
      continue;
    }
    latinWords++;
    for (const lang of LATIN) {
      if (STOP_LISTS[lang].has(w)) hits.set(lang, (hits.get(lang) ?? 0) + 1);
    }
  }
  let latin: StopLanguage = "en";
  let best = (hits.get("en") ?? 0) * 1.2;
  for (const lang of LATIN) {
    const n = hits.get(lang) ?? 0;
    if (lang !== "en" && n >= 3 && n > best && n >= latinWords * 0.1) {
      latin = lang;
      best = n;
    }
  }
  const cyrillic: StopLanguage = ukrainian > 0 && ukrainian >= cyrillicWords * 0.05 ? "uk" : "ru";
  return { latin, cyrillic };
}

export type StopChoice = "auto" | "off" | StopLanguage;

export interface StopFilter {
  /** Case-insensitive; typographic apostrophes and «ё» are read as ' and «е». */
  has(word: string): boolean;
  /** The languages whose words are dropped. */
  languages: StopLanguage[];
  /** Those of them with at least one of the given words on their list. */
  used(words: Iterable<string>): StopLanguage[];
}

/** The filter for a choice; "auto" needs the lower-case words of the text. */
export function stopFilter(choice: StopChoice, lowerWords: readonly string[]): StopFilter {
  let languages: StopLanguage[] = [];
  if (choice === "auto") {
    const found = detectStopLanguages(lowerWords);
    languages = [found.latin, found.cyrillic];
  } else if (choice !== "off") {
    languages = [choice];
  }
  const lists = languages.map((l) => STOP_LISTS[l]);
  return {
    languages,
    used(words) {
      const found = new Set<StopLanguage>();
      for (const word of words) {
        const w = word.toLowerCase().replace(/’/g, "'");
        for (const l of languages) {
          if (STOP_LISTS[l].has(w) || STOP_LISTS[l].has(w.replace(/ё/g, "е"))) found.add(l);
        }
      }
      return languages.filter((l) => found.has(l));
    },
    has(word) {
      if (lists.length === 0) return false;
      const w = word.toLowerCase().replace(/’/g, "'");
      const e = w.replace(/ё/g, "е");
      return lists.some((l) => l.has(w) || l.has(e));
    },
  };
}
