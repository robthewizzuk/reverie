// The shopping backend (server/shop.js) without the network: the request it builds, the links it trusts, and a whole
// run against a stand-in client that pauses once, searches, fetches and reports (one offer on a site it never saw).
//   node tests/shop-server.mjs
import { checkShop, shopRequest, seenLinks, readText, showsPrice, isListing, cleanReport, handleShop, SEARCHES, FETCHES } from '../server/shop.js';

let failed = 0;
const ok = (c, msg) => { if (!c) { failed++; console.error('FAIL:', msg); } else console.log('ok:', msg); };

ok(checkShop({ query: 'kettle' }) === null, 'a plain query is fine');
ok(checkShop({ query: '' }) && checkShop({ query: 'x', budget: -1 }) && checkShop({ query: 'x'.repeat(201) }), 'empty, negative budget and too long are refused');

const req = shopRequest({ query: 'kettle', budget: 40, notes: 'white' }, {});
ok(req.model === 'claude-sonnet-5-5', 'Sonnet 5.5 looks');
ok(req.tools.some(t => t.type === 'web_search_20260209' && t.user_location.country === 'GB') && req.tools.some(t => t.type === 'web_fetch_20260209'), 'web search (in the UK) and web fetch');
ok(/£40/.test(req.messages[0].content) && /white/.test(req.messages[0].content), 'budget and notes are in the ask');
ok(req.fallbacks === 'default' && req.tool_choice.type === 'auto', 'server-side fallback, tool choice auto');
ok(req.tools[0].max_uses === SEARCHES && SEARCHES >= 10 && req.tools[1].max_uses === FETCHES && FETCHES >= 12, `enough searches (${SEARCHES}) and page checks (${FETCHES}) to check each price on its own page`);
ok(/up to £40/.test(req.messages[0].content) && /around £300/.test(shopRequest({ query: 'tv', budget: 300, around: true }).messages[0].content), 'a limit and a rough price are told apart');
ok(checkShop({ query: 'tv', around: 'yes' }), 'around must be true or false');

ok(showsPrice('Now £299 was £349', 299) && showsPrice('£1,299.00 inc VAT', 1299) && showsPrice('Price: 279.99', 279.99), 'prices are found as shops write them');
ok(!showsPrice('£299.99', 299) && !showsPrice('Model 50299', 299) && !showsPrice('£2990', 299), 'but not inside other prices or model numbers');
ok(isListing('https://www.argos.co.uk/browse/technology/televisions/c:30106/') && isListing('https://www.amazon.co.uk/s?k=50+inch+tv') && isListing('https://www.currys.co.uk/search?q=tv'), 'listing and search pages are spotted');
ok(!isListing('https://www.argos.co.uk/product/9876543') && !isListing('https://www.amazon.co.uk/TCL-50T6C/dp/B0CXYZ1234') && !isListing('https://www.currys.co.uk/products/tcl-50t6c-50-4k-tv-10251234.html'), 'product pages are not');

const content = [
  { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'kettle uk' } },
  { type: 'web_search_tool_result', tool_use_id: 's1', content: [{ type: 'web_search_result', url: 'https://www.argos.co.uk/product/1', title: 'Kettle' }, { type: 'web_search_result', url: 'https://www.johnlewis.com/k/p2', title: 'Kettle' }] },
  { type: 'server_tool_use', id: 's2', name: 'web_fetch', input: { url: 'https://www.currys.co.uk/k.html' } },
  { type: 'web_fetch_tool_result', tool_use_id: 's2', content: { type: 'web_fetch_result', url: 'https://www.currys.co.uk/k.html', content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'Kettle A. Our price £27.99. Free delivery.' } } } },
];
const seen = seenLinks(content);
ok(seen.has('https://www.argos.co.uk/product/1') && seen.has('https://www.currys.co.uk/k.html'), 'links from search results and fetched pages are seen');

