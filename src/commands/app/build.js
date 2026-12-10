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

const ora = require('ora')
const chalk = require('chalk')

const BaseCommand = require('../../BaseCommand')
const { Flags } = require('@oclif/core')
const { runInProcess, writeConfig, reloadEnvOnPreHooks, isEnvEnabledForHook, HOOKS } = require('../../lib/app-helper')
const { runHookOrLog } = require('../../lib/hook-runner')
const { isLambdaEnabled, mergeActionUrls, readUrlCache } = require('../../lib/lambda-compute')
const RuntimeLib = require('@adobe/aio-lib-runtime')
const { bundle } = require('@adobe/aio-lib-web')
const fs = require('fs-extra')
const aioLogger = require('@adobe/aio-lib-core-logging')('@adobe/aio-cli-plugin-app:build', { provider: 'debug' })

class Build extends BaseCommand {
  async run () {
    // cli input
    const { flags } = await this.parse(Build)
    // flags
    flags['web-assets'] = flags['web-assets'] && !flags.action

    let buildConfigs = await this.getAppExtConfigs(flags)

    if (!flags['web-assets'] && !flags.actions) {
      this.error('Nothing to be done 🚫')
    }

    const spinner = ora()
    try {
      // 1. build actions and web assets for each extension
      // the list can change when the config is reloaded, so we track what was already built
      const reloadConfig = isEnvEnabledForHook('AIO_RELOAD_CONFIG_ON_PRE_HOOKS', HOOKS.PRE_APP_BUILD)
      const built = new Set()
      let name
      while ((name = Object.keys(buildConfigs).find(k => !built.has(k)))) {
        built.add(name)
        const reloaded = await this.buildOneExt(name, buildConfigs[name], flags, spinner, reloadConfig)
        if (reloaded) {
          this.logReloadedExts(buildConfigs, reloaded)
          buildConfigs = reloaded
        }
      }
    } catch (error) {
      spinner.stop()
      // delegate to top handler
      throw error
    }
  }

  /**
   * Builds one extension.
   *
   * @param {string} name the extension name
   * @param {object} config the extension config
   * @param {object} flags the command flags
   * @param {object} spinner the ora spinner
   * @param {boolean} [reloadConfig=false] reload the app config after the pre-app-build hook, if the extension has one
   * @returns {Promise<object|undefined>} the reloaded extension configs, if the config was reloaded
   */
  async buildOneExt (name, config, flags, spinner, reloadConfig = false) {
    const filterActions = flags.action
    await runHookOrLog(HOOKS.PRE_APP_BUILD, config.hooks[HOOKS.PRE_APP_BUILD], config, this.log.bind(this))
    reloadEnvOnPreHooks(HOOKS.PRE_APP_BUILD)

    let reloaded
    if (reloadConfig && config.hooks[HOOKS.PRE_APP_BUILD]) {
      reloaded = await this.reloadExtConfigs(flags, HOOKS.PRE_APP_BUILD)
      if (!reloaded[name]) {
        this.log(chalk.yellow(`Warning: extension '${name}' was removed by the pre-app-build hook, skipping its build`))
        return reloaded
      }
      config = reloaded[name]
    }

    if (flags.actions) {
      // removed flags['force-build'] || as it is always forced at this point, we need to check to decide what to build
      // if no backend, we skip the build
      if (config.app.hasBackend) {
        try {
          let builtList = []
          const script = await runInProcess(config.hooks['build-actions'], config)
          aioLogger.debug(`run hook for 'build-actions' for actions in '${name}' returned ${script}`)
          spinner.start(`Building actions for '${name}'`)
          if (!script) {
            builtList = await RuntimeLib.buildActions(config, filterActions, flags['force-build'])
          }
          if (builtList.length > 0) {
            spinner.succeed(chalk.green(`Built ${builtList.length} action(s) for '${name}'`))
          } else {
            if (script) {
              spinner.fail(chalk.green(`build-action skipped by hook '${name}'`))
            } else {
              spinner.info(chalk.green(`No actions built for '${name}'`))
            }
          }
          aioLogger.debug(`RuntimeLib.buildActions returned ${builtList}`)
        } catch (err) {
          spinner.fail(chalk.green(`Building actions for '${name}'`))
          throw err
        }
      } else {
        spinner.info(`no backend, skipping action build for '${name}'`)
      }
    }
    if (flags['web-assets']) {
      await this.buildWebOneExt(name, config, flags, spinner)
    }
    await runHookOrLog(HOOKS.POST_APP_BUILD, config.hooks[HOOKS.POST_APP_BUILD], config, this.log.bind(this))
    return reloaded
  }

