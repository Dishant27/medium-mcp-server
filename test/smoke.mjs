// Smoke test: start the built server over stdio with a placeholder token and
// check that it initializes and lists the expected tools.
// No Medium API calls are made.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const expected = ['get-profile', 'get-publications', 'publish-article'];

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['dist/index.js'],
  env: {
    PATH: process.env.PATH ?? '',
    MEDIUM_INTEGRATION_TOKEN: 'placeholder'
  },
  stderr: 'inherit'
});

const client = new Client({ name: 'smoke-test', version: '0.0.0' });
const timer = setTimeout(() => {
  console.error('Smoke test timed out');
  process.exit(1);
}, 15000);

try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  const missing = expected.filter((n) => !names.includes(n));
  if (missing.length || names.length !== expected.length) {
    console.error('Unexpected tool list:', names, 'missing:', missing);
    process.exit(1);
  }
  console.log(`OK: server listed ${names.length} tools: ${names.join(', ')}`);
} catch (error) {
  console.error('Smoke test failed:', error);
  process.exit(1);
} finally {
  clearTimeout(timer);
  await client.close();
}
