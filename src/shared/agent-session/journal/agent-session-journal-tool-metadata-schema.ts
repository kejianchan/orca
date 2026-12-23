import * as z from 'zod'

/** Under agent-session-journal-schemas.ts's rules: what a tool call's block and row both carry. */
export const toolMetadataFields = () => ({
  mcpIdentity: z.object({ server: z.string(), tool: z.string() }).optional(),
  exitCode: z.number().int().optional(),
  durationMs: z.number().nonnegative().optional(),
  webSearchResults: z.array(z.object({ title: z.string(), url: z.string() })).optional(),
  outputImagePaths: z.array(z.string()).optional(),
  generatedScreens: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        width: z.number().optional(),
        height: z.number().optional(),
        imagePath: z.string().optional(),
        projectUrl: z.string().optional()
      })
    )
    .optional()
})
