import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import { readCredential, saveCredential } from '../src/credential.ts'

let dir: string

// Both, so the test reads the same file on Windows and elsewhere.
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'forkstack-config-'))
  vi.stubEnv('XDG_CONFIG_HOME', dir)
  vi.stubEnv('APPDATA', dir)
  vi.stubEnv('FORKSTACK_TOKEN', '')
})

function credentialsFile() {
  return join(dir, 'forkstack', 'credentials.json')
}

afterEach(() => {
  vi.unstubAllEnvs()
})

it('has no token before login', async () => {
  await expect(readCredential('https://forkstack.dev')).resolves.toBeNull()
})

it('keeps a token for each server', async () => {
  await saveCredential('https://forkstack.dev', 'production')
  await saveCredential('http://localhost:5173', 'local')

  await expect(readCredential('https://forkstack.dev')).resolves.toBe('production')
  await expect(readCredential('http://localhost:5173')).resolves.toBe('local')
  await expect(readCredential('https://elsewhere.example')).resolves.toBeNull()

  const saved = await readFile(credentialsFile(), 'utf8')
  expect(JSON.parse(saved)).toEqual({
    'https://forkstack.dev': 'production',
    'http://localhost:5173': 'local'
  })
})

// Windows has no Unix permission bits.
it.skipIf(process.platform === 'win32')(
  'saves the token where only the user can read it',
  async () => {
    await saveCredential('https://forkstack.dev', 'production')

    expect((await stat(credentialsFile())).mode & 0o777).toBe(0o600)
  }
)

it('keeps both tokens when two logins finish at once', async () => {
  await Promise.all([
    saveCredential('https://forkstack.dev', 'production'),
    saveCredential('http://localhost:5173', 'local')
  ])

  await expect(readCredential('https://forkstack.dev')).resolves.toBe('production')
  await expect(readCredential('http://localhost:5173')).resolves.toBe('local')
})

it('prefers FORKSTACK_TOKEN over a saved token', async () => {
  await saveCredential('https://forkstack.dev', 'saved')
  vi.stubEnv('FORKSTACK_TOKEN', 'from-ci')

  await expect(readCredential('https://forkstack.dev')).resolves.toBe('from-ci')
})
