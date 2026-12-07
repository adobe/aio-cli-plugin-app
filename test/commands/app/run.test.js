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

const TheCommand = require('../../../src/commands/app/run')
const BaseCommand = require('../../../src/BaseCommand')
const { defaultHttpServerPort: SERVER_DEFAULT_PORT } = require('../../../src/lib/defaults')
const dataMocks = require('../../data-mocks/config-loader')
const cloneDeep = require('lodash.clonedeep')
const open = jest.fn()
const { ux } = require('@oclif/core')

jest.mock('@oclif/core', () => {
  return {
    ...jest.requireActual('@oclif/core'),
    ux: {
      action: {
        start: jest.fn(),
        stop: jest.fn()
      },
      wait: jest.fn()
    }
  }
})

jest.unstable_mockModule('open', () => ({ default: open }))
jest.mock('../../../src/lib/run-dev')
const mockRunDev = require('../../../src/lib/run-dev')

jest.mock('../../../src/lib/app-helper.js')
const helpers = require('../../../src/lib/app-helper.js')

const mockConfigData = {
  app: {
    hasFrontend: true,
    hasBackend: true
  }
}

// should be same as in run.js
const DEV_KEYS_DIR = 'dist/dev-keys/'
const PRIVATE_KEY_PATH = DEV_KEYS_DIR + 'private.key'
const PUB_CERT_PATH = DEV_KEYS_DIR + 'cert-pub.crt'
const CONFIG_KEY = 'aio-dev.dev-keys'

// mocks
const mockFS = require('fs-extra')
jest.mock('fs-extra')

jest.mock('@adobe/aio-lib-core-config')
const mockConfig = require('@adobe/aio-lib-core-config')

jest.mock('https')
const https = require('https')

jest.mock('node:os')
const os = require('node:os')

jest.mock('get-port')
const getPort = require('get-port')

let command

const mockFindCommandRun = jest.fn()
const mockFindCommandLoad = jest.fn().mockReturnValue({
  run: mockFindCommandRun
})

const mockHttpsServerInstance = {
  listen: jest.fn(),
  close: jest.fn(),
  args: null
}

const createAppConfig = (aioConfig = {}, appFixtureName = 'legacy-app') => {
  const appConfig = dataMocks(appFixtureName, aioConfig).all
  appConfig.application = { ...appConfig.application, ...aioConfig }
  return appConfig
}

beforeEach(() => {
  jest.clearAllMocks()
  mockRunDev.mockReset()
  helpers.runInProcess.mockReset()

  mockConfig.get = jest.fn().mockReturnValue({ globalConfig: 'seems-legit' })

  mockFS.exists.mockReset()
  mockFS.existsSync.mockReset()
  mockFS.writeFile.mockReset()
  mockFS.readFile.mockReset()
  mockFS.ensureDir.mockReset()

  ux.action = {
    stop: jest.fn(),
    start: jest.fn()
  }
  open.mockReset()
  ux.wait = jest.fn() // .mockImplementation((ms = 1000) => { return new Promise(resolve => setTimeout(resolve, ms)) })

  os.cpus.mockImplementation(() => [{ model: 'Intel Pentium MMX' }])

  mockFindCommandLoad.mockClear()
  mockFindCommandRun.mockReset()

  command = new TheCommand()
  command.error = jest.fn()
  command.log = jest.fn()
  command.config = {
    runHook: jest.fn().mockResolvedValue({ successes: [] }),
    findCommand: jest.fn().mockReturnValue({
      load: mockFindCommandLoad
    }),
    dataDir: '/data/dir'
  }
  command.appConfig = cloneDeep(mockConfigData)
  command.getAppExtConfigs = jest.fn()

  https.createServer.mockImplementation((opts, func) => {
    mockHttpsServerInstance.args = { opts, func }
    return mockHttpsServerInstance
  })
  mockHttpsServerInstance.listen.mockReset()
  mockHttpsServerInstance.close.mockReset()
  https.createServer.mockClear()

  getPort.mockReset()

  delete process.env.PORT
})

