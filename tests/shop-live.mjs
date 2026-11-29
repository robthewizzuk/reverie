// The real shopping helper, live (costs a little: Sonnet with web search and web fetch). Prints its progress, what it
// found, which offers the price checks turned into leads, and the kinds of blocks the API sent back (to see what the
// checks could read). Needs ANTHROPIC_API_KEY in the environment.
//   node tests/shop-live.mjs ["50 inch TV"] [300] [around|max]
import { handleShop } from '../server/shop.js';

const [query = '50 inch TV', budget = '300', around = 'around'] = process.argv.slice(2);
if (!process.env.ANTHROPIC_API_KEY) { console.error('Set ANTHROPIC_API_KEY.'); process.exit(1); }
let blocks = [];
const body = { query, ...(+budget > 0 ? { budget: +budget, around: around === 'around' } : {}) };
console.log('asking:', JSON.stringify(body));
const res = await handleShop(new Request('http://x/api/shop', { method: 'POST', body: JSON.stringify(body) }),
  { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY }, { onContent: c => { blocks = c; } });
let result = null, error = null;
for (const ev of (await res.text()).split('\n\n').filter(Boolean).map(l => JSON.parse(l.replace(/^data: /, '')))) {
  if (ev.type === 'progress') console.log('  ', ev.text);
  else if (ev.type === 'done') result = ev.result;
  else if (ev.type === 'error') error = ev.error;
}
const kinds = {};
for (const b of blocks) {
  const k = b.type + (b.name ? ':' + b.name : '') + (b.content?.error_code ? ':' + b.content.error_code : '');
  kinds[k] = (kinds[k] || 0) + 1;
}
console.log('blocks:', JSON.stringify(kinds));
for (const f of blocks.filter(b => b.type === 'web_fetch_tool_result').slice(0, 20)) {
  const doc = f.content?.content, data = doc?.source?.data;
  console.log('  fetched', f.content?.url || f.content?.error_code, '->', typeof data === 'string'
    ? `${data.length} chars, prices: ${(data.match(/£\s?\d[\d,]*(\.\d\d)?/g) || []).slice(0, 6).join(' ')}` : 'no text');
}
if (error) { console.error('ERROR:', error); process.exit(1); }
console.log(`\n${result.offers.length} offers, ${result.leads.length} leads, ${result.dropped} turned into leads, ${result.searches} searches, ${result.pages} pages, ran out: ${result.ranOut}, ${Math.round(result.ms / 1000)} s`);
console.log('summary:', result.summary);
result.offers.forEach((o, i) => console.log(`${i + 1}. £${o.price} ${o.name} at ${o.retailer}${o.checked ? ' (price read)' : ' (price from search)'}\n   ${o.url}`));
result.leads.forEach(l => console.log(`lead: ${l.name}${l.retailer ? ' at ' + l.retailer : ''}${l.seen ? ' ~£' + l.seen : ''} (${l.note})`));
if (!result.offers.length) process.exitCode = 2;
