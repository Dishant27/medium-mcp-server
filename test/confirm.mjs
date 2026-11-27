// Tests the confirm-before-publish step against a local fake Medium API.
// Checks which publishStatus actually reaches the API for each client behaviour.
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const posts = [];
const api = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET' && req.url === '/me') return res.end(JSON.stringify({ data: { id: 'u1' } }));
    posts.push(JSON.parse(body));
    res.end(JSON.stringify({ data: { id: 'p1', url: 'https://medium.com/p/p1' } }));
  });
});
await new Promise((r) => api.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${api.address().port}`;

async function run(label, elicit, publishStatus, expectedStatus) {
  posts.length = 0;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['dist/index.js'],
    env: { PATH: process.env.PATH ?? '', MEDIUM_INTEGRATION_TOKEN: 'placeholder', MEDIUM_API_BASE_URL: baseUrl },
    stderr: 'ignore'
  });
  const client = new Client({ name: 'confirm-test', version: '0.0.0' }, { capabilities: elicit ? { elicitation: { form: {} } } : {} });
  if (elicit) {
    client.setRequestHandler(ElicitRequestSchema, async () => elicit);
  }
  await client.connect(transport);
  const result = await client.callTool({ name: 'publish-article', arguments: { title: 'T', content: 'C', publishStatus } });
  await client.close();
  const sent = posts.map((p) => p.publishStatus);
  const ok = !result.isError && sent.length === 1 && sent[0] === expectedStatus;
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${label} -> API got ${JSON.stringify(sent)} (expected ${expectedStatus})`);
  return ok;
}

const results = [
  await run('draft needs no confirmation', null, 'draft', 'draft'),
  await run('public, client without elicitation falls back to draft', null, 'public', 'draft'),
  await run('public, user accepts', { action: 'accept', content: { confirm: true } }, 'public', 'public'),
  await run('public, user accepts but leaves box unticked', { action: 'accept', content: { confirm: false } }, 'public', 'draft'),
  await run('public, user declines', { action: 'decline' }, 'public', 'draft'),
  await run('unlisted, user cancels', { action: 'cancel' }, 'unlisted', 'draft')
];
api.close();
process.exit(results.every(Boolean) ? 0 : 1);
