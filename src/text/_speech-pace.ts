/** Paces the words-to-minutes calculator and the word counter share. */

export type SpeechPaceKey = "slow" | "average" | "fast";

/**
 * Words per minute for the three reference paces. 140 is the middle of the 120–160 wpm
 * Toastmasters calls the most effective (Your Speaking Voice, 2011) and close to the 145 of
 * university lectures (Wingrove 2017); 180 is the 183 of reading aloud (Brysbaert 2019)
 * rounded; 110 is a deliberate, ceremonial read just under the Toastmasters band.
 */
export const SPEECH_PACE_WPM: Record<SpeechPaceKey, number> = {
  slow: 110,
  average: 140,
  fast: 180,
};

/**
 * Silent reading of continuous English prose, from Brysbaert's 2019 meta-analysis of
 * 190 studies (non-fiction; 260 for fiction, 183 for reading aloud).
 */
export const SILENT_READING_WPM = 238;

/**
 * The same three for Russian, whose words are longer. 120 is the top of the 80–120 words a
 * minute the Great Russian Encyclopedia gives as the average, and the 121 measured on radio
 * reports («Фонетика спонтанной речи», 1988); five amateur audiobooks come to 99–143. 100 is
 * about the slowest of those readers; 150 is what conversation reaches between pauses (Stepanova
 * 2011: 5.31 syllables a second).
 */
export const SPEECH_PACE_WPM_RU: Record<SpeechPaceKey, number> = {
  slow: 100,
  average: 120,
  fast: 150,
};

/**
 * Silent reading of Russian encyclopedia-style texts: 252 words per minute, 46 students in
 * St Petersburg (MECO, Siegelman et al. 2022; English readers in the same study read 266).
 */
export const SILENT_READING_WPM_RU = 252;

/**
 * Russian read aloud: 184 words per minute in the IReST study (Trauzettel-Klosinski & Dietz,
 * 2012, table 2). Paragraphs of about 130 words read against a stopwatch, so it is a ceiling
 * for a talk, not a pace for one.
 */
export const READING_ALOUD_WPM_RU = 184;
