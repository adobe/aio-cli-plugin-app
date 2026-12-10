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
const BuildCommand = require('./build')
const webLib = require('@adobe/aio-lib-web')
const { Flags } = require('@oclif/core')
const {
  rewriteActionUrlInEntities, runInProcess, reloadEnvOnPreHooks, isEnvEnabledForHook, HOOKS,
  buildExtensionPointPayloadWoMetadata, buildExcShellViewExtensionMetadata,
  getFilesCountWithExtension
} = require('../../lib/app-helper')
const rtLib = require('@adobe/aio-lib-runtime')
const dbLib = require('@adobe/aio-lib-db')
const { DB_STATUS } = require('../../lib/defaults')
const LogForwarding = require('../../lib/log-forwarding')
const { sendAppAssetsDeployedAuditLog, sendAppDeployAuditLog } = require('../../lib/audit-logger')
const { setRuntimeApiHostAndAuthHandler, getAccessToken } = require('../../lib/auth-helper')
const logActions = require('../../lib/log-actions')
const lambdaCompute = require('../../lib/lambda-compute')
const aioConfigLoader = require('@adobe/aio-lib-core-config')

const PRE_DEPLOY_EVENT_REG = 'pre-deploy-event-reg'
const POST_DEPLOY_EVENT_REG = 'post-deploy-event-reg'