  /**
   * Builds the web assets of one extension: writes web/src/config.json (action URLs) and bundles.
   *
   * @param {string} name extension name
   * @param {object} config extension config
   * @param {object} flags command flags
   * @param {object} spinner ora spinner
   * @param {object} [lambdaUrls] AWS Lambda Function URLs from a deploy ('pkg/action' -> url); defaults to the
   *   URLs cached by the last `aio app deploy`
   */
  async buildWebOneExt (name, config, flags, spinner, lambdaUrls) {
    const onProgress = !flags.verbose
      ? info => {
        spinner.text = info
      }
      : info => {
        spinner.info(chalk.dim(`${info}`))
        spinner.start()
      }
    if (config.app.hasFrontend && (flags['force-build'] || !fs.existsSync(config.web.distProd))) {
      if (config.app.hasBackend) {
        await writeConfig(config.web.injectedConfig, this.getWebActionUrls(name, config, spinner, lambdaUrls))
      }
      spinner.start('Building web assets')
      try {
        const script = await runInProcess(config.hooks['build-static'], config)
        if (script) {
          spinner.fail(chalk.green(`build-static skipped by hook '${name}'`))
        } else {
          const entries = config.web.src + '/**/*.html'
          const bundleOptions = {
            shouldDisableCache: true,
            shouldContentHash: flags['content-hash'],
            shouldOptimize: flags['web-optimize'] ?? process.env.NODE_ENV === 'production',
            logLevel: flags.verbose ? 'verbose' : 'warn'
          }
          // empty the dist folder to prevent an S3 explosion
          fs.emptyDirSync(config.web.distProd)
          const bundler = await bundle(entries, config.web.distProd, bundleOptions, onProgress)
          await bundler.run()
          spinner.succeed(chalk.green(`Building web assets for '${name}'`))
        }
      } catch (err) {
        spinner.fail(chalk.green(`Building web assets for '${name}'`))
        throw err
      }
    } else {
      // TODO: specify which ... keep this useful
      spinner.info(chalk.green(`No frontend or a build already exists, skipping frontend build for '${name}'`))
    }
  }

  /**
   * The action URLs injected into web/src/config.json. With AWS Lambda routing, Lambda-routed actions get the
   * AWS-generated Function URLs (known after deploy); the others keep their deterministic I/O Runtime URLs.
   *
   * @param {string} name extension name
   * @param {object} config extension config
   * @param {object} spinner ora spinner
   * @param {object} [lambdaUrls] AWS Lambda Function URLs
   * @returns {object} action name -> url
   */
  getWebActionUrls (name, config, spinner, lambdaUrls) {
    // note: 3rd arg, _isLocalDev is not used in RuntimeLib
    // there is no such thing as --local anymore
    if (!isLambdaEnabled(config)) {
      return RuntimeLib.utils.getActionUrls(config, false, false, true)
    }
    const { urls, unresolved } = mergeActionUrls(config, lambdaUrls || readUrlCache(config, name))
    if (unresolved.length > 0) {
      spinner.info(chalk.yellow(`AWS Lambda URLs are only known after 'aio app deploy'; using placeholders in config.json for: ${unresolved.join(', ')}`))
    }
    return urls
  }
}

Build.description = `Build an Adobe I/O App

Build the actions and web assets for an Adobe I/O App. Build is optimized to only build what is necessary.
Use the --force-build flag to force a build even if one already exists.

Set AIO_RELOAD_CONFIG_ON_PRE_HOOKS=pre-app-build (or true) to reload app.config.yaml (and its included files) after the
pre-app-build hook, so extensions added or removed by the hook are built, or skipped, in the same run.
`

Build.flags = {
  ...BaseCommand.flags,
  actions: Flags.boolean({
    description: '[default: true] Build actions if any',
    default: true,
    allowNo: true,
    exclusive: ['action'] // should be action exclusive --no-action but see https://github.com/oclif/oclif/issues/600
  }),
  action: Flags.string({
    description: 'Build only a specific action, the flags can be specified multiple times, this will set --no-publish',
    char: 'a',
    exclusive: ['extension'],
    multiple: true
  }),
  'web-assets': Flags.boolean({
    description: '[default: true] Build web-assets if any',
    default: true,
    allowNo: true
  }),
  'force-build': Flags.boolean({
    description: '[default: true] Force a build even if one already exists',
    default: true,
    allowNo: true
  }),
  'content-hash': Flags.boolean({
    description: '[default: true] Enable content hashing in browser code',
    default: true,
    allowNo: true
  }),
  'web-optimize': Flags.boolean({
    description: '[default: true if NODE_ENV=production, false otherwise] Enable optimization (minification) of js/css/html',
    allowNo: true
  }),
  extension: Flags.string({
    description: 'Build only a specific extension point, the flags can be specified multiple times',
    exclusive: ['action'],
    multiple: true,
    char: 'e'
  })
}

module.exports = Build
