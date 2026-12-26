const baseConfig = require('../../config/electron-builder.config.cjs')

/**
 * Isolated portable Windows packaging config for the local fork.
 * Keeps upstream config/electron-builder.config.cjs untouched and omits
 * update publishing metadata so electron-updater cannot overwrite this build.
 */
module.exports = {
  ...baseConfig,
  publish: null,
  win: {
    ...baseConfig.win,
    verifyUpdateCodeSignature: false,
    signtoolOptions: {
      ...baseConfig.win?.signtoolOptions,
      publisherName: undefined
    }
  }
}