const report = { summary: 'Argos is cheapest.', kind: 'kettle', best: 3, offers: [
  { name: 'Kettle A', retailer: 'Argos', price: 24.99, was: 0, url: 'https://www.argos.co.uk/product/1', stock: 'in stock', delivery: 'free', note: '' },
  { name: 'Kettle A', retailer: 'Made Up', price: 9.99, was: 0, url: 'https://totally-real-deals.example/k', stock: 'in stock', delivery: '', note: '' },
  { name: 'Kettle A', retailer: 'John Lewis', price: 29, was: 35, url: 'https://johnlewis.com/k/other', stock: 'unknown', delivery: '', note: '' },
  { name: 'Kettle A', retailer: 'Currys', price: 'free!', was: 0, url: 'https://www.currys.co.uk/k.html', stock: 'in stock', delivery: '', note: '' },
  { name: 'Kettle A', retailer: 'Evil', price: 5, was: 0, url: 'javascript:alert(1)', stock: 'in stock', delivery: '', note: '' },
] };
const r = cleanReport(report, seen, 'kettle', readText(content));
ok(r.offers.length === 2, `only offers on seen sites with real prices are kept (${r.offers.length})`);
ok(!r.offers.some(o => /example|javascript/.test(o.url)), 'a made-up shop and a javascript: link are dropped');
ok(r.offers[0].exact === true && r.offers[1].exact === false && r.offers[1].was === 35, 'exact links are marked, was-prices kept');
ok(r.offers.every(o => o.checked === false), 'prices it could not read anywhere are not marked checked');
ok(r.best === 2, `the pick follows its offer after dropping (${r.best})`);
ok(r.leads.length === 0 || r.leads.every(l => !('url' in l)), 'leads never carry a link');

