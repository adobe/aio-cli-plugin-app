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

jest.unmock('@adobe/aio-lib-runtime')
jest.mock('@adobe/aio-lib-core-networking')
jest.mock('../../../src/lib/auth-helper', () => ({
  getAccessToken: jest.fn(async () => ({ accessToken: 'tok' })),
  getDeployServiceUrl: jest.fn(() => 'https://ds.example')
}))

const fs = require('fs-extra')
const os = require('os')
const path = require('path')
const rtLib = require('@adobe/aio-lib-runtime')
const { createFetch } = require('@adobe/aio-lib-core-networking')
const lc = require('../../../src/lib/lambda-compute')

let tmp
const mockFetch = jest.fn()

/**
 * An extension config as produced by aio-cli-lib-app-config, with built zips in dist.
 *
 * @param {object} [root0] options
 * @param {object} [root0.compute] runtimeManifest.compute
 * @param {object} [root0.packages] runtimeManifest.packages
 * @returns {object} the config
 */
function makeConfig ({ compute = { provider: 'aws-lambda' }, packages } = {}) {
  const root = tmp
  const dist = path.join(root, 'dist', 'application')
  const config = {
    root,
    app: { hasBackend: true, hasFrontend: true, name: 'myapp', version: '1.0.0', dist, hostname: 'adobeio-static.net', defaultHostname: 'adobeio-static.net' },
    actions: { dist: path.join(dist, 'actions'), devRemote: false },
    ow: { namespace: '12345-myapp-stage', package: 'myapp-1.0.0', apihost: 'https://adobeioruntime.net', apiversion: 'v1', auth_handler: { getAuthHeader: async () => 'Bearer x' } },
    project: { workspace: { id: 'ws1', name: 'Stage' }, org: { ims_org_id: 'ORG@AdobeOrg' } },
    manifest: {
      packagePlaceholder: '__APP_PACKAGE__',
      full: {
        compute,
        packages: packages || {
          __APP_PACKAGE__: {
            inputs: { LOG_LEVEL: 'debug', SHARED: '$LC_TEST_SECRET' },
            actions: {
              web: { function: 'a.js', runtime: 'nodejs:22', web: 'yes', inputs: { A: 1 }, limits: { memorySize: 1024 }, annotations: { 'require-adobe-auth': true } },
              internal: { function: 'b.js', runtime: 'nodejs:22', compute: { reservedConcurrency: 2 } },
              legacy: { function: 'c.js', runtime: 'nodejs:22', web: 'yes', compute: { provider: 'runtime' } }
            }
          }
        }
      }
    }
  }
  for (const [pkgKey, pkg] of Object.entries(config.manifest.full.packages)) {
    const pkgName = pkgKey === '__APP_PACKAGE__' ? config.ow.package : pkgKey
    for (const name of Object.keys(pkg.actions || {})) {
      fs.outputFileSync(path.join(config.actions.dist, pkgName, `${name}.zip`), `zip-${name}`)
    }
  }
  return config
}

const okResponse = (json, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(json) })

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lambda-compute-'))
  mockFetch.mockReset()
  createFetch.mockReturnValue(mockFetch)
  process.env.LC_TEST_SECRET = 'from-env'
  delete process.env.AIO_LAMBDA_DEPLOY_SERVICE_URL
})
afterEach(() => {
  fs.removeSync(tmp)
  delete process.env.LC_TEST_SECRET
})

