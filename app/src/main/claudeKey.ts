import { existsSync } from 'fs'
import { readFile, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { app, safeStorage } from 'electron'
import type { ClaudeKeyStatus } from '../shared/api'

/**
 * The user's Anthropic API key, encrypted with Electron safeStorage (Windows
 * DPAPI, tied to this Windows account) in the app's user-data folder.
 *
 * The key never goes to the renderer: the page can only save, clear or see the
 * last four characters. The main process sends it to the backend, which keeps
 * it in memory only.
 */
const keyFile = (): string => join(app.getPath('userData'), 'anthropic-key.bin')

export async function loadKey(): Promise<string | null> {
  if (!existsSync(keyFile()) || !safeStorage.isEncryptionAvailable()) return null
  try {
    return safeStorage.decryptString(await readFile(keyFile())) || null
  } catch {
    return null // saved under another Windows account, or damaged
  }
}

export async function saveKey(key: string): Promise<void> {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Windows can't protect the key on this account, so it wasn't saved.")
  }
  await writeFile(keyFile(), safeStorage.encryptString(key))
}

export async function clearKey(): Promise<void> {
  await rm(keyFile(), { force: true })
}

export function cleanKey(input: unknown): string {
  if (typeof input !== 'string') throw new Error('The key must be text.')
  const key = input.trim()
  if (key.length < 20 || key.length > 500 || /\s/.test(key)) {
    throw new Error("That doesn't look like an Anthropic API key.")
  }
  return key
}

export async function keyStatus(): Promise<ClaudeKeyStatus> {
  const key = await loadKey()
  return {
    saved: key !== null,
    hint: key ? key.slice(-4) : null,
    canSave: safeStorage.isEncryptionAvailable()
  }
}
