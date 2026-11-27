import { config } from 'dotenv';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import MediumAuth from './auth.js';
import MediumClient from './client.js';

config();

// stdout carries the MCP protocol; log to stderr only.
async function run(label: string, fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const data = await fn();
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
  } catch (error: any) {
    return { isError: true, content: [{ type: 'text', text: `${label} failed: ${error.message}` }] };
  }
}

type PublishArgs = Parameters<MediumClient['createPost']>[0];

/**
 * Human checkpoint for anything that leaves the draft stage.
 * - draft: no confirmation needed, nothing is visible to readers.
 * - public/unlisted + client supports elicitation: ask the user to confirm.
 * - public/unlisted + no elicitation support: fall back to a draft and say so,
 *   so a client that can't ask the user never publishes by accident.
 */
async function publishWithConfirmation(server: McpServer, client: MediumClient, args: PublishArgs): Promise<CallToolResult> {
  const requested = args.publishStatus ?? 'draft';
  if (requested === 'draft') {
    return run('publish-article', () => client.createPost(args));
  }

  const supportsElicitation = Boolean(server.server.getClientCapabilities()?.elicitation);
  if (!supportsElicitation) {
    const result = await run('publish-article', () => client.createPost({ ...args, publishStatus: 'draft' }));
    if (!result.isError) {
      result.content.push({
        type: 'text',
        text:
          `Note: "${requested}" was requested, but this client can't ask you to confirm, so the post was saved as a draft. ` +
          'Review it on Medium and publish it there.'
      });
    }
    return result;
  }

  let answer;
  try {
    answer = await server.server.elicitInput({
      mode: 'form',
      message: `Publish "${args.title}" on Medium as ${requested}? It will be visible to readers.`,
      requestedSchema: {
        type: 'object',
        properties: {
          confirm: { type: 'boolean', title: `Yes, publish as ${requested}`, default: false }
        },
        required: ['confirm']
      }
    });
  } catch (error: any) {
    // Elicitation failed (client error or timeout): never publish without an answer.
    const result = await run('publish-article', () => client.createPost({ ...args, publishStatus: 'draft' }));
    if (!result.isError) {
      result.content.push({
        type: 'text',
        text: `Note: confirmation failed (${error.message}), so the post was saved as a draft instead of being published.`
      });
    }
    return result;
  }

  if (answer.action === 'accept' && answer.content?.confirm === true) {
    return run('publish-article', () => client.createPost(args));
  }

  const result = await run('publish-article', () => client.createPost({ ...args, publishStatus: 'draft' }));
  if (!result.isError) {
    result.content.push({
      type: 'text',
      text: 'Publishing was not confirmed, so the post was saved as a draft. Nothing was published.'
    });
  }
  return result;
}

async function main() {
  const client = new MediumClient(new MediumAuth());
  const server = new McpServer({ name: 'medium-mcp-server', version: '1.1.0' });

  server.registerTool(
    'get-profile',
    { title: 'Get profile', description: 'Get the Medium profile for the integration token' },
    async () => run('get-profile', () => client.getUserProfile())
  );

  server.registerTool(
    'get-publications',
    { title: 'Get publications', description: 'List publications the user owns, edits or writes for' },
    async () => run('get-publications', () => client.getUserPublications())
  );

  server.registerTool(
    'publish-article',
    {
      title: 'Create post',
      description:
        'Create a Medium post (as a draft by default) on your profile or in a publication you can write to. ' +
        'Asking for public or unlisted prompts the user to confirm first; clients that cannot prompt get a draft.',
      inputSchema: {
        title: z.string().min(1).describe('Post title'),
        content: z.string().min(1).describe('Post body'),
        contentFormat: z.enum(['markdown', 'html']).optional().describe('Defaults to markdown'),
        tags: z.array(z.string()).max(5).optional().describe('Up to 5 tags'),
        publicationId: z.string().optional().describe('Publish into this publication instead of your profile'),
        publishStatus: z.enum(['draft', 'public', 'unlisted']).optional().describe('Defaults to draft'),
        canonicalUrl: z.string().url().optional().describe('Original URL if cross-posting')
      }
    },
    async (args) => publishWithConfirmation(server, client, args)
  );

  await server.connect(new StdioServerTransport());
  console.error('medium-mcp-server running on stdio');
}

main().catch((error) => {
  console.error('Fatal error:', error.message ?? error);
  process.exit(1);
});
