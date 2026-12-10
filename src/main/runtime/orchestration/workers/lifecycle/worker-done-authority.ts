import type { MessageRow } from '../../db/orchestration-records'
import { parsePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'

type LifecycleAssignee = {
  assignee_handle: string | null
  assignee_pane_key: string | null
}

// Pane break-out changes tab ids; unparseable legacy keys support exact equality only.
function isSamePane(assigneePaneKey: string, senderPaneKey: string): boolean {
  if (assigneePaneKey === senderPaneKey) {
    return true
  }
  const assigneeLeaf = parsePaneKey(assigneePaneKey)?.leafId
  const senderLeaf = parsePaneKey(senderPaneKey)?.leafId
  return Boolean(assigneeLeaf && senderLeaf && assigneeLeaf === senderLeaf)
}

/** Whether a lifecycle message comes from the Dispatch's own worker: its pane, or for a legacy row its recorded handle. */
export function hasLifecycleAuthority(dispatch: LifecycleAssignee, msg: MessageRow): boolean {
  if (dispatch.assignee_pane_key) {
    return Boolean(
      msg.sender_pane_key && isSamePane(dispatch.assignee_pane_key, msg.sender_pane_key)
    )
  }
  // Legacy rows require the recorded handle; payload knowledge alone grants no authority.
  return dispatch.assignee_handle === msg.from_handle
}

/** Why a lifecycle message was refused: who the Dispatch expected, against who sent the message. */
export function buildLifecycleAuthorityRejectionReason(
  dispatchId: string,
  dispatch: LifecycleAssignee,
  msg: MessageRow
): string {
  return (
    `dispatch ${dispatchId} expected handle ${dispatch.assignee_handle ?? '<unknown>'}, ` +
    `pane ${dispatch.assignee_pane_key ?? '<legacy>'}; received handle ${msg.from_handle}, ` +
    `pane ${msg.sender_pane_key ?? '<missing>'}`
  )
}
