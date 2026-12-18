import { z } from 'zod'
import { catalog } from './catalog.ts'
import pkg from '../package.json' with { type: 'json' }

// Describe the same input objects the app validates and the MCP server advertises.
export function toolSpec() {
  const paths = Object.entries(catalog).map(([name, tool]) => {
    const schema = z.toJSONSchema(tool.input, { io: 'input' })
    const result = tool.write
      ? z.strictObject({ revision: z.int(), id: z.string(), applied: z.literal(true) })
      : z.looseObject({ revision: z.int() })
    const post = {
      operationId: name,
      description: tool.description,
      tags: [tool.write ? 'Write' : 'Read'],
      parameters: [
        {
          name: 'X-BacklogBear',
          in: 'header',
          required: true,
          schema: { type: 'string', const: '1', default: '1' },
        },
      ],
      requestBody: { required: true, content: { 'application/json': { schema } } },
      responses: {
        '200': {
          description: 'Successful tool result including the current workspace revision.',
          content: { 'application/json': { schema: z.toJSONSchema(result) } },
        },
        default: {
          description: 'Request failed. Read the project again on HTTP 409.',
          content: { 'application/json': { schema: z.toJSONSchema(z.object({ error: z.string() })) } },
        },
      },
    }
    return ['/api/v1/tools/' + name, { post }]
  })
  return {
    openapi: '3.1.0',
    info: { title: 'Backlog Bear project tools', version: pkg.version },
    security: [{ projectToken: [] }],
    components: { securitySchemes: { projectToken: { type: 'http', scheme: 'bearer' } } },
    paths: Object.fromEntries(paths),
  }
}
