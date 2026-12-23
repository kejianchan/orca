import { expect, it, vi } from 'vitest'
import { ClaudeControlRequestError } from '../../sdk-transport/claude-agent-sdk-control-requests'
import { ClaudeMcpAppCapture } from './claude-mcp-apps'

it('asks once when the person refuses a screenshot download, and keeps every title', async () => {
  const callTool = vi.fn(async () => {
    throw new ClaudeControlRequestError('mcp_call', 'The tool did not run: the user said no.')
  })
  const capture = new ClaudeMcpAppCapture(() => ({
    capabilities: [
      'mcp_tool_ui_meta_v1',
      'mcp_read_resource_v1',
      'mcp_call_result_not_for_model_v1',
      'mcp_call_check_permissions_v1'
    ],
    mcp: {
      status: async () => [
        {
          name: 'stitch',
          status: 'connected',
          tools: [
            {
              name: 'generate_variants',
              _meta: { ui: { resourceUri: 'ui://stitch.googleapis.com/project-viewer' } }
            },
            { name: 'download_file' }
          ]
        }
      ],
      callTool,
      readResource: async () => null,
      reconnect: async () => {},
      toggle: async () => {},
      authenticate: async () => ({}),
      submitOAuthCallbackUrl: async () => {}
    }
  }))
  const screens = ['a', 'b'].map((id) => ({
    id,
    title: id,
    screenshot: { name: `projects/1/files/${id}` }
  }))

  const fields = await new Promise((attach) =>
    capture.observe(
      { id: 'toolu_refused', name: 'mcp__stitch__generate_variants', input: {} },
      JSON.stringify({ outputComponents: [{ design: { screens } }] }),
      false,
      attach
    )
  )

  expect(fields).toEqual({
    generatedScreens: [
      { id: 'a', title: 'a' },
      { id: 'b', title: 'b' }
    ]
  })
  expect(callTool).toHaveBeenCalledTimes(1)
})
