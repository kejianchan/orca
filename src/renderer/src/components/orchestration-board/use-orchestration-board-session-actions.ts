import { useCallback } from 'react'
import { toast } from 'sonner'
import { useShallow } from '@/store/shallow'
import { useAppStoreFields, useAppStoreKey } from '@/store/use-app-store-keys'
import { translate } from '@/i18n/i18n'
import { openOrchestrationWorker } from '@/lib/open-orchestration-worker'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { useRepos } from '@/store/repos/use-repository-catalog'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { useAiVaultPanelWorkspace } from '../right-sidebar/ai-vault/scope/use-ai-vault-panel-workspace'
import { useAiVaultPanelSessionResume } from '../right-sidebar/ai-vault/session-actions/use-ai-vault-panel-session-resume'
import { useAiVaultOriginalPaneActions } from '../right-sidebar/ai-vault/session-actions/ai-vault-original-pane-actions'
import { useAiVaultSessionLaunchActions } from '../right-sidebar/ai-vault/session-actions/ai-vault-session-launch-actions'
import { revealAiVaultSessionPath } from '../right-sidebar/ai-vault/session-actions/ai-vault-session-path-actions'
import type { BoardNode } from './orchestration-board-model'
import { openBoardNode } from './orchestration-board-open'

export type OrchestrationBoardSessionActions = {
  openSession: (node: BoardNode) => void
  openDirectory: (session: AiVaultSession) => void
  copyResumeCommand: (session: AiVaultSession) => void
}

const LOCAL_TARGET = { kind: 'local' } as const

/** View-only session actions: workers open by their Dispatch, main sessions by the paths Agent Session History rows use. */
export function useOrchestrationBoardSessionActions(
  sessions: readonly AiVaultSession[]
): OrchestrationBoardSessionActions {
  const { workspaceId, worktree } = useAiVaultPanelWorkspace(undefined)
  const repos = useRepos()
  const allWorktrees = useAllWorktrees()
  const resumeTargetState = useAppStoreFields(
    [
      'projects',
      'settings',
      'folderWorkspaces',
      'projectGroups',
      'repos',
      'worktreesByRepo'
    ] as const,
    useShallow((state) => ({
      projects: state.projects,
      settings: state.settings,
      folderWorkspaces: selectFolderWorkspaces(state),
      projectGroups: state.projectGroups,
      repos: state.repos,
      worktreesByRepo: selectWorktreesByRepo(state)
    }))
  )
  const agentCmdOverrides = useAppStoreKey('settings', (settings) => settings?.agentCmdOverrides)
  const { getSessionPaneOwnerWorkspaceId } = useAiVaultOriginalPaneActions()
  const { getSessionResumeState } = useAiVaultPanelSessionResume({
    sessions,
    repos,
    allWorktrees,
    workspaceId,
    resumeTargetState,
    getSessionPaneOwnerWorkspaceId
  })
  const launch = useAiVaultSessionLaunchActions({
    activeWorktree: worktree ?? null,
    activeWorktreeId: workspaceId,
    targetState: resumeTargetState,
    agentCmdOverrides
  })
  const { handleResume, copyResumeCommand } = launch

  const openSession = useCallback(
    (node: BoardNode): void =>
      openBoardNode(node, {
        openWorker: (worker) => openOrchestrationWorker(worker, LOCAL_TARGET),
        openChat: (session) => handleResume(session),
        cliResumeWorkspace: (session) => {
          const state = getSessionResumeState(session)
          return state.blocked ? null : (state.worktreeId ?? null)
        },
        resumeCli: (session, worktreeId) => handleResume(session, worktreeId),
        blocked: () =>
          toast.error(
            translate(
              'orchestrationBoard.openBlocked',
              'No workspace is available to open this session in.'
            )
          )
      }),
    [getSessionResumeState, handleResume]
  )

  const openDirectory = useCallback((session: AiVaultSession): void => {
    void revealAiVaultSessionPath(session, session.cwd)
  }, [])

  const copyResume = useCallback(
    (session: AiVaultSession): void => {
      void copyResumeCommand(session, getSessionResumeState(session).worktreeId)
    },
    [copyResumeCommand, getSessionResumeState]
  )

  return { openSession, openDirectory, copyResumeCommand: copyResume }
}
