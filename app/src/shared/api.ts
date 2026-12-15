import type { BackendConnection, BackendStatus } from './backend'

/** What the page may know about the saved Anthropic key (never the key itself). */
export interface ClaudeKeyStatus {
  saved: boolean
  /** The key's last four characters, to tell keys apart. */
  hint: string | null
  /** False when Windows can't encrypt the key for this account. */
  canSave: boolean
}

/** The API the preload script exposes to the renderer as `window.api`. */
export interface MinuteMindApi {
  backend: {
    getStatus(): Promise<BackendStatus>
    getConnection(): Promise<BackendConnection | null>
    restart(): Promise<void>
    onStatus(listener: (status: BackendStatus) => void): () => void
  }
  files: {
    /** Ask where to save a text file, then write it. Returns the path, or null if cancelled. */
    saveText(suggestedName: string, content: string): Promise<string | null>
  }
  claude: {
    keyStatus(): Promise<ClaudeKeyStatus>
    /** Encrypt and save the key, and hand it to the backend. Rejects with a message to show. */
    setKey(key: string): Promise<ClaudeKeyStatus>
    clearKey(): Promise<ClaudeKeyStatus>
  }
}
