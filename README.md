# aio-cli-plugin-app

Create, Build and Deploy Adobe I/O Apps

[![oclif](https://img.shields.io/badge/cli-oclif-brightgreen.svg)](https://oclif.io)
[![Version](https://img.shields.io/npm/v/@adobe/aio-cli-plugin-app.svg)](https://npmjs.org/package/@adobe/aio-cli-plugin-app)
[![Downloads/week](https://img.shields.io/npm/dw/@adobe/aio-cli-plugin-app.svg)](https://npmjs.org/package/@adobe/aio-cli-plugin-app)
![Node.js CI](https://github.com/adobe/aio-cli-plugin-app/workflows/Node.js%20CI/badge.svg)
[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Codecov Coverage](https://img.shields.io/codecov/c/github/adobe/aio-cli-plugin-app/master.svg?style=flat-square)](https://codecov.io/gh/adobe/aio-cli-plugin-app/)

<!-- toc -->
* [aio-cli-plugin-app](#aio-cli-plugin-app)
* [Usage](#usage)
* [Environment variables](#environment-variables)
* [AWS Lambda compute (hackathon prototype)](#aws-lambda-compute-hackathon-prototype)
* [Commands](#commands)
<!-- tocstop -->

# Usage

```sh-session
$ aio plugins:install -g @adobe/aio-cli-plugin-app
$ # OR
$ aio discover -i
$ aio app --help
```

# Environment variables

`AIO_RELOAD_ENV_ON_PRE_HOOKS` makes the plugin reload the aio config (`.env` and `.aio`) after a pre hook, so changes the hook made to them are picked up. It is off by default.

- Unset, empty, `0` or `false` turns it off.
- A comma-separated list of hook names reloads only after those hooks, for example `AIO_RELOAD_ENV_ON_PRE_HOOKS=pre-app-build,pre-app-deploy`. Names are case-insensitive. The hooks that reload are `pre-app-build`, `pre-app-run`, `pre-app-deploy` and `pre-app-undeploy`.
- Any other value, such as `1` or `true`, reloads after all of them.

`AIO_RELOAD_CONFIG_ON_PRE_HOOKS` makes the plugin reload `app.config.yaml` and its included files after a pre hook. It is off by default and takes the same values as above. The hooks that reload are:

- `pre-app-build`, in `aio app build` and `aio app deploy`. The list of extensions is recomputed, so extensions added or removed by the hook are built (and deployed) or skipped in the same run.
- `pre-app-deploy`, in `aio app deploy`. The config of the extension being deployed is refreshed. The list of extensions is not recomputed.
- `pre-app-run`, in `aio app run`. The config of the extension being run is refreshed.

An extension removed by the hook is skipped with a warning. With `-e`, a reload that leaves no matching extension also warns. An invalid config after the reload fails the command. Other hook names have no effect. `aio app undeploy` does not reload the app config.

`AIO_FAIL_ON_HOOK_ERROR` makes a failing project hook fail the command. By default the error of a `pre-app-build`, `post-app-build`, `pre-app-run` or `post-app-run` hook is logged and the command continues. It is off by default. The error message names the hook and includes the original message.

- Unset, empty, `0` or `false` turns it off.
- A comma-separated list of hook names fails only on those hooks, for example `AIO_FAIL_ON_HOOK_ERROR=pre-app-build,post-app-run`. Names are case-insensitive. Errors from the other hooks are only logged.
- Any other value, such as `1` or `true`, fails on all four hooks.

Errors from the deploy and undeploy hooks and from the `build-actions`, `build-static`, `deploy-actions` and `deploy-static` hooks already fail the command.

# AWS Lambda compute (hackathon prototype)

> Prototype, not part of a released version. Requires a deploy service with the `lambda-deploy` plugin
> (`LAMBDA_DEPLOY_ENABLED=true`).

Actions can run on AWS Lambda instead of I/O Runtime, while `aio app build|deploy|undeploy|get-url`, authentication,
the web UI and the rest of the App Builder workflow stay the same. The deploy service creates one Lambda function per
action with an AWS-generated Function URL and stores the `<namespace, workspace, action> -> URL` mapping in DynamoDB.

## How to try it out

**1. Run a deploy service with the Lambda API** (the deploy-service branch with the `lambda-deploy` plugin):

```sh-session
$ cd deploy-service && npm install
$ # .env: AWS credentials (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_SESSION_TOKEN), AWS_REGION=us-east-1,
$ #   LAMBDA_DEPLOY_ENABLED=true, LAMBDA_EXECUTION_ROLE_ARN=<IAM role Lambda can assume, with CloudWatch Logs access>,
$ #   ENVIRONMENT_NAME=prod (prod `aio login`), DISABLED_PLUGINS=runtime-proxy,lambda-runtime,audit-log-api,cdn-api,scans-api
$ npm run lambda:setup-table                      # one-off: creates the DynamoDB mapping table and its replicas
$ node --env-file=.env .                          # starts the service on http://localhost:3000
```

**2. Link this plugin to your installed aio CLI.** The `aio` CLI bundles a released `@adobe/aio-cli-plugin-app`; a
linked plugin with the same name takes precedence over it.

```sh-session
$ git clone -b hackathon/lambda-compute https://github.com/santosh-chamoli/aio-cli-plugin-app.git
$ cd aio-cli-plugin-app
$ npm install                                     # the link runs the code from this folder, with its node_modules
$ aio plugins link .
$ aio plugins                                     # should list: @adobe/aio-cli-plugin-app <version> (link) <path>
```

Code changes in this folder take effect immediately (no re-link); run `npm install` again after `package.json`
changes. Use a Node.js version supported by the CLI and this plugin (`engines` in `package.json`); with nvm, link and run
`aio` with the same Node.js version. Linking does not modify the aio-cli installation itself.

**3. Opt the app into AWS Lambda.** In your app (after `aio login` and `aio app use`), add a `compute` block to
`runtimeManifest` in `app.config.yaml` (or an `ext.config.yaml`):

```yaml
application:
  runtimeManifest:
    compute:
      provider: aws-lambda       # route the actions of this manifest to AWS Lambda
      region: us-east-1          # optional; must be allowed by the deploy service
    packages:
      ...                        # unchanged; actions must use a Node.js runtime, e.g. runtime: nodejs:22
```

**4. Deploy against the local deploy service.** Only the Lambda calls go to it; Runtime calls, log forwarding and
audit events keep using the regular deploy service.

```sh-session
$ cd <your app>
$ export AIO_LAMBDA_DEPLOY_SERVICE_URL=http://localhost:3000
$ export NO_PROXY=localhost,127.0.0.1             # if an HTTP(S) proxy is configured in your shell
$ aio app deploy                                  # prints "AWS Lambda actions (<region>):" with the Function URLs
$ aio app get-url                                 # Lambda URLs listed under "AWS Lambda URLs"
```

`web-src/src/config.json` now contains the Function URLs, so the deployed UI calls the Lambda functions.

**5. Clean up.**

```sh-session
$ aio app undeploy                                # deletes the Lambda functions and their mappings
$ aio plugins unlink @adobe/aio-cli-plugin-app    # back to the bundled plugin
```

## Configuration reference

All options of the `compute` block, with per-action overrides:

```yaml
application:
  runtimeManifest:
    compute:
      provider: aws-lambda            # 'aws-lambda' | 'runtime' (default: runtime)
      region: eu-west-1               # optional; must be allowed by the deploy service
      migrateFromRuntime: true        # optional; delete the Lambda-routed actions from I/O Runtime after deploy
      defaults:                       # optional; used when an action does not set them
        memorySize: 512               # MB  -> Lambda MemorySize (128-10240)
        timeout: 30000                # ms  -> Lambda Timeout (max 900 s)
        reservedConcurrency: 5        #     -> Lambda reserved concurrency
    packages:
      my-pkg:
        actions:
          generic:
            function: actions/generic/index.js
            runtime: nodejs:22        # Node.js only (nodejs:20/22/24)
            web: 'yes'
            limits: { memorySize: 1024, timeout: 120000 }
            compute: { reservedConcurrency: 10 }
          legacy:
            function: actions/legacy/index.js
            web: 'yes'
            compute: { provider: runtime }   # workload routing: this action stays on I/O Runtime
```

Sequences, triggers, rules and APIs stay on I/O Runtime and cannot reference Lambda-routed actions; docker actions
cannot be routed to Lambda. `require-adobe-auth` is enforced by the function (IMS token validation).

## What changes in the commands

| Command | With Lambda-routed actions |
|---|---|
| `aio app build` | Builds actions as usual. `web-src/src/config.json` uses the Lambda URLs of the last deploy (`dist/<ext>/lambda-action-urls.json`) or `https://unresolved.invalid/...` placeholders, because Function URLs only exist after deploy. |
| `aio app deploy` | Build actions -> create/update the Lambda functions (no deletions) -> write `config.json` with the Function URLs -> build and deploy the web assets -> deploy the I/O Runtime-routed actions -> publish extension points -> only then delete what is no longer needed (migrated I/O Runtime actions, Lambda functions no longer routed to Lambda, functions left behind by a region change). |
| `aio app deploy -a <action>` | Deploys only the listed actions; never deletes anything. |
| `aio app deploy --no-actions` | Reads the current Lambda URLs from the deploy service for `config.json` and publishing. |
| `aio app undeploy` | Deletes the extension's Lambda functions and mappings, and undeploys the remaining I/O Runtime entities. |
| `aio app get-url` | Lists the Lambda URLs under "AWS Lambda URLs". |

If routing is later turned off (no Lambda-routed actions, but a `compute` block or a URL cache remains), deploy and
undeploy still remove the previously created Lambda functions.

## Lambda environment variables

| Variable | Purpose |
|---|---|
| `AIO_DEPLOY_SERVICE_URL` | Existing: deploy service base URL (Runtime proxy and Lambda API). |
| `AIO_LAMBDA_DEPLOY_SERVICE_URL` | Override only the Lambda API base URL, e.g. `http://localhost:3000` for a locally running deploy service. |

Implementation: `src/lib/lambda-compute.js` (routing, deploy-service client, URL handling) and the Lambda paths in
`src/commands/app/{build,deploy,undeploy,get-url}.js`. Tests: `test/commands/lib/lambda-compute.test.js`,
`test/commands/app/deploy-lambda.test.js`.

# Commands

<!-- commands -->
* [`aio app`](#aio-app)
* [`aio app add`](#aio-app-add)
* [`aio app add action`](#aio-app-add-action)
* [`aio app add ci`](#aio-app-add-ci)
* [`aio app add event`](#aio-app-add-event)
* [`aio app add extension`](#aio-app-add-extension)
* [`aio app add service`](#aio-app-add-service)
* [`aio app add web-assets`](#aio-app-add-web-assets)
* [`aio app build`](#aio-app-build)
* [`aio app clean`](#aio-app-clean)
* [`aio app console`](#aio-app-console)
* [`aio app console open`](#aio-app-console-open)
* [`aio app console where`](#aio-app-console-where)
* [`aio app create [PATH]`](#aio-app-create-path)
* [`aio app delete`](#aio-app-delete)
* [`aio app delete action [ACTION-NAME]`](#aio-app-delete-action-action-name)
* [`aio app delete ci`](#aio-app-delete-ci)
* [`aio app delete extension`](#aio-app-delete-extension)
* [`aio app delete service`](#aio-app-delete-service)
* [`aio app delete web-assets`](#aio-app-delete-web-assets)
* [`aio app deploy`](#aio-app-deploy)
* [`aio app get-url [ACTION]`](#aio-app-get-url-action)
* [`aio app info`](#aio-app-info)
* [`aio app init [PATH]`](#aio-app-init-path)
* [`aio app install PATH`](#aio-app-install-path)
* [`aio app list`](#aio-app-list)
* [`aio app list extension`](#aio-app-list-extension)
* [`aio app logs`](#aio-app-logs)
* [`aio app pack [PATH]`](#aio-app-pack-path)
* [`aio app run`](#aio-app-run)
* [`aio app scan [PATH]`](#aio-app-scan-path)
* [`aio app test`](#aio-app-test)
* [`aio app undeploy`](#aio-app-undeploy)
* [`aio app use [CONFIG_FILE_PATH]`](#aio-app-use-config_file_path)

## `aio app`

Create, run, test, and deploy Adobe I/O Apps

```
USAGE
  $ aio app [-v] [--version] [--config-validation]

FLAGS
  -v, --verbose                 Verbose output
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  Create, run, test, and deploy Adobe I/O Apps
```

_See code: [src/commands/app/index.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/index.js)_

## `aio app add`

Add a new component to an existing Adobe I/O App

```
USAGE
  $ aio app add [-v] [--version] [--config-validation]

FLAGS
  -v, --verbose                 Verbose output
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  Add a new component to an existing Adobe I/O App
```

_See code: [src/commands/app/add/index.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/add/index.js)_

## `aio app add action`

Add new actions

```
USAGE
  $ aio app add action [-y] [-e <value>] [--install] [-v] [--version] [--config-validation]

FLAGS
  -e, --extension=<value>       Add actions to a specific extension
  -v, --verbose                 Verbose output
  -y, --yes                     Skip questions, and use all default values
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --[no-]install            [default: true] Run npm installation after files are created
      --version                 Show version

DESCRIPTION
  Add new actions


ALIASES
  $ aio app add actions
```

_See code: [src/commands/app/add/action.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/add/action.js)_

## `aio app add ci`

Add CI files

```
USAGE
  $ aio app add ci [-v] [--version] [--config-validation]

FLAGS
  -v, --verbose                 Verbose output
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  Add CI files
```

_See code: [src/commands/app/add/ci.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/add/ci.js)_

## `aio app add event`

Add a new Adobe I/O Events action

```
USAGE
  $ aio app add event [-y] [-e <value>] [--install] [-v] [--version] [--config-validation]

FLAGS
  -e, --extension=<value>       Add events to a specific extension
  -v, --verbose                 Verbose output
  -y, --yes                     Skip questions, and use all default values
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --[no-]install            [default: true] Run npm installation after files are created
      --version                 Show version

DESCRIPTION
  Add a new Adobe I/O Events action


ALIASES
  $ aio app add events
```

_See code: [src/commands/app/add/event.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/add/event.js)_

## `aio app add extension`

Add new extensions to the project

```
USAGE
  $ aio app add extension [-y] [-e <value>...] [--install] [-v] [--version] [--config-validation]

FLAGS
  -e, --extension=<value>...    Specify extensions to add, skips selection prompt
  -v, --verbose                 Verbose output
  -y, --yes                     Skip questions, and use all default values
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --[no-]install            [default: true] Run npm installation after files are created
      --version                 Show version

DESCRIPTION
  Add new extensions to the project


ALIASES
  $ aio app add ext
  $ aio app add extensions
```

_See code: [src/commands/app/add/extension.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/add/extension.js)_

## `aio app add service`

Subscribe to Services in the current Workspace

```
USAGE
  $ aio app add service [-v] [--version] [--config-validation] [--use-jwt]

FLAGS
  -v, --verbose                 Verbose output
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --use-jwt                 if the config has both jwt and OAuth Server to Server Credentials (while migrating),
                                prefer the JWT credentials
      --version                 Show version

DESCRIPTION
  Subscribe to Services in the current Workspace


ALIASES
  $ aio app add services
```

_See code: [src/commands/app/add/service.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/add/service.js)_

## `aio app add web-assets`

Add web assets support

```
USAGE
  $ aio app add web-assets [-y] [-e <value>] [--install] [-v] [--version] [--config-validation]

FLAGS
  -e, --extension=<value>       Add web-assets to a specific extension
  -v, --verbose                 Verbose output
  -y, --yes                     Skip questions, and use all default values
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --[no-]install            [default: true] Run npm installation after files are created
      --version                 Show version

DESCRIPTION
  Add web assets support
```

_See code: [src/commands/app/add/web-assets.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/add/web-assets.js)_

## `aio app build`

Build an Adobe I/O App

```
USAGE
  $ aio app build [-v] [--version] [--config-validation] [--actions | -a <value>...] [--web-assets]
    [--force-build] [--content-hash] [--web-optimize] [-e <value>... | ]

FLAGS
  -a, --action=<value>...       Build only a specific action, the flags can be specified multiple times, this will set
                                --no-publish
  -e, --extension=<value>...    Build only a specific extension point, the flags can be specified multiple times
  -v, --verbose                 Verbose output
      --[no-]actions            [default: true] Build actions if any
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --[no-]content-hash       [default: true] Enable content hashing in browser code
      --[no-]force-build        [default: true] Force a build even if one already exists
      --version                 Show version
      --[no-]web-assets         [default: true] Build web-assets if any
      --[no-]web-optimize       [default: true if NODE_ENV=production, false otherwise] Enable optimization
                                (minification) of js/css/html

DESCRIPTION
  Build an Adobe I/O App

  Build the actions and web assets for an Adobe I/O App. Build is optimized to only build what is necessary.
  Use the --force-build flag to force a build even if one already exists.

  Set AIO_RELOAD_CONFIG_ON_PRE_HOOKS=pre-app-build (or true) to reload app.config.yaml (and its included files) after
  the
  pre-app-build hook, so extensions added or removed by the hook are built, or skipped, in the same run.
```

_See code: [src/commands/app/build.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/build.js)_

## `aio app clean`

Remove all build artifacts from the local machine

```
USAGE
  $ aio app clean [-v] [--version] [--config-validation]

FLAGS
  -v, --verbose                 Verbose output
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  Remove all build artifacts from the local machine
  This command completely cleans all build artifacts from the dist directory including:
  - Action build files
  - Web assets (both production and development)
  - Build tracking files
  - Deployment tracking files

  Note that this will require a full rebuild on your next build command.
```

_See code: [src/commands/app/clean.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/clean.js)_

## `aio app console`

Display Adobe Developer Console org/project/workspace configuration for this app

```
USAGE
  $ aio app console [-v] [--version] [--config-validation]

FLAGS
  -v, --verbose                 Verbose output
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  Display Adobe Developer Console org/project/workspace configuration for this app
```

_See code: [src/commands/app/console/index.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/console/index.js)_

## `aio app console open`

Open the Adobe Developer Console workspace this app is set to use (as set by `aio app use`) in the default web browser

```
USAGE
  $ aio app console open [-v] [--version] [--config-validation]

FLAGS
  -v, --verbose                 Verbose output
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  Open the Adobe Developer Console workspace this app is set to use (as set by `aio app use`) in the default web browser

ALIASES
  $ aio app open
```

_See code: [src/commands/app/console/open.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/console/open.js)_

## `aio app console where`

Display the Adobe Developer Console org/project/workspace configuration this app is set to use (as set by `aio app use`)

```
USAGE
  $ aio app console where [-v] [--version] [--config-validation] [-j | -y]

FLAGS
  -j, --json                    Output json
  -v, --verbose                 Verbose output
  -y, --yml                     Output yml
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  Display the Adobe Developer Console org/project/workspace configuration this app is set to use (as set by `aio app
  use`)

ALIASES
  $ aio app where
```

_See code: [src/commands/app/console/where.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/console/where.js)_

## `aio app create [PATH]`

Create a new Adobe I/O App with default parameters

```
USAGE
  $ aio app create [PATH] [-v] [--version] [--config-validation] [-i <value>]

ARGUMENTS
  [PATH]  [default: .] Path to the app directory

FLAGS
  -i, --import=<value>          Import an Adobe I/O Developer Console configuration file
  -v, --verbose                 Verbose output
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  Create a new Adobe I/O App with default parameters
```

_See code: [src/commands/app/create.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/create.js)_

## `aio app delete`

Delete a component from an existing Adobe I/O App

```
USAGE
  $ aio app delete [-v] [--version] [--config-validation]

FLAGS
  -v, --verbose                 Verbose output
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  Delete a component from an existing Adobe I/O App
```

_See code: [src/commands/app/delete/index.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/delete/index.js)_

## `aio app delete action [ACTION-NAME]`

Delete existing actions

```
USAGE
  $ aio app delete action [ACTION-NAME] [-y] [-v] [--version] [--config-validation]

ARGUMENTS
  [ACTION-NAME]  Action `pkg/name` to delete, you can specify multiple actions via a comma separated list

FLAGS
  -v, --verbose                 Verbose output
  -y, --yes                     Skip questions, and use all default values
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  Delete existing actions


ALIASES
  $ aio app delete actions
```

_See code: [src/commands/app/delete/action.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/delete/action.js)_

## `aio app delete ci`

Delete existing CI files

```
USAGE
  $ aio app delete ci [-y] [-v] [--version] [--config-validation]

FLAGS
  -v, --verbose                 Verbose output
  -y, --yes                     Skip questions, and use all default values
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  Delete existing CI files
```

_See code: [src/commands/app/delete/ci.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/delete/ci.js)_

## `aio app delete extension`

Delete existing extensions

```
USAGE
  $ aio app delete extension [-y] [--install] [-e <value>...] [-v] [--version] [--config-validation]

FLAGS
  -e, --extension=<value>...    Specify extensions to delete, skips selection prompt
  -v, --verbose                 Verbose output
  -y, --yes                     Skip questions, and use all default values
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --[no-]install            [default: true] Run npm installation after files are created
      --version                 Show version

DESCRIPTION
  Delete existing extensions


ALIASES
  $ aio app delete ext
  $ aio app delete extensions
```

_See code: [src/commands/app/delete/extension.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/delete/extension.js)_

## `aio app delete service`

Delete Services in the current Workspace

```
USAGE
  $ aio app delete service [-v] [--version] [--config-validation] [--use-jwt]

FLAGS
  -v, --verbose                 Verbose output
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --use-jwt                 if the config has both jwt and OAuth Server to Server Credentials (while migrating),
                                prefer the JWT credentials
      --version                 Show version

DESCRIPTION
  Delete Services in the current Workspace


ALIASES
  $ aio app delete services
```

_See code: [src/commands/app/delete/service.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/delete/service.js)_

## `aio app delete web-assets`

Delete existing web assets

```
USAGE
  $ aio app delete web-assets [-y] [-v] [--version] [--config-validation]

FLAGS
  -v, --verbose                 Verbose output
  -y, --yes                     Skip questions, and use all default values
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  Delete existing web assets
```

_See code: [src/commands/app/delete/web-assets.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/delete/web-assets.js)_

## `aio app deploy`

Deploy an Adobe I/O App

```
USAGE
  $ aio app deploy [-v] [--version] [--config-validation] [--actions | -a <value>...] [--web-assets] [--build]
    [--force-build | ] [--content-hash] [--open] [-e <value>... | ] [--force-deploy | --publish | --force-publish]
    [--force-events |  | ] [--web-optimize] [--log-forwarding-update]

FLAGS
  -a, --action=<value>...           Deploy only a specific action, the flags can be specified multiple times, this will
                                    set --no-publish
  -e, --extension=<value>...        Deploy only a specific extension, the flags can be specified multiple times
  -v, --verbose                     Verbose output
      --[no-]actions                [default: true] Deploy actions if any
      --[no-]build                  [default: true] Run the build phase before deployment
      --[no-]config-validation      [default: true] Validate the app configuration file(s) before continuing.
      --[no-]content-hash           [default: true] Enable content hashing in browser code
      --[no-]force-build            [default: true] Force a build even if one already exists
      --force-deploy                [default: false] Force deploy changes, regardless of production Workspace being
                                    published in Exchange.
      --[no-]force-events           [default: false] Force event registrations and delete any registrations not part of
                                    the config file
      --force-publish               [default: false] Force publish extension(s) to Exchange, delete previously published
                                    extension points
      --[no-]log-forwarding-update  [default: true] Update log forwarding configuration on server
      --open                        Open the default web browser after a successful deploy, only valid if your app has a
                                    front-end
      --[no-]publish                [default: true] Publish extension(s) to Exchange
      --version                     Show version
      --[no-]web-assets             [default: true] Deploy web-assets if any
      --[no-]web-optimize           [default: true if NODE_ENV=production, false otherwise] Enable optimization
                                    (minification) of web js/css/html

DESCRIPTION
  Deploy an Adobe I/O App

  Deploys the actions and web assets for an Adobe I/O App.
  This will also build any changed actions or web assets before deploying.
  Use the --force-build flag to force a build even if one already exists.
  Deploy is optimized to only deploy what is necessary. Be aware that deploying actions will overwrite any previous
  deployments.
  Use the --force-deploy flag to force deploy changes, regardless of production Workspace being published in Exchange.

  Set AIO_RELOAD_CONFIG_ON_PRE_HOOKS to reload app.config.yaml (and its included files) after a pre hook. The
  pre-app-build hook
  reloads the list of extensions, so added or removed extensions are built and deployed, or skipped, in the same run.
  The pre-app-deploy hook refreshes the config of the extension being deployed. Use true for both, or a list of hook
  names.
```

_See code: [src/commands/app/deploy.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/deploy.js)_

## `aio app get-url [ACTION]`

Get action URLs

```
USAGE
  $ aio app get-url [ACTION] [-v] [--version] [--config-validation] [--cdn] [-j] [-h] [-y]

FLAGS
  -h, --hson                    Output human readable json
  -j, --json                    Output json
  -v, --verbose                 Verbose output
  -y, --yml                     Output yml
      --cdn                     Display CDN based action URLs
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  Get action URLs
```

_See code: [src/commands/app/get-url.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/get-url.js)_

## `aio app info`

Display settings/configuration in use by an Adobe I/O App

```
USAGE
  $ aio app info [-v] [--version] [--config-validation] [-j | -h | -y] [--mask]

FLAGS
  -h, --hson                    Output human readable json
  -j, --json                    Output json
  -v, --verbose                 Verbose output
  -y, --yml                     Output yml
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --[no-]mask               Hide known private info
      --version                 Show version

DESCRIPTION
  Display settings/configuration in use by an Adobe I/O App
```

_See code: [src/commands/app/info.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/info.js)_

## `aio app init [PATH]`

Create a new Adobe I/O App

```
USAGE
  $ aio app init [PATH] [--install] [-v] [--version] [--config-validation] [-y] [--login] [-e <value>... | -t
    <value>... | --repo <value>] [--standalone-app |  | ] [--template-options <value>] [-o <value> | -i <value> | ] [-p
    <value> |  | ] [-w <value> |  | ] [--confirm-new-workspace] [--use-jwt] [--github-pat <value> ] [--linter
    none|basic|adobe-recommended]

ARGUMENTS
  [PATH]  [default: .] Path to the app directory

FLAGS
  -e, --extension=<value>...        Extension point(s) to implement
  -i, --import=<value>              Import an Adobe I/O Developer Console configuration file
  -o, --org=<value>                 Specify the Adobe Developer Console Org to init from (orgId, or orgCode)
  -p, --project=<value>             Specify the Adobe Developer Console Project to init from (projectId, or projectName)
  -t, --template=<value>...         Specify a link to a template that will be installed
  -v, --verbose                     Verbose output
  -w, --workspace=<value>           [default: Stage] Specify the Adobe Developer Console Workspace to init from,
                                    defaults to Stage
  -y, --yes                         Skip questions, and use all default values
      --[no-]config-validation      [default: true] Validate the app configuration file(s) before continuing.
      --[no-]confirm-new-workspace  Prompt to confirm before creating a new workspace
      --github-pat=<value>          github personal access token to use for downloading private quickstart repos
      --[no-]install                [default: true] Run npm installation after files are created
      --linter=<option>             [default: basic] Specify the linter to use for the project
                                    <options: none|basic|adobe-recommended>
      --[no-]login                  Login using your Adobe ID for interacting with Adobe I/O Developer Console
      --repo=<value>                Init from gh quick-start repo. Expected to be of the form <owner>/<repo>/<path>
      --standalone-app              Create a stand-alone application
      --template-options=<value>    Optional template options, as a base64-encoded json string
      --use-jwt                     if the config has both jwt and OAuth Server to Server Credentials (while migrating),
                                    prefer the JWT credentials
      --version                     Show version

DESCRIPTION
  Create a new Adobe I/O App
```

_See code: [src/commands/app/init.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/init.js)_

## `aio app install PATH`

This command will support installing apps packaged by 'aio app pack'.

```
USAGE
  $ aio app install PATH [-v] [--version] [--config-validation] [--allow-scripts] [-o <value>] [--tests]

ARGUMENTS
  PATH  Path to the app package to install

FLAGS
  -o, --output=<value>          [default: .] The packaged app output folder path
  -v, --verbose                 Verbose output
      --[no-]allow-scripts      Allow post and preinstall scripts during npm install/npm ci
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --[no-]tests              Run packaged app unit tests (e.g. aio app:test)
      --version                 Show version

DESCRIPTION
  This command will support installing apps packaged by 'aio app pack'.
```

_See code: [src/commands/app/install.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/install.js)_

## `aio app list`

List components for Adobe I/O App

```
USAGE
  $ aio app list [-v] [--version] [--config-validation]

FLAGS
  -v, --verbose                 Verbose output
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  List components for Adobe I/O App
```

_See code: [src/commands/app/list/index.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/list/index.js)_

## `aio app list extension`

List implemented extensions

```
USAGE
  $ aio app list extension [-v] [--version] [--config-validation] [-j] [-y]

FLAGS
  -j, --json                    Output json
  -v, --verbose                 Verbose output
  -y, --yml                     Output yml
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  List implemented extensions


ALIASES
  $ aio app list ext
  $ aio app list extensions
```

_See code: [src/commands/app/list/extension.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/list/extension.js)_

## `aio app logs`

Fetch logs for an Adobe I/O App

```
USAGE
  $ aio app logs [-v] [--version] [--config-validation] [-l <value>] [-a <value>...] [-r] [-t | -w | -o]

FLAGS
  -a, --action=<value>...       Fetch logs for a specific action
  -l, --limit=<value>           [default: 1] Limit number of activations to fetch logs from ( 1-50 )
  -o, --poll                    Fetch logs continuously
  -r, --strip                   strip timestamp information and output first line only
  -t, --tail                    Fetch logs continuously
  -v, --verbose                 Verbose output
  -w, --watch                   Fetch logs continuously
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --version                 Show version

DESCRIPTION
  Fetch logs for an Adobe I/O App
```

_See code: [src/commands/app/logs.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/logs.js)_

## `aio app pack [PATH]`

This command will support packaging apps for redistribution.

```
USAGE
  $ aio app pack [PATH] [-v] [--version] [--config-validation] [--scan] [--lock-file] [-o <value>]

ARGUMENTS
  [PATH]  [default: .] Path to the app directory to package

FLAGS
  -o, --output=<value>          [default: dist/app.zip] The packaged app output file path
  -v, --verbose                 Verbose output
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --[no-]lock-file          Include the package-lock.json file in the packaged app. When disabled, compatibility
                                validation is skipped since the provisioner will use npm install instead of npm ci.
      --[no-]scan               Scan for malware before packaging the app
      --version                 Show version

DESCRIPTION
  This command will support packaging apps for redistribution.
```

_See code: [src/commands/app/pack.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/pack.js)_

## `aio app run`

Run an Adobe I/O App

```
USAGE
  $ aio app run [-v] [--version] [--config-validation] [--serve] [--actions] [--open] [-e <value>]

FLAGS
  -e, --extension=<value>       Run only a specific extension, this flag can only be specified once
  -v, --verbose                 Verbose output
      --[no-]actions            [default: true] Run actions, defaults to true, to skip actions use --no-actions
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --open                    Open the default web browser after a successful run, only valid if your app has a
                                front-end
      --[no-]serve              [default: true] Start frontend server (experimental)
      --version                 Show version

DESCRIPTION
  Run an Adobe I/O App

  Set AIO_RELOAD_CONFIG_ON_PRE_HOOKS=pre-app-run (or true) to reload app.config.yaml (and its included files) after the
  pre-app-run hook and run the refreshed config of the extension.
```

_See code: [src/commands/app/run.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/run.js)_

## `aio app scan [PATH]`

Scan an app package for malware and download its PDF report when available

```
USAGE
  $ aio app scan [PATH] [-v] [--version] [--config-validation] [-o <value>] [--timeout <value>]

ARGUMENTS
  [PATH]  [default: .] Path to the app directory to scan

FLAGS
  -o, --output=<value>          Output path for the PDF report (default: system temp directory). Existing file is
                                overwritten.
  -v, --verbose                 Verbose output
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --timeout=<value>         [default: 600] Timeout in seconds for submission, polling and report download
      --version                 Show version

DESCRIPTION
  Scan an app package for malware and download its PDF report when available
```

_See code: [src/commands/app/scan.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/scan.js)_

## `aio app test`

Run tests for an Adobe I/O App

```
USAGE
  $ aio app test [-v] [--version] [--config-validation] [-e <value>... | -a <value>...] [--all] [--e2e]
    [--unit]

FLAGS
  -a, --action=<value>...       the action(s) to test
  -e, --extension=<value>...    the extension(s) to test
  -v, --verbose                 Verbose output
      --all                     run both unit and e2e tests
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --e2e                     run e2e tests
      --unit                    run unit tests
      --version                 Show version

DESCRIPTION
  Run tests for an Adobe I/O App
  If no flags are specified, by default only unit-tests are run.

  For the --action flag, it tries a substring search on the 'package-name/action-name' pair for an action.
  For the --extension flag, it tries a substring search on the 'extension-name' only.
  If the extension has a hook called 'test' in its 'ext.config.yaml', the script specified will be run instead.
```

_See code: [src/commands/app/test.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/test.js)_

## `aio app undeploy`

Undeploys an Adobe I/O App

```
USAGE
  $ aio app undeploy [-v] [--version] [--config-validation] [--actions] [--events] [--web-assets] [-e <value>...]
    [--force-unpublish | --unpublish]

FLAGS
  -e, --extension=<value>...    Undeploy only a specific extension, the flags can be specified multiple times
  -v, --verbose                 Verbose output
      --[no-]actions            [default: true] Undeploy actions if any
      --[no-]config-validation  [default: true] Validate the app configuration file(s) before continuing.
      --[no-]events             [default: true] Undeploy (unregister) events if any
      --force-unpublish         Force unpublish extension(s) from Exchange, will delete all extension points
      --[no-]unpublish          [default: true] Unpublish selected extension(s) from Exchange
      --version                 Show version
      --[no-]web-assets         [default: true] Undeploy web-assets if any

DESCRIPTION
  Undeploys an Adobe I/O App
```

_See code: [src/commands/app/undeploy.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/undeploy.js)_

## `aio app use [CONFIG_FILE_PATH]`

Import an Adobe Developer Console configuration file.

```
USAGE
  $ aio app use [CONFIG_FILE_PATH] [-v] [--version] [--config-validation] [--overwrite | -m] [-g | -w
    <value>] [--confirm-new-workspace] [--no-service-sync | --confirm-service-sync] [--no-input] [--use-jwt]

ARGUMENTS
  [CONFIG_FILE_PATH]  path to an Adobe I/O Developer Console configuration file

FLAGS
  -g, --global                      Use the global Adobe Developer Console Org / Project / Workspace configuration,
                                    which can be set via `aio console` commands
  -m, --merge                       Merge any .aio and .env files during import of the Adobe Developer Console
                                    configuration file
  -v, --verbose                     Verbose output
  -w, --workspace=<value>           Specify the Adobe Developer Console Workspace name or Workspace id to import the
                                    configuration from
      --[no-]config-validation      [default: true] Validate the app configuration file(s) before continuing.
      --[no-]confirm-new-workspace  Prompt to confirm before creating a new workspace
      --confirm-service-sync        Skip the Service sync prompt and overwrite Service subscriptions in the new
                                    Workspace with current subscriptions
      --no-input                    Skip user prompts by setting --no-service-sync and --merge. Requires one of
                                    config_file_path or --global or --workspace
      --no-service-sync             Skip the Service sync prompt and do not attach current Service subscriptions to the
                                    new Workspace
      --overwrite                   Overwrite any .aio and .env files during import of the Adobe Developer Console
                                    configuration file
      --use-jwt                     if the config has both jwt and OAuth Server to Server Credentials (while migrating),
                                    prefer the JWT credentials
      --version                     Show version

DESCRIPTION
  Import an Adobe Developer Console configuration file.

  If the optional configuration file is not set, this command will retrieve the console org, project, and workspace
  settings from the global config.

  To set these global config values, see the help text for 'aio console --help'.

  To download the configuration file for your project, select the 'Download' button in the toolbar of your project's
  page in https://developer.adobe.com/console/
```

_See code: [src/commands/app/use.js](https://github.com/adobe/aio-cli-plugin-app/blob/15.0.0/src/commands/app/use.js)_
<!-- commandsstop -->
