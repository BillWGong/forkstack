import { defineHandler } from 'void'

import { startLogin } from '../../../src/cli-login.ts'

// `forkstack login` builds the URL of `/cli/authorize/[id]` itself, so a server can't pick what the CLI opens.
export const POST = defineHandler(async c => c.json(await startLogin(), 201))