afterEach(() => {
  jest.clearAllMocks()
})

describe('run command definition', () => {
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
    expect(typeof TheCommand.flags.serve).toBe('object')
    expect(typeof TheCommand.flags.serve.description).toBe('string')
    expect(TheCommand.flags.serve.default).toEqual(true)
    expect(TheCommand.flags.serve.allowNo).toEqual(true)

    expect(typeof TheCommand.flags.actions).toBe('object')
    expect(typeof TheCommand.flags.actions.description).toBe('string')
    expect(TheCommand.flags.actions.default).toEqual(true)
    expect(TheCommand.flags.actions.allowNo).toEqual(true)

    expect(typeof TheCommand.flags.open).toBe('object')
    expect(typeof TheCommand.flags.open.description).toBe('string')
    expect(TheCommand.flags.open.default).toEqual(false)

    expect(typeof TheCommand.flags.extension).toBe('object')
    expect(typeof TheCommand.flags.extension.description).toBe('string')
    expect(TheCommand.flags.extension.multiple).toEqual(false)
    expect(TheCommand.flags.extension.char).toEqual('e')
  })
})

/** @private */
function mockFSExists (files) {
  if (!Array.isArray(files)) { files = [files] }
  mockFS.exists.mockImplementation(async f => {
    if (files.includes(f)) {
      return true
    }
    return false
  })
  mockFS.existsSync.mockImplementation(f => {
    if (files.includes(f)) {
      return true
    }
    return false
  })
  mockFS.lstatSync.mockImplementation((f) => {
    return {
      isFile: () => true
    }
  })
}

