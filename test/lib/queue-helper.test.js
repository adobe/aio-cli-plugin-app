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

const SDK = 'app-builder-native-queue-sdk-poc'

afterEach(() => {
  jest.dontMock(SDK)
  jest.resetModules()
})

/**
 * Runs `fn` with a fresh copy of the helper, with the SDK module replaced by `factory`.
 *
 * @param {Function} factory the mock factory for the SDK module
 * @param {Function} fn receives the helper module
 */
const withSdk = (factory, fn) => {
  jest.isolateModules(() => {
    jest.doMock(SDK, factory, { virtual: true })
    fn(require('../../src/lib/queue-helper'))
  })
}

const moduleNotFound = (name) => Object.assign(
  new Error(`Cannot find module '${name}'\nRequire stack:\n- /some/node_modules/${SDK}/lib/QueueClient.js`),
  { code: 'MODULE_NOT_FOUND' }
)

describe('loadQueueSdk', () => {
  test('exports the sdk name', () => {
    withSdk(() => ({}), ({ QUEUE_SDK_NAME }) => {
      expect(QUEUE_SDK_NAME).toBe(SDK)
    })
  })

  test('returns the sdk when it is installed', () => {
    const sdk = { init: jest.fn() }
    withSdk(() => sdk, ({ loadQueueSdk }) => {
      expect(loadQueueSdk()).toBe(sdk)
    })
  })

  test('throws an install hint when the sdk is not installed', () => {
    withSdk(() => { throw moduleNotFound(SDK) }, ({ loadQueueSdk }) => {
      expect(() => loadQueueSdk()).toThrow(`the queue SDK '${SDK}' is not installed`)
      expect(() => loadQueueSdk()).toThrow(`npm install ${SDK}`)
    })
  })

  test('does not hide a module that is missing inside the sdk', () => {
    const error = moduleNotFound('ajv')
    withSdk(() => { throw error }, ({ loadQueueSdk }) => {
      expect(() => loadQueueSdk()).toThrow(error)
    })
  })

  test('rethrows any other error from loading the sdk', () => {
    const error = new Error('syntax error in sdk')
    withSdk(() => { throw error }, ({ loadQueueSdk }) => {
      expect(() => loadQueueSdk()).toThrow(error)
    })
  })
})

describe('deployQueue', () => {
  const { deployQueue } = require('../../src/lib/queue-helper')

  const alreadyExists = () => Object.assign(new Error('exists'), { code: 'ERROR_QUEUE_ALREADY_EXISTS' })
  let client

  beforeEach(() => {
    client = { createQueue: jest.fn().mockResolvedValue(undefined), updateQueue: jest.fn().mockResolvedValue(undefined) }
  })

  test('creates the queue with the declared settings', async () => {
    const options = { retentionSeconds: 3600, dlq: { maxReceiveCount: 5 } }

    await expect(deployQueue(client, 'orders', options)).resolves.toEqual({ updated: false })

    expect(client.createQueue).toHaveBeenCalledWith('orders', options)
    expect(client.updateQueue).not.toHaveBeenCalled()
  })

  test('updates an existing queue with different settings', async () => {
    client.createQueue.mockRejectedValueOnce(alreadyExists())

    await expect(deployQueue(client, 'orders', { delay: 5, visibilityTimeout: 60 })).resolves.toEqual({ updated: true })

    expect(client.updateQueue).toHaveBeenCalledWith('orders', { delay: 5, visibilityTimeout: 60 })
  })

  test('leaves fifo out of the update, it cannot be changed after creation', async () => {
    client.createQueue.mockRejectedValueOnce(alreadyExists())

    await deployQueue(client, 'orders', { fifo: true, delay: 5 })

    expect(client.updateQueue).toHaveBeenCalledWith('orders', { delay: 5 })
  })

  test.each([
    ['only fifo', { fifo: true }],
    ['nothing', {}]
  ])('rethrows if the queue exists and there is nothing to update (%s)', async (_desc, options) => {
    const error = alreadyExists()
    client.createQueue.mockRejectedValueOnce(error)

    await expect(deployQueue(client, 'orders', options)).rejects.toBe(error)

    expect(client.updateQueue).not.toHaveBeenCalled()
  })

  test('rethrows other create errors without updating', async () => {
    const error = Object.assign(new Error('limit'), { code: 'ERROR_QUEUE_LIMIT_EXCEEDED' })
    client.createQueue.mockRejectedValueOnce(error)

    await expect(deployQueue(client, 'orders', { delay: 5 })).rejects.toBe(error)

    expect(client.updateQueue).not.toHaveBeenCalled()
  })

  test('rethrows update errors', async () => {
    const error = new Error('update failed')
    client.createQueue.mockRejectedValueOnce(alreadyExists())
    client.updateQueue.mockRejectedValueOnce(error)

    await expect(deployQueue(client, 'orders', { delay: 5 })).rejects.toBe(error)
  })
})