describe('routing', () => {
  test('app-level provider with per-action override and __APP_PACKAGE__ resolution', () => {
    const config = makeConfig()
    const { lambda, runtime } = lc.splitActionsByProvider(config)
    expect(lambda.map(l => l.fullName)).toEqual(['myapp-1.0.0/web', 'myapp-1.0.0/internal'])
    expect(runtime).toEqual(['myapp-1.0.0/legacy'])
    expect(lc.isLambdaEnabled(config)).toBe(true)
    expect(lc.isLambdaEnabled(makeConfig({ compute: {} }))).toBe(false)
    expect(() => lc.splitActionsByProvider(makeConfig({ compute: { provider: 'gcp' } }))).toThrow(/unsupported compute provider/)
  })

  test('runtimeOnlyConfig keeps Runtime entities only, drops empty packages, keeps functions', () => {
    const config = makeConfig({
      packages: {
        p1: { actions: { a: { runtime: 'nodejs:22' } } },
        p2: { actions: { b: { runtime: 'nodejs:22', compute: { provider: 'runtime' } } } }
      }
    })
    const { config: rt, hasEntities } = lc.runtimeOnlyConfig(config)
    expect(hasEntities).toBe(true)
    expect(Object.keys(rt.manifest.full.packages)).toEqual(['p2'])
    expect(rt.manifest.full.compute).toBeUndefined()
    expect(rt.ow.auth_handler).toBe(config.ow.auth_handler)
    expect(config.manifest.full.packages.p1.actions.a).toBeDefined() // original untouched
    expect(lc.runtimeOnlyConfig(makeConfig({ packages: { p1: { actions: { a: { runtime: 'nodejs:22' } } } } })).hasEntities).toBe(false)
  })

  test('hasLambdaHistory: compute block or a URL cache from an earlier deploy', () => {
    const noCompute = makeConfig({ compute: undefined })
    delete noCompute.manifest.full.compute
    expect(lc.hasLambdaHistory(noCompute)).toBe(false)
    expect(lc.hasLambdaHistory(makeConfig({ compute: { provider: 'runtime' } }))).toBe(true)
    fs.outputJsonSync(path.join(noCompute.app.dist, 'lambda-action-urls.json'), {})
    expect(lc.hasLambdaHistory(noCompute)).toBe(true)
  })

  test('normalizeActionFilter qualifies bare names with the default package', () => {
    expect(lc.normalizeActionFilter(makeConfig(), ['a', 'p/b'])).toEqual(['myapp-1.0.0/a', 'p/b'])
  })
})

describe('buildLambdaDeployRequest', () => {
  test('reads built zips and maps inputs, annotations and limits (action > compute.defaults)', () => {
    const config = makeConfig({ compute: { provider: 'aws-lambda', region: 'us-west-2', defaults: { memorySize: 512, timeout: 30000, reservedConcurrency: 5 } } })
    const body = lc.buildLambdaDeployRequest(config, { scope: 'application' })
    expect(body).toMatchObject({ scope: 'application', region: 'us-west-2', app: { name: 'myapp', version: '1.0.0' } })
    const [web, internal] = body.actions
    expect(web).toMatchObject({
      name: 'myapp-1.0.0/web',
      kind: 'nodejs:22',
      code: Buffer.from('zip-web').toString('base64'),
      parameters: { LOG_LEVEL: 'debug', SHARED: 'from-env', A: 1 },
      limits: { memorySize: 1024, timeout: 30000, reservedConcurrency: 5 }
    })
    expect(web.annotations).toMatchObject({ 'web-export': true, 'require-adobe-auth': true })
    expect(internal.limits).toEqual({ memorySize: 512, timeout: 30000, reservedConcurrency: 2 })
    expect(body.actions).toHaveLength(2)
    expect(lc.buildLambdaDeployRequest(config, { scope: 'application', filter: ['myapp-1.0.0/internal'] }).actions).toHaveLength(1)
  })

  test('rejects docker actions, missing builds and Runtime sequences/rules using Lambda actions', () => {
    expect(() => lc.buildLambdaDeployRequest(makeConfig({ packages: { p: { actions: { a: { runtime: 'nodejs:22', docker: 'img' } } } } }), { scope: 's' }))
      .toThrow(/docker/)
    const missing = makeConfig({ packages: { p: { actions: { a: { runtime: 'nodejs:22' } } } } })
    fs.removeSync(missing.actions.dist)
    expect(() => lc.buildLambdaDeployRequest(missing, { scope: 's' })).toThrow(/missing build output/)
    const seq = makeConfig({ packages: { p: { actions: { a: { runtime: 'nodejs:22' } }, sequences: { s: { actions: 'a, other' } } } } })
    expect(() => lc.buildLambdaDeployRequest(seq, { scope: 's' })).toThrow(/sequence 'p\/s' uses 'p\/a'/)
    const rule = makeConfig({ packages: { p: { actions: { a: { runtime: 'nodejs:22' } }, rules: { r: { trigger: 't', action: 'a' } } } } })
    expect(() => lc.buildLambdaDeployRequest(rule, { scope: 's' })).toThrow(/rule 'r'/)
  })
})

