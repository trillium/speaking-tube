/** The tools that offer the person's words for sending, each read back before it goes. */
const OFFERS_WORDS: ReadonlySet<string> = new Set(["message_first_mate", "answer_session"]);

export const offersWords = (tool: string): boolean => OFFERS_WORDS.has(tool);
