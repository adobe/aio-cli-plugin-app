/*
Copyright 2019 Adobe. All rights reserved.
This file is licensed to you under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License. You may obtain a copy
of the License at http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed under
the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
OF ANY KIND, either express or implied. See the License for the specific language
governing permissions and limitations under the License.
*/

const TheCommand = require('../../../src/commands/app/deploy')
const BaseCommand = require('../../../src/BaseCommand')
const cloneDeep = require('lodash.clonedeep')
const dataMocks = require('../../data-mocks/config-loader')
const helpersActual = jest.requireActual('../../../src/lib/app-helper.js')
const authHelpersActual = jest.requireActual('../../../src/lib/auth-helper')

const open = jest.fn()
const ora = require('ora')
const mockBundleFunc = jest.fn()

jest.mock('../../../src/lib/app-helper.js')
const helpers = require('../../../src/lib/app-helper.js')

jest.mock('../../../src/lib/audit-logger.js')
const auditLogger = require('../../../src/lib/audit-logger.js')

jest.mock('../../../src/lib/auth-helper')
const authHelper = require('../../../src/lib/auth-helper')

const mockWebLib = require('@adobe/aio-lib-web')
const mockRuntimeLib = require('@adobe/aio-lib-runtime')

jest.mock('@adobe/aio-lib-db')
const mockDbLib = require('@adobe/aio-lib-db')

// virtual: the queue SDK is private and not necessarily installed
jest.mock('app-builder-native-queue-sdk-poc', () => ({ init: jest.fn() }), { virtual: true })
const mockQueueSdk = require('app-builder-native-queue-sdk-poc')

jest.mock('@adobe/aio-lib-core-config')
const mockConfig = require('@adobe/aio-lib-core-config')
const MOCK_ACCESS_TOKEN = 'mocktoken'

const mockConfigData = {
  app: {
    hasFrontend: true,
    hasBackend: true
  },
  web: {
    injectedConfig: 'asldkfj'
  }
}

jest.unstable_mockModule('open', () => ({ default: open }))

jest.mock('../../../src/lib/log-forwarding', () => {
  const orig = jest.requireActual('../../../src/lib/log-forwarding')
  return {
    ...orig,
    init: jest.fn()
  }
})
const LogForwarding = require('../../../src/lib/log-forwarding')
const { DB_STATUS } = require('../../../src/lib/defaults')

const createWebExportAnnotation = (value) => ({
  annotations: { 'web-export': value }
})

const createAppConfig = (aioConfig = {}, appFixtureName = 'legacy-app') => {
  const appConfig = dataMocks(appFixtureName, aioConfig).all
  // change this, dataMocks allows to inject custom configuration
  if (appFixtureName.includes('app')) {
    appConfig.application = { ...appConfig.application, ...aioConfig }
  }
  return appConfig
}

const mockExtRegExcShellPayload = ({ excShellView = true } = {}) => {
  const payload = {
    endpoints: {}
  }

  if (excShellView) {
    payload.endpoints['dx/excshell/1'] = {
      view: [
        { metadata: {} }
      ]
    }
  }

  helpers.buildExtensionPointPayloadWoMetadata.mockReturnValueOnce(payload)
  mockLibConsoleCLI.updateExtensionPointsWithoutOverwrites.mockReturnValueOnce(payload)
  mockLibConsoleCLI.updateExtensionPoints.mockReturnValueOnce(payload)
}

const mockExtRegExcShellPayloadFailure = () => {
  const payload = {
    endpoints: {
      'dx/excshell/1': {
        view: [
          { metadata: {} }
        ]
      }
    }
  }
  helpers.buildExtensionPointPayloadWoMetadata.mockReturnValueOnce(payload)
  mockLibConsoleCLI.updateExtensionPointsWithoutOverwrites.mockRejectedValueOnce(new Error('mock error'))
}

const mockExtRegExcShellAndNuiPayload = () => {
  const payload = {
    endpoints: {
      'dx/excshell/1': {
        view: [
          { metadata: {} }
        ]
      },
      'dx/asset-compute/worker/1': {
        workerProcess: [
        ]
      }
    }
  }
  helpers.buildExtensionPointPayloadWoMetadata.mockReturnValueOnce(payload)
  mockLibConsoleCLI.updateExtensionPointsWithoutOverwrites.mockReturnValueOnce(payload)
  mockLibConsoleCLI.updateExtensionPoints.mockReturnValueOnce(payload)
}

const mockGetExtensionPointsRetractedApp = () => {
  const payload = [{
    status: 'RETRACTED',
    appId: '1234'
  }]
  mockLibConsoleCLI.getApplicationExtensions.mockReturnValue(payload)
}

const mockGetExtensionPointsPublishedApp = () => {
  const payload = [{
    status: 'PUBLISHED',
    appId: '1234'
  }]
  mockLibConsoleCLI.getApplicationExtensions.mockReturnValue(payload)
}

const mockGetProject = () => {
  const payload = {
    appId: '1234'
  }
  mockLibConsoleCLI.getProject.mockReturnValue(payload)
}

const mockLibConsoleCLI = {
  updateExtensionPoints: jest.fn(),
  updateExtensionPointsWithoutOverwrites: jest.fn(),
  getProject: jest.fn(),
  getApplicationExtensions: jest.fn()
}

const mockLogForwarding = {
  isLocalConfigChanged: jest.fn(),
  getLocalConfigWithSecrets: jest.fn(),
  updateServerConfig: jest.fn()
}

afterAll(() => {
  jest.clearAllMocks()
  jest.resetAllMocks()
})

let command

beforeEach(() => {
  helpers.writeConfig.mockReset()
  helpers.runInProcess.mockReset()
  helpers.buildExtensionPointPayloadWoMetadata.mockReset()
  helpers.buildExcShellViewExtensionMetadata.mockReset()
  helpers.createWebExportFilter.mockReset()
  helpers.rewriteActionUrlInEntities.mockReset()
  mockConfig.reload.mockReset()
  mockLogForwarding.isLocalConfigChanged.mockReset()
  mockLogForwarding.getLocalConfigWithSecrets.mockReset()
  mockLogForwarding.updateServerConfig.mockReset()

  jest.clearAllMocks()

  helpers.wrapError.mockImplementation(msg => msg)
  helpers.createWebExportFilter.mockImplementation(filterValue => helpersActual.createWebExportFilter(filterValue))
  helpers.getFilesCountWithExtension.mockImplementation((dir) => {
    return [
      '3 Javascript file(s)',
      '2 CSS file(s)',
      '5 image(s)',
      '1 HTML page(s)'
    ]
  })

  helpers.rewriteActionUrlInEntities.mockImplementation(async ({ entities }) => {
    return entities
  })

  authHelper.setRuntimeApiHostAndAuthHandler.mockImplementation((aioConfig) => aioConfig)
  authHelper.getAccessToken.mockImplementation(() => {
    return {
      accessToken: MOCK_ACCESS_TOKEN,
      env: 'stage'
    }
  })

  LogForwarding.init.mockResolvedValue(mockLogForwarding)

  command = new TheCommand([])
  command.error = jest.fn()
  command.log = jest.fn()
  command.warn = jest.fn()
  command.appConfig = cloneDeep(mockConfigData)
  command.appConfig.actions = { dist: 'actions' }
  command.appConfig.web.distProd = 'dist'
  command.config = { runCommand: jest.fn(), runHook: jest.fn().mockResolvedValue({ successes: [] }) }
  command.buildOneExt = jest.fn()
  command.getFullConfig = jest.fn().mockResolvedValue({
    aio: {
      project: {
        workspace: {
          name: 'test-workspace'
        }
      }
    },
    packagejson: {
      name: 'test-app',
      version: '1.0.0'
    }
  })
  command.getAppExtConfigs = jest.fn().mockResolvedValue(createAppConfig(command.appConfig))
  command.getLibConsoleCLI = jest.fn(() => mockLibConsoleCLI)

  mockRuntimeLib.deployActions.mockResolvedValue({ actions: [] })
  mockWebLib.bundle.mockResolvedValue({ run: mockBundleFunc })

  mockLogForwarding.isLocalConfigChanged.mockReturnValue(true)
  const config = new LogForwarding.LogForwardingConfig('destination', { field: 'value' })
  mockLogForwarding.getLocalConfigWithSecrets.mockReturnValue(config)
})

test('exports', async () => {
  expect(typeof TheCommand).toEqual('function')
  expect(TheCommand.prototype instanceof BaseCommand).toBeTruthy()
})

test('description', async () => {
  expect(TheCommand.description).toBeDefined()
})

test('aliases', async () => {
  expect(TheCommand.aliases).toEqual([])
})

