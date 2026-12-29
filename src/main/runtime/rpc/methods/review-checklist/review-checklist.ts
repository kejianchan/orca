// `orca review-checklist`: the commands over the review checklists Orca keeps (review-checklists.sqlite). The CLI
// resolves the current directory to a worktree selector; the host turns it into the workspace key the records use.
import { homedir } from 'node:os'
import { basename } from 'node:path'
import type { ReviewChecklistReviewer } from '../../../../../shared/session-relations/review-checklist-board'
import {
  ReviewChecklistImport,
  ReviewChecklistList,
  ReviewChecklistProgress,
  ReviewChecklistShow,
  ReviewChecklistSubmit
} from '../../../../../shared/rpc-contract/review-checklist-params'
import { expandTildeSelector } from '../../../../../shared/session-relations/review-checklist-home-path'
import { normalizeSessionRelationWorkspaceId } from '../../../../../shared/session-relations/session-relation-workspace-id'
import { botOfCaller } from '../../../../bots/access/bot-of-caller'
import { getReviewChecklistDb } from '../../../../session-relations/review-checklist-db'
import { listReviews, showReview } from '../../../../session-relations/review-checklist-read'
import { getReviewChecklistRuntime } from '../../../../session-relations/review-checklist-runtime'
import {
  ReviewChecklistError,
  reviewDraftFromJson
} from '../../../../session-relations/review-checklist-draft'
import {
  importReviewFiles,
  reportReviewProgress,
  workspaceNameOfKey,
  writeReview,
  type ReviewImportFile
} from '../../../../session-relations/review-checklist-submit'
import { reviewWorkspaceDirOf } from '../../../../session-relations/review-checklist-repo-derive'
import { reviewProjectOf } from '../../../../../shared/session-relations/review-checklist-projects'
import { sessionCallerOf } from '../../../orchestration/addressing/orchestration-caller-identity'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../../core'

type Resolved = { key: string; name: string }

async function resolveWorkspace(selector: string, context: RpcContext): Promise<Resolved> {
  const worktree = await context.runtime.parts.catalog.showManagedWorktree(
    expandTildeSelector(selector, homedir()),
    undefined,
    {
      matchFolders: true
    }
  )
  const key = normalizeSessionRelationWorkspaceId(worktree.id)
  if (!key) {
    throw new InvalidArgumentError(`工作区 ${selector} 没有可用的 id。`)
  }
  return { key, name: basename(worktree.git.path) }
}

/** The verified session behind the call, else the one a local CLI names; a paired client's names none. */
function reviewerOf(
  callerSessionId: string | undefined,
  context: RpcContext
): ReviewChecklistReviewer {
  const sessionId =
    sessionCallerOf(context.orchestrationCaller)?.sessionId ??
    (context.pairedDeviceId === undefined ? callerSessionId : undefined)
  const bot = botOfCaller(context.runtime, sessionId, context.pairedDeviceId)
  return { botId: bot?.id ?? null, botName: bot?.name ?? null, sessionId: sessionId ?? null }
}

/** Turns a refusal the user can act on into the CLI's invalid-argument error. */
async function refusing<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw error instanceof ReviewChecklistError ? new InvalidArgumentError(error.message) : error
  }
}

export const REVIEW_CHECKLIST_METHODS = [
  defineMethod({
    name: 'reviewChecklist.submit',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: ReviewChecklistSubmit,
    handler: (params, context) =>
      refusing(async () => {
        const named = normalizeSessionRelationWorkspaceId(
          typeof params.review.workspace === 'string' ? params.review.workspace : null
        )
        const resolved =
          named === null && params.workspace
            ? await resolveWorkspace(params.workspace, context)
            : null
        const key = named ?? resolved?.key
        if (!key) {
          throw new InvalidArgumentError(
            '不知道这份清单属于哪个工作区：在 JSON 里写 workspace（看板里的工作区 key），或用 --workspace 指定，或在该工作区目录里运行。'
          )
        }
        const now = Date.now()
        const draft = reviewDraftFromJson(
          params.review,
          resolved?.name ?? workspaceNameOfKey(key),
          now
        )
        return writeReview(getReviewChecklistDb(), draft, {
          workspaceKey: key,
          reviewer: reviewerOf(params.callerSessionId, context),
          now,
          dryRun: params.dryRun === true,
          dropMissing: params.dropMissing === true,
          source: 'cli',
          sourcePath: null
        })
      })
  }),
  defineMethod({
    name: 'reviewChecklist.list',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: ReviewChecklistList,
    handler: (params, context) =>
      refusing(async () => {
        const sources = {
          repos: context.runtime.parts.catalog.listVisibleRepos(),
          groups: context.runtime.listVisibleProjectGroups(),
          folders: context.runtime.listVisibleFolderWorkspaces()
        }
        return listReviews(
          getReviewChecklistDb(),
          {
            workspaceKey: params.workspace
              ? (await resolveWorkspace(params.workspace, context)).key
              : null,
            openOnly: params.status === 'open',
            project: params.project ?? null,
            projectOf: (key) => reviewProjectOf(key, sources),
            dirOf: (key) => reviewWorkspaceDirOf(key, sources.folders)
          },
          getReviewChecklistRuntime()?.readLinkedItems ?? null
        )
      })
  }),
  defineMethod({
    name: 'reviewChecklist.show',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: ReviewChecklistShow,
    handler: (params, context) =>
      refusing(async () =>
        showReview(getReviewChecklistDb(), {
          workspaceKey: (await resolveWorkspace(params.workspace, context)).key,
          revision: params.revision ?? null,
          format: params.format ?? 'md',
          dirOf: (key) => reviewWorkspaceDirOf(key, context.runtime.listVisibleFolderWorkspaces())
        })
      )
  }),
  defineMethod({
    name: 'reviewChecklist.progress',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: ReviewChecklistProgress,
    handler: (params, context) =>
      refusing(async () =>
        reportReviewProgress(getReviewChecklistDb(), {
          workspaceKey: (await resolveWorkspace(params.workspace, context)).key,
          ids: params.ids,
          state: params.state,
          by: reviewerOf(params.callerSessionId, context),
          itemNumber: params.item ?? null,
          note: params.note ?? null,
          now: Date.now()
        })
      )
  }),
  defineMethod({
    name: 'reviewChecklist.import',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: ReviewChecklistImport,
    handler: (params, context) =>
      refusing(async () => {
        const files: ReviewImportFile[] = []
        for (const file of params.files) {
          files.push({
            text: file.text,
            sourcePath: file.sourcePath,
            workspaceKey: file.workspace
              ? (await resolveWorkspace(file.workspace, context)).key
              : null,
            reviewer: {
              botId: file.reviewerBotId ?? null,
              botName: file.reviewerBotName ?? null,
              sessionId: null
            }
          })
        }
        const dryRun = params.dryRun === true
        return {
          dryRun,
          files: importReviewFiles(getReviewChecklistDb(), files, { dryRun, now: Date.now() })
        }
      })
  })
]
