const textOnlyPatterns = [
  /\b(?:stop speaking|stop talking|don't speak|do not speak|don't talk|do not talk|don't want (?:you )?to speak|do not want (?:you )?to speak|be quiet|be silent|stay quiet|silent mode|switch to text|reply in text|reply text only|respond in text|answer in text|not to speak|only transcribe|no audio(?: replies?)?|no voice(?: replies?)?)\b/,
  /\bnot speaking(?:,?\s+(?:but|and)\s+(?:just\s+)?transcribing)\b/,
  /^(?:please\s+)?text[- ]only(?:\s+(?:mode|replies?|responses?))?[.!]?$/,
  /\b(?:sirf text|sirf likho|mat bolo|bolna band|awaaz mat|awaz mat)\b/,
  /(?:सिर्फ टेक्स्ट|सिर्फ लिखो|बोलना बंद|आवाज़ बंद|चुप रहो)/
];

const voicePatterns = [
  /\b(?:speak again|talk again|resume speaking|start speaking|speak normally|switch to voice|voice mode|voice on|go back to voice|back to default|default mode|keep speaking)\b/,
  /\b(?:phir se bolo|wapas bolo|awaaz on|awaz on|bolna shuru)\b/,
  /(?:फिर से बोलो|वापस बोलो|आवाज़ चालू|बोलना शुरू करो)/
];

export function detectResponseModeCommand(value) {
  const text = value.normalize("NFKC").toLowerCase().replace(/[’]/g, "'");
  if (/\b(?:don't|do not|never)\s+(?:ever\s+)?stop\s+speaking\b/.test(text)) return "voice";
  if (voicePatterns.some((pattern) => pattern.test(text))) return "voice";
  if (textOnlyPatterns.some((pattern) => pattern.test(text))) return "text";
  return null;
}

const stopPatterns = [
  /\b(?:stop|wait|hold on|hang on|enough|shut up|be quiet|quiet|pause|one sec(?:ond)?|okay stop|ok stop|that's enough)\b/,
  /\b(?:ruko|ruk jao|rukiye|ruk ja|bas|bas karo|chup|chup karo|thamo|ek minute)\b/,
  /(?:रुको|रुक जाओ|बस|चुप|ठहरो|एक मिनट)/
];

/** True when a short utterance asks Vox to stop talking right now ("stop", "wait", "bas", "ruko"). */
export function detectStopCommand(value) {
  const text = value.normalize("NFKC").toLowerCase().replace(/[’]/g, "'").replace(/[^\p{L}\p{M}\s']/gu, " ").trim();
  if (!text || text.split(/\s+/).length > 5) return false;
  if (/\b(?:don't|do not|never)\s+stop\b/.test(text)) return false;
  return stopPatterns.some((pattern) => pattern.test(text));
}
