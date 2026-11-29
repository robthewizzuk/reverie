// How a round of the newer table games ended, from the game's own news line (pure: tested in tests/features.mjs).
// Each game says it in its own words (src/games/*-logic.js and noughts.js), so the patterns are those exact phrases:
// "won" is the person winning, "lost" is Reverie winning, null is a line that is not the end of a round.
const ENDS = {
  battleships: [[/fleet cleared, you win!/i, 'won'], [/and won the battle!/i, 'lost']],
  cards: [[/\bYou win!/i, 'won'], [/\bReverie wins!/i, 'lost'], [/, bust!\)/i, 'lost'], [/wrong guess! Streak ended/i, 'lost'], [/\bA draw!/i, 'drawn']],
  words: [[/spot on! Solved|you got the whole word!|you solved /i, 'won'], [/out of guesses!|balloons popped!|last balloon popped!/i, 'lost']],
  noughts: [[/They won this round/i, 'won'], [/You won this round/i, 'lost'], [/It is a draw: the board is full/i, 'drawn']],
};

/** { game, result } for a news line that ends a round of battleships, cards, words or noughts, else null. */
export function gameResultOf(text) {
  const tag = /^\[(battleships|cards|words|noughts)\]/.exec(String(text || ''))?.[1];
  if (!tag) return null;
  for (const [re, result] of ENDS[tag]) if (re.test(text)) return { game: tag, result };
  return null;
}
