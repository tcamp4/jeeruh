import { z } from 'zod'
import { kinds, priorities } from '../shared/model.ts'

const issue = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,7}-[0-9]+$/)
  .describe('Backlog Bear issue key, e.g. ORB-142')
const revision = z
  .int()
  .positive()
  .describe('Use the exact revision from a recent read. On conflict, read again and ask for confirmation.')
const patch = {
  title: z.string().trim().min(1).max(200),
  priority: z.enum(priorities),
  points: z.int().min(0).max(100),
  due: z.iso.date().nullable(),
  labels: z.array(z.string().trim().min(1).max(24)).max(5).describe('Complete replacement list'),
}

// The HTTP endpoint and MCP process share this contract. Keep inputs narrow and explicit.
export const catalog = {
  get_project: {
    description: 'Get the current project, workflow columns, active sprint and workspace revision.',
    write: false,
    input: z.strictObject({}),
  },
  get_sprint: {
    description: 'Summarize visible work, points, statuses and blockers in the active sprint.',
    write: false,
    input: z.strictObject({}),
  },
  search_issues: {
    description:
      'Search this project using Backlog Bear JQL, e.g. status != Done AND assignee = currentUser() ORDER BY priority DESC. Omit query for all visible issues.',
    write: false,
    input: z.strictObject({
      query: z.string().max(1500).optional(),
      offset: z.int().nonnegative().optional(),
      limit: z.int().min(1).max(50).optional(),
    }),
  },
  get_issue: {
    description:
      'Read a visible issue by key, including its plain text description and dependencies. Request recent comments explicitly.',
    write: false,
    input: z.strictObject({ id: issue, includeComments: z.boolean().optional() }),
  },
  create_issue: {
    description: 'Create a To do issue after user confirmation. Defaults to the backlog.',
    write: true,
    input: z
      .strictObject({
        revision,
        ...patch,
        kind: z.enum(kinds),
        description: z.string().max(12000),
        sprint: z.enum(['active', 'backlog']),
      })
      .partial()
      .required({ revision: true, title: true }),
  },
  update_issue: {
    description:
      'Apply confirmed field changes to one issue. Use a configured status. Omitted fields remain unchanged.',
    write: true,
    input: z.strictObject({
      revision,
      id: issue,
      fields: z.strictObject({ ...patch, status: z.string().min(1).max(26) }).partial(),
    }),
  },
  add_comment: {
    description: 'Post a plain text comment as the token owner after user confirmation.',
    write: true,
    input: z.strictObject({ revision, id: issue, text: z.string().trim().min(1).max(4000) }),
  },
} as const
export type ToolName = keyof typeof catalog
