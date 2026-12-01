/**
 * Shortened words for the sentence splitter (`_text-stats.ts`): whether the dot after one of
 * them can be the end of a sentence.
 */

const set = (...lists: string[]) => new Set(lists.join(" ").split(" "));

/** Shortened words a name or a number follows: the dot after them never ends a sentence. */
export const ABBR_BEFORE = set(
  "ул им проф акад доц рис табл гл стр см ср напр тов св ред пер просп наб корп",
  "mr mrs ms dr prof messrs mme mlle fig figs eq eqs vs cf viz",
);

/** Shortened words that do end a sentence when a capital letter follows ("и др. Потом…"). */
export const ABBR_MAYBE = set(
  "др пр гг вв руб коп тыс млн млрд мин сек чел экз обл гр кв",
  "etc inc ltd co corp bros jr sr al approx est dept govt univ assn ca esp incl excl misc",
  "sec secs vol vols ch chap para paras pp ed eds tel ext max min avg",
  "hr hrs mins ft lb lbs oz yr yrs",
);

/** Titles, written with a capital: a name follows ("Gen. Lee"); "a sales rep." is a word. */
export const ABBR_TITLE = set("rev gen sen rep gov capt lt col sgt maj cmdr adm hon pres st");

/** Shortened words that are plain ones without the capital ("he sat."). */
export const ABBR_CAPITAL = set(
  "jan feb mar apr jun jul aug sep sept oct nov dec",
  "mon tue tues wed thu thur thurs fri sat sun art",
);

/** "No. 5" and "nos. 5 and 6" are numbers with a small letter too. */
export const ABBR_NUMBER_SIGN = set("no nos");

/** The longest word in the sets above. */
export const ABBR_MAX = 6;

/**
 * Words a sentence opens with and a name after "U.S." or "St." does not: they tell "in the
 * U.S. He came" from "the U.S. Army".
 */
export const SENTENCE_OPENERS = set(
  "the a an this that these those he she it they we you i his her its their our my your",
  "there here in on at by for from with after before during when while if as but and or so yet",
  "however then now what who why how where is are was were do does did not no yes many most some",
  "several few each every both all another although because since until once despite instead",
  "meanwhile also still finally today yesterday tomorrow everyone nobody someone nothing",
);

/** What continues a time of day: "3 p.m. Monday", "9 a.m. EST". */
export const AFTER_TIME = set(
  "monday tuesday wednesday thursday friday saturday sunday january february march april may",
  "june july august september october november december",
  "et est edt ct cst cdt mt mst mdt pt pst pdt gmt utc bst cet cest",
);
