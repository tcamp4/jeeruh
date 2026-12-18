// Run with Node 24 from the checkout after npm ci. Only the MCP adapter needs the token.
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

const { JEERUH_URL, JEERUH_TOKEN_FILE } = process.env
if (!JEERUH_URL || !JEERUH_TOKEN_FILE) throw new Error('Set JEERUH_URL and JEERUH_TOKEN_FILE first.')

const client = new Client({ name: 'jeeruh-standup', version: '1.0.0' })
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['--experimental-strip-types', fileURLToPath(new URL('../server/mcp.ts', import.meta.url))],
  env: { JEERUH_URL, JEERUH_TOKEN_FILE },
})
try {
  await client.connect(transport)
  const result = await client.callTool({ name: 'get_sprint', arguments: {} })
  if (result.isError) throw new Error(result.content[0]?.text || 'Sprint unavailable')
  const sprint = result.structuredContent
  console.log(`${sprint.project} · ${sprint.name}`)
  console.log(`${sprint.done}/${sprint.total} issues · ${sprint.completedPoints}/${sprint.points} points`)
  console.log('Blocked:', sprint.blocked.join(', ') || 'none')
} finally {
  await client.close()
}
