const FOLLOW_UP_INTENT_REGEX =
  /(follow[\s-]?up|come back|review|meet me|show me again|visit again|phir se|wapas|dobara|dikha|dikhana|milna)/i;

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  chhe: 6,
  cheh: 6,
  saat: 7,
  aath: 8,
  nau: 9,
  das: 10,
};

function parseCountToken(token: string): number | null {
  const normalized = token.toLowerCase().trim();
  if (!normalized) return null;
  if (/^\d+$/.test(normalized)) return Number(normalized);
  return NUMBER_WORDS[normalized] ?? null;
}

export interface InferredFollowUp {
  days: number;
  dueAtIso: string;
  dateInput: string;
  evidence: string;
}

export function inferFollowUpFromTranscript(
  transcript: string,
  baseDate: Date = new Date()
): InferredFollowUp | null {
  const cleaned = String(transcript ?? "").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;

  const chunks = cleaned
    .split(/[.!?\n।]+/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);

  for (let i = chunks.length - 1; i >= 0; i -= 1) {
    const chunk = chunks[i];
    if (!FOLLOW_UP_INTENT_REGEX.test(chunk)) continue;

    let days: number | null = null;
    const dayMatch = chunk.match(
      /(?:after|in)?\s*(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|ek|do|teen|char|chaar|paanch|chhe|cheh|saat|aath|nau|das)\s*(?:day|days|din)\b/i
    );
    if (dayMatch) {
      const count = parseCountToken(dayMatch[1]);
      if (count && count > 0 && count <= 365) days = count;
    }

    if (days === null) {
      const weekMatch = chunk.match(
        /(?:after|in)?\s*(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen|char|chaar|paanch|chhe|cheh|saat|aath|nau|das|a)\s*(?:week|weeks|hafta|hafte|hafton)\b/i
      );
      if (weekMatch) {
        const token = weekMatch[1].toLowerCase() === "a" ? "one" : weekMatch[1];
        const count = parseCountToken(token);
        if (count && count > 0 && count <= 52) days = count * 7;
      }
    }

    if (days !== null) {
      const due = new Date(baseDate);
      due.setDate(due.getDate() + days);
      const y = due.getFullYear();
      const m = String(due.getMonth() + 1).padStart(2, "0");
      const d = String(due.getDate()).padStart(2, "0");
      return {
        days,
        dueAtIso: due.toISOString(),
        dateInput: `${y}-${m}-${d}`,
        evidence: chunk,
      };
    }
  }

  return null;
}