class Deploy extends BuildCommand {
  async run () {
    // cli input
    const { flags } = await this.parse(Deploy)

    // flags
    flags['web-assets'] = flags['web-assets'] && !flags.action
    // Deploy only a specific action, the flags can be specified multiple times, this will set --no-publish
    flags.publish = flags.publish && !flags.action

    let deployConfigs = await this.getAppExtConfigs(flags)
    const isStandaloneApp = (Object.keys(deployConfigs).length === 1 && 'application' in deployConfigs)

    // if there are no extensions, then set publish to false
    flags.publish = flags.publish && !isStandaloneApp
    if (
      (!flags.publish && !flags['web-assets'] && !flags.actions)
    ) {
      this.error('Nothing to be done 🚫')
    }
    const spinner = ora()

    try {
      const { aio: aioConfig, packagejson: packageJson } = await this.getFullConfig({}, flags)
      const cliDetails = await getAccessToken({ useCachedToken: !flags.publish })
      const appInfo = {
        name: packageJson.name,
        version: packageJson.version,
        project: aioConfig?.project,
        runtimeNamespace: aioConfig?.runtime?.namespace
      }

      if (cliDetails?.accessToken) {
        try {
          // send audit log at start (don't wait for deployment to finish)
          await sendAppDeployAuditLog({
            accessToken: cliDetails?.accessToken,
            cliCommandFlags: flags,
            appInfo,
            env: cliDetails.env
          })
        } catch (error) {
          if (flags.verbose) {
            this.warn('Error: Audit Log Service Error: Failed to send audit log event for deployment.')
            this.warn(error.message)
          }
        }
      }

      // 1. update log forwarding configuration
      // note: it is possible that .aio file does not exist, which means there is no local lg config
      if (aioConfig?.project?.workspace && flags['log-forwarding-update'] && flags.actions) {
        spinner.start('Updating log forwarding configuration')
        try {
          const lfConfig = setRuntimeApiHostAndAuthHandler(aioConfig)

          const lf = await LogForwarding.init(lfConfig)
          if (lf.isLocalConfigChanged()) {
            const lfConfig = lf.getLocalConfigWithSecrets()
            if (lfConfig.isDefined()) {
              await lf.updateServerConfig(lfConfig)
              spinner.succeed(chalk.green(`\nLog forwarding is set to '${lfConfig.getDestination()}'`))
            } else {
              if (flags.verbose) {
                spinner.info(chalk.dim('Log forwarding is not updated: no configuration is provided'))
              }
            }
          } else {
            spinner.info(chalk.dim('Log forwarding is not updated: configuration not changed since last update'))
          }
        } catch (error) {
          spinner.fail(chalk.red('Log forwarding is not updated.'))
          throw error
        }
      }

      // 2. If workspace is prod and has extensions, check if the app is published
      // if --no-publish, we skip this check
      if (flags.publish && aioConfig?.project?.workspace?.name === 'Production') {
        const extension = await this.getApplicationExtension(aioConfig)
        if (extension && extension.status === 'PUBLISHED') {
          flags.publish = false // if the app is production and published, then skip publish later on
          // if the app is published and no force-deploy flag is set, then skip deployment
          if (!flags['force-deploy']) {
            spinner.info(chalk.red('This application is published and the current workspace is Production, deployment will be skipped. You must first retract this application in Adobe Exchange to deploy updates.'))
            return
          }
        }
      }

      // 4. deploy actions and web assets for each extension
      // AWS Lambda Function URLs per extension, used when publishing extension points
      const lambdaActionUrls = {}
      // destructive AWS Lambda / I/O Runtime cleanups, run only once extension points point to the new URLs
      this.lambdaCleanups = []
      // Possible improvements:
      // - parallelize
      // - break into smaller pieces deploy, allowing to first deploy all actions then all web assets
      // the list can change when the config is reloaded after a pre-app-build hook, so we track what was already deployed
      const reloadBuild = flags.build && isEnvEnabledForHook('AIO_RELOAD_CONFIG_ON_PRE_HOOKS', HOOKS.PRE_APP_BUILD)
      const done = new Set()
      let name
      while ((name = Object.keys(deployConfigs).find(k => !done.has(k)))) {
        done.add(name)
        const { configs, config: v, originalConfig, lambdaUrls } = await this.deploySingleConfig({
          name,
          config: { ...setRuntimeApiHostAndAuthHandler(deployConfigs[name]) },
          originalConfig: deployConfigs[name],
          flags,
          spinner,
          accessToken: cliDetails?.accessToken,
          reloadBuild
        })
        if (configs) {
          this.logReloadedExts(deployConfigs, configs)
          deployConfigs = configs
        }
        if (!v) {
          // removed by a hook
          delete deployConfigs[name]
          continue
        }
        // the extension config may have been refreshed by a pre hook, publishExtensionPoints needs it
        deployConfigs[name] = originalConfig
        if (lambdaUrls) lambdaActionUrls[name] = lambdaUrls
        if (cliDetails?.accessToken && v.app.hasFrontend && flags['web-assets']) {
          const opItems = getFilesCountWithExtension(v.web.distProd)
          try {
            // only send logs in case of web-assets deployment
            await sendAppAssetsDeployedAuditLog({
              accessToken: cliDetails?.accessToken,
              cliCommandFlags: flags,
              opItems,
              appInfo,
              env: cliDetails.env
            })
          } catch (error) {
            if (flags.verbose) {
              this.warn('Error: Audit Log Service Error: Failed to send audit log event for deployment.')
              this.warn(error.message)
            }
          }
        }
      }

      // 4. deploy extension manifest
      if (flags.publish) {
        const payload = await this.publishExtensionPoints(deployConfigs, aioConfig, flags['force-publish'], lambdaActionUrls)
        this.log(chalk.blue(chalk.bold(`New Extension Point(s) in Workspace '${aioConfig.project.workspace.name}': '${Object.keys(payload.endpoints)}'`)))
      } else {
        this.log('skipping publish phase...')
      }

      // 5. [hackathon] remove superseded endpoints (migrated I/O Runtime actions, Lambda functions no longer routed)
      await this.runLambdaCleanups({ spinner, published: flags.publish })
    } catch (error) {
      spinner.stop()
      // delegate to top handler
      throw error
    }

    // final message
    // TODO better output depending on which ext points/app and flags
    this.log(chalk.green(chalk.bold('Successful deployment 🏄')))
  }

