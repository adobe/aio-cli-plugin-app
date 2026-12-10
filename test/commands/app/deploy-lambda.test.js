/*
Copyright 2026 Adobe. All rights reserved.
This file is licensed to you under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License. You may obtain a copy
of the License at http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed under
the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
OF ANY KIND, either express or implied. See the License for the specific language
governing permissions and limitations under the License.
*/

// [hackathon] deploy ordering with AWS Lambda routing (runtimeManifest.compute)
jest.mock('../../../src/lib/lambda-compute')
jest.mock('../../../src/lib/app-helper.js')
jest.mock('../../../src/lib/audit-logger.js')
jest.mock('../../../src/lib/auth-helper')
jest.mock('@adobe/aio-lib-db')
jest.mock('@adobe/aio-lib-core-config')

const ora = require('ora')
const TheCommand = require('../../../src/commands/app/deploy')
const lambdaCompute = require('../../../src/lib/lambda-compute')
const helpers = require('../../../src/lib/app-helper.js')
const mockRuntimeLib = require('@adobe/aio-lib-runtime')
const mockWebLib = require('@adobe/aio-lib-web')

let calls, command
const record = (name, ret) => jest.fn(async (...args) => { calls.push(name); return typeof ret === 'function' ? ret(...args) : ret })
const flags = (extra = {}) => ({ build: true, actions: true, 'web-assets': true, 'force-deploy': false, verbose: false, ...extra })
const config = () => ({ app: { hasBackend: true, hasFrontend: true }, hooks: {}, web: { distProd: 'dist' }, manifest: { full: {} }, ow: {} })
const runtimeConfig = { runtime: 'only' }
const lambdaResponse = {
  region: 'us-west-2',
  actions: { 'p/a': { name: 'p/a', status: 'created', memorySize: 256, timeout: 60, reservedConcurrency: null, url: 'https://a.lambda-url' } }
}

beforeEach(() => {
  jest.clearAllMocks()
  calls = []
  command = new TheCommand([])
  command.log = jest.fn()
  command.error = jest.fn()
  command.config = { runHook: jest.fn().mockResolvedValue({ successes: [] }) }
  command.buildOneExt = record('buildOneExt')
  command.buildWebOneExt = record('buildWebOneExt')
  helpers.runInProcess.mockResolvedValue(undefined)
  helpers.getFilesCountWithExtension.mockReturnValue([])
  helpers.rewriteActionUrlInEntities.mockImplementation(async ({ entities }) => entities)
  mockWebLib.deployWeb = record('deployWeb', 'https://ns.adobeio-static.net/index.html')
  mockRuntimeLib.deployActions = record('rt.deployActions', { actions: [] })

  lambdaCompute.isLambdaEnabled.mockReturnValue(true)
  lambdaCompute.splitActionsByProvider.mockReturnValue({ lambda: [{ fullName: 'p/a' }], runtime: ['p/b'] })
  lambdaCompute.normalizeActionFilter.mockImplementation((c, f) => f.map(n => (n.includes('/') ? n : `p/${n}`)))
  lambdaCompute.runtimeOnlyConfig.mockReturnValue({ config: runtimeConfig, hasEntities: true })
  lambdaCompute.getComputeConfig.mockReturnValue({ provider: 'aws-lambda', migrateFromRuntime: true })
  lambdaCompute.deployLambdaActions = record('lambda.deploy', { urls: { 'p/a': 'https://a.lambda-url' }, response: lambdaResponse })
  lambdaCompute.getLambdaActionUrls = record('lambda.get', { 'p/a': 'https://a.lambda-url' })
  lambdaCompute.forgetRuntimeDeployCache.mockImplementation(() => calls.push('forgetCache'))
  lambdaCompute.removeMigratedRuntimeActions = record('rt.removeMigrated', ['p/a'])
  lambdaCompute.pruneLambdaActions = record('lambda.prune', { deleted: ['p/old'] })
})

test('Lambda: web assets are built after the Lambda deploy and destructive steps run after the web deploy', async () => {
  const spinner = ora()
  const { lambdaUrls: urls } = await command.deploySingleConfig({ name: 'application', config: config(), originalConfig: config(), flags: flags(), spinner })
  expect(calls).toEqual(['buildOneExt', 'lambda.deploy', 'buildWebOneExt', 'deployWeb', 'forgetCache', 'rt.deployActions'])

  // destructive steps are queued and run after publishing
  await command.runLambdaCleanups({ spinner, published: false })
  expect(calls.slice(-2)).toEqual(['rt.removeMigrated', 'lambda.prune'])
  expect(command.lambdaCleanups).toEqual([])
  expect(command.buildOneExt.mock.calls[0][2]).toMatchObject({ 'web-assets': false, actions: true })
  expect(command.buildWebOneExt.mock.calls[0][4]).toEqual({ 'p/a': 'https://a.lambda-url' })
  expect(lambdaCompute.deployLambdaActions.mock.calls[0][1]).toMatchObject({ scope: 'application' })
  expect(mockRuntimeLib.deployActions.mock.calls[0][0]).toBe(runtimeConfig)
  expect(urls).toEqual({ 'p/a': 'https://a.lambda-url' })
  expect(command.log).toHaveBeenCalledWith(expect.stringContaining('https://a.lambda-url'))
})

