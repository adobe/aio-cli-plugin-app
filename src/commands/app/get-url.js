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

const chalk = require('chalk')

const { Flags, Args } = require('@oclif/core')

const BaseCommand = require('../../BaseCommand')
const { wrapError } = require('../../lib/app-helper')
const { getActionUrls } = require('@adobe/aio-lib-runtime').utils
const lambdaCompute = require('../../lib/lambda-compute')
const yaml = require('js-yaml')

class GetUrlCommand extends BaseCommand {
  async run () {
    // cli input
    const { args, flags } = await this.parse(GetUrlCommand)

    try {
      const options = {}
      options.action = args.action
      options.cdn = flags.cdn

      const urls = {}
      const fullConfig = await this.getFullConfig({}, flags)
      if (options.action) {
        let action
        // search for action
        Object.values(fullConfig.all).forEach(config => {
          action = config.manifest.package.actions[options.action]
        })
        if (!action) {
          throw new Error(`No action with name ${options.action} found`)
        }
        fullConfig.manifest.package.actions = {}
        fullConfig.manifest.package.actions[options.action] = action
      }

      const actionUrls = {}

      Object.values(fullConfig.all).forEach(config => {
        Object.assign(actionUrls, getActionUrls(config, true))
      })
      urls.runtime = actionUrls
      const cdnUrls = {}
      if (options.cdn) {
        Object.values(fullConfig.all).forEach(config => {
          Object.assign(cdnUrls, getActionUrls(config, false))
        })
        urls.cdn = cdnUrls
      }

      // [hackathon] AWS Lambda routed actions: Function URLs come from the deploy service mapping
      const lambdaUrls = {}
      for (const [extName, config] of Object.entries(fullConfig.all)) {
        if (!lambdaCompute.isLambdaEnabled(config)) continue
        for (const { name, fullName } of lambdaCompute.splitActionsByProvider(config).lambda) {
          for (const k of [fullName, name]) {
            delete actionUrls[k]
            delete cdnUrls[k]
          }
        }
        Object.assign(lambdaUrls, await lambdaCompute.getLambdaActionUrls(config, { scope: extName }))
      }
      if (Object.keys(lambdaUrls).length > 0) {
        urls.lambda = lambdaUrls
      }

      if (flags.json) {
        this.log(JSON.stringify(urls))
      } else if (flags.yml) {
        this.log(yaml.dump(urls))
      } else if (flags.hson) {
        this.log(urls)
      } else {
        // urls.runtime is always set
        this.log('Runtime URLs')
        Object.entries(urls.runtime).forEach(([key, value]) => {
          this.log(chalk.blue(chalk.bold(`${key} `)) + ' - ' + chalk.blue(chalk.bold(`${value} `)))
        })

        if (urls.lambda) {
          this.log('AWS Lambda URLs')
          Object.entries(urls.lambda).forEach(([key, value]) => {
            this.log(chalk.blue(chalk.bold(`${key} `)) + ' - ' + chalk.blue(chalk.bold(`${value} `)))
          })
        }

        if (urls.cdn) {
          this.log('CDN URLs')
          Object.entries(urls.cdn).forEach(([key, value]) => {
            this.log(chalk.blue(chalk.bold(`${key} `)) + ' - ' + chalk.blue(chalk.bold(`${value} `)))
          })
        }
      }
      return urls
    } catch (error) {
      this.error(wrapError(error))
    }
  }
}

GetUrlCommand.description = 'Get action URLs'

GetUrlCommand.flags = {
  ...BaseCommand.flags,
  cdn: Flags.boolean({
    description: 'Display CDN based action URLs'
  }),
  json: Flags.boolean({
    description: 'Output json',
    char: 'j'
  }),
  hson: Flags.boolean({
    description: 'Output human readable json',
    char: 'h'
  }),
  yml: Flags.boolean({
    description: 'Output yml',
    char: 'y'
  })
}

GetUrlCommand.args =
{
  action: Args.string({
  })
}

module.exports = GetUrlCommand
