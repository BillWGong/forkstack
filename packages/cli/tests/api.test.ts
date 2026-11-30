import { once } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vite-plus/test'

import type * as Api from '../src/api.ts'
import { saveCredential } from '../src/credential.ts'

// A forkstack server whose login is approved on the second poll.
let polls = 0
const authorizations: (string | undefined)[] = []
const server = createServer((req, res) => void answer(req, res))

let api: typeof Api

async function answer(req: IncomingMessage, res: ServerResponse) {
  let body = ''
  for await (const chunk of req) {
    body += chunk
  }

  if (req.method === 'POST' && req.url === '/api/logins') {
    send(res, 201, {
      id: 'a'.repeat(64),
      secret: 'secret',
      code: 'ABCD-EFGH',
      url: 'file:///etc/passwd'
    })
  } else if (req.method === 'POST' && req.url === `/api/logins/${'a'.repeat(64)}/token`) {
    if ((JSON.parse(body) as { secret: string }).secret === 'secret') {
      polls += 1
      send(res, polls < 2 ? 202 : 200, polls < 2 ? undefined : { token: 'issued' })
    } else {
      send(res, 404, 'This sign-in expired, or it was used already.')
    }
  } else if (req.url === '/api/stacks') {
    authorizations.push(req.headers.authorization)
    send(res, req.headers.authorization === 'bearer saved' ? 200 : 401, [])
  } else {
    send(res, 404, 'Not found')
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status)
  res.end(body === undefined ? undefined : JSON.stringify(body))
}

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  // `api.ts` reads the URL once, when it loads.
  vi.stubEnv('FORKSTACK_URL', `http://127.0.0.1:${port}`)
  api = await import('../src/api.ts')
})

beforeEach(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'forkstack-config-'))
  vi.stubEnv('XDG_CONFIG_HOME', dir)
  vi.stubEnv('APPDATA', dir)
  vi.stubEnv('FORKSTACK_TOKEN', '')
  authorizations.length = 0
})

afterAll(() => {
  server.close()
  vi.unstubAllEnvs()
})

it('polls a login until it is approved, then gets the token', async () => {
  const login = await api.startLogin()
  expect(login.code).toBe('ABCD-EFGH')
  expect(login.url).toBe(
    `${new URL(process.env.FORKSTACK_URL!).origin}/cli/authorize/${'a'.repeat(64)}`
  )

  await expect(api.pollLogin(login)).resolves.toBeNull()
  await expect(api.pollLogin(login)).resolves.toBe('issued')
})

it('reports a login the server no longer knows as 404', async () => {
  const login = { id: 'login', secret: 'wrong', code: '', url: '' }
  await expect(api.pollLogin(login)).rejects.toMatchObject({ status: 404 })
})

it('sends the saved forkstack token', async () => {
  await saveCredential(new URL(process.env.FORKSTACK_URL!).origin, 'saved')

  await expect(api.listStacks()).resolves.toEqual([])
  expect(authorizations).toEqual(['bearer saved'])
})

it('asks to log in, without calling forkstack, when no token is saved', async () => {
  await expect(api.listStacks()).rejects.toThrow('Sign in to forkstack with `forkstack login`.')
  expect(authorizations).toEqual([])
})

it('asks to log in when forkstack rejects the token', async () => {
  vi.stubEnv('FORKSTACK_TOKEN', 'unknown')

  await expect(api.listStacks()).rejects.toMatchObject({
    status: 401,
    message: 'Sign in to forkstack with `forkstack login`.'
  })
  expect(authorizations).toEqual(['bearer unknown'])
})