test('flags', async () => {
  expect(typeof TheCommand.flags.action).toBe('object')
  expect(TheCommand.flags.action.char).toBe('a')
  expect(typeof TheCommand.flags.action.description).toBe('string')
  expect(JSON.stringify(TheCommand.flags.action.exclusive)).toStrictEqual(JSON.stringify(['extension', { name: 'publish', when: () => { } }]))

  expect(typeof TheCommand.flags['web-assets']).toBe('object')
  expect(typeof TheCommand.flags['web-assets'].description).toBe('string')
  expect(TheCommand.flags['web-assets'].default).toEqual(true)
  expect(TheCommand.flags['web-assets'].allowNo).toEqual(true)

  expect(typeof TheCommand.flags['force-build']).toBe('object')
  expect(typeof TheCommand.flags['force-build'].description).toBe('string')
  expect(TheCommand.flags['force-build'].default).toEqual(true)
  expect(TheCommand.flags['force-build'].allowNo).toEqual(true)

  expect(typeof TheCommand.flags['content-hash']).toBe('object')
  expect(typeof TheCommand.flags['content-hash'].description).toBe('string')
  expect(TheCommand.flags['content-hash'].default).toEqual(true)
  expect(TheCommand.flags['content-hash'].allowNo).toEqual(true)

  expect(typeof TheCommand.flags.extension).toBe('object')
  expect(typeof TheCommand.flags.extension.description).toBe('string')
  expect(TheCommand.flags.extension.char).toEqual('e')
  expect(TheCommand.flags.extension.exclusive).toEqual(['action'])

  expect(typeof TheCommand.flags.publish).toBe('object')
  expect(typeof TheCommand.flags.publish.description).toBe('string')
  expect(TheCommand.flags.publish.default).toEqual(true)
  expect(TheCommand.flags.publish.allowNo).toEqual(true)

  expect(typeof TheCommand.flags['force-deploy']).toBe('object')
  expect(typeof TheCommand.flags['force-deploy'].description).toBe('string')
  expect(TheCommand.flags['force-deploy'].default).toEqual(false)

  expect(typeof TheCommand.flags['force-publish']).toBe('object')
  expect(typeof TheCommand.flags['force-publish'].description).toBe('string')
  expect(TheCommand.flags['force-publish'].default).toEqual(false)
  expect(TheCommand.flags['force-publish'].exclusive).toEqual(['action', 'publish'])

  expect(typeof TheCommand.flags.open).toBe('object')
  expect(typeof TheCommand.flags.open.description).toBe('string')
  expect(TheCommand.flags.open.default).toEqual(false)

  expect(typeof TheCommand.flags.build).toBe('object')
  expect(typeof TheCommand.flags.build.description).toBe('string')
  expect(TheCommand.flags.build.default).toEqual(true)
  expect(TheCommand.flags.build.allowNo).toEqual(true)

  expect(typeof TheCommand.flags.queues).toBe('object')
  expect(typeof TheCommand.flags.queues.description).toBe('string')
  expect(TheCommand.flags.queues.default).toEqual(true)
  expect(TheCommand.flags.queues.allowNo).toEqual(true)

  expect(typeof TheCommand.flags.actions).toBe('object')
  expect(typeof TheCommand.flags.actions.description).toBe('string')
  expect(TheCommand.flags.actions.default).toEqual(true)
  expect(TheCommand.flags.actions.allowNo).toEqual(true)
  expect(TheCommand.flags.actions.exclusive).toEqual(['action'])
})

describe('reload config on pre hooks', () => {
  const ext = (hooks = {}, extra = {}) => ({ ...createAppConfig(command.appConfig).application, hooks, ...extra })
  const enableFor = (...hooksEnabled) => {
    helpers.isEnvEnabledForHook.mockImplementation((env, hook) => env === 'AIO_RELOAD_CONFIG_ON_PRE_HOOKS' && hooksEnabled.includes(hook))
  }

  beforeEach(() => {
    helpers.isEnvEnabledForHook.mockReset()
    command.publishExtensionPoints = jest.fn().mockResolvedValue({ endpoints: {} })
  })

  test('builds and deploys an extension added by the pre-app-build hook', async () => {
    enableFor('pre-app-build')
    command.getAppExtConfigs.mockResolvedValueOnce({ a: ext({ 'pre-app-build': 'hook' }), c: ext() })
    command.buildOneExt.mockResolvedValueOnce({ a: ext({ 'pre-app-build': 'hook' }), b: ext(), c: ext() })

    await command.run()
    expect(command.buildOneExt.mock.calls.map(c => c[0])).toEqual(['a', 'b', 'c'])
    expect(command.buildOneExt).toHaveBeenCalledWith('a', expect.anything(), expect.anything(), expect.anything(), true)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(3)
    expect(command.log).toHaveBeenCalledWith('Config reloaded, extensions added: b')
    expect(Object.keys(command.publishExtensionPoints.mock.calls[0][0])).toEqual(['a', 'b', 'c'])
  })

  test('skips an extension removed by the pre-app-build hook', async () => {
    enableFor('pre-app-build')
    command.getAppExtConfigs.mockResolvedValueOnce({ a: ext({ 'pre-app-build': 'hook' }), b: ext() })
    command.buildOneExt.mockResolvedValueOnce({ b: ext() })

    await command.run()
    expect(command.buildOneExt.mock.calls.map(c => c[0])).toEqual(['a', 'b'])
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(command.log).toHaveBeenCalledWith('Config reloaded, extensions removed: a')
    expect(Object.keys(command.publishExtensionPoints.mock.calls[0][0])).toEqual(['b'])
  })

  test('uses the reloaded config of the current extension after the pre-app-build hook', async () => {
    enableFor('pre-app-build')
    command.getAppExtConfigs.mockResolvedValueOnce({ a: ext({ 'pre-app-build': 'hook' }) })
    command.buildOneExt.mockResolvedValueOnce({ a: ext({}, { marker: 'new' }) })

    await command.run()
    expect(mockRuntimeLib.deployActions.mock.calls[0][0].marker).toBe('new')
  })

  test('does not pass the reload option to buildOneExt with --no-build', async () => {
    enableFor('pre-app-build')
    command.getAppExtConfigs.mockResolvedValueOnce({ a: ext({ 'pre-app-build': 'hook' }) })
    command.argv = ['--no-build']

    await command.run()
    expect(command.buildOneExt).not.toHaveBeenCalled()
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
  })

  test('refreshes the config of the extension after the pre-app-deploy hook', async () => {
    enableFor('pre-app-deploy')
    command.getAppExtConfigs
      .mockResolvedValueOnce({ a: ext({ 'pre-app-deploy': 'hook' }) })
      .mockResolvedValueOnce({ a: ext({ 'pre-app-deploy': 'hook' }, { marker: 'new' }) })

    await command.run()
    expect(command.getAppExtConfigs).toHaveBeenLastCalledWith(expect.anything(), { fresh: true })
    expect(command.buildOneExt).toHaveBeenCalledWith('a', expect.anything(), expect.anything(), expect.anything())
    expect(mockRuntimeLib.deployActions.mock.calls[0][0].marker).toBe('new')
    expect(command.publishExtensionPoints.mock.calls[0][0].a.marker).toBe('new')
  })

  test('skips the extension removed by the pre-app-deploy hook', async () => {
    enableFor('pre-app-deploy')
    command.getAppExtConfigs
      .mockResolvedValueOnce({ a: ext({ 'pre-app-deploy': 'hook' }), b: ext() })
      .mockResolvedValueOnce({ b: ext() })

    await command.run()
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining("extension 'a' was removed by the pre-app-deploy hook"))
    expect(Object.keys(command.publishExtensionPoints.mock.calls[0][0])).toEqual(['b'])
  })

  test('does not reload when the variable is off', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce({ a: ext({ 'pre-app-build': 'hook', 'pre-app-deploy': 'hook' }) })

    await command.run()
    expect(command.getAppExtConfigs).toHaveBeenCalledTimes(1)
    expect(command.buildOneExt).toHaveBeenCalledWith('a', expect.anything(), expect.anything(), expect.anything())
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
  })
})

