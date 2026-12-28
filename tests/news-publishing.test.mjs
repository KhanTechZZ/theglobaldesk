import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequestGet, onRequestPost } from '../functions/api/auto-publish.js';
import { runNews } from '../scripts/newsroom-pipeline.mjs';
import { AUTOMATIC_PUBLISHING_ENABLED } from '../shared/news-automation-state.mjs';

test('automatic publishing is paused', async () => {
  assert.equal(AUTOMATIC_PUBLISHING_ENABLED, false);
  assert.equal((await runNews({})).status, 'paused');
  const request = new Request('https://thegdesk.com/api/auto-publish', {
    method: 'POST', headers: { Authorization: 'Bearer test' }, body: '{}'
  });
  const response = await onRequestPost({ request, env: { AUTO_PUBLISH_TOKEN: 'test' } });
  assert.equal(response.status, 503);
});

test('a sourced report publishes once and respects the next check', { skip: !AUTOMATIC_PUBLISHING_ENABLED }, async () => {
  const sqlite = new DatabaseSync(':memory:');
  const db = {
    prepare(sql) {
      let values = [];
      const statement = {
        bind(...args) { values = args; return statement; },
        async run() { const result = sqlite.prepare(sql).run(...values); return { meta: { changes: Number(result.changes) } }; },
        async first() { return sqlite.prepare(sql).get(...values) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...values) }; }
      };
      return statement;
    },
    async batch(statements) { return Promise.all(statements.map(s => s.run())); }
  };
  const env = { DB: db, AUTO_PUBLISH_TOKEN: 'test', GITHUB_TOKEN: 'test' };
  const body = [
    "Airport operations in Beirut resumed after access roads reopened, according to the report. Travellers had been unable to reach the terminal by the usual road during the closure. The reopening allowed vehicles to return to the airport entrance. Airport staff said passengers should check with their airlines before travelling, as schedules could still change.",
    "The access roads had been closed while the disruption continued. Drivers were directed away from the terminal approach during the closure. With the roads open again, passengers could use the normal route to reach the airport. The report did not provide a timetable for the return of every flight or say when all services would be back to normal.",
    "The reopening concerns the roads leading to the terminal. Airport staff distinguished access to the building from the operation of individual flights. Passengers with bookings were advised to contact their carriers for the latest information about departures and arrivals. No further details about changes to individual bookings were available in the report."
  ].join('\n\n');
  const originalFetch = globalThis.fetch;
  let commits = 0;
  globalThis.fetch = async (url, options = {}) => {
    const address = String(url);
    if (address.startsWith('https://thegdesk.com/api/auto-publish')) {
      const request = new Request(address, options);
      return (request.method === 'POST' ? onRequestPost : onRequestGet)({ request, env });
    }
    if (address.startsWith('https://api.github.com/')) {
      if (options.method === 'PUT') { commits++; return new Response('{}', { status: 201 }); }
      return new Response('{}', { status: 404 });
    }
    if (address === 'https://www.bbc.com/news/example') return new Response('<article><p>' + body.split('\n\n').join('</p><p>') + '</p><p>' + body.replaceAll('\n', ' ') + '</p></article>', { headers: { 'Content-Type': 'text/html' } });
    return new Response(`<rss><channel><item><title>Beirut airport operations resume</title><link>https://www.bbc.com/news/example</link><description>Airport operations resumed after access roads reopened.</description><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`);
  };
  const ai = { async run() { return { response: JSON.stringify({ title: 'Beirut airport operations resume after access roads reopen', seoTitle: 'Beirut airport operations resume after access roads reopen', description: 'Beirut airport operations resumed after access roads reopened, allowing passengers to return to the terminal by the usual route.', seoDescription: 'Beirut airport operations resumed after access roads reopened, allowing travellers to reach the terminal again while airlines reviewed their schedules.', category: 'Middle East', body }) }; } };
  try {
    assert.equal((await runNews({ ai, publishToken: 'test' })).status, 'published');
    assert.equal((await runNews({ ai, publishToken: 'test' })).status, 'slot-limit');
    assert.equal(commits, 1);
  } finally { globalThis.fetch = originalFetch; sqlite.close(); }
});