describe('URLs', () => {
  test('mergeActionUrls: Runtime URL for Runtime actions, Function URL (or .invalid placeholder) for Lambda web actions', () => {
    const config = makeConfig()
    const { urls, unresolved } = lc.mergeActionUrls(config, {})
    expect(urls['myapp-1.0.0/legacy']).toMatch(/adobeio-static\.net|adobeioruntime\.net/)
    expect(urls['myapp-1.0.0/web']).toBe(`${lc.UNRESOLVED_URL_BASE}/myapp-1.0.0/web`)
    expect(urls.web).toBe(urls['myapp-1.0.0/web']) // legacy key for the default package
    expect(urls['myapp-1.0.0/internal']).toBeUndefined() // non-web Lambda actions have no public URL
    expect(unresolved).toEqual(['myapp-1.0.0/web'])
    expect(lc.mergeActionUrls(config, { 'myapp-1.0.0/web': 'https://x.lambda-url.us-east-1.on.aws/' }).urls.web)
      .toBe('https://x.lambda-url.us-east-1.on.aws/')
  })

  test('custom package name (no __APP_PACKAGE__): the first package is the default one for legacy keys', () => {
    const config = makeConfig({ packages: { 'my-pkg': { actions: { web: { function: 'a.js', runtime: 'nodejs:22', web: 'yes' } } } } })
    expect(config.ow.package).toBe('myapp-1.0.0') // what aio-cli-lib-app-config sets; aio-lib-runtime uses 'my-pkg'
    const { urls } = lc.mergeActionUrls(config, { 'my-pkg/web': 'https://lambda' })
    expect(urls).toEqual({ 'my-pkg/web': 'https://lambda', web: 'https://lambda' })
    expect(lc.toConfigJsonUrls(config, [{ name: 'my-pkg/web', url: 'https://lambda' }])).toEqual({ 'my-pkg/web': 'https://lambda', web: 'https://lambda' })
    expect(lc.normalizeActionFilter(config, ['web'])).toEqual(['my-pkg/web'])
  })

  test('toConfigJsonUrls skips non-web actions and adds legacy keys for the default package', () => {
    expect(lc.toConfigJsonUrls(makeConfig(), [
      { name: 'myapp-1.0.0/web', url: 'https://u1' },
      { name: 'other/a', url: 'https://u2' },
      { name: 'myapp-1.0.0/internal', url: null }
    ])).toEqual({ 'myapp-1.0.0/web': 'https://u1', web: 'https://u1', 'other/a': 'https://u2' })
  })
})

