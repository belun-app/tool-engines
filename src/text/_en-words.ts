/**
 * English additions to the en_US Hunspell dictionary: words it leaves out (the list it is
 * made from dates from 2020 and has few words of computing and of the network), and the
 * intended spelling of misspellings the edit search gets wrong.
 */

/** Older word whose endings are borrowed → words that inflect the same way. */
export const EN_MODERN_WORDS: Readonly<Record<string, string>> = {
  // Nouns with a plural and a possessive.
  snapshot:
    "addon backend backlink bushfire changelog chatbot codebase codec config coworking cutscene " +
    "cyberattack donut dropdown ebook enum fanbase filesystem frontend frontline gamer hashmap " +
    "hostname hotline hotspot influencer keyframe linter livestream lockdown matchup microservice " +
    "mockup mutex namespace offseason permalink podcaster repo roadmap rollout screencast " +
    "seatbelt showrunner spinoff storyline takeaway tokenizer tooltip touchpad ultrabook viewport " +
    "vlog vlogger webpage wireframe",
  // Nouns without a plural.
  hardware:
    "autofill blockchain crowdsourcing crypto cybersecurity devops ecommerce fintech gameplay " +
    "geolocation handwashing kombucha middleware offboarding onboarding plaintext ramen " +
    "tokenization upskilling webmail wellbeing wifi",
  // Verbs.
  paste: "autocomplete autosave debounce downvote upvote",
  download: "rebrand",
};

/** Single forms. */
export const EN_EXTRA_WORDS: readonly string[] = [
  ..."async serverless scalable iterable multiplatform esports localhost getter getters".split(" "),
  ..."cyber covid amidst amongst snuck else's another's there'll what'll".split(" "),
  ..."Kubernetes GitHub GitLab JavaScript TypeScript".split(" "),
  // Names one slip away from another name.
  ..."Alexandre Andreas Asad Augusto Bennet Carlsen Carrey Connor Cristian Cummins Dmitry".split(
    " ",
  ),
  ..."Emmerson Ericson Fernanda Fernandes Filipina Francesco Georg Hana Hossein Hussain".split(" "),
  ..."Jordyn Julien Leena Liam Maddison Melania Mohamad Mohammed Monika Nicol Nicolle".split(" "),
  ..."Nikola Nikolas Olsson Philipp Qur'an Sergey Sheela Sorbian Tennant Valentina".split(" "),
  ..."Viktor Webber".split(" "),
  // Accented loanwords.
  ..."café cafés résumé résumés naïve fiancé fiancée cliché clichés déjà façade entrée".split(" "),
  ..."protégé rosé sauté soufflé touché doppelgänger".split(" "),
];

/** Misspelling → what was meant, best first; only words that are not in the dictionary. */
export const EN_FIXES: Readonly<Record<string, readonly string[]>> = {
  wensday: ["Wednesday"],
  wendsday: ["Wednesday"],
  wenesday: ["Wednesday"],
  wednsday: ["Wednesday"],
  febuary: ["February"],
  feburary: ["February"],
  alot: ["a lot"],
  aswell: ["as well"],
  atleast: ["at least"],
  incase: ["in case"],
  infact: ["in fact"],
  eachother: ["each other"],
  noone: ["no one"],
  thankyou: ["thank you"],
  colleage: ["colleague"],
  collegue: ["colleague"],
  concensus: ["consensus"],
  dieing: ["dying"],
  excercise: ["exercise"],
  explaination: ["explanation"],
  greatful: ["grateful"],
  happend: ["happened"],
  mispell: ["misspell"],
  mispelled: ["misspelled"],
  occured: ["occurred"],
  occuring: ["occurring"],
  pronounciation: ["pronunciation"],
  rythm: ["rhythm"],
  shedule: ["schedule"],
  suprise: ["surprise"],
  truely: ["truly"],
  untill: ["until"],
  wich: ["which"],
};