  // Builds and deploys one extension. Returns { config, originalConfig, configs }: the configs used (config is
  // undefined if a hook removed the extension) and the reloaded extension configs if the pre-app-build hook reloaded them.
  async deploySingleConfig ({ name, config, originalConfig, flags, spinner, accessToken, reloadBuild = false }) {
    const onProgress = !flags.verbose
      ? info => {
        spinner.text = info
      }
      : info => {
        spinner.info(chalk.dim(`${info}`))
        spinner.start()
      }

    // [hackathon] AWS Lambda routing (runtimeManifest.compute): Function URLs are generated by AWS, so the web assets
    // (config.json + bundle) are built after the actions are deployed, and destructive steps (I/O Runtime deploy/
    // cleanup, Lambda prune) run only after the new web assets are live.
    const isLambda = (c) => !!c.app.hasBackend && lambdaCompute.isLambdaEnabled(c)
    let lambdaEnabled = isLambda(config)
    // the web build waits for the Lambda deploy; also when a hook reload changes the routing afterwards
    const webBuildDeferred = flags.build && lambdaEnabled
    let lambdaState

    // build phase
    let configs
    if (flags.build) {
      configs = await this.buildOneExt(name, config, webBuildDeferred ? { ...flags, 'web-assets': false } : flags, spinner, ...(reloadBuild ? [true] : []))
      if (configs) {
        if (!configs[name]) {
          // removed by the pre-app-build hook, buildOneExt already warned
          return { configs }
        }
        originalConfig = configs[name]
        config = { ...setRuntimeApiHostAndAuthHandler(originalConfig) }
      }
    }

    // deploy phase
    let deployedRuntimeEntities = {}
    let deployedFrontendUrl = ''

    const filterActions = flags.action

    try {
      await runInProcess(config.hooks['pre-app-deploy'], config)
      const hookResults = await this.config.runHook(PRE_DEPLOY_EVENT_REG, { appConfig: config, force: flags['force-events'] })
      if (hookResults?.failures?.length > 0) {
        // output should be "Error : <plugin-name> : <error-message>\n" for each failure
        this.error(hookResults.failures.map(f => `${f.plugin.name} : ${f.error.message}`).join('\nError: '), { exit: 1 })
      }
    } catch (err) {
      this.error(err)
    }
    reloadEnvOnPreHooks(HOOKS.PRE_APP_DEPLOY)

    if (isEnvEnabledForHook('AIO_RELOAD_CONFIG_ON_PRE_HOOKS', HOOKS.PRE_APP_DEPLOY) && config.hooks[HOOKS.PRE_APP_DEPLOY]) {
      const reloaded = await this.reloadExtConfigs(flags, HOOKS.PRE_APP_DEPLOY)
      if (!reloaded[name]) {
        this.log(chalk.yellow(`Warning: extension '${name}' was removed by the pre-app-deploy hook, skipping its deployment`))
        return { configs }
      }
      originalConfig = reloaded[name]
      config = { ...setRuntimeApiHostAndAuthHandler(originalConfig) }
    }
    lambdaEnabled = isLambda(config)

    // provision database if configured
    if (config.manifest?.full?.database?.['auto-provision'] === true) {
      await this.provisionDatabase(config, spinner, flags, accessToken)
    }

    if (flags.actions) {
      if (config.app.hasBackend) {
        let filterEntities
        if (filterActions) {
          filterEntities = { actions: filterActions }
        }
        const message = `Deploying actions for '${name}'`
        spinner.start(message)
        try {
          const script = await runInProcess(config.hooks['deploy-actions'], config)
          if (!script) {
            const hookResults = await this.config.runHook('deploy-actions', {
              appConfig: config,
              filterEntities: filterActions || []
            })
            if (hookResults?.failures?.length > 0) {
              // output should be "Error : <plugin-name> : <error-message>\n" for each failure
              this.error(hookResults.failures.map(f => `${f.plugin.name} : ${f.error.message}`).join('\nError: '), { exit: 1 })
            }
            aioConfigLoader.reload()
            if (lambdaEnabled) {
              lambdaState = await lambdaCompute.deployLambdaActions(config, {
                scope: name,
                filter: filterActions && lambdaCompute.normalizeActionFilter(config, filterActions),
                log: (msg) => spinner.warn(chalk.yellow(msg))
              })
            } else {
              deployedRuntimeEntities = await rtLib.deployActions(config, { filterEntities, useForce: flags['force-deploy'] }, onProgress)
            }
          }

          if (lambdaState) {
            spinner.succeed(chalk.green(`Deployed ${Object.keys(lambdaState.response.actions || {}).length} action(s) to AWS Lambda for '${name}'`))
          } else if (deployedRuntimeEntities.actions && deployedRuntimeEntities.actions.length > 0) {
            spinner.succeed(chalk.green(`Deployed ${deployedRuntimeEntities.actions.length} action(s) for '${name}'`))
          } else {
            if (script) {
              spinner.fail(chalk.green(`deploy-actions skipped by hook '${name}'`))
            } else {
              spinner.info(chalk.green(`No actions deployed for '${name}'`))
            }
          }
        } catch (err) {
          spinner.fail(chalk.green(message))
          throw err
        }
      } else {
        this.log(`no backend, skipping action deploy '${name}'`)
      }
    }

    if (lambdaEnabled && flags['web-assets'] && config.app.hasFrontend) {
      // web-only deploys (--no-actions) read the current mapping from the deploy service
      const lambdaUrls = lambdaState?.urls || await lambdaCompute.getLambdaActionUrls(config, { scope: name })
      lambdaState = lambdaState || { urls: lambdaUrls }
      if (flags.build) {
        await this.buildWebOneExt(name, config, flags, spinner, lambdaUrls)
      } else {
        spinner.warn(chalk.yellow(`--no-build: the web assets of '${name}' keep the action URLs they were built with; AWS Lambda URLs may be stale`))
      }
    } else if (webBuildDeferred && flags['web-assets'] && config.app.hasFrontend) {
      // a hook reload turned Lambda routing off after the actions-only build
      await this.buildWebOneExt(name, config, flags, spinner)
    }

    if (flags['web-assets']) {
      if (config.app.hasFrontend) {
        const message = `Deploying web assets for '${name}'`
        spinner.start(message)
        try {
          const script = await runInProcess(config.hooks['deploy-static'], config)
          if (script) {
            spinner.fail(chalk.green(`deploy-static skipped by hook '${name}'`))
          } else {
            deployedFrontendUrl = await webLib.deployWeb(config, onProgress)
            spinner.succeed(chalk.green(message))
            const filesLogCount = getFilesCountWithExtension(config.web.distProd)
            const filesDeployedMessage = `All static assets for the App Builder application in workspace: ${name} were successfully deployed to the CDN. Files deployed :`
            const filesLogFormatted = filesLogCount?.map(file => `  • ${file}`).join('')
            const finalMessage = chalk.green(`${filesDeployedMessage}\n${filesLogFormatted}`)
            spinner.succeed(chalk.green(finalMessage))
          }
        } catch (err) {
          spinner.fail(chalk.green(message))
          throw err
        }
      } else {
        this.log(`no frontend, skipping frontend deploy '${name}'`)
      }
    }

    if (lambdaEnabled && lambdaState?.response && flags.actions) {
      deployedRuntimeEntities = await this.finishLambdaDeploy({ name, config, flags, spinner, onProgress, filterActions })
    } else if (!lambdaEnabled && flags.actions && !filterActions && lambdaCompute.hasLambdaHistory(config)) {
      // Lambda routing was turned off: the functions deployed earlier must still be removed
      this.queueLambdaCleanup({ name, config, lambdaNames: [], migrate: false, bestEffort: true })
    }

    // log deployed resources
    if (lambdaState?.response) {
      const deployed = Object.values(lambdaState.response.actions || {})
      this.log(chalk.bold(chalk.blue(`AWS Lambda actions (${lambdaState.response.region || 'default region'}):`)))
      deployed.forEach(a => this.log(chalk.bold(chalk.blue(`  -> ${a.name} [${a.status}, ${a.memorySize}MB, ${a.timeout}s${a.reservedConcurrency !== null ? `, reserved concurrency ${a.reservedConcurrency}` : ''}]${a.url ? ` ${a.url}` : ' (non-web, no URL)'}`))))
    }
    if (deployedRuntimeEntities.actions && deployedRuntimeEntities.actions.length > 0) {
      const entities = await rewriteActionUrlInEntities({ entities: deployedRuntimeEntities, config: originalConfig })
      await logActions({ entities, log: (...rest) => this.log(chalk.bold(chalk.blue(...rest))) })
    }

    // TODO urls should depend on extension point, exc shell only for exc shell extension point - use a post-app-deploy hook ?
    if (deployedFrontendUrl) {
      this.log(chalk.blue(chalk.bold(`To view your deployed application:\n  -> ${deployedFrontendUrl}`)))
      const launchUrl = this.getLaunchUrlPrefix() + deployedFrontendUrl
      if (flags.open) {
        this.log(chalk.blue(chalk.bold(`Opening your deployed application in the Experience Cloud shell:\n  -> ${launchUrl}`)))
        const { default: open } = await import('open')
        try {
          await open(launchUrl)
        } catch (e) {
          this.warn(`Could not open browser: ${e.message}`)
        }
      } else {
        this.log(chalk.blue(chalk.bold(`To view your deployed application in the Experience Cloud shell:\n  -> ${launchUrl}`)))
      }
    }

    try {
      await runInProcess(config.hooks['post-app-deploy'], config)
      const hookResults = await this.config.runHook(POST_DEPLOY_EVENT_REG, { appConfig: config, force: flags['force-events'] })
      if (hookResults?.failures?.length > 0) {
        // output should be "Error : <plugin-name> : <error-message>\n" for each failure
        this.error(hookResults.failures.map(f => `${f.plugin.name} : ${f.error.message}`).join('\nError: '), { exit: 1 })
      }
    } catch (err) {
      this.error(err)
    }
    return { configs, config, originalConfig, lambdaUrls: lambdaState?.urls }
  }

