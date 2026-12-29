// Whom a bot request is for, as the receiving bot reads it ("your owner", "Dana on Slack").
import { CONNECTOR_SOURCE_NAMES } from '../../shared/connectors/external-conversation-link'
import type { BotRequestAsker } from '../../shared/bots/access/bot-acts-for'

type Askers = { askers: BotRequestAsker[]; askedBy?: BotRequestAsker[] }

/** Who asked the sending turn, else whom the request acts for. */
export const askedByOf = (record: Askers): BotRequestAsker[] => record.askedBy ?? record.askers

// A source a paired newer Orca named reads as it sent it.
const SOURCE_NAMES: Partial<Record<string, string>> = CONNECTOR_SOURCE_NAMES

export function botRequestAskerLabel(asker: BotRequestAsker): string {
  if (asker.kind === 'owner') {
    return 'your owner'
  }
  return asker.kind === 'person'
    ? `${asker.name ?? 'someone'} on ${SOURCE_NAMES[asker.source] ?? asker.source}`
    : 'someone Orca cannot name'
}

export const askersOf = (record: Askers): string =>
  askedByOf(record).map(botRequestAskerLabel).join(', ')