test('Lambda --action: partial deploy never prunes or removes Runtime actions', async () => {
  await command.deploySingleConfig({ name: 'application', config: config(), originalConfig: config(), flags: flags({ action: ['a'] }), spinner: ora() })

  expect(lambdaCompute.deployLambdaActions.mock.calls[0][1].filter).toEqual(['p/a'])
  await command.runLambdaCleanups({ spinner: ora(), published: true })
  expect(calls).not.toContain('lambda.prune')
  expect(calls).not.toContain('rt.removeMigrated')
  expect(calls).not.toContain('rt.deployActions') // the filter only names a Lambda action
})

test('Lambda --no-actions: web-only deploy reads the current mapping from the deploy service', async () => {
  await command.deploySingleConfig({ name: 'application', config: config(), originalConfig: config(), flags: flags({ actions: false }), spinner: ora() })

  expect(calls).toEqual(['buildOneExt', 'lambda.get', 'buildWebOneExt', 'deployWeb'])
})

test('Lambda --no-build: warns that the web bundle may contain stale URLs', async () => {
  const spinner = ora()
  await command.deploySingleConfig({ name: 'application', config: config(), originalConfig: config(), flags: flags({ build: false }), spinner })

  expect(calls).not.toContain('buildWebOneExt')
  expect(spinner.warn).toHaveBeenCalledWith(expect.stringContaining('--no-build'))
})

test('extension points: superseded endpoints are only removed once the extension points were published', async () => {
  const spinner = ora()
  await command.deploySingleConfig({ name: 'dx/excshell/1', config: config(), originalConfig: config(), flags: flags(), spinner })
  await command.runLambdaCleanups({ spinner, published: false })
  expect(calls).not.toContain('lambda.prune')
  expect(spinner.warn).toHaveBeenCalledWith(expect.stringContaining('not published'))

  await command.deploySingleConfig({ name: 'dx/excshell/1', config: config(), originalConfig: config(), flags: flags(), spinner })
  await command.runLambdaCleanups({ spinner, published: true })
  expect(calls.slice(-2)).toEqual(['rt.removeMigrated', 'lambda.prune'])
})

test('Lambda routing turned off: previously deployed functions are pruned (best effort)', async () => {
  lambdaCompute.isLambdaEnabled.mockReturnValue(false)
  lambdaCompute.hasLambdaHistory.mockReturnValue(true)
  const spinner = ora()
  await command.deploySingleConfig({ name: 'application', config: config(), originalConfig: config(), flags: flags(), spinner })
  expect(command.lambdaCleanups).toEqual([expect.objectContaining({ name: 'application', lambdaNames: [], migrate: false, bestEffort: true })])
  lambdaCompute.pruneLambdaActions = jest.fn(async () => { throw new Error('404 no lambda api') })
  await command.runLambdaCleanups({ spinner, published: false })
  expect(spinner.warn).toHaveBeenCalledWith(expect.stringContaining('404 no lambda api'))
})

test('publish: fetches missing Lambda URLs and refuses to publish placeholders', async () => {
  const libConsoleCLI = { updateExtensionPointsWithoutOverwrites: jest.fn(async (o, p, w, payload) => payload) }
  command.getLibConsoleCLI = jest.fn(async () => libConsoleCLI)
  helpers.buildExtensionPointPayloadWoMetadata.mockReturnValue({ endpoints: { 'dx/asset-compute/worker/1': {} } })
  lambdaCompute.mergeActionUrls.mockReturnValueOnce({ urls: {}, unresolved: [] })
  const deployConfigs = { application: config(), 'dx/asset-compute/worker/1': config() }
  const lambdaActionUrls = {}
  await command.publishExtensionPoints(deployConfigs, { project: {} }, false, lambdaActionUrls)
  expect(calls).toEqual(['lambda.get'])
  expect(helpers.buildExtensionPointPayloadWoMetadata).toHaveBeenCalledWith(deployConfigs, { 'dx/asset-compute/worker/1': { 'p/a': 'https://a.lambda-url' } })

  lambdaCompute.mergeActionUrls.mockReturnValueOnce({ urls: {}, unresolved: ['p/a'] })
  await expect(command.publishExtensionPoints(deployConfigs, { project: {} }, false, {})).rejects.toThrow(/cannot publish/)
})

