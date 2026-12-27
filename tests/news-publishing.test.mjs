import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequestGet, onRequestPost } from '../functions/api/auto-publish.js';
import { runNews } from '../scripts/newsroom-pipeline.mjs';

test('a short sourced brief publishes once and respects the next check', async () => {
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
    return new Response(`<rss><channel><item><title>Beirut airport operations resume</title><link>https://www.bbc.com/news/example</link><description>Airport operations resumed after access roads reopened.</description><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`);
  };
  const ai = { async run() { return { response: JSON.stringify({ title: 'Beirut airport operations resume', seoTitle: 'Beirut airport operations resume', description: 'Airport operations resumed after access roads reopened.', seoDescription: 'Airport operations resumed after access roads reopened.', category: 'Middle East', body: 'Airport operations in Beirut resumed after access roads reopened, according to the report. The airport had faced disruptions while those roads were closed.' }) }; } };
  try {
    assert.equal((await runNews({ ai, publishToken: 'test' })).status, 'published');
    assert.equal((await runNews({ ai, publishToken: 'test' })).status, 'no-pending-stories');
    assert.equal(commits, 1);
  } finally { globalThis.fetch = originalFetch; sqlite.close(); }
});
