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

const QUEUE_SDK_NAME = 'app-builder-native-queue-sdk-poc'
// error code the SDK throws when a queue exists with different settings
const ERROR_QUEUE_ALREADY_EXISTS = 'ERROR_QUEUE_ALREADY_EXISTS'

/**
 * Loads the queue SDK. It is loaded on demand, only when an app declares queues, so that
 * every other deployment works without the SDK being installed.
 *
 * @returns {object} the queue SDK module, with an `init` function
 * @throws {Error} with an install hint if the SDK is not installed
 */
function loadQueueSdk () {
  try {
    return require(QUEUE_SDK_NAME)
  } catch (error) {
    // only for the SDK itself: a module missing inside the SDK is a different problem and must stay visible
    if (error.code === 'MODULE_NOT_FOUND' && error.message.startsWith(`Cannot find module '${QUEUE_SDK_NAME}'`)) {
      throw new Error(`Queues are declared in the app config but the queue SDK '${QUEUE_SDK_NAME}' is not installed. ` +
        `Install it in the aio-cli-plugin-app plugin, e.g. 'npm install ${QUEUE_SDK_NAME}'.`)
    }
    throw error
  }
}

/**
 * Makes a queue match its declared settings. The queue is created if it does not exist.
 * If it exists with different settings, the settings are updated, except `fifo`, which cannot
 * be changed after creation. Settings that are not declared keep their current value.
 *
 * @param {object} client the queue SDK client, from `init()`
 * @param {string} name the queue name
 * @param {object} options the declared queue settings, see `createQueue` in the SDK
 * @returns {Promise<{updated: boolean}>} `updated` is true if an existing queue had to be updated
 * @throws {Error} the SDK error if the queue cannot be created or updated
 */
async function deployQueue (client, name, options) {
  try {
    await client.createQueue(name, options)
    return { updated: false }
  } catch (error) {
    if (error.code !== ERROR_QUEUE_ALREADY_EXISTS) {
      throw error
    }
    const { fifo, ...settings } = options
    // nothing that can be updated: the existing queue differs in `fifo` only, or the error is something else
    if (Object.keys(settings).length === 0) {
      throw error
    }
    await client.updateQueue(name, settings)
    return { updated: true }
  }
}

module.exports = {
  QUEUE_SDK_NAME,
  loadQueueSdk,
  deployQueue
}