// the Argos TV muddle: a listing page, a price that isn't on the fetched product page, one good offer, partial leads
const tv = [
  { type: 'server_tool_use', id: 'a', name: 'web_search', input: { query: '50 inch tv argos' } },
  { type: 'web_search_tool_result', tool_use_id: 'a', content: [
    { type: 'web_search_result', url: 'https://www.argos.co.uk/browse/technology/televisions/c:30106/', title: '50 inch TVs | Argos' },
    { type: 'web_search_result', url: 'https://www.argos.co.uk/product/1111111', title: 'Hisense 50A6STUK 50 Inch 4K TV | Argos', encrypted_content: 'zzz' }] },
  { type: 'server_tool_use', id: 'l', name: 'web_fetch', input: { url: 'https://www.argos.co.uk/browse/technology/televisions/c:30106/' } },
  { type: 'web_fetch_tool_result', tool_use_id: 'l', content: { type: 'web_fetch_result', url: 'https://www.argos.co.uk/browse/technology/televisions/c:30106/', content: { type: 'document', source: { type: 'text', data: 'Hisense 50A6STUK Bush 50 QLED £290.00 £259.00 TCL 50T6C £279.00 Samsung U7000 £329.00' } } } },
  { type: 'server_tool_use', id: 'b', name: 'web_fetch', input: { url: 'https://www.argos.co.uk/product/2222222' } },
  { type: 'web_fetch_tool_result', tool_use_id: 'b', content: { type: 'web_fetch_result', url: 'https://www.argos.co.uk/product/2222222', content: { type: 'document', source: { type: 'text', data: 'TCL 50T6C 50 Inch QLED 4K TV. £279.00. Free delivery. In stock.' } } } },
  { type: 'server_tool_use', id: 'c', name: 'web_fetch', input: { url: 'https://www.argos.co.uk/product/3333333' } },
  { type: 'web_fetch_tool_result', tool_use_id: 'c', content: { type: 'web_fetch_result', url: 'https://www.argos.co.uk/product/3333333', content: { type: 'document', source: { type: 'text', data: 'Samsung UE50U7000 50 Inch TV. £329.00.' } } } },
  { type: 'web_search_tool_result', tool_use_id: 'd', content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' } },
];
const tvReport = { summary: 'TCL is cheapest.', kind: 'television', best: 1, offers: [
  { name: 'TCL 50T6C', retailer: 'Argos', price: 279, was: 0, url: 'https://www.argos.co.uk/product/2222222', stock: 'in stock', delivery: 'free', note: '' },
  { name: 'Samsung UE50U7000', retailer: 'Argos', price: 299, was: 0, url: 'https://www.argos.co.uk/product/3333333', stock: 'unknown', delivery: '', note: '' },
  { name: 'Hisense 50A6STUK', retailer: 'Argos', price: 290, was: 0, url: 'https://www.argos.co.uk/product/1111111', stock: 'unknown', delivery: '', note: '' },
  { name: 'Bush 50 inch QLED', retailer: 'Argos', price: 259, was: 0, url: 'https://www.argos.co.uk/browse/technology/televisions/c:30106/', stock: 'unknown', delivery: '', note: '' },
], leads: [{ name: 'Hisense 50A6STUK', retailer: 'Argos', seen: 290, note: 'price unclear' }, { name: 'Sony Bravia 50X75', retailer: 'Currys', seen: 0, note: '' }] };
const t = cleanReport(tvReport, seenLinks(tv), '50 inch TV', readText(tv));
ok(t.offers.length === 1 && t.offers[0].name === 'TCL 50T6C' && t.offers[0].checked === true, `only the TV whose price is on its own page is an offer (${t.offers.map(o => o.name)})`);
ok(t.best === 1, 'the pick follows it');
const leadNames = t.leads.map(l => l.name);
ok(leadNames.includes('Samsung UE50U7000') && leadNames.includes('Bush 50 inch QLED') && leadNames.includes('Hisense 50A6STUK') && leadNames.includes('Sony Bravia 50X75'), `the wrong price, the listing price and the listing link become leads, with its own leads (${leadNames})`);
ok(t.leads.filter(l => l.name === 'Hisense 50A6STUK').length === 1, 'a model is a lead once');
ok(t.leads.find(l => l.name === 'Hisense 50A6STUK' && /listing/.test(l.note)) && t.leads.find(l => l.name === 'Samsung UE50U7000' && /not on its page/.test(l.note)), 'each lead says why');
ok(t.dropped === 3, `three offers were turned into leads (${t.dropped})`);

// a whole run, with a stand-in client: a pause, then the report
let calls = 0;
const fakeClient = { beta: { messages: { stream(body) {
  calls++;
  const msg = calls === 1 ? { content: content.slice(0, 2), stop_reason: 'pause_turn' }
    : { content: [...content.slice(2), { type: 'tool_use', id: 't1', name: 'report_offers', input: report }], stop_reason: 'tool_use' };
  const handlers = {};
  return { on(ev, f) { handlers[ev] = f; return this; }, async finalMessage() { for (const b of msg.content) handlers.contentBlock?.(b); return msg; } };
} } } };
const res = await handleShop(new Request('http://x/api/shop', { method: 'POST', body: JSON.stringify({ query: 'kettle' }) }), {}, { client: fakeClient });
const text = await res.text();
const events = text.split('\n\n').filter(Boolean).map(l => JSON.parse(l.replace(/^data: /, '')));
ok(calls === 2, 'a paused turn is carried on');
ok(events.some(e => e.type === 'progress' && /Searching: kettle uk/.test(e.text)) && events.some(e => e.type === 'progress' && /currys/.test(e.text)), 'progress for each search and page');
const done = events.find(e => e.type === 'done');
ok(done && done.result.offers.length === 2, 'done, with the cleaned offers');
ok(done && done.result.searches === 1 && done.result.pages === 1 && Array.isArray(done.result.leads), 'it says how many searches and pages it used');

// it writes words instead of reporting: two nudges, and the second one works
let calls2 = 0;
const wordy = { beta: { messages: { stream(body) {
  calls2++;
  const last = body.messages.at(-1);
  const msg = calls2 < 3 ? { content: [{ type: 'text', text: 'I ran out of searches.' }], stop_reason: 'end_turn' }
    : { content: [{ type: 'tool_use', id: 't2', name: 'report_offers', input: { summary: 'Partial.', kind: 'tv', best: 0, offers: [], leads: [{ name: 'TCL 50T6C', retailer: 'Argos', seen: 279, note: '' }] } }], stop_reason: 'tool_use' };
  if (calls2 > 1 && !/report_offers now/.test(JSON.stringify(last))) msg.content = [{ type: 'text', text: 'no nudge?' }];
  return { on() { return this; }, async finalMessage() { return msg; } };
} } } };
const res2 = await handleShop(new Request('http://x/api/shop', { method: 'POST', body: JSON.stringify({ query: 'tv' }) }), {}, { client: wordy });
const done2 = (await res2.text()).split('\n\n').filter(Boolean).map(l => JSON.parse(l.replace(/^data: /, ''))).find(e => e.type === 'done');
ok(calls2 === 3 && done2?.result.leads.length === 1, `partial results come back after nudges (${calls2} calls)`);

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('all passed');