describe('run', () => {
  test('app:run with no ui and no manifest should fail: default config', async () => {
    command.argv = []
    command.appConfig.app.hasFrontend = false
    command.appConfig.app.hasBackend = false
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledWith(Error('nothing to run.. there is no frontend and no manifest.yml, are you in a valid app?'))
  })

  test('app:run with no web-src and --no-actions should fail', async () => {
    command.argv = ['--no-actions']
    command.appConfig.app.hasFrontend = false
    command.appConfig.app.hasBackend = true
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledWith(Error('nothing to run.. there is no frontend and --no-actions is set'))
    // await expect(command.run()).rejects.toThrow('nothing to run.. there is no frontend and --no-actions is set')
  })

  test('app:run with web-src and --no-actions', async () => {
    command.argv = []
    command.appConfig.app.hasFrontend = false
    command.appConfig.app.hasBackend = true
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRunDev).toHaveBeenCalledTimes(1)
  })

  test('app:run calls log spinner --verbose', async () => {
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    mockRunDev.mockImplementation((config, dataDir, options, logFunc) => {
      logFunc('boo')
      // expect(options.isLocal).toBe(undefined)
    })
    command.argv = ['--verbose']
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRunDev).toHaveBeenCalledTimes(1)
  })

  test('app:run calls log spinner not verbose', async () => {
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    mockRunDev.mockImplementation((config, dataDir, options, logFunc) => {
      logFunc('boo')
    })
    command.argv = []
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRunDev).toHaveBeenCalledTimes(1)
  })

  test('app:run with manifest and no certificates', async () => {
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    command.argv = []
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRunDev).toHaveBeenCalledTimes(1)
  })

  test('app:run with web src and manifest', async () => {
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    command.argv = []
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRunDev).toHaveBeenCalledTimes(1)
    expect(mockRunDev).toHaveBeenCalledWith(appConfig.application, expect.any(String), expect.objectContaining({
      parcel: expect.objectContaining({
        logLevel: 'warn'
      })
    }), expect.any(Function), expect.any(Function))
  })

  test('app:run check if fetchLogs flag is set when calling scripts', async () => {
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    command.argv = []
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    await command.run()
    expect(mockRunDev).toHaveBeenCalledWith(appConfig.application, expect.any(String), expect.objectContaining({
      fetchLogs: true
    }), expect.any(Function), expect.any(Function))
  })

  test('app:run with --verbose', async () => {
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    command.argv = ['--verbose']
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRunDev).toHaveBeenCalledTimes(1)
    expect(mockRunDev).toHaveBeenCalledWith(appConfig.application, expect.any(String), expect.objectContaining({
      parcel: expect.objectContaining({
        logLevel: 'verbose'
      })
    }), expect.any(Function), expect.any(Function))
  })

  test('app:run where scripts.runDev throws', async () => {
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    const errorString = 'my-error'
    mockRunDev.mockRejectedValue(errorString)
    command.argv = []
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await expect(command.run()).rejects.toEqual(errorString)
  })

  test('run should show ui url', async () => {
    mockConfig.get.mockReturnValue(null)
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    mockRunDev.mockResolvedValue('http://localhost:1111')
    command.argv = []
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('http://localhost:1111'))
  })

  test('run should open ui url with --open', async () => {
    mockConfig.get.mockReturnValue(null)
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    mockRunDev.mockResolvedValue('http://localhost:1111')
    command.argv = ['--open']
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('http://localhost:1111'))
    expect(open).toHaveBeenCalledWith(expect.stringContaining('http://localhost:1111'))
  })

  test('run should warn and continue if the browser cannot be opened with --open', async () => {
    mockConfig.get.mockReturnValue(null)
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    mockRunDev.mockResolvedValue('http://localhost:1111')
    open.mockRejectedValueOnce(new Error('spawn xdg-open ENOENT'))
    command.warn = jest.fn()
    command.argv = ['--open']
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(command.warn).toHaveBeenCalledWith('Could not open browser: spawn xdg-open ENOENT')
    expect(command.log).toHaveBeenCalledWith('press CTRL+C to terminate dev environment')
  })

  test('run should show ui and exc url if AIO_LAUNCH_PREFIX_URL is set', async () => {
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    mockConfig.get.mockReturnValue('http://prefix?fake=')
    mockRunDev.mockResolvedValue('http://localhost:1111')
    command.argv = []
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('http://localhost:1111'))
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('http://prefix?fake=http://localhost:1111'))
  })

  test('run should show ui and open exc url if AIO_LAUNCH_PREFIX_URL is set with --open', async () => {
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    mockConfig.get.mockReturnValue('http://prefix?fake=')
    mockRunDev.mockResolvedValue('http://localhost:1111')
    command.argv = ['--open']
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('http://localhost:1111'))
    expect(command.log).toHaveBeenCalledWith(expect.stringContaining('http://prefix?fake=http://localhost:1111'))
    expect(open).toHaveBeenCalledWith('http://prefix?fake=http://localhost:1111')
  })

  test('app:run with UI and existing cert files', async () => {
    // only generate cert if the app has a UI
    mockFSExists(['web-src/', PRIVATE_KEY_PATH, PUB_CERT_PATH])
    command.argv = []
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRunDev).toHaveBeenCalledTimes(1)
    expect(mockRunDev).toHaveBeenCalledWith(appConfig.application, expect.any(String), expect.objectContaining({
      parcel: {
        shouldContentHash: false,
        logLevel: 'warn',
        https: {
          cert: PUB_CERT_PATH,
          key: PRIVATE_KEY_PATH
        }
      }
    }), expect.any(Function), expect.any(Function))
  })

  test('app:run with UI and no cert files but has cert config', async () => {
    mockFSExists(['web-src/'])
    mockConfig.get.mockReturnValue({ publicCert: 'pub cert', privateKey: 'private key' })

    command.argv = []
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRunDev).toHaveBeenCalledTimes(1)
    expect(mockRunDev).toHaveBeenCalledWith(appConfig.application, expect.any(String), expect.objectContaining({
      parcel: {
        shouldContentHash: false,
        logLevel: 'warn',
        https: {
          cert: PUB_CERT_PATH,
          key: PRIVATE_KEY_PATH
        }
      }
    }), expect.any(Function), expect.any(Function))
    expect(mockFS.ensureDir).toHaveBeenCalledWith(DEV_KEYS_DIR)
    expect(mockFS.writeFile).toHaveBeenCalledTimes(2)
    expect(mockFS.writeFile).toHaveBeenCalledWith(PUB_CERT_PATH, 'pub cert')
    expect(mockFS.writeFile).toHaveBeenCalledWith(PRIVATE_KEY_PATH, 'private key')
  })

  test('app:run with UI and no certs, should generate certificates', async () => {
    mockConfig.get.mockReturnValue(null)
    mockFS.readFile.mockResolvedValue(Buffer.from('fake content'))
    // emulate user request directly on listen
    mockHttpsServerInstance.listen.mockImplementation(() => {
      mockHttpsServerInstance.args.func({}, { writeHead: () => {}, end: () => {} })
    })

    command.argv = []
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRunDev).toHaveBeenCalledTimes(1)
    expect(mockRunDev).toHaveBeenCalledWith(appConfig.application, expect.any(String), expect.objectContaining({
      parcel: {
        shouldContentHash: false,
        logLevel: 'warn',
        https: {
          cert: PUB_CERT_PATH,
          key: PRIVATE_KEY_PATH
        }
      }
    }), expect.any(Function), expect.any(Function))
    expect(mockFS.ensureDir).toHaveBeenCalledWith(DEV_KEYS_DIR)
    expect(command.config.findCommand).toHaveBeenCalledWith('certificate:generate')
    expect(mockFindCommandRun).toHaveBeenCalledWith([`--keyout=${PRIVATE_KEY_PATH}`, `--out=${PUB_CERT_PATH}`, '-n=DeveloperSelfSigned.cert'])
  })

  test('app:run with UI and no certs, should store generated certificates into global config', async () => {
    mockConfig.get.mockReturnValue(null)
    mockFS.readFile.mockImplementation(async f => {
      if (f === PRIVATE_KEY_PATH) {
        return Buffer.from('private key')
      }
      if (f === PUB_CERT_PATH) {
        return Buffer.from('public cert')
      }
      return Buffer.from('fake content')
    })
    // emulate user request directly on listen
    mockHttpsServerInstance.listen.mockImplementation(() => {
      mockHttpsServerInstance.args.func({}, { writeHead: () => {}, end: () => {} })
    })

    command.argv = []
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRunDev).toHaveBeenCalledTimes(1)
    expect(mockRunDev).toHaveBeenCalledWith(appConfig.application, expect.any(String), expect.objectContaining({
      parcel: {
        shouldContentHash: false,
        logLevel: 'warn',
        https: {
          cert: PUB_CERT_PATH,
          key: PRIVATE_KEY_PATH
        }
      }
    }), expect.any(Function), expect.any(Function))
    expect(mockConfig.set).toHaveBeenCalledTimes(2)
    expect(mockConfig.set).toHaveBeenCalledWith(CONFIG_KEY + '.privateKey', 'private key')
    expect(mockConfig.set).toHaveBeenCalledWith(CONFIG_KEY + '.publicCert', 'public cert')
  })

  test('app:run with UI and no certs, should ask user to validate generated certificates', async () => {
    mockConfig.get.mockReturnValue(null)
    mockFS.readFile.mockImplementation(async f => {
      if (f === PRIVATE_KEY_PATH) {
        return Buffer.from('private key')
      }
      if (f === PUB_CERT_PATH) {
        return Buffer.from('public cert')
      }
      return Buffer.from('fake content')
    })
    // emulate user request directly on listen
    const mockWriteHead = jest.fn()
    mockHttpsServerInstance.listen.mockImplementation(() => {
      mockHttpsServerInstance.args.func({}, { writeHead: mockWriteHead, end: () => {} })
    })
    getPort.mockReturnValue(1111)

    command.argv = []
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRunDev).toHaveBeenCalledTimes(1)
    expect(mockRunDev).toHaveBeenCalledWith(appConfig.application, expect.any(String), expect.objectContaining({
      parcel: {
        shouldContentHash: false,
        logLevel: 'warn',
        https: {
          cert: PUB_CERT_PATH,
          key: PRIVATE_KEY_PATH
        }
      }
    }), expect.any(Function), expect.any(Function))
    expect(https.createServer).toHaveBeenCalledWith({ key: 'private key', cert: 'public cert' }, expect.any(Function))
    expect(getPort).toHaveBeenCalledWith({ port: SERVER_DEFAULT_PORT })
    expect(mockHttpsServerInstance.listen).toHaveBeenCalledWith(1111)
    expect(mockHttpsServerInstance.close).toHaveBeenCalledTimes(1)
    expect(mockWriteHead).toHaveBeenCalledWith(200)
    expect(open).toHaveBeenCalledWith('https://localhost:1111')
    expect(ux.action.start).toHaveBeenCalledWith('Waiting for the certificate to be accepted.')
    expect(ux.action.stop).toHaveBeenCalledWith()
    expect(command.log).toHaveBeenCalledWith('Great, you accepted the certificate!')
  })

  test('app:run with UI and no certs, should warn if the browser cannot be opened for certificate validation', async () => {
    mockConfig.get.mockReturnValue(null)
    mockFS.readFile.mockImplementation(async f => {
      if (f === PRIVATE_KEY_PATH) {
        return Buffer.from('private key')
      }
      if (f === PUB_CERT_PATH) {
        return Buffer.from('public cert')
      }
      return Buffer.from('fake content')
    })
    mockHttpsServerInstance.listen.mockImplementation(() => {
      mockHttpsServerInstance.args.func({}, { writeHead: jest.fn(), end: () => {} })
    })
    getPort.mockReturnValue(1111)
    open.mockRejectedValueOnce(new Error('spawn xdg-open ENOENT'))
    command.warn = jest.fn()

    command.argv = []
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(open).toHaveBeenCalledWith('https://localhost:1111')
    expect(command.warn).toHaveBeenCalledWith('Could not open browser: spawn xdg-open ENOENT')
    expect(command.log).toHaveBeenCalledWith('Great, you accepted the certificate!')
  })

  test('app:run with UI and no certs, should attempt to run validation server on env port', async () => {
    mockConfig.get.mockReturnValue(null)
    mockFS.readFile.mockResolvedValue(Buffer.from('fake content'))
    // emulate user request directly on listen
    mockHttpsServerInstance.listen.mockImplementation(() => {
      mockHttpsServerInstance.args.func({}, { writeHead: () => {}, end: () => {} })
    })
    getPort.mockReturnValue(1111)
    process.env.PORT = 9999

    command.argv = []
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRunDev).toHaveBeenCalledTimes(1)
    expect(mockRunDev).toHaveBeenCalledWith(appConfig.application, expect.any(String), expect.objectContaining({
      parcel: {
        shouldContentHash: false,
        logLevel: 'warn',
        https: {
          cert: PUB_CERT_PATH,
          key: PRIVATE_KEY_PATH
        }
      }
    }), expect.any(Function), expect.any(Function))
    expect(getPort).toHaveBeenCalledWith({ port: 9999 })
    expect(mockHttpsServerInstance.listen).toHaveBeenCalledWith(1111)
    expect(open).toHaveBeenCalledWith('https://localhost:1111')
    expect(command.log).toHaveBeenCalledWith('Great, you accepted the certificate!')
  })

  test('app:run with UI and no certs, should timeout if user does not validate certificates', async () => {
    mockConfig.get.mockReturnValue(null)
    mockFS.readFile.mockResolvedValue(Buffer.from('fake content'))
    mockHttpsServerInstance.listen.mockImplementation(() => {
      // do nothing wait for timeout
    })
    getPort.mockReturnValue(1111)

    // mock date now so that we timeout after 4 additional calls (timeout should be 20s)
    const datenow = Date.now
    let startDate = 1000000
    Date.now = () => {
      startDate += 5000
      return startDate
    }

    command.argv = []
    const appConfig = createAppConfig(command.appConfig)
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRunDev).toHaveBeenCalledTimes(1)
    expect(mockRunDev).toHaveBeenCalledWith(appConfig.application, expect.any(String), expect.objectContaining({
      parcel: {
        shouldContentHash: false,
        logLevel: 'warn',
        https: {
          cert: PUB_CERT_PATH,
          key: PRIVATE_KEY_PATH
        }
      }
    }), expect.any(Function), expect.any(Function))
    expect(mockHttpsServerInstance.listen).toHaveBeenCalledWith(1111)
    expect(mockHttpsServerInstance.close).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith('https://localhost:1111')
    expect(ux.action.start).toHaveBeenCalledWith('Waiting for the certificate to be accepted.')
    expect(ux.action.stop).toHaveBeenCalledWith('timed out')
    expect(ux.wait).toHaveBeenCalledTimes(3) // number of iterations in the loop

    // restore datenow
    Date.now = datenow
  })

  test('app:run with UI and no certs, throws error when certificate:generate command not found', async () => {
    mockConfig.get.mockReturnValue(null)
    const spy = jest.spyOn(command.config, 'findCommand').mockReturnValue(null)
    command.error.mockImplementation((e) => {
      throw new Error(e)
    })

    command.argv = []
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await expect(command.run()).rejects.toThrow('error while generating certificate - no certificate:generate command found')
    expect(command.error).toHaveBeenCalledTimes(1)
    expect(mockRunDev).toHaveBeenCalledTimes(0)
    spy.mockRestore()
  })

  test('app:run with missing app hooks', async () => {
    helpers.runInProcess
      .mockRejectedValueOnce('error-1')
      .mockRejectedValueOnce('error-2')

    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    command.argv = []
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(command.log).toHaveBeenCalledWith('error-1')
    expect(command.log).toHaveBeenCalledWith('error-2')
  })

  test.each(['pre-app-run', 'post-app-run'])('app:run %s error fails the command if AIO_FAIL_ON_HOOK_ERROR is enabled', async (hook) => {
    helpers.isEnvEnabledForHook.mockImplementation(envName => envName === 'AIO_FAIL_ON_HOOK_ERROR')
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    const appConfig = createAppConfig()
    appConfig.application.hooks = { [hook]: hook }
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)
    helpers.runInProcess.mockImplementation(script => script === hook ? Promise.reject(new Error('boom')) : undefined)
    command.argv = []
    await expect(command.run()).rejects.toThrow(`Hook '${hook}' failed: boom`)
    helpers.isEnvEnabledForHook.mockReset()
  })

  test('cannot run multiple extensions', async () => {
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig, 'app-exc-nui'))

    command.argv = []
    await command.run()
    // await expect(command.run()).rejects.toThrow('Your app implements multiple extensions.')

    expect(command.error).toHaveBeenCalledTimes(1)
    expect(command.error).toHaveBeenCalledWith(expect.stringContaining('\'-e\' flag'))
  })

  test('run a single extension', async () => {
    const extFilter = 'excshell'
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])

    command.getAppExtConfigs.mockImplementationOnce(flags => {
      expect(flags.extension).toEqual([extFilter])
      // expect a filter, in this case we return only one config (coverage)
      return createAppConfig(command.appConfig)
    })

    command.argv = ['-e', extFilter]
    await command.run()

    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRunDev).toHaveBeenCalledTimes(1)
  })

  test('app hook sequence', async () => {
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    const appConfig = createAppConfig()
    command.getAppExtConfigs.mockResolvedValueOnce(appConfig)

    // set hooks (command the same as hook name, for easy reference)
    appConfig.application.hooks = {
      'pre-app-run': 'pre-app-run',
      'post-app-run': 'post-app-run'
    }

    const scriptSequence = []
    helpers.runInProcess.mockImplementation(script => {
      scriptSequence.push(script)
    })

    command.argv = []
    await command.run()
    expect(command.error).toHaveBeenCalledTimes(0)
    expect(mockRunDev).toHaveBeenCalledTimes(1)

    expect(helpers.runInProcess).toHaveBeenCalledTimes(2)
    expect(scriptSequence.length).toEqual(2)
    expect(scriptSequence[0]).toEqual('pre-app-run')
    expect(scriptSequence[1]).toEqual('post-app-run')
  })

  test('reloads env after pre-app-run and before starting the dev environment', async () => {
    mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
    helpers.reloadEnvOnPreHooks.mockClear()
    command.getAppExtConfigs.mockResolvedValueOnce(createAppConfig(command.appConfig))

    command.argv = []
    await command.run()

    expect(helpers.reloadEnvOnPreHooks).toHaveBeenCalledTimes(1)
    expect(helpers.reloadEnvOnPreHooks).toHaveBeenCalledWith('pre-app-run')
    expect(mockRunDev).toHaveBeenCalledTimes(1)
    expect(helpers.runInProcess.mock.invocationCallOrder[0]).toBeLessThan(
      helpers.reloadEnvOnPreHooks.mock.invocationCallOrder[0]
    )
    expect(helpers.reloadEnvOnPreHooks.mock.invocationCallOrder[0]).toBeLessThan(
      mockRunDev.mock.invocationCallOrder[0]
    )
  })

  describe('reload config on pre-app-run', () => {
    const withHook = (extra = {}) => ({
      application: { ...createAppConfig(command.appConfig).application, hooks: { 'pre-app-run': 'hook' }, ...extra }
    })

    beforeEach(() => {
      mockFSExists([PRIVATE_KEY_PATH, PUB_CERT_PATH])
      helpers.isEnvEnabledForHook.mockReset()
      helpers.isEnvEnabledForHook.mockImplementation((env, hook) => env === 'AIO_RELOAD_CONFIG_ON_PRE_HOOKS' && hook === 'pre-app-run')
    })

    test('runs with the config reloaded after the hook', async () => {
      command.getAppExtConfigs
        .mockResolvedValueOnce(withHook())
        .mockResolvedValueOnce(withHook({ marker: 'new' }))

      command.argv = []
      await command.run()
      expect(command.getAppExtConfigs).toHaveBeenLastCalledWith(expect.anything(), { fresh: true })
      expect(mockRunDev).toHaveBeenCalledTimes(1)
      expect(mockRunDev.mock.calls[0][0].marker).toBe('new')
    })

    test('warns and does not run if the hook removed the extension', async () => {
      command.getAppExtConfigs
        .mockResolvedValueOnce(withHook())
        .mockResolvedValueOnce({})

      command.argv = []
      await command.run()
      expect(mockRunDev).not.toHaveBeenCalled()
      expect(command.log).toHaveBeenCalledWith(expect.stringContaining("extension 'application' was removed by the pre-app-run hook"))
    })

    test('does not reload when the variable is off', async () => {
      helpers.isEnvEnabledForHook.mockReturnValue(false)
      command.getAppExtConfigs.mockResolvedValueOnce(withHook())

      command.argv = []
      await command.run()
      expect(command.getAppExtConfigs).toHaveBeenCalledTimes(1)
      expect(mockRunDev).toHaveBeenCalledTimes(1)
    })
  })
})
