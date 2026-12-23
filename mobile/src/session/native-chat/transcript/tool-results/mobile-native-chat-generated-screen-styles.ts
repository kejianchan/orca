import { StyleSheet } from 'react-native'
import { radii, spacing, typography } from '../../../../theme/mobile-theme'
import { themedStyleSheet } from '../../../../theme/themed-styles'
import { TRANSCRIPT_TEXT_INDENT } from '../messages/mobile-native-chat-message-styles'

export const generatedScreenStylesSheet = themedStyleSheet((colors) => ({
  screenGroup: {
    marginTop: spacing.xs,
    marginLeft: TRANSCRIPT_TEXT_INDENT,
    gap: spacing.xs
  },
  screenRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm
  },
  screen: {
    maxWidth: '100%',
    gap: spacing.xs
  },
  screenText: {
    color: colors.textMuted,
    fontSize: typography.metaSize
  },
  screenUnavailable: {
    maxWidth: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgRaised
  },
  screenLink: {
    alignSelf: 'flex-start',
    paddingVertical: spacing.xs
  }
}))
