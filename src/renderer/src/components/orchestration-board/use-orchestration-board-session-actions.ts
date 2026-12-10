import { useCallback } from 'react'
import { toast } from 'sonner'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store/index'
import { translate } from '@/i18n/i18n'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { useRepos } from '@/store/repos/use-repository-catalog'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { useAiVaultPanelWorkspace } from '../right-sidebar/ai-vault/scope/use-ai-vault-panel-workspace'
import { useAiVaultPanelSessionResume } from '../right-sidebar/ai-vault/session-actions/use-ai-vault-panel-session-resume'
import { useAiVaultSessionLaunchActions } from '../right-sidebar/ai-vault/session-actions/ai-vault-session-launch-actions'
import { revealAiVaultSessionPath } from '../right-sidebar/ai-vault/session-actions/ai-vault-session-path-actions'

export type OrchestrationBoardSessionActions = {
  openSession: (session: AiVaultSession) => void
  openDirectory: (session: AiVaultSession) => void
  copyResumeCommand: (session: AiVaultSession) => void
}

/** View-only session actions, backed by the same resume and reveal paths Agent Session History rows use. */
export function useOrchestrationBoardSessionActions(
  sessions: readonly AiVaultSession[]
): OrchestrationBoardSessionActions {
  const { workspaceId, worktree } = useAiVaultPanelWorkspace(undefined)
  const repos = useRepos()
  const allWorktrees = useAllWorktrees()
  const resumeTargetState = useAppStore(
    useShallow((state) => ({
      projects: state.projects,
      settings: state.settings,
      folderWorkspaces: selectFolderWorkspaces(state),
      projectGroups: state.projectGroups,
      repos: state.repos,
      worktreesByRepo: selectWorktreesByRepo(state)
    }))
  )
  const agentCmdOverrides = useAppStore((state) => state.settings?.agentCmdOverrides)
  const { getSessionResumeState } = useAiVaultPanelSessionResume({
    sessions,
    repos,
    allWorktrees,
    workspaceId,
    resumeTargetState
  })
  const launch = useAiVaultSessionLaunchActions({
    activeWorktree: worktree ?? null,
    activeWorktreeId: workspaceId,
    targetState: resumeTargetState,
    agentCmdOverrides
  })
  const { handleResume, copyResumeCommand } = launch

  const openSession = useCallback(
    (session: AiVaultSession): void => {
      // A native chat opens by its own owner; a CLI session needs a workspace to resume in.
      const state = session.structuredSession ? null : getSessionResumeState(session)
      if (state && (state.blocked || !state.worktreeId)) {
        toast.error(
          translate(
            'orchestrationBoard.openBlocked',
            'No workspace is available to open this session in.'
          )
        )
        return
      }
      handleResume(session, state?.worktreeId ?? undefined)
      // The launch reveals its workspace, but not when that workspace is already active; the board must not stay on top.
      useAppStore.getState().setActiveView('terminal')
    },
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