  /**
   * [hackathon] Second half of an AWS Lambda deploy, run after the web assets with the new URLs are live:
   * deploy the I/O Runtime-routed entities and queue the destructive cleanup (migrated I/O Runtime actions, Lambda
   * functions no longer routed to Lambda, region-move leftovers) for after the extension points are published.
   *
   * @param {object} root0 options
   * @param {string} root0.name the extension name
   * @param {object} root0.config the extension config
   * @param {object} root0.flags the command flags
   * @param {object} root0.spinner the ora spinner
   * @param {Function} root0.onProgress progress callback
   * @param {Array<string>} root0.filterActions the --action filter
   * @returns {Promise<object>} the deployed I/O Runtime entities
   */
  async finishLambdaDeploy ({ name, config, flags, spinner, onProgress, filterActions }) {
    const { lambda, runtime } = lambdaCompute.splitActionsByProvider(config)
    const lambdaNames = lambda.map(l => l.fullName)
    const filter = filterActions && lambdaCompute.normalizeActionFilter(config, filterActions)
    const runtimeFilter = filter && filter.filter(n => runtime.includes(n))
    let deployed = {}

    // an action routed back from Lambda must not be skipped by aio-lib-runtime's "unchanged" cache
    lambdaCompute.forgetRuntimeDeployCache(config, lambdaNames)
    const { config: runtimeConfig, hasEntities } = lambdaCompute.runtimeOnlyConfig(config)
    if (hasEntities && (!filter || runtimeFilter.length > 0)) {
      const message = `Deploying I/O Runtime actions for '${name}'`
      spinner.start(message)
      try {
        deployed = await rtLib.deployActions(runtimeConfig, {
          filterEntities: filter ? { actions: runtimeFilter } : undefined,
          useForce: flags['force-deploy']
        }, onProgress)
        spinner.succeed(chalk.green(`Deployed ${deployed.actions?.length || 0} I/O Runtime action(s) for '${name}'`))
      } catch (err) {
        spinner.fail(chalk.green(message))
        throw err
      }
    }
    if (!filter) { // partial deploys never delete anything
      this.queueLambdaCleanup({ name, config, lambdaNames, migrate: lambdaCompute.getComputeConfig(config).migrateFromRuntime === true })
    }
    return deployed
  }