describe('run', () => {
  test('build & deploy an App with no flags', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig, 'app-exc-nui'))
    helpers.buildExtensionPointPayloadWoMetadata.mockReturnValueOnce({
      endpoints: {
        'dx/excshell/1': {
          view: [{
            metadata: {}
          }]
        }
      }
    })

    mockExtRegExcShellPayload()
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(command.buildOneExt).toHaveBeenCalledTimes(3)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(3) // 3 extensions
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(2)
  })

  test('build & deploy an App verbose', async () => {
    const appConfig = createAppConfig(command.appConfig, 'app-exc-nui')
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)
    helpers.buildExtensionPointPayloadWoMetadata.mockReturnValueOnce({
      endpoints: {
        'dx/excshell/1': {
          view: [{
            metadata: {}
          }]
        }
      }
    })

    mockExtRegExcShellPayload()
    command.argv = ['-v']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(3) // 3 extensions
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(2)
    expect(command.buildOneExt).toHaveBeenCalledTimes(3)
    expect(command.buildOneExt).toHaveBeenCalledWith('application',
      appConfig.application,
      expect.objectContaining({ verbose: true, 'force-build': true }),
      expect.anything())
  })

  test('build & deploy --no-web-assets', async () => {
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    command.argv = ['--no-web-assets']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(0)
    expect(command.buildOneExt).toHaveBeenCalledTimes(1)
    expect(command.buildOneExt).toHaveBeenCalledWith('application',
      appConfig.application,
      expect.objectContaining({ 'web-assets': false, 'force-build': true }),
      expect.anything())
  })

  test('build & deploy only one action using --action (workspace: Production)', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig, 'exc'))
    mockGetExtensionPointsRetractedApp() // not published
    mockGetProject()
    command.getFullConfig.mockResolvedValue({
      aio: {
        project: {
          workspace: {
            name: 'Production'
          },
          org: {
            id: '1111'
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    })

    command.argv = ['--no-web-assets', '--action', 'c']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(0)
    expect(command.buildOneExt).toHaveBeenCalledTimes(1)
    // action flag sets --no-publish, which means no getApplicationExtensions
    expect(mockLibConsoleCLI.getApplicationExtensions).not.toHaveBeenCalled()
  })

  test('deploy does not require logged in user with --no-publish (workspace: Production)', async () => {
    authHelper.getAccessToken.mockImplementation(authHelpersActual.getAccessToken)

    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig, 'exc'))
    mockGetExtensionPointsRetractedApp() // not published
    command.getFullConfig.mockResolvedValue({
      aio: {
        project: {
          workspace: {
            name: 'Production'
          },
          org: {
            id: '1111'
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    })

    command.argv = ['--no-publish']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(command.buildOneExt).toHaveBeenCalledTimes(1)
    expect(mockLibConsoleCLI.getApplicationExtensions).not.toHaveBeenCalled()

    expect(auditLogger.sendAppDeployAuditLog).toHaveBeenCalledTimes(0)
    expect(auditLogger.sendAppAssetsDeployedAuditLog).toHaveBeenCalledTimes(0)
  })

  test('build & deploy only some actions using --action', async () => {
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    command.argv = ['--no-web-assets', '-a', 'a', '-a', 'b', '--action', 'c']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(0)
    expect(command.buildOneExt).toHaveBeenCalledTimes(1)
    expect(mockLibConsoleCLI.getApplicationExtensions).toHaveBeenCalledTimes(0)

    expect(command.buildOneExt).toHaveBeenCalledWith('application',
      appConfig.application,
      expect.objectContaining({ 'web-assets': false, action: ['a', 'b', 'c'], 'force-build': true }),
      expect.anything())
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledWith(appConfig.application, {
      filterEntities: { actions: ['a', 'b', 'c'] },
      useForce: false
    },
    expect.any(Function))
  })

  test('build & deploy only an action using --action and --no-publish', async () => {
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    command.argv = ['--no-web-assets', '--action', 'c', '--no-publish']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(0)
    expect(command.buildOneExt).toHaveBeenCalledTimes(1)

    expect(command.buildOneExt).toHaveBeenCalledWith('application',
      appConfig.application,
      expect.objectContaining({ 'web-assets': false, action: ['c'], 'force-build': true }),
      expect.anything())
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledWith(appConfig.application, {
      filterEntities: { actions: ['c'] },
      useForce: false
    },
    expect.any(Function))
  })

  test('build & deploy actions with no actions folder and no manifest', async () => {
    command.appConfig.app.hasFrontend = true
    command.appConfig.app.hasBackend = false
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    command.argv = ['--no-web-assets']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(0)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(0)
    expect(command.buildOneExt).toHaveBeenCalledTimes(1)
    expect(command.buildOneExt).toHaveBeenCalledWith('application',
      appConfig.application,
      expect.objectContaining({ 'web-assets': false, 'force-build': true }),
      expect.anything())
  })

  test('build & deploy actions with no actions folder but with a manifest', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    command.argv = ['--no-web-assets']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(0)
    expect(command.buildOneExt).toHaveBeenCalledTimes(1)
  })

  test('build & deploy with --no-actions', async () => {
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    command.argv = ['--no-actions']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(0)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(command.buildOneExt).toHaveBeenCalledTimes(1)
    expect(command.buildOneExt).toHaveBeenCalledWith('application',
      appConfig.application,
      expect.objectContaining({ actions: false, 'force-build': true }),
      expect.anything())
  })

  test('build & deploy with --no-actions with no static folder', async () => {
    command.appConfig.app.hasFrontend = false
    command.appConfig.app.hasBackend = false
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    command.argv = ['--no-actions']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(0)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(0)
    expect(command.buildOneExt).toHaveBeenCalledTimes(1)
    expect(command.buildOneExt).toHaveBeenCalledWith('application',
      appConfig.application,
      expect.objectContaining({ actions: false, 'force-build': true }),
      expect.anything())
  })

  test('build & deploy with no manifest.yml', async () => {
    command.appConfig.app.hasFrontend = true
    command.appConfig.app.hasBackend = false
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(0)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(command.buildOneExt).toHaveBeenCalledTimes(1)
    expect(command.buildOneExt).toHaveBeenCalledWith('application',
      appConfig.application,
      expect.objectContaining({ 'force-build': true }),
      expect.anything())
  })

  test('--no-build', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    command.argv = ['--no-build']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(command.buildOneExt).toHaveBeenCalledTimes(0)
  })

  test('--no-build --verbose', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    command.argv = ['--no-build', '--verbose']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(command.buildOneExt).toHaveBeenCalledTimes(0)
  })

  test('--no-build --no-actions', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    command.argv = ['--no-build', '--no-actions']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(0)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(command.buildOneExt).toHaveBeenCalledTimes(0)
  })

  test('--no-build --no-web-assets', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    command.argv = ['--no-build', '--no-web-assets']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(0)
    expect(command.buildOneExt).toHaveBeenCalledTimes(0)
  })

  test('--no-force-build', async () => {
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    command.argv = ['--no-force-build']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(command.buildOneExt).toHaveBeenCalledTimes(1)
    expect(command.buildOneExt).toHaveBeenCalledWith('application', appConfig.application, expect.objectContaining({ 'force-build': false }), expect.anything()) // force-build is true by default for build cmd
  })

  test.each([
    [['--no-log-forwarding-update']],
    [['--no-actions']],
    [['--no-log-forwarding-update', '--no-actions']]
  ])('no log forwarding update due to %s arg(s) specified', async (args) => {
    command.argv = args
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(LogForwarding.init).toHaveBeenCalledTimes(0)
  })

  test('deploy should show ui url', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    mockWebLib.deployWeb.mockResolvedValue('https://example.com')

    command.argv = []
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('https://example.com'))
  })

  test('deploy should open ui url with --open', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    open.mockReset()
    mockWebLib.deployWeb.mockResolvedValue('https://example.com')

    command.argv = ['--open']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(open).toHaveBeenCalledWith(expect.stringContaining('https://example.com'))
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('https://example.com'))
  })

  test('deploy should warn and continue if the browser cannot be opened with --open', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    open.mockReset()
    open.mockRejectedValueOnce(new Error('spawn xdg-open ENOENT'))
    mockWebLib.deployWeb.mockResolvedValue('https://example.com')

    command.argv = ['--open']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(open).toHaveBeenCalledWith(expect.stringContaining('https://example.com'))
    expect(command.warn).toHaveBeenCalledWith('Could not open browser: spawn xdg-open ENOENT')
  })

  test('deploy should show ui and exc url if AIO_LAUNCH_PREFIX_URL is set', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    mockWebLib.deployWeb.mockResolvedValue('https://example.com')
    mockConfig.get.mockReturnValue('http://prefix?fake=')

    command.argv = []
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('https://example.com'))
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('http://prefix?fake=https://example.com'))
  })

  test('deploy should show ui and open exc url if AIO_LAUNCH_PREFIX_URL is set and --open', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    mockWebLib.deployWeb.mockResolvedValue('https://example.com')
    mockConfig.get.mockReturnValue('http://prefix?fake=')
    open.mockReset()

    command.argv = ['--open']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('https://example.com'))
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('http://prefix?fake=https://example.com'))
    expect(open).toHaveBeenCalledWith('http://prefix?fake=https://example.com')
  })

  test('deploy should show action urls (web-export: true)', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    mockRuntimeLib.deployActions.mockResolvedValue({
      actions: [
        { name: 'pkg/action', url: 'https://fake.com/action', ...createWebExportAnnotation(true) },
        { name: 'pkg/actionNoUrl', ...createWebExportAnnotation(true) }
      ]
    })

    command.argv = []
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('web actions:'))
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('https://fake.com/action'))
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('pkg/actionNoUrl'))
  })

  test('deploy should show action urls (web-export: false)', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    mockRuntimeLib.deployActions.mockResolvedValue({
      actions: [
        { name: 'pkg/action', url: 'https://fake.com/action', ...createWebExportAnnotation(false) },
        { name: 'pkg/actionNoUrl', ...createWebExportAnnotation(false) }
      ]
    })

    command.argv = []
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('non-web actions:'))
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('https://fake.com/action'))
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('pkg/actionNoUrl'))
  })

  test.each(['pre-app-deploy', 'post-app-deploy'])('%s error fails the command', async (hook) => {
    const appConfig = createAppConfig(command.appConfig)
    appConfig.application.hooks = { [hook]: hook }
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)
    const error = new Error(`${hook} failed`)
    helpers.runInProcess.mockImplementation(script => script === hook ? Promise.reject(error) : undefined)
    await command.run()
    expect(command.error).toHaveBeenCalledWith(error)
  })

  test('should fail if scripts.deployActions fails', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    const error = new Error('mocklfailure')
    mockRuntimeLib.deployActions.mockRejectedValue(error)

    await expect(command.run()).rejects.toEqual(error)
    expect(command.buildOneExt).toHaveBeenCalled()
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
  })

  test('should fail if scripts.deployWeb fails', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    const error = new Error('mock failure')
    mockRuntimeLib.deployActions.mockResolvedValue({ actions: [] })
    mockWebLib.deployWeb.mockRejectedValue(error)

    await expect(command.run()).rejects.toEqual(error)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
  })

  test('should fail if log forwarding config is invalid', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    const error = new Error('mock failure')
    mockLogForwarding.getLocalConfigWithSecrets.mockImplementation(() => { throw error })
    await expect(command.run()).rejects.toEqual(error)
  })

  test('should fail if log forwarding update fails', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    const error = new Error('mock failure')
    mockLogForwarding.updateServerConfig.mockImplementation(() => { throw error })
    await expect(command.run()).rejects.toEqual(error)
  })

  test('spinner should be called for progress logs on deployWeb call , with verbose', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    mockRuntimeLib.deployActions.mockResolvedValue({ actions: [] })
    mockWebLib.deployWeb.mockImplementation(async (config, log) => {
      log('progress log')
      return 'ok'
    })

    command.argv = ['-v']
    await command.run()
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
  })

  test('spinner should be called for progress logs on deployWeb call , without verbose', async () => {
    command.appConfig.web = { injectedConfig: 'sdf' }
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    mockRuntimeLib.deployActions.mockResolvedValue({ actions: [] })
    mockWebLib.deployWeb.mockImplementation(async (config, log) => {
      log('progress log')
      return 'ok'
    })

    await command.run()
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
  })

  test('deploy (--no-actions and --no-web-assets) for application - nothing to be done', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    command.getFullConfig.mockResolvedValue({
      aio: {
        project: {
          workspace: {
            name: 'Production'
          },
          org: {
            id: '1111'
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    })
    const noScriptFound = undefined
    helpers.runInProcess
      .mockResolvedValueOnce(noScriptFound) // pre-app-deploy
      .mockResolvedValueOnce(noScriptFound) // post-app-deploy

    command.argv = ['--no-actions', '--no-web-assets']
    await command.run()

    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(0)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(0)
    expect(command.error).toHaveBeenCalledWith('Nothing to be done 🚫')
  })

  test('deploy (--no-actions and --no-web-assets) for extension - publish', async () => {
    mockGetProject()
    mockGetExtensionPointsRetractedApp()
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig, 'exc'))
    command.getFullConfig.mockResolvedValue({
      aio: {
        project: {
          workspace: {
            name: 'foo'
          },
          org: {
            id: '1111'
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    })
    mockExtRegExcShellPayload()
    const noScriptFound = undefined
    helpers.runInProcess
      .mockResolvedValueOnce(noScriptFound) // pre-app-deploy
      .mockResolvedValueOnce(noScriptFound) // post-app-deploy

    command.argv = ['--no-actions', '--no-web-assets', '--force-publish']
    await command.run()

    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(0)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(0)
    expect(mockLibConsoleCLI.updateExtensionPoints).toHaveBeenCalledTimes(1)
    expect(mockLibConsoleCLI.updateExtensionPointsWithoutOverwrites).toHaveBeenCalledTimes(0)
  })

  test('deploy (--no-actions)', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    const noScriptFound = undefined
    helpers.runInProcess
      .mockResolvedValueOnce(noScriptFound) // pre-app-deploy
      .mockResolvedValueOnce(noScriptFound) // post-app-deploy

    command.argv = ['--no-actions']
    await command.run()
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(0)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(command.error).toHaveBeenCalledTimes(0)
  })

  test('deploy (--no-web-assets)', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    const noScriptFound = undefined
    helpers.runInProcess
      .mockResolvedValueOnce(noScriptFound) // pre-app-deploy
      .mockResolvedValueOnce(noScriptFound) // post-app-deploy

    command.argv = ['--no-web-assets']
    await command.run()
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(0)
    expect(command.error).toHaveBeenCalledTimes(0)
  })

  test('deploy reloads env after pre-app-deploy and reloads config before deploying actions', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    helpers.reloadEnvOnPreHooks.mockClear()
    const noScriptFound = undefined
    helpers.runInProcess
      .mockResolvedValueOnce(noScriptFound) // pre-app-deploy
      .mockResolvedValueOnce(noScriptFound) // deploy-actions
      .mockResolvedValueOnce(noScriptFound) // post-app-deploy

    command.argv = ['--no-web-assets']
    await command.run()

    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    // env reload is gated, the config reload just before deploying actions is not
    expect(helpers.reloadEnvOnPreHooks).toHaveBeenCalledTimes(1)
    expect(helpers.reloadEnvOnPreHooks).toHaveBeenCalledWith('pre-app-deploy')
    expect(helpers.runInProcess.mock.invocationCallOrder[0]).toBeLessThan(
      helpers.reloadEnvOnPreHooks.mock.invocationCallOrder[0]
    )
    expect(mockConfig.reload).toHaveBeenCalledTimes(1)
    expect(mockConfig.reload.mock.invocationCallOrder[0]).toBeLessThan(
      mockRuntimeLib.deployActions.mock.invocationCallOrder[0]
    )
  })

  test('deploy (has deploy-actions and deploy-static hooks)', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    const noScriptFound = undefined
    const childProcess = {}
    helpers.runInProcess
      .mockResolvedValueOnce(noScriptFound) // pre-app-deploy
      .mockResolvedValueOnce(childProcess) // deploy-actions (uses hook)
      .mockResolvedValueOnce(childProcess) // deploy-static (uses hook)
      .mockResolvedValueOnce(noScriptFound) // post-app-deploy

    mockRuntimeLib.deployActions.mockResolvedValue({ actions: [] })
    await command.run()
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(0)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(0)
    expect(command.error).toHaveBeenCalledTimes(0)
  })

  test('deploy (pre and post hooks have errors)', async () => {
    // only the pre error should be handled, and execution should stop
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    helpers.runInProcess
      .mockRejectedValueOnce('error-pre-app-deploy') // pre-app-deploy

    command.error.mockImplementationOnce((msg) => { throw new Error(msg) })
    await expect(command.run()).rejects.toThrow('error-pre-app-deploy')

    expect(helpers.runInProcess).toHaveBeenCalledTimes(1)
    expect(command.config.runHook).not.toHaveBeenCalledWith(expect.stringContaining('deploy'), expect.anything())
    expect(mockRuntimeLib.deployActions).not.toHaveBeenCalled()
    expect(mockWebLib.deployWeb).not.toHaveBeenCalled()
  })

  test('deploy (post hooks have errors)', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    helpers.runInProcess
      .mockResolvedValueOnce('error-pre-app-deploy') // pre-app-deploy
      .mockResolvedValueOnce(undefined) // deploy-actions
      .mockResolvedValueOnce(undefined) // deploy-static
      .mockRejectedValueOnce('error-post-app-deploy') // post-app-deploy

    command.error.mockImplementationOnce((msg) => { throw new Error(msg) })
    await expect(command.run()).rejects.toThrow('error-post-app-deploy')

    expect(command.config.runHook).toHaveBeenCalledWith('deploy-actions',
      expect.objectContaining({
        appConfig: expect.any(Object),
        filterEntities: []
      }))
    // 3 calls: preparse (from parse()) + deploy-actions + deploy-static
    expect(command.config.runHook).toHaveBeenCalledTimes(3)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
  })

  test('deploy (deploy-actions hook has an error)', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    const noScriptFound = undefined
    helpers.runInProcess
      .mockResolvedValueOnce(noScriptFound) // pre-app-deploy (no error)
      .mockRejectedValueOnce('error-deploy-actions') // deploy-actions (rethrows error)
      .mockResolvedValueOnce(noScriptFound) // deploy-static (will not reach here)
      .mockResolvedValueOnce(noScriptFound) // post-app-deploy (will not reach here)

    await expect(command.run()).rejects.toEqual('error-deploy-actions')
    expect(command.log).toHaveBeenCalledTimes(0)
  })

  test('deploy (deploy-static hook has an error)', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    const noScriptFound = undefined
    helpers.runInProcess
      .mockResolvedValueOnce(noScriptFound) // pre-app-deploy (no error)
      .mockResolvedValueOnce(noScriptFound) // deploy-actions (uses inbuilt, no error)
      .mockRejectedValueOnce('error-deploy-static') // deploy-static (rethrows error)
      .mockResolvedValueOnce(noScriptFound) // post-app-deploy (will not reach here)

    await expect(command.run()).rejects.toEqual('error-deploy-static')
    expect(command.log).toHaveBeenCalledTimes(0)
  })

  test('nothing to be published (--no-publish, --no-web-assets, --no-actions)', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    command.argv = ['--no-publish', '--no-web-assets', '--no-actions']
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(1)
    expect(command.error).toHaveBeenCalledWith(expect.stringMatching(/Nothing to be done/))
  })

  test('deploy for standalone app --no-publish (no login)', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig, 'exc'))
    mockGetExtensionPointsPublishedApp()
    mockGetProject()
    command.getFullConfig.mockResolvedValue({
      aio: {
        project: {
          workspace: {
            name: 'foo'
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    })
    mockExtRegExcShellPayload()
    command.argv = ['--no-publish']
    await command.run()

    expect(mockLibConsoleCLI.getProject).toHaveBeenCalledTimes(0)
    expect(mockLibConsoleCLI.getApplicationExtensions).toHaveBeenCalledTimes(0)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockLibConsoleCLI.updateExtensionPoints).toHaveBeenCalledTimes(0)
    expect(mockLibConsoleCLI.updateExtensionPointsWithoutOverwrites).toHaveBeenCalledTimes(0)
  })

  test('deploy for PUBLISHED Production extension - no publish', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig, 'exc'))
    mockGetExtensionPointsPublishedApp()
    mockGetProject()
    command.getFullConfig.mockResolvedValue({
      aio: {
        project: {
          workspace: {
            name: 'Production'
          },
          org: {
            id: '1111'
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    })
    mockExtRegExcShellPayload()
    await command.run()

    expect(mockLibConsoleCLI.getProject).toHaveBeenCalledTimes(1)
    expect(mockLibConsoleCLI.getApplicationExtensions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(0)
    expect(mockLibConsoleCLI.updateExtensionPoints).toHaveBeenCalledTimes(0)
    expect(mockLibConsoleCLI.updateExtensionPointsWithoutOverwrites).toHaveBeenCalledTimes(0)
  })

  test('deploy for PUBLISHED Production extension - force deploy', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig, 'exc'))
    mockGetExtensionPointsPublishedApp()
    mockGetProject()
    command.getFullConfig.mockResolvedValue({
      aio: {
        project: {
          workspace: {
            name: 'Production'
          },
          org: {
            id: '1111'
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    })
    mockExtRegExcShellPayload()
    command.argv = ['--force-deploy']
    await command.run()

    expect(mockLibConsoleCLI.getProject).toHaveBeenCalledTimes(1)
    expect(mockLibConsoleCLI.getApplicationExtensions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ useForce: true }), expect.any(Function))
    expect(mockLibConsoleCLI.updateExtensionPoints).toHaveBeenCalledTimes(0)
    expect(mockLibConsoleCLI.updateExtensionPointsWithoutOverwrites).toHaveBeenCalledTimes(0)
  })

  test('deploy for PUBLISHED Production extension - force deploy, fails to publish', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig, 'exc'))
    mockGetExtensionPointsPublishedApp()
    mockGetProject()
    command.getFullConfig.mockResolvedValue({
      aio: {
        project: {
          workspace: {
            name: 'Production'
          },
          org: {
            id: '1111'
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    })
    mockExtRegExcShellPayloadFailure()
    command.argv = ['--force-deploy']
    await command.run()

    expect(mockLibConsoleCLI.getProject).toHaveBeenCalledTimes(1)
    expect(mockLibConsoleCLI.getApplicationExtensions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ useForce: true }), expect.any(Function))
    expect(mockLibConsoleCLI.updateExtensionPoints).toHaveBeenCalledTimes(0)
    expect(mockLibConsoleCLI.updateExtensionPointsWithoutOverwrites).toHaveBeenCalledTimes(0)
  })

  test('deploy for Production legacy app', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    command.getFullConfig.mockResolvedValue({
      aio: {
        project: {
          workspace: {
            name: 'Production'
          },
          org: {
            id: '1111'
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    })
    command.argv = []
    await command.run()

    expect(mockLibConsoleCLI.getProject).toHaveBeenCalledTimes(0)
    expect(mockLibConsoleCLI.getApplicationExtensions).toHaveBeenCalledTimes(0)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockLibConsoleCLI.updateExtensionPoints).toHaveBeenCalledTimes(0)
    expect(mockLibConsoleCLI.updateExtensionPointsWithoutOverwrites).toHaveBeenCalledTimes(0)
  })

  test('deploy for RETRACTED Production extension - publish', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig, 'exc'))
    mockGetProject()
    mockGetExtensionPointsRetractedApp()
    command.getFullConfig.mockResolvedValue({
      aio: {
        project: {
          workspace: {
            name: 'Production'
          },
          org: {
            id: '1111'
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    })
    mockExtRegExcShellPayload({ excShellView: false })
    await command.run()

    expect(mockLibConsoleCLI.getProject).toHaveBeenCalledTimes(1)
    expect(mockLibConsoleCLI.getApplicationExtensions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockLibConsoleCLI.updateExtensionPoints).toHaveBeenCalledTimes(0)
    expect(mockLibConsoleCLI.updateExtensionPointsWithoutOverwrites).toHaveBeenCalledTimes(1)
  })

  test('publish phase (no force, exc+nui payload)', async () => {
    mockGetProject()
    mockGetExtensionPointsRetractedApp()
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig, 'app-exc-nui'))
    command.getFullConfig.mockResolvedValue({
      aio: {
        project: {
          workspace: {
            name: 'foo'
          },
          org: {
            id: '1111'
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    })
    mockExtRegExcShellAndNuiPayload()
    command.argv = []
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    // For app-exc-nui config, we have 2 extensions that need web assets deployed
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(2)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(3) // 3 extensions
  })

  test('should update log forwarding on server when local config is defined', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    const expectedConfig = new LogForwarding.LogForwardingConfig('destination', { field: 'value' })
    await command.run()
    expect(mockLogForwarding.updateServerConfig).toHaveBeenCalledWith(expectedConfig)
  })

  test('log forwarding is not updated on server when local config is absent', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    const config = new LogForwarding.LogForwardingConfig()
    mockLogForwarding.getLocalConfigWithSecrets.mockReturnValue(config)
    await command.run()
    expect(mockLogForwarding.updateServerConfig).toHaveBeenCalledTimes(0)
  })

  test('log forwarding is not updated on server when local config is absent --verbose', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    const config = new LogForwarding.LogForwardingConfig()
    mockLogForwarding.getLocalConfigWithSecrets.mockReturnValue(config)
    command.argv = ['--verbose']
    await command.run()
    expect(mockLogForwarding.updateServerConfig).toHaveBeenCalledTimes(0)
  })

  test('log forwarding is not updated on server when local config not changed', async () => {
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    mockLogForwarding.isLocalConfigChanged.mockReturnValue(false)
    await command.run()
    expect(mockLogForwarding.updateServerConfig).toHaveBeenCalledTimes(0)
  })

  test('does NOT fire `event` hooks when feature flag is NOT enabled', async () => {
    const runHook = jest.fn().mockResolvedValue({ successes: [] })
    command.config = { runHook }
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    command.argv = []
    await command.run()
    expect(command.error).not.toHaveBeenCalled()
    expect(runHook).not.toHaveBeenCalledWith('pre-deploy-event-reg')
    expect(runHook).not.toHaveBeenCalledWith('post-deploy-event-reg')
  })

  test('DOES fire `event` hooks when feature flag IS enabled', async () => {
    const runHook = jest.fn().mockResolvedValue({ successes: [] })
    command.config = { runHook }
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    await command.run()
    expect(command.error).not.toHaveBeenCalled()
    expect(runHook).toHaveBeenCalledWith('pre-deploy-event-reg', expect.any(Object))
    expect(runHook).toHaveBeenCalledWith('post-deploy-event-reg', expect.any(Object))
  })

  test('handles error and exits when first hook fails', async () => {
    const runHook = jest.fn()
      .mockResolvedValueOnce({ successes: [] }) // preparse
      .mockResolvedValueOnce({
        successes: [],
        failures: [{ plugin: { name: 'ifailedu' }, error: 'some error' }]
      })
    command.config = { runHook }
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    await command.run()
    expect(runHook).toHaveBeenCalledWith('pre-deploy-event-reg', expect.any(Object))
    // technically, I think only the first hook should be called -jm
    expect(runHook).toHaveBeenCalledWith('post-deploy-event-reg', expect.any(Object))
    expect(command.error).toHaveBeenCalledTimes(1)
  })

  test('handles error and exits when second hook fails', async () => {
    const runHook = jest.fn()
      .mockResolvedValueOnce({ successes: [] }) // preparse
      .mockResolvedValueOnce({
        successes: [{ plugin: { name: 'imsuccess' }, result: 'some string' }],
        failures: []
      })
      .mockResolvedValueOnce({
        successes: [],
        failures: [{ plugin: { name: 'ifailedu' }, error: 'some error' }]
      })
    command.config = { runHook }
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    await command.run()
    expect(runHook).toHaveBeenCalledWith('pre-deploy-event-reg', expect.any(Object))
    expect(runHook).toHaveBeenCalledWith('post-deploy-event-reg', expect.any(Object))
    expect(command.error).toHaveBeenCalledTimes(1)
  })

  test('handles error and exits when third hook fails', async () => {
    const runHook = jest.fn()
      .mockResolvedValueOnce({ successes: [] }) // preparse
      .mockResolvedValueOnce({
        successes: [{ plugin: { name: 'imsuccess' }, result: 'some string' }],
        failures: []
      })
      .mockResolvedValueOnce({
        successes: [{ plugin: { name: 'imsuccess' }, result: 'some string' }],
        failures: []
      })
      .mockResolvedValueOnce({
        successes: [],
        failures: [{ plugin: { name: 'ifailedu' }, error: 'some error' }]
      })
    command.config = { runHook }
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))
    await command.run()
    expect(runHook).toHaveBeenCalledWith('pre-deploy-event-reg', expect.any(Object))
    expect(runHook).toHaveBeenCalledWith('post-deploy-event-reg', expect.any(Object))
    expect(command.error).toHaveBeenCalledTimes(1)
  })

  test('Send audit logs for successful app deploy', async () => {
    const mockToken = 'mocktoken'
    const mockEnv = 'stage'
    const mockOrg = 'mockorg'
    const mockProject = 'mockproject'
    const mockWorkspaceId = 'mockworkspaceid'
    const mockWorkspaceName = 'mockworkspacename'
    authHelper.getAccessToken.mockResolvedValueOnce({
      accessToken: mockToken,
      env: mockEnv
    })

    const fullConfig = {
      aio: {
        project: {
          id: mockProject,
          org: {
            id: mockOrg
          },
          workspace: {
            id: mockWorkspaceId,
            name: mockWorkspaceName
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    }
    command.getFullConfig = jest.fn().mockReturnValue(fullConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(auditLogger.sendAppAssetsDeployedAuditLog).toHaveBeenCalledTimes(1)
    expect(auditLogger.sendAppAssetsDeployedAuditLog).toHaveBeenCalledWith({
      accessToken: mockToken,
      appInfo: {
        name: 'test-app',
        version: '1.0.0',
        runtimeNamespace: undefined,
        project: {
          id: mockProject,
          org: {
            id: mockOrg
          },
          workspace: {
            id: mockWorkspaceId,
            name: mockWorkspaceName
          }
        }
      },
      cliCommandFlags: {
        actions: true,
        build: true,
        'config-validation': true,
        'content-hash': true,
        'force-build': true,
        'force-deploy': false,
        'force-events': false,
        'force-publish': false,
        'log-forwarding-update': true,
        open: false,
        publish: false,
        queues: true,
        'web-assets': true
      },
      env: mockEnv,
      opItems: [
        '3 Javascript file(s)',
        '2 CSS file(s)',
        '5 image(s)',
        '1 HTML page(s)'
      ]
    })
  })

  test('Do not send audit logs for successful app deploy, if case of no token', async () => {
    const mockToken = null
    const mockEnv = 'stage'
    const mockOrg = 'mockorg'
    const mockProject = 'mockproject'
    const mockWorkspaceId = 'mockworkspaceid'
    const mockWorkspaceName = 'mockworkspacename'

    authHelper.getAccessToken.mockResolvedValueOnce({
      accessToken: mockToken,
      env: mockEnv
    })

    const fullConfig = {
      aio: {
        project: {
          id: mockProject,
          org: {
            id: mockOrg
          },
          workspace: {
            id: mockWorkspaceId,
            name: mockWorkspaceName
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    }
    command.getFullConfig = jest.fn().mockReturnValue(fullConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(auditLogger.sendAppAssetsDeployedAuditLog).toHaveBeenCalledTimes(0)
  })

  test('Send audit logs for successful app deploy + web assets', async () => {
    const mockToken = 'mocktoken'
    const mockEnv = 'stage'
    const mockOrg = 'mockorg'
    const mockProject = 'mockproject'
    const mockWorkspaceId = 'mockworkspaceid'
    const mockWorkspaceName = 'mockworkspacename'

    command.argv = ['--web-assets']

    authHelper.getAccessToken.mockResolvedValueOnce({
      accessToken: mockToken,
      env: mockEnv
    })

    const fullConfig = {
      aio: {
        project: {
          id: mockProject,
          org: {
            id: mockOrg
          },
          workspace: {
            id: mockWorkspaceId,
            name: mockWorkspaceName
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    }
    command.getFullConfig = jest.fn().mockReturnValue(fullConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(helpers.getFilesCountWithExtension).toHaveBeenCalledTimes(2)
    expect(auditLogger.sendAppAssetsDeployedAuditLog).toHaveBeenCalledWith({
      accessToken: mockToken,
      appInfo: {
        name: 'test-app',
        version: '1.0.0',
        runtimeNamespace: undefined,
        project: {
          id: mockProject,
          org: {
            id: mockOrg
          },
          workspace: {
            id: mockWorkspaceId,
            name: mockWorkspaceName
          }
        }
      },
      cliCommandFlags: {
        actions: true,
        build: true,
        'config-validation': true,
        'content-hash': true,
        'force-build': true,
        'force-deploy': false,
        'force-events': false,
        'force-publish': false,
        'log-forwarding-update': true,
        open: false,
        publish: false,
        queues: true,
        'web-assets': true
      },
      env: mockEnv,
      opItems: [
        '3 Javascript file(s)',
        '2 CSS file(s)',
        '5 image(s)',
        '1 HTML page(s)'
      ]
    })
  })

  test('Should deploy successfully even if (app deploy) Audit log service is unavailable (--verbose)', async () => {
    const mockToken = 'mocktoken'
    const mockEnv = 'stage'
    const mockOrg = 'mockorg'
    const mockProject = 'mockproject'
    const mockWorkspaceId = 'mockworkspaceid'
    const mockWorkspaceName = 'mockworkspacename'
    authHelper.getAccessToken.mockResolvedValueOnce({
      accessToken: mockToken,
      env: mockEnv
    })

    command.getFullConfig = jest.fn().mockReturnValue({
      aio: {
        project: {
          id: mockProject,
          org: {
            id: mockOrg
          },
          workspace: {
            id: mockWorkspaceId,
            name: mockWorkspaceName
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    })

    auditLogger.sendAppDeployAuditLog.mockRejectedValue({
      message: 'Internal Server Error',
      status: 500
    })

    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    command.argv = ['--verbose']
    await command.run()
    expect(command.log).toHaveBeenCalledWith(
      expect.stringContaining('skipping publish phase...')
    )

    expect(command.log).toHaveBeenCalledWith(
      expect.stringContaining('Successful deployment 🏄')
    )
    expect(auditLogger.sendAppDeployAuditLog).toHaveBeenCalledTimes(1)
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
  })

  test('Should deploy successfully even if (app assets deploy)Audit log service is unavailable', async () => {
    const mockToken = 'mocktoken'
    const mockEnv = 'stage'
    const mockOrg = 'mockorg'
    const mockProject = 'mockproject'
    const mockWorkspaceId = 'mockworkspaceid'
    const mockWorkspaceName = 'mockworkspacename'
    authHelper.getAccessToken.mockResolvedValueOnce({
      accessToken: mockToken,
      env: mockEnv
    })

    command.getFullConfig = jest.fn().mockReturnValue({
      aio: {
        project: {
          id: mockProject,
          org: {
            id: mockOrg
          },
          workspace: {
            id: mockWorkspaceId,
            name: mockWorkspaceName
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    })

    auditLogger.sendAppAssetsDeployedAuditLog.mockRejectedValue({
      message: 'Internal Server Error',
      status: 500
    })

    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.log).toHaveBeenCalledWith(
      expect.stringContaining('skipping publish phase...')
    )

    expect(command.log).toHaveBeenCalledWith(
      expect.stringContaining('Successful deployment 🏄')
    )
    expect(auditLogger.sendAppAssetsDeployedAuditLog).toHaveBeenCalledTimes(1)
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
  })

  test('Should deploy successfully even if Audit log service is unavailable (--verbose', async () => {
    const mockToken = 'mocktoken'
    const mockEnv = 'stage'
    const mockOrg = 'mockorg'
    const mockProject = 'mockproject'
    const mockWorkspaceId = 'mockworkspaceid'
    const mockWorkspaceName = 'mockworkspacename'
    authHelper.getAccessToken.mockResolvedValueOnce({
      accessToken: mockToken,
      env: mockEnv
    })

    command.getFullConfig = jest.fn().mockReturnValue({
      aio: {
        project: {
          id: mockProject,
          org: {
            id: mockOrg
          },
          workspace: {
            id: mockWorkspaceId,
            name: mockWorkspaceName
          }
        }
      },
      packagejson: {
        name: 'test-app',
        version: '1.0.0'
      }
    })

    auditLogger.sendAppAssetsDeployedAuditLog.mockRejectedValue({
      message: 'Internal Server Error',
      status: 500
    })

    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    command.argv = ['--verbose']
    await command.run()
    expect(command.log).toHaveBeenCalledWith(
      expect.stringContaining('skipping publish phase...')
    )

    expect(command.log).toHaveBeenCalledWith(
      expect.stringContaining('Successful deployment 🏄')
    )
    expect(auditLogger.sendAppAssetsDeployedAuditLog).toHaveBeenCalledTimes(1)
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
  })
})

describe('database provisioning', () => {
  let mockDb
  beforeEach(() => {
    mockDb = {
      provisionStatus: jest.fn(),
      provisionRequest: jest.fn()
    }
    mockDbLib.init.mockResolvedValue(mockDb)
  })

  // Helper functions for unit tests
  const createDatabaseConfig = (region = null, provision = true) => ({
    ow: { namespace: 'test_ns', auth: 'user:pass' },
    manifest: {
      full: {
        database: {
          'auto-provision': provision,
          ...(region && { region })
        }
      }
    }
  })

  const runProvisionTest = async (
    config,
    flags,
    spinner,
    accessToken = MOCK_ACCESS_TOKEN,
    mockResult = { status: DB_STATUS.PROVISIONED, region: 'amer' },
    mockStatus = { status: DB_STATUS.NOT_PROVISIONED }
  ) => {
    if (mockStatus instanceof Error) {
      mockDb.provisionStatus.mockRejectedValueOnce(mockStatus)
    } else {
      mockDb.provisionStatus.mockResolvedValueOnce(mockStatus)
    }

    if (mockResult instanceof Error) {
      mockDb.provisionRequest.mockRejectedValueOnce(mockResult)
    } else {
      mockDb.provisionRequest.mockResolvedValueOnce(mockResult)
    }

    await command.provisionDatabase(config, spinner, flags, accessToken).catch(e => { throw e })
    return spinner
  }

  test('should provision database when auto-provision is true', async () => {
    mockDb.provisionStatus.mockResolvedValue({ status: DB_STATUS.NOT_PROVISIONED })
    mockDb.provisionRequest.mockResolvedValue({ status: DB_STATUS.PROVISIONED, region: 'amer' })
    const appConfigWithDb = createAppConfig({ ...command.appConfig, ...createDatabaseConfig() })

    command.getAppExtConfigs.mockResolvedValueOnce(appConfigWithDb)

    await command.run()

    expect(command.error).toHaveBeenCalledTimes(0)

    const expectedInitConfig = { ow: { namespace: 'test_ns' }, token: MOCK_ACCESS_TOKEN }
    expect(mockDbLib.init).toHaveBeenCalledWith(expect.objectContaining(expectedInitConfig))
    expect(mockDb.provisionStatus).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionRequest).toHaveBeenCalledTimes(1)

    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(command.log).toHaveBeenCalledWith(
      expect.stringContaining('Successful deployment 🏄')
    )
  })

  test('should not provision database when access token is missing', async () => {
    authHelper.getAccessToken.mockResolvedValueOnce({
      accessToken: null,
      env: 'stage'
    })
    mockDb.provisionStatus.mockResolvedValue({ status: DB_STATUS.NOT_PROVISIONED })
    mockDb.provisionRequest.mockResolvedValue({ status: DB_STATUS.PROVISIONED, region: 'amer' })
    const appConfigWithDb = createAppConfig({ ...command.appConfig, ...createDatabaseConfig() })

    command.getAppExtConfigs.mockResolvedValueOnce(appConfigWithDb)

    await expect(command.run()).rejects.toThrow('Database deployment requires an IMS access token.')

    expect(mockDbLib.init).not.toHaveBeenCalled()
    expect(mockDb.provisionStatus).not.toHaveBeenCalled()
    expect(mockDb.provisionRequest).not.toHaveBeenCalled()
    expect(mockRuntimeLib.deployActions).not.toHaveBeenCalled()
    expect(mockWebLib.deployWeb).not.toHaveBeenCalled()
  })

  test('should not provision database when auto-provision is false', async () => {
    mockDb.provisionStatus.mockResolvedValue({ status: DB_STATUS.NOT_PROVISIONED })
    mockDb.provisionRequest.mockResolvedValue({ status: DB_STATUS.PROVISIONED, region: 'emea' })

    const appConfigWithoutDb = createAppConfig({ ...command.appConfig, ...createDatabaseConfig(null, false) })

    command.getAppExtConfigs.mockResolvedValueOnce(appConfigWithoutDb)

    await command.run()

    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockDbLib.init).not.toHaveBeenCalled()
    expect(mockDb.provisionStatus).not.toHaveBeenCalled()
    expect(mockDb.provisionRequest).not.toHaveBeenCalled()
    expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    expect(mockWebLib.deployWeb).toHaveBeenCalledTimes(1)
    expect(command.log).toHaveBeenCalledWith(
      expect.stringContaining('Successful deployment 🏄')
    )
  })

  //  tests for provisionDatabase method behavior
  test('should run provision command correctly with region', async () => {
    const config = createDatabaseConfig('amer')
    const flags = { verbose: false }
    const spinner = ora()
    const accessToken = 'mockAccessToken'

    await runProvisionTest(config, flags, spinner, accessToken)

    expect(spinner.start).toHaveBeenCalledWith(expect.stringContaining('Deploying database in the \'amer\' region'))
    expect(spinner.succeed).toHaveBeenCalledWith(expect.stringContaining('Database is deployed and ready for use'))

    const expectedInitConfig = {
      ow: { namespace: 'test_ns' },
      region: 'amer',
      token: accessToken
    }
    expect(mockDbLib.init).toHaveBeenCalledWith(expect.objectContaining(expectedInitConfig))
    expect(mockDb.provisionStatus).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionRequest).toHaveBeenCalledTimes(1)
  })

  test('should run provision command correctly without region', async () => {
    const config = createDatabaseConfig()
    const flags = { verbose: false }
    const spinner = ora()

    await runProvisionTest(config, flags, spinner, MOCK_ACCESS_TOKEN)

    expect(spinner.start).toHaveBeenCalledWith(expect.stringContaining('Deploying database in the default region'))
    expect(spinner.succeed).toHaveBeenCalledWith(expect.stringContaining('Database is deployed and ready for use'))

    const expectedInitConfig = { ow: { namespace: 'test_ns' } }
    expect(mockDbLib.init).toHaveBeenCalledWith(expect.objectContaining(expectedInitConfig))
    expect(mockDbLib.init).not.toHaveBeenCalledWith(expect.objectContaining({ region: expect.any(String) }))
    expect(mockDb.provisionStatus).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionRequest).toHaveBeenCalledTimes(1)
  })

  test('should show verbose output with region', async () => {
    const config = createDatabaseConfig('apac')
    const flags = { verbose: true }
    const spinner = ora()

    await runProvisionTest(config, flags, spinner, MOCK_ACCESS_TOKEN, { status: DB_STATUS.PROVISIONED, region: 'apac' }, { status: DB_STATUS.DELETED })

    // Existing database status
    expect(spinner.start).toHaveBeenCalledWith(expect.stringContaining('Checking existing database deployment status...'))
    expect(spinner.info).toHaveBeenCalledWith(expect.stringContaining('status: DELETED'))
    // Provision request
    expect(spinner.start).toHaveBeenCalledWith(expect.stringContaining('in the \'apac\' region...'))
    expect(spinner.info).toHaveBeenCalledWith(expect.stringContaining('Database provisioning result:'))
    expect(spinner.succeed).toHaveBeenCalledWith(expect.stringContaining('Database is deployed and ready for use'))
  })

  test('should show verbose output without region', async () => {
    const config = createDatabaseConfig()
    const flags = { verbose: true }
    const spinner = ora()

    await runProvisionTest(config, flags, spinner, MOCK_ACCESS_TOKEN, { status: DB_STATUS.PROVISIONED, region: 'emea' })

    // Existing database status
    expect(spinner.start).toHaveBeenCalledWith(expect.stringContaining('Checking existing database deployment status...'))
    expect(spinner.info).toHaveBeenCalledWith(expect.stringContaining('status: NOT_PROVISIONED'))
    // Provision request
    expect(spinner.start).toHaveBeenCalledWith(expect.stringContaining('in the default region...'))
    expect(spinner.info).toHaveBeenCalledWith(expect.stringContaining('Database provisioning result:'))
    expect(spinner.succeed).toHaveBeenCalledWith(expect.stringContaining('Database is deployed and ready for use'))
  })

  test('should handle provision command failure', async () => {
    const config = createDatabaseConfig('amer')
    const flags = { verbose: false }
    const error = new Error('Database provision failed')
    const spinner = ora()

    await expect(runProvisionTest(config, flags, spinner, MOCK_ACCESS_TOKEN, error))
      .rejects.toThrow('Database provision failed')
    expect(spinner.fail).toHaveBeenCalled()
  })

  test('should not provision if database is already provisioned', async () => {
    const config = createDatabaseConfig('apac')
    const spinner = ora()

    await runProvisionTest(
      config,
      {},
      spinner,
      MOCK_ACCESS_TOKEN,
      { status: DB_STATUS.PROVISIONED, region: 'amer' },
      { status: DB_STATUS.PROVISIONED, region: 'apac' }
    )

    expect(mockDbLib.init).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionStatus).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionRequest).not.toHaveBeenCalled()

    expect(spinner.succeed).toHaveBeenCalledWith(expect.stringContaining('Database is deployed and ready for use'))
  })

  test('should not provision database if request is pending', async () => {
    const config = createDatabaseConfig('apac')
    const spinner = ora()

    await runProvisionTest(
      config,
      {},
      spinner,
      MOCK_ACCESS_TOKEN,
      { status: DB_STATUS.PROVISIONED, region: 'amer' },
      { status: DB_STATUS.REQUESTED, region: 'apac' }
    )

    expect(mockDbLib.init).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionStatus).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionRequest).not.toHaveBeenCalled()

    expect(spinner.succeed).toHaveBeenCalledWith(
      expect.stringContaining('already been submitted')
    )
  })

  test('should try to provision if previous request failed', async () => {
    const config = createDatabaseConfig('apac')

    await runProvisionTest(
      config,
      { },
      ora(),
      MOCK_ACCESS_TOKEN,
      { status: DB_STATUS.PROVISIONED, region: 'amer' },
      { status: DB_STATUS.FAILED, region: 'apac' }
    )

    expect(mockDbLib.init).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionStatus).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionRequest).toHaveBeenCalledTimes(1)
  })

  test('should try to provision if database status check fails with verbose flag', async () => {
    const config = createDatabaseConfig('apac')
    const spinner = ora()

    await runProvisionTest(config, { verbose: true }, spinner, MOCK_ACCESS_TOKEN, undefined, new Error('Status check failure'))

    expect(mockDbLib.init).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionStatus).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionRequest).toHaveBeenCalledTimes(1)
    expect(spinner.warn).toHaveBeenCalledWith(expect.stringContaining('status check failed'))
  })

  test('should try to provision if database status check fails without verbose flag', async () => {
    const config = createDatabaseConfig('apac')
    const spinner = ora()

    await runProvisionTest(config, { }, spinner, MOCK_ACCESS_TOKEN, undefined, new Error('Status check failure'))

    expect(mockDbLib.init).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionStatus).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionRequest).toHaveBeenCalledTimes(1)
    expect(spinner.warn).not.toHaveBeenCalledWith(expect.stringContaining('status check failed'))
  })

  test('should report success when provision request gets submitted and responds as pending', async () => {
    const config = createDatabaseConfig()
    const spinner = ora()

    await runProvisionTest(config, {}, spinner, MOCK_ACCESS_TOKEN, { status: DB_STATUS.PROCESSING, region: 'apac' })

    expect(mockDbLib.init).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionStatus).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionRequest).toHaveBeenCalledTimes(1)
    expect(spinner.succeed).toHaveBeenCalledWith(expect.stringContaining('request submitted'))
  })

  test('should report warning when provision request reports unrecognized status', async () => {
    const config = createDatabaseConfig()
    const spinner = ora()

    await runProvisionTest(config, {}, spinner, MOCK_ACCESS_TOKEN, { status: 'OTHER_STATUS' })

    expect(mockDbLib.init).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionStatus).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionRequest).toHaveBeenCalledTimes(1)
    expect(spinner.warn).toHaveBeenCalledWith(expect.stringContaining('unexpected status'))
  })

  test('should report warning when provision request responds without status', async () => {
    const config = createDatabaseConfig()
    const spinner = ora()

    await runProvisionTest(config, {}, spinner, MOCK_ACCESS_TOKEN, {})

    expect(mockDbLib.init).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionStatus).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionRequest).toHaveBeenCalledTimes(1)
    expect(spinner.warn).toHaveBeenCalledWith(expect.stringContaining('unexpected status'))
  })

  test('should throw error if provision request returns failure status with known message', async () => {
    const config = createDatabaseConfig()
    const spinner = ora()

    await expect(runProvisionTest(config, {}, spinner, MOCK_ACCESS_TOKEN, { status: DB_STATUS.FAILED, message: 'Could not be provisioned' }))
      .rejects.toThrow('Could not be provisioned')

    expect(mockDbLib.init).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionStatus).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionRequest).toHaveBeenCalledTimes(1)
    expect(spinner.fail).toHaveBeenCalled()
  })

  test('should throw error if provision request returns failure status with unknown message', async () => {
    const config = createDatabaseConfig()
    const spinner = ora()

    await expect(runProvisionTest(config, {}, spinner, MOCK_ACCESS_TOKEN, { status: DB_STATUS.REJECTED }))
      .rejects.toThrow('Unknown error')

    expect(mockDbLib.init).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionStatus).toHaveBeenCalledTimes(1)
    expect(mockDb.provisionRequest).toHaveBeenCalledTimes(1)
    expect(spinner.fail).toHaveBeenCalled()
  })

  test('should throw error if OW namespace is missing in config', async () => {
    const config = createDatabaseConfig()
    config.ow = { auth: 'user:pass' } // missing namespace

    await expect(runProvisionTest(config, {}, ora(), MOCK_ACCESS_TOKEN)).rejects.toThrow()

    expect(mockDbLib.init).not.toHaveBeenCalled()
    expect(mockDb.provisionStatus).not.toHaveBeenCalled()
    expect(mockDb.provisionRequest).not.toHaveBeenCalled()
  })

  test('should throw error if OW config is missing entirely', async () => {
    const config = createDatabaseConfig()
    delete config.ow

    await expect(runProvisionTest(config, {}, ora(), MOCK_ACCESS_TOKEN)).rejects.toThrow()

    expect(mockDbLib.init).not.toHaveBeenCalled()
    expect(mockDb.provisionStatus).not.toHaveBeenCalled()
    expect(mockDb.provisionRequest).not.toHaveBeenCalled()
  })
})

