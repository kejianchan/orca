import { spec, WORKER_ONLY } from './plugin-host-method-spec'
import { storageImagesDirParams, storageImagesDirResult } from './plugin-host-api-storage-schemas'

export const PLUGIN_IMAGES_DIR_API = {
  'storage.imagesDir': spec({
    summary:
      'The folder, created when missing, whose PNG, JPEG and WebP files the plugin\'s components panels draw with `<Image source="data">`.',
    since: 12,
    scope: 'plugin-private',
    capability: 'storage:own',
    mutation: false,
    // Why: it names a path on this machine, which frames never learn.
    surfaces: WORKER_ONLY,
    params: storageImagesDirParams,
    result: storageImagesDirResult
  })
}
