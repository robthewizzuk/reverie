// What Reverie's listener (listen.js) should favour, and what browsers' recognisers mishear in this room. Pure, so node
// tests can check it.

export const HOTWORDS = ['reverie', 'lego', 'aquarium', 'workbench', 'windowsill', 'chess', 'noughts',
  'karaoke', 'spotify', 'doodle', 'battleships', 'capsule', 'diary', 'garden'];
export const FIXES = [
  [/\b(hey|hi|hello|yo|ok|okay)\s+(referee|revery|reverend|brewery|riverie|reverey)\b/gi, '$1 reverie'],
  [/^(referee|revery)\b/i, 'reverie'],
  [/\bleg\s+go\b/gi, 'lego'],
  [/\ba\s+quarium\b/gi, 'aquarium'],
  [/\bwork\s+bench\b/gi, 'workbench'],
  [/\bwindow\s+sill\b/gi, 'windowsill'],
  [/\bnaughts?\s+and\s+crosses\b/gi, 'noughts and crosses'],
];