describe('queue provisioning', () => {
  const OW = { namespace: 'test_ns', auth: 'user:pass' }
  const QUEUES = {
    orders: { retentionSeconds: 3600, dlq: { maxReceiveCount: 5 } },
    refunds: {}
  }

  const createQueueConfig = (queues = QUEUES, ow = OW) => ({
    ow,
    manifest: { full: { queues } }
  })

  const alreadyExists = () => Object.assign(
    new Error('queue \'orders\' already exists with different settings'),
    { code: 'ERROR_QUEUE_ALREADY_EXISTS' }
  )

  let mockClient

  beforeEach(() => {
    mockClient = {
      createQueue: jest.fn().mockResolvedValue(undefined),
      updateQueue: jest.fn().mockResolvedValue(undefined)
    }
    mockQueueSdk.init.mockReset()
    mockQueueSdk.init.mockResolvedValue(mockClient)
  })

  describe('during app deploy', () => {
    const runWithQueues = async (queues = QUEUES, ow = OW) => {
      command.getAppExtConfigs.mockResolvedValueOnce(
        createAppConfig({ ...command.appConfig, ...createQueueConfig(queues, ow) })
      )
      await command.run()
    }

    test('deploys each queue declared in runtimeManifest.queues with the runtime credentials', async () => {
      await runWithQueues()

      expect(command.error).toHaveBeenCalledTimes(0)
      expect(mockQueueSdk.init).toHaveBeenCalledTimes(1)
      expect(mockQueueSdk.init).toHaveBeenCalledWith({ ow: { namespace: 'test_ns', auth: 'user:pass' } })
      expect(mockClient.createQueue).toHaveBeenCalledTimes(2)
      expect(mockClient.createQueue).toHaveBeenNthCalledWith(1, 'orders', { retentionSeconds: 3600, dlq: { maxReceiveCount: 5 } })
      expect(mockClient.createQueue).toHaveBeenNthCalledWith(2, 'refunds', {})
      expect(mockClient.updateQueue).not.toHaveBeenCalled()
      expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
      expect(command.log).toHaveBeenCalledWith(expect.stringContaining('Successful deployment 🏄'))
    })

    test('does not need an IMS access token, the queue service uses the runtime auth key', async () => {
      authHelper.getAccessToken.mockResolvedValueOnce({ accessToken: null, env: 'stage' })

      await runWithQueues()

      expect(mockClient.createQueue).toHaveBeenCalledTimes(2)
      expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    })

    test('deploys queues before deploying actions', async () => {
      const order = []
      mockClient.createQueue.mockImplementation(async () => { order.push('queue') })
      mockRuntimeLib.deployActions.mockImplementation(async () => { order.push('actions'); return { actions: [] } })

      await runWithQueues()

      expect(order).toEqual(['queue', 'queue', 'actions'])
    })

    test('does not load or call the queue sdk when no queues are declared', async () => {
      await runWithQueues({})

      expect(mockQueueSdk.init).not.toHaveBeenCalled()
      expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    })

    test('skips queues with --no-queues', async () => {
      command.argv = ['--no-queues']
      await runWithQueues()

      expect(mockQueueSdk.init).not.toHaveBeenCalled()
      expect(mockRuntimeLib.deployActions).toHaveBeenCalledTimes(1)
    })

    test('skips queues when deploying specific actions with --action', async () => {
      command.argv = ['--no-web-assets', '--action', 'a']
      await runWithQueues()

      expect(mockQueueSdk.init).not.toHaveBeenCalled()
    })

    test('fails the deploy and does not deploy actions or web assets if a queue fails', async () => {
      mockClient.createQueue.mockRejectedValueOnce(new Error('quota exceeded'))

      await expect(runWithQueues()).rejects.toThrow('quota exceeded')

      expect(mockClient.createQueue).toHaveBeenCalledTimes(1)
      expect(mockRuntimeLib.deployActions).not.toHaveBeenCalled()
      expect(mockWebLib.deployWeb).not.toHaveBeenCalled()
    })

    test('fails with a clear error if there is no runtime auth key', async () => {
      await expect(runWithQueues(QUEUES, { namespace: 'test_ns' }))
        .rejects.toThrow('Queue deployment requires OW auth configuration.')

      expect(mockQueueSdk.init).not.toHaveBeenCalled()
      expect(mockRuntimeLib.deployActions).not.toHaveBeenCalled()
    })
  })

  describe('provisionQueues', () => {
    test('does nothing if there is no manifest', async () => {
      const spinner = ora()
      await command.provisionQueues({ ow: OW }, spinner, {})

      expect(mockQueueSdk.init).not.toHaveBeenCalled()
      expect(spinner.start).not.toHaveBeenCalled()
    })

    test('does nothing if queues is empty', async () => {
      const spinner = ora()
      await command.provisionQueues(createQueueConfig({}), spinner, {})

      expect(mockQueueSdk.init).not.toHaveBeenCalled()
      expect(spinner.start).not.toHaveBeenCalled()
    })

    test('reports success with the deployed queue names', async () => {
      const spinner = ora()
      await command.provisionQueues(createQueueConfig(), spinner, {})

      expect(spinner.start).toHaveBeenCalledWith(expect.stringContaining('Deploying 2 queue(s)'))
      expect(spinner.succeed).toHaveBeenCalledWith(expect.stringContaining('orders, refunds'))
    })

    test('logs per-queue progress when verbose', async () => {
      const spinner = ora()
      await command.provisionQueues(createQueueConfig(), spinner, { verbose: true })

      expect(spinner.info).toHaveBeenCalledWith(expect.stringContaining('Deploying queue \'orders\''))
      expect(spinner.info).toHaveBeenCalledWith(expect.stringContaining('Deploying queue \'refunds\''))
      expect(spinner.info).not.toHaveBeenCalledWith(expect.stringContaining('already existed'))
    })

    test('deploys a queue declared without settings (null) with default settings', async () => {
      await command.provisionQueues(createQueueConfig({ plain: null }), ora(), {})

      expect(mockClient.createQueue).toHaveBeenCalledWith('plain', {})
    })

    test('passes a copy of the settings so the sdk cannot mutate the app config', async () => {
      const config = createQueueConfig({ orders: { delay: 5 } })
      mockClient.createQueue.mockImplementationOnce(async (_name, options) => { options.delay = 999 })

      await command.provisionQueues(config, ora(), {})

      expect(config.manifest.full.queues.orders.delay).toBe(5)
    })

    test('updates a queue that already exists with different settings', async () => {
      const spinner = ora()
      mockClient.createQueue.mockRejectedValueOnce(alreadyExists())

      await command.provisionQueues(createQueueConfig(), spinner, {})

      expect(mockClient.updateQueue).toHaveBeenCalledTimes(1)
      expect(mockClient.updateQueue).toHaveBeenCalledWith('orders', { retentionSeconds: 3600, dlq: { maxReceiveCount: 5 } })
      expect(mockClient.createQueue).toHaveBeenCalledTimes(2)
      expect(spinner.succeed).toHaveBeenCalledWith(expect.stringContaining('orders, refunds'))
      expect(spinner.info).not.toHaveBeenCalled()
    })

    test('says so when verbose and an existing queue was updated', async () => {
      const spinner = ora()
      mockClient.createQueue.mockRejectedValueOnce(alreadyExists())

      await command.provisionQueues(createQueueConfig(), spinner, { verbose: true })

      expect(spinner.info).toHaveBeenCalledWith(expect.stringContaining('Queue \'orders\' already existed, its settings were updated'))
    })

    test('does not send fifo when updating, it cannot be changed after creation', async () => {
      mockClient.createQueue.mockRejectedValueOnce(alreadyExists())

      await command.provisionQueues(createQueueConfig({ orders: { fifo: true, delay: 5 } }), ora(), {})

      expect(mockClient.updateQueue).toHaveBeenCalledWith('orders', { delay: 5 })
    })

    test.each([
      ['only fifo', { fifo: true }],
      ['no settings', {}]
    ])('fails if an existing queue differs and there is nothing to update (%s)', async (_desc, settings) => {
      const spinner = ora()
      mockClient.createQueue.mockRejectedValueOnce(alreadyExists())

      await expect(command.provisionQueues(createQueueConfig({ orders: settings }), spinner, {}))
        .rejects.toMatchObject({ code: 'ERROR_QUEUE_ALREADY_EXISTS' })

      expect(mockClient.updateQueue).not.toHaveBeenCalled()
      expect(spinner.fail).toHaveBeenCalledWith(expect.stringContaining('\'orders\''))
    })

    test('stops at the first failure and names the failing queue', async () => {
      const spinner = ora()
      mockClient.createQueue.mockRejectedValueOnce(new Error('boom'))

      await expect(command.provisionQueues(createQueueConfig(), spinner, {})).rejects.toThrow('boom')

      expect(mockClient.createQueue).toHaveBeenCalledTimes(1)
      expect(mockClient.updateQueue).not.toHaveBeenCalled()
      expect(spinner.fail).toHaveBeenCalledWith(expect.stringContaining('failed for \'orders\''))
    })

    test('names the failing queue if updating it fails', async () => {
      const spinner = ora()
      mockClient.createQueue.mockRejectedValueOnce(alreadyExists())
      mockClient.updateQueue.mockRejectedValueOnce(new Error('update failed'))

      await expect(command.provisionQueues(createQueueConfig(), spinner, {})).rejects.toThrow('update failed')

      expect(spinner.fail).toHaveBeenCalledWith(expect.stringContaining('failed for \'orders\''))
    })

    test('fails without a queue name if the sdk cannot be initialized', async () => {
      const spinner = ora()
      mockQueueSdk.init.mockRejectedValueOnce(new Error('missing required values: apikey'))

      await expect(command.provisionQueues(createQueueConfig(), spinner, {})).rejects.toThrow('missing required values')

      expect(mockClient.createQueue).not.toHaveBeenCalled()
      expect(spinner.fail).toHaveBeenCalledWith(expect.not.stringContaining(' for \''))
    })

    test('does not leak the runtime auth key in progress output', async () => {
      const spinner = ora()
      mockClient.createQueue.mockRejectedValueOnce(new Error('boom'))

      await expect(command.provisionQueues(createQueueConfig(), spinner, { verbose: true })).rejects.toThrow('boom')

      const output = [spinner.start, spinner.info, spinner.succeed, spinner.fail, spinner.warn]
        .flatMap(fn => fn.mock.calls.flat())
        .join('\n')
      expect(output).not.toContain(OW.auth)
    })

    test('throws if the OW namespace is missing', async () => {
      await expect(command.provisionQueues(createQueueConfig(QUEUES, { auth: 'user:pass' }), ora(), {}))
        .rejects.toThrow('Queue deployment requires OW namespace configuration.')
      expect(mockQueueSdk.init).not.toHaveBeenCalled()
    })

    test('throws if the OW config is missing entirely', async () => {
      const config = createQueueConfig()
      delete config.ow

      await expect(command.provisionQueues(config, ora(), {}))
        .rejects.toThrow('Queue deployment requires OW namespace configuration.')
      expect(mockQueueSdk.init).not.toHaveBeenCalled()
    })

    test('throws if the OW auth key is missing', async () => {
      await expect(command.provisionQueues(createQueueConfig(QUEUES, { namespace: 'test_ns' }), ora(), {}))
        .rejects.toThrow('Queue deployment requires OW auth configuration.')
      expect(mockQueueSdk.init).not.toHaveBeenCalled()
    })
  })
})
