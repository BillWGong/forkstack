import { randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

// Tokens are kept per forkstack server, so signing in to a local one never replaces, or receives, the token of forkstack.dev.
type Credentials = Partial<Record<string, string>>

// `FORKSTACK_TOKEN` wins, so CI and machines without a browser can use a token from a signed-in machine.
export async function readCredential(origin: string): Promise<string | null> {
  // oxlint-disable-next-line typescript/prefer-nullish-coalescing -- CI sets a missing secret to an empty value
  return process.env.FORKSTACK_TOKEN || ((await readCredentials())[origin] ?? null)
}

// Writes are queued and replaced atomically, so two logins at once keep both origins, and a crash doesn't leave half a file.
let writing: Promise<void> = Promise.resolve()

// Only the user may read the file, since the token acts as them on forkstack.
export function saveCredential(origin: string, token: string): Promise<void> {
  const done = writing.then(() => writeCredential(origin, token))
  writing = done.catch(() => {})
  return done
}

async function writeCredential(origin: string, token: string): Promise<void> {
  const path = credentialsPath()
  const credentials = { ...(await readCredentials()), [origin]: token }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = join(dirname(path), `.credentials.json.${randomBytes(8).toString('hex')}`)
  await writeFile(temporary, `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600 })
  // `mode` only applies when the file is created, so a file from before is narrowed too.
  await chmod(temporary, 0o600)
  try {
    await rename(temporary, path)
  } catch (error) {
    // Windows can't rename over an existing file. Replace it in two steps there.
    if (
      process.platform === 'win32' &&
      ['EPERM', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? '')
    ) {
      await unlink(path)
      await rename(temporary, path)
      return
    }
    await unlink(temporary).catch(() => null)
    throw error
  }
}

async function readCredentials(): Promise<Credentials> {
  try {
    return JSON.parse(await readFile(credentialsPath(), 'utf8')) as Credentials
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {}
    }
    throw error
  }
}

function credentialsPath() {
  const config =
    process.platform === 'win32'
      ? (process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'))
      : // oxlint-disable-next-line typescript/prefer-nullish-coalescing -- the XDG spec treats an empty value as unset
        process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return join(config, 'forkstack', 'credentials.json')
}