  /**
   * @param {object} cleanup { name, config, lambdaNames, migrate, bestEffort }
   */
  queueLambdaCleanup (cleanup) {
    this.lambdaCleanups = this.lambdaCleanups || []
    this.lambdaCleanups.push(cleanup)
  }

  /**
   * [hackathon] Runs the queued destructive cleanups. Extension points (anything but 'application') are only cleaned
   * up when they were just published, so the Extension Registry never points at a deleted endpoint.
   *
   * @param {object} root0 options
   * @param {object} root0.spinner the ora spinner
   * @param {boolean} root0.published whether extension points were published in this run
   */
  async runLambdaCleanups ({ spinner, published }) {
    for (const { name, config, lambdaNames, migrate, bestEffort } of this.lambdaCleanups || []) {
      if (name !== 'application' && !published) {
        spinner.warn(chalk.yellow(`Skipping removal of superseded endpoints for '${name}': extension points were not published in this run`))
        continue
      }
      try {
        if (migrate) {
          spinner.start(`Removing actions migrated to AWS Lambda from I/O Runtime for '${name}'`)
          const removed = await lambdaCompute.removeMigratedRuntimeActions(config, lambdaNames, (m) => spinner.info(chalk.dim(m)))
          spinner.succeed(chalk.green(`Removed ${removed.length} migrated action(s) from I/O Runtime for '${name}'`))
        }
        const pruned = await lambdaCompute.pruneLambdaActions(config, { scope: name })
        if ((pruned.deleted || []).length > 0) {
          spinner.succeed(chalk.green(`Deleted ${pruned.deleted.length} AWS Lambda action(s) no longer routed to Lambda for '${name}': ${pruned.deleted.join(', ')}`))
        }
      } catch (err) {
        if (!bestEffort) throw err
        spinner.warn(chalk.yellow(`Could not remove previously deployed AWS Lambda actions for '${name}': ${err.message}`))
      }
    }
    this.lambdaCleanups = []
  }