test('hook reload turns Lambda routing off after the actions-only build: web assets are still built', async () => {
  lambdaCompute.isLambdaEnabled.mockReturnValueOnce(true).mockReturnValue(false)
  await command.deploySingleConfig({ name: 'application', config: config(), originalConfig: config(), flags: flags(), spinner: ora() })

  expect(command.buildOneExt.mock.calls[0][2]['web-assets']).toBe(false)
  expect(calls).toEqual(['buildOneExt', 'rt.deployActions', 'buildWebOneExt', 'deployWeb'])
})

test('no Lambda routing: unchanged behaviour (Runtime deploy before web, single build)', async () => {
  lambdaCompute.isLambdaEnabled.mockReturnValue(false)
  await command.deploySingleConfig({ name: 'application', config: config(), originalConfig: config(), flags: flags(), spinner: ora() })

  expect(calls).toEqual(['buildOneExt', 'rt.deployActions', 'deployWeb'])
  expect(command.buildOneExt.mock.calls[0][2]['web-assets']).toBe(true)
})

describe('undeploy with Lambda routing', () => {
  const UndeployCommand = require('../../../src/commands/app/undeploy')

  test('deletes the Lambda scope and undeploys only the Runtime-routed entities', async () => {
    const undeploy = new UndeployCommand([])
    undeploy.log = jest.fn()
    undeploy.error = jest.fn()
    undeploy.config = { runHook: jest.fn().mockResolvedValue({ successes: [] }) }
    lambdaCompute.undeployLambdaActions = record('lambda.undeploy', { deleted: ['p/a'] })
    mockRuntimeLib.undeployActions = record('rt.undeploy')
    const spinner = ora()

    await undeploy.undeployOneExt('application', config(), { actions: true, 'web-assets': false }, spinner)
    expect(calls).toEqual(['lambda.undeploy', 'rt.undeploy'])
    expect(lambdaCompute.undeployLambdaActions.mock.calls[0][1]).toEqual({ scope: 'application' })
    expect(mockRuntimeLib.undeployActions.mock.calls[0][0]).toBe(runtimeConfig)

    calls = []
    lambdaCompute.runtimeOnlyConfig.mockReturnValue({ config: runtimeConfig, hasEntities: false })
    await undeploy.undeployOneExt('application', config(), { actions: true, 'web-assets': false }, spinner)
    expect(calls).toEqual(['lambda.undeploy'])

    // routing turned off: Lambda scope still deleted (404 = service without Lambda API is fine), full Runtime undeploy
    calls = []
    lambdaCompute.isLambdaEnabled.mockReturnValue(false)
    lambdaCompute.hasLambdaHistory.mockReturnValue(true)
    lambdaCompute.undeployLambdaActions = jest.fn(async () => { calls.push('lambda.undeploy'); throw Object.assign(new Error('nf'), { status: 404 }) })
    const cfg = config()
    await undeploy.undeployOneExt('application', cfg, { actions: true, 'web-assets': false }, spinner)
    expect(calls).toEqual(['lambda.undeploy', 'rt.undeploy'])
    expect(mockRuntimeLib.undeployActions.mock.calls.at(-1)[0]).toBe(cfg)
  })
})

describe('build: web config.json with Lambda routing', () => {
  const BuildCommand = require('../../../src/commands/app/build')

  test('uses Runtime URLs without Lambda routing, merged Lambda URLs (cache or deploy result) with it', () => {
    const build = new BuildCommand([])
    const spinner = ora()
    mockRuntimeLib.utils.getActionUrls = jest.fn(() => ({ 'p/b': 'https://runtime' }))
    lambdaCompute.isLambdaEnabled.mockReturnValueOnce(false)
    expect(build.getWebActionUrls('application', config(), spinner)).toEqual({ 'p/b': 'https://runtime' })

    lambdaCompute.readUrlCache.mockReturnValue({ 'p/a': 'https://cached' })
    lambdaCompute.mergeActionUrls.mockImplementation((c, urls) => ({ urls: { ...urls }, unresolved: urls['p/a'] ? [] : ['p/a'] }))
    expect(build.getWebActionUrls('application', config(), spinner)).toEqual({ 'p/a': 'https://cached' })
    expect(lambdaCompute.readUrlCache).toHaveBeenCalledWith(expect.any(Object), 'application')
    expect(build.getWebActionUrls('application', config(), spinner, { 'p/a': 'https://deployed' })).toEqual({ 'p/a': 'https://deployed' })

    lambdaCompute.readUrlCache.mockReturnValue({})
    build.getWebActionUrls('application', config(), spinner)
    expect(spinner.info).toHaveBeenCalledWith(expect.stringContaining('only known after'))
  })
})
