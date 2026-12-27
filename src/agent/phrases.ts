const YES = "yes|yep|yeah|yup|ya|sure|ok|okay|confirm|confirmed|correct|haan|han|haa|ha|ji|theek hai|thik hai|go ahead|place it|place|do it|order it|order|proceed|kar do|kardo|mangwa do|manga do|bhej do|sounds good|looks good|perfect|great|definitely|absolutely";
const NO = "no|nope|nah|nahi|nahin|cancel|cancel it|stop|don't|dont|do not|not now|never mind|nevermind|mat karo|rehne do|leave it";
const FILLER = "please|pls|thanks|thank you|the|my|this|that|it|now|bhai|yaar|and|order|just|with it|so";

const only = (words: string, text: string) => {
  const t = text.toLowerCase().replace(/[’]/g, "'").replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
  // Digits mean the message carries more than an answer ("yes, make it 2").
  if (!t || /\d/.test(text) || !new RegExp(`\\b(?:${words})\\b`).test(t)) return false;
  return t.replace(new RegExp(`\\b(?:${words})\\b`, "g"), " ").replace(new RegExp(`\\b(?:${FILLER})\\b`, "g"), " ").trim() === "";
};
/** True only when the message is nothing but agreement. "Yes but make it two" is an edit, not a yes. */
export const isYes = (text: string) => only(YES, text) && !new RegExp(`\\b(?:${NO})\\b`, "i").test(text);
export const isNo = (text: string) => only(`${NO}`, text);