  async provisionDatabase (config, spinner, flags, accessToken) {
    const { namespace } = config.ow || {}
    if (!(namespace)) {
      throw new Error('Database deployment requires OW namespace configuration.')
    }
    if (!accessToken) {
      throw new Error('Database deployment requires an IMS access token.')
    }

    const region = config.manifest?.full?.database?.region
    const regionMess = region ? `'${region}'` : 'default'

    const progress = ({ next = undefined, status = undefined, verboseOnly = false }, statusMethod = spinner.info) => {
      if (flags.verbose) {
        const method = statusMethod.bind(spinner)
        method(status)
        spinner.start(next)
      } else if (next && !verboseOnly) {
        spinner.text = next
      }
    }

    let provRes
    try {
      spinner.start(`Deploying database in the ${regionMess} region...`)

      const db = await dbLib.init({ ow: { namespace }, region, token: accessToken })

      progress({ next: 'Checking existing database deployment status...', verboseOnly: true })

      let prevStatus
      let statusRegion
      const next = `Submitting database provisioning request in the ${regionMess} region...`
      try {
        const statusRes = await db.provisionStatus()
        prevStatus = statusRes.status.toUpperCase()
        statusRegion = statusRes.region
        const regionMessage = statusRegion ? ` in region '${statusRegion}'` : ''
        progress({ status: chalk.dim(`Existing database provisioning status: ${prevStatus}${regionMessage}`), next })
      } catch (err) {
        progress({ status: chalk.red(`Database status check failed: ${err.message}`), next }, spinner.warn)
        prevStatus = null
      }

      if (prevStatus === DB_STATUS.PROVISIONED) {
        spinner.succeed(chalk.green(`Database is deployed and ready for use in the '${statusRegion}' region`))
        return
      } else if (prevStatus === DB_STATUS.REQUESTED || prevStatus === DB_STATUS.PROCESSING) {
        spinner.succeed(chalk.green(`Database provisioning request has already been submitted in the '${statusRegion}' region and is pending`))
        return
      }

      provRes = await db.provisionRequest()
      progress({ status: chalk.dim(`Database provisioning result:\n${JSON.stringify(provRes, null, 2)}`) })
    } catch (error) {
      spinner.fail(chalk.red('Database deployment failed'))
      throw error
    }

    const resultStatus = provRes?.status?.toUpperCase() || DB_STATUS.UNKNOWN
    if (resultStatus === DB_STATUS.PROVISIONED) {
      spinner.succeed(chalk.green(`Database is deployed and ready for use in the '${provRes.region}' region`))
    } else if (resultStatus === DB_STATUS.REQUESTED || resultStatus === DB_STATUS.PROCESSING) {
      spinner.succeed(chalk.green(`Database provisioning request submitted in the '${provRes.region}' region, database deployment is now pending`))
    } else if (resultStatus === DB_STATUS.FAILED || resultStatus === DB_STATUS.REJECTED) {
      const message = `Database provisioning request failed with status '${resultStatus}'`
      spinner.fail(chalk.red(message))
      throw new Error(`${message}: ${provRes.message || 'Unknown error'}`)
    } else {
      spinner.warn(chalk.yellow(`Database provisioning request returned unexpected status '${resultStatus}', an update to the aio cli tool may be necessary.`))
    }
  }

