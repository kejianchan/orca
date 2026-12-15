import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { OptionalBoolean, OptionalString, requiredString } from './rpc-param-primitives'

// `orca review-checklist`: `workspace` is a worktree selector the CLI resolved; omitted where a command reads all.

const Caller = { callerSessionId: OptionalString }

export const ReviewChecklistSubmit = lazyZodSchema(() =>
  z.object({
    ...Caller,
    workspace: OptionalString,
    /** The reviewer's JSON, checked on the host. */
    review: z.record(z.string(), z.unknown()),
    dryRun: OptionalBoolean,
    dropMissing: OptionalBoolean
  })
)

export const ReviewChecklistList = lazyZodSchema(() =>
  z.object({
    workspace: OptionalString,
    /** A project name, matched ignoring case. */
    project: OptionalString,
    status: z.enum(['open', 'all']).optional()
  })
)

export const ReviewChecklistShow = lazyZodSchema(() =>
  z.object({
    workspace: requiredString('Missing workspace'),
    revision: z.number().int().positive().optional(),
    format: z.enum(['md', 'json']).optional()
  })
)

export const ReviewChecklistProgress = lazyZodSchema(() =>
  z.object({
    ...Caller,
    workspace: requiredString('Missing workspace'),
    ids: z.array(z.string()).min(1),
    state: z.enum(['working', 'done']),
    item: z.number().int().positive().optional(),
    note: OptionalString
  })
)

export const ReviewChecklistImport = lazyZodSchema(() =>
  z.object({
    files: z
      .array(
        z.object({
          /** The Markdown as the reviewer's file has it. */
          text: z.string(),
          /** `~` form where under the home directory; names the file and its date directory. */
          sourcePath: requiredString('Missing source path'),
          /** A worktree selector, used when the file's own front matter names no workspace. */
          workspace: OptionalString,
          reviewerBotId: OptionalString,
          reviewerBotName: OptionalString
        })
      )
      .min(1),
    dryRun: OptionalBoolean
  })
)