describe('deploy-service client', () => {
  test('deployLambdaActions PUTs the request with the IMS token and caches the URLs for this target only', async () => {
    const config = makeConfig()
    mockFetch.mockResolvedValueOnce(okResponse({
      region: 'us-east-1',
      actions: {
        'myapp-1.0.0/web': { name: 'myapp-1.0.0/web', url: 'https://web.lambda-url', warnings: ['w1'] },
        'myapp-1.0.0/internal': { name: 'myapp-1.0.0/internal', url: null }
      }
    }))
    const log = jest.fn()
    const { urls } = await lc.deployLambdaActions(config, { scope: 'application', log })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('https://ds.example/lambda/v1/namespaces/12345-myapp-stage/workspaces/ws1/actions')
    expect(init).toMatchObject({ method: 'PUT', headers: { Authorization: 'Bearer tok', 'x-gw-ims-org-id': 'ORG@AdobeOrg' } })
    expect(JSON.parse(init.body).actions.map(a => a.name)).toEqual(['myapp-1.0.0/web', 'myapp-1.0.0/internal'])
    expect(urls).toEqual({ 'myapp-1.0.0/web': 'https://web.lambda-url', web: 'https://web.lambda-url' })
    expect(log).toHaveBeenCalledWith('warning: myapp-1.0.0/web: w1')

    expect(lc.readUrlCache(config, 'application')).toEqual(urls)
    expect(lc.readUrlCache(config, 'dx/excshell/1')).toEqual({})
    process.env.AIO_LAMBDA_DEPLOY_SERVICE_URL = 'http://localhost:3000'
    expect(lc.readUrlCache(config, 'application')).toEqual({})
  })

  test('partial deploys refresh the full scope mapping; errors list per-action failures', async () => {
    const config = makeConfig()
    mockFetch
      .mockResolvedValueOnce(okResponse({ actions: { 'myapp-1.0.0/internal': { name: 'myapp-1.0.0/internal', url: null } } }))
      .mockResolvedValueOnce(okResponse({ actions: [{ name: 'myapp-1.0.0/web', url: 'https://w' }] }))
    const { urls } = await lc.deployLambdaActions(config, { scope: 'application', filter: ['myapp-1.0.0/internal'] })
    expect(mockFetch.mock.calls[1][0]).toMatch(/\?scope=application$/)
    expect(urls['myapp-1.0.0/web']).toBe('https://w')

    mockFetch.mockResolvedValueOnce(okResponse({ error: 'Lambda backend error', errors: { 'myapp-1.0.0/web': 'AccessDenied' } }, 502))
    await expect(lc.deployLambdaActions(config, { scope: 'application' })).rejects.toThrow(/\(502\).*\n {2}- myapp-1.0.0\/web: AccessDenied/s)
  })

  test('prune keeps the Lambda-routed actions; undeploy deletes the scope and the cache', async () => {
    const config = makeConfig()
    mockFetch.mockResolvedValue(okResponse({ deleted: [] }))
    await lc.pruneLambdaActions(config, { scope: 'application' })
    expect(mockFetch.mock.calls[0][0]).toMatch(/\/actions\/prune$/)
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({ scope: 'application', keep: ['myapp-1.0.0/web', 'myapp-1.0.0/internal'] })
    const off = makeConfig({ compute: { provider: 'runtime' } })
    fs.outputJsonSync(path.join(off.app.dist, 'lambda-action-urls.json'), {})
    await lc.pruneLambdaActions(off, { scope: 'application' })
    expect(fs.existsSync(path.join(off.app.dist, 'lambda-action-urls.json'))).toBe(false)
    mockFetch.mockClear()
    fs.outputJsonSync(path.join(config.app.dist, 'lambda-action-urls.json'), {})
    await lc.undeployLambdaActions(config, { scope: 'dx/excshell/1' })
    expect(mockFetch.mock.calls[0]).toEqual([expect.stringMatching(/\?scope=dx%2Fexcshell%2F1$/), expect.objectContaining({ method: 'DELETE' })])
    expect(fs.existsSync(path.join(config.app.dist, 'lambda-action-urls.json'))).toBe(false)
  })

  test('requires a namespace and a workspace', async () => {
    const config = makeConfig()
    delete config.project
    await expect(lc.getLambdaActionUrls(config, { scope: 'application' })).rejects.toThrow(/Console workspace/)
  })
})

describe('migration from I/O Runtime', () => {
  test('forgetRuntimeDeployCache drops Lambda-routed entries (incl. __secured_ twins)', () => {
    const config = makeConfig()
    const file = path.join(tmp, 'dist', 'last-deployed-actions.json')
    fs.outputJsonSync(file, { 'p/a': 'h1', 'p/__secured_a': 'h2', 'p/b': 'h3' })
    lc.forgetRuntimeDeployCache(config, ['p/a'])
    expect(fs.readJsonSync(file)).toEqual({ 'p/b': 'h3' })
  })

  test('removeMigratedRuntimeActions deletes only actions managed by this app and ignores missing ones', async () => {
    const config = makeConfig()
    const managed = (projectName) => ({ annotations: [{ key: 'whisk-managed', value: { projectName } }] })
    const ow = {
      actions: {
        get: jest.fn(async ({ name }) => {
          if (name === 'myapp-1.0.0/web') return managed('myapp-1.0.0')
          if (name === 'myapp-1.0.0/__secured_web') return managed('myapp-1.0.0')
          if (name === 'myapp-1.0.0/internal') return managed('someone-else')
          throw Object.assign(new Error('nf'), { statusCode: 404 })
        }),
        delete: jest.fn(async () => ({}))
      }
    }
    const init = jest.spyOn(rtLib, 'init').mockResolvedValue(ow)
    const log = jest.fn()
    const deleted = await lc.removeMigratedRuntimeActions(config, ['myapp-1.0.0/web', 'myapp-1.0.0/internal'], log)
    expect(deleted).toEqual(['myapp-1.0.0/web', 'myapp-1.0.0/__secured_web'])
    expect(ow.actions.delete).toHaveBeenCalledTimes(2)
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/not managed by this app/))
    expect(init).toHaveBeenCalledWith(expect.objectContaining({ namespace: '12345-myapp-stage', auth_handler: config.ow.auth_handler }))
  })
})