  async publishExtensionPoints (deployConfigs, aioConfig, force, lambdaActionUrls = {}) {
    const libConsoleCLI = await this.getLibConsoleCLI()

    // [hackathon] Lambda-routed actions: publish real Function URLs only (fetch them when this run did not deploy them)
    for (const [ext, cfg] of Object.entries(deployConfigs)) {
      if (ext === 'application' || !cfg.app?.hasBackend || !lambdaCompute.isLambdaEnabled(cfg)) continue
      lambdaActionUrls[ext] = lambdaActionUrls[ext] || await lambdaCompute.getLambdaActionUrls(cfg, { scope: ext })
      const { unresolved } = lambdaCompute.mergeActionUrls(cfg, lambdaActionUrls[ext])
      if (unresolved.length > 0) {
        throw new Error(`cannot publish '${ext}': AWS Lambda URLs unknown for ${unresolved.join(', ')} (deploy the actions first)`)
      }
    }

    const payload = buildExtensionPointPayloadWoMetadata(deployConfigs, lambdaActionUrls)
    // build metadata
    if (payload.endpoints['dx/excshell/1'] && payload.endpoints['dx/excshell/1'].view) {
      const metadata = await buildExcShellViewExtensionMetadata(libConsoleCLI, aioConfig)
      payload.endpoints['dx/excshell/1'].view[0].metadata = metadata
    }
    let newPayload
    if (force) {
      // publish and overwrite any previous published endpoints (delete them)
      newPayload = await libConsoleCLI.updateExtensionPoints(aioConfig.project.org, aioConfig.project, aioConfig.project.workspace, payload)
      return newPayload
    }
    // publish without overwritting, meaning partial publish (for a subset of ext points) are supported
    newPayload = await libConsoleCLI.updateExtensionPointsWithoutOverwrites(aioConfig.project.org, aioConfig.project, aioConfig.project.workspace, payload)
    return newPayload
  }

  async getApplicationExtension (aioConfig) {
    const libConsoleCLI = await this.getLibConsoleCLI()

    const { appId } = await libConsoleCLI.getProject(aioConfig.project.org.id, aioConfig.project.id)
    const applicationExtensions = await libConsoleCLI.getApplicationExtensions(aioConfig.project.org.id, appId)
    return applicationExtensions.find(extension => extension.appId === appId)
  }
}

Deploy.description = `Deploy an Adobe I/O App

Deploys the actions and web assets for an Adobe I/O App.
This will also build any changed actions or web assets before deploying.
Use the --force-build flag to force a build even if one already exists.
Deploy is optimized to only deploy what is necessary. Be aware that deploying actions will overwrite any previous deployments.
Use the --force-deploy flag to force deploy changes, regardless of production Workspace being published in Exchange.

Set AIO_RELOAD_CONFIG_ON_PRE_HOOKS to reload app.config.yaml (and its included files) after a pre hook. The pre-app-build hook
reloads the list of extensions, so added or removed extensions are built and deployed, or skipped, in the same run.
The pre-app-deploy hook refreshes the config of the extension being deployed. Use true for both, or a list of hook names.
`

Deploy.flags = {
  ...BaseCommand.flags,
  actions: Flags.boolean({
    description: '[default: true] Deploy actions if any',
    default: true,
    allowNo: true,
    exclusive: ['action'] // should be action exclusive --no-action but see https://github.com/oclif/oclif/issues/600
  }),
  action: Flags.string({
    description: 'Deploy only a specific action, the flags can be specified multiple times, this will set --no-publish',
    char: 'a',
    exclusive: ['extension', { name: 'publish', when: async (flags) => flags.publish === true }],
    multiple: true
  }),
  'web-assets': Flags.boolean({
    description: '[default: true] Deploy web-assets if any',
    default: true,
    allowNo: true
  }),
  build: Flags.boolean({
    description: '[default: true] Run the build phase before deployment',
    default: true,
    allowNo: true
  }),
  'force-build': Flags.boolean({
    description: '[default: true] Force a build even if one already exists',
    exclusive: ['no-build'], // no-build
    default: true,
    allowNo: true
  }),
  'content-hash': Flags.boolean({
    description: '[default: true] Enable content hashing in browser code',
    default: true,
    allowNo: true
  }),
  open: Flags.boolean({
    description: 'Open the default web browser after a successful deploy, only valid if your app has a front-end',
    default: false
  }),
  extension: Flags.string({
    description: 'Deploy only a specific extension, the flags can be specified multiple times',
    exclusive: ['action'],
    char: 'e',
    multiple: true
  }),
  publish: Flags.boolean({
    description: '[default: true] Publish extension(s) to Exchange',
    allowNo: true,
    default: true
  }),
  'force-deploy': Flags.boolean({
    description: '[default: false] Force deploy changes, regardless of production Workspace being published in Exchange.',
    default: false,
    exclusive: ['publish', 'force-publish'] // publish is skipped if force-deploy is set and prod app is published
  }),
  'force-publish': Flags.boolean({
    description: '[default: false] Force publish extension(s) to Exchange, delete previously published extension points',
    default: false,
    exclusive: ['action', 'publish'] // no-publish is excluded
  }),
  'force-events': Flags.boolean({
    description: '[default: false] Force event registrations and delete any registrations not part of the config file',
    default: false,
    allowNo: true,
    exclusive: ['action', 'publish'] // no-publish is excluded
  }),
  'web-optimize': Flags.boolean({
    description: '[default: true if NODE_ENV=production, false otherwise] Enable optimization (minification) of web js/css/html',
    allowNo: true
  }),
  'log-forwarding-update': Flags.boolean({
    description: '[default: true] Update log forwarding configuration on server',
    default: true,
    allowNo: true
  })
}

Deploy.args = {}

module.exports = Deploy
