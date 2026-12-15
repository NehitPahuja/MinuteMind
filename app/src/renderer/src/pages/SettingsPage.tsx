import { useEffect, useState } from 'react'
import type { ClaudeKeyStatus } from '@shared/api'
import type { HardwareReport, LlmReport, Settings } from '@shared/models'
import { CloudBadge, PageHeader } from '../components/PageHeader'
import { useBackend } from '../lib/contexts'

export function SettingsPage(): React.JSX.Element {
  const { client } = useBackend()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [hardware, setHardware] = useState<HardwareReport | null>(null)
  const [llm, setLlm] = useState<LlmReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Bumped after a change so the hardware readout shows the new profile.
  const [version, setVersion] = useState(0)

  useEffect(() => {
    if (!client) return
    let active = true
    Promise.all([
      client.get<Settings>('/settings'),
      client.get<HardwareReport>('/system/hardware'),
      client.get<LlmReport>('/system/llm')
    ]).then(
      ([s, h, l]) => {
        if (!active) return
        setSettings(s)
        setHardware(h)
        setLlm(l)
      },
      (err: Error) => {
        if (active) setError(err.message)
      }
    )
    return () => {
      active = false
    }
  }, [client, version])

  const change = (patch: Partial<Settings>): void => {
    if (!client) return
    setSettings((s) => (s ? { ...s, ...patch } : s))
    client.patch<Settings>('/settings', patch).then(
      (s) => {
        setSettings(s)
        setVersion((v) => v + 1)
      },
      (err: Error) => setError(err.message)
    )
  }

  return (
    <>
      <PageHeader
        eyebrow="Preferences"
        title="Settings"
        lede="Everything stays on this PC unless you switch the AI model to Claude."
      />

      {error && (
        <p className="mb-6 text-sm text-signal" role="alert">
          {error}
        </p>
      )}

      <dl className="divide-y divide-line border-y border-line">
        <Row title="Audio devices">
          <p className="text-sm text-paper-500">
            Pick the microphone and PC sound output on the Record page before each recording.
          </p>
        </Row>

        <Row title="This computer">
          {hardware ? (
            <dl className="grid grid-cols-[110px_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-paper-500">Graphics</dt>
              <dd className="text-paper-100">
                {hardware.info.gpu_name ?? 'No NVIDIA GPU found'}
                {hardware.info.vram_total_mb
                  ? ` · ${(hardware.info.vram_total_mb / 1024).toFixed(0)} GB video memory`
                  : ''}
              </dd>
              <dt className="text-paper-500">Memory</dt>
              <dd className="text-paper-100">
                {(hardware.info.ram_total_mb / 1024).toFixed(0)} GB RAM ·{' '}
                {hardware.info.cpu_threads} processor threads
              </dd>
              <dt className="text-paper-500">Running on</dt>
              <dd className="text-paper-100">{hardware.profile.label}</dd>
              {hardware.llm.build !== 'cuda' && (
                <>
                  <dt className="text-paper-500">Local AI</dt>
                  <dd
                    className={hardware.llm.build === 'missing' ? 'text-signal' : 'text-paper-100'}
                  >
                    {hardware.llm.build === 'cpu'
                      ? 'Processor only (no NVIDIA driver found). Minutes take longer.'
                      : "Can't run here: no NVIDIA driver and no processor build. Use Claude instead."}
                  </dd>
                </>
              )}
            </dl>
          ) : (
            <p className="text-sm text-paper-500">Checking hardware…</p>
          )}
        </Row>

        <Row title="Processing">
          <div className="space-y-2">
            <select
              value={settings?.processing ?? 'auto'}
              disabled={!settings}
              onChange={(e) => change({ processing: e.target.value as Settings['processing'] })}
              aria-label="Processing"
              className="w-64 rounded-md border border-line-strong bg-ink-850 px-2.5 py-2 text-sm text-paper-100 focus:border-paper-500 focus:outline-none"
            >
              <option value="auto">Automatic (recommended)</option>
              <option value="gpu">Always use the GPU</option>
              <option value="cpu">Processor only</option>
            </select>
            <p className="text-xs leading-relaxed text-paper-500">
              The GPU is much faster. Processor only is slower but leaves the GPU free for games or
              other apps. If the GPU runs out of memory, MinuteMind switches to the processor on its
              own.
            </p>
          </div>
        </Row>

        <Row title="Transcription">
          <div className="space-y-3">
            <label className="flex cursor-pointer items-center gap-3 text-sm text-paper-100">
              <input
                type="checkbox"
                checked={settings?.auto_transcribe ?? true}
                disabled={!settings}
                onChange={(e) => change({ auto_transcribe: e.target.checked })}
                className="h-4 w-4 accent-paper-100"
              />
              Transcribe meetings automatically when a recording stops
            </label>
            <label className="flex cursor-pointer items-center gap-3 text-sm text-paper-100">
              <input
                type="checkbox"
                checked={settings?.live_transcript ?? true}
                disabled={!settings}
                onChange={(e) => change({ live_transcript: e.target.checked })}
                className="h-4 w-4 accent-paper-100"
              />
              Show a live transcript while recording
            </label>
            <label className="flex cursor-pointer items-center gap-3 text-sm text-paper-100">
              <input
                type="checkbox"
                checked={settings?.speaker_labels ?? true}
                disabled={!settings}
                onChange={(e) => change({ speaker_labels: e.target.checked })}
                className="h-4 w-4 accent-paper-100"
              />
              Tell apart the different people on the other side of the call
            </label>
            <p className="text-xs leading-relaxed text-paper-500">
              Speech model: {hardware?.model.name ?? 'large-v3-turbo'}
              {hardware
                ? hardware.model.downloaded
                  ? ', downloaded.'
                  : ', downloads once (about 1.5 GB) the first time you transcribe.'
                : '.'}{' '}
              Telling people apart runs on the processor and downloads about 33 MB once.
            </p>
          </div>
        </Row>

        <Row title="Minutes">
          <div className="space-y-3">
            <label className="flex cursor-pointer items-center gap-3 text-sm text-paper-100">
              <input
                type="checkbox"
                checked={settings?.auto_minutes ?? true}
                disabled={!settings}
                onChange={(e) => change({ auto_minutes: e.target.checked })}
                className="h-4 w-4 accent-paper-100"
              />
              Write minutes automatically once the transcript is ready
            </label>
            <p className="text-xs leading-relaxed text-paper-500">
              {settings?.llm_provider === 'claude' ? (
                <>Minutes are written by Claude (see AI model below).</>
              ) : (
                <>
                  Language model: {hardware?.llm.name ?? 'qwen2.5-3b-instruct'}, running on this PC
                  {hardware
                    ? hardware.llm.downloaded
                      ? ', downloaded.'
                      : ', downloads once (about 2 GB) the first time minutes are written.'
                    : '.'}{' '}
                  It takes turns with the speech model, so only one uses the GPU at a time.
                </>
              )}
            </p>
          </div>
        </Row>

        <Row
          title="AI model"
          aside={
            settings?.llm_provider === 'claude' ? <CloudBadge model={llm?.claude.model} /> : null
          }
        >
          <AiModelSettings
            settings={settings}
            llm={llm}
            localName={hardware?.llm.name ?? 'qwen2.5-3b-instruct'}
            onProvider={(llm_provider) => change({ llm_provider })}
            onKeyChanged={() => setVersion((v) => v + 1)}
          />
        </Row>
      </dl>
    </>
  )
}

export function AiModelSettings({
  settings,
  llm,
  localName,
  onProvider,
  onKeyChanged
}: {
  settings: Settings | null
  llm: LlmReport | null
  localName: string
  onProvider: (provider: Settings['llm_provider']) => void
  onKeyChanged: () => void
}): React.JSX.Element {
  const [key, setKey] = useState<ClaudeKeyStatus | null>(null)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [keyError, setKeyError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    window.api.claude.keyStatus().then(
      (s) => {
        if (active) setKey(s)
      },
      () => undefined
    )
    return () => {
      active = false
    }
  }, [])

  const run = (action: () => Promise<ClaudeKeyStatus>, after?: () => void): void => {
    setSaving(true)
    setKeyError(null)
    action().then(
      (s) => {
        setKey(s)
        setDraft('')
        setSaving(false)
        after?.()
        onKeyChanged()
      },
      (err: Error) => {
        // IPC errors arrive as "Error invoking remote method '...': Error: <message>".
        setKeyError(err.message.replace(/^.*Error: /, ''))
        setSaving(false)
      }
    )
  }

  const provider = settings?.llm_provider ?? 'local'
  const hasKey = key?.saved ?? false

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2" disabled={!settings}>
        <legend className="sr-only">Which AI writes minutes and answers</legend>
        <label className="flex cursor-pointer items-start gap-3 text-sm text-paper-100">
          <input
            type="radio"
            name="llm-provider"
            checked={provider === 'local'}
            onChange={() => onProvider('local')}
            className="mt-0.5 h-4 w-4 accent-paper-100"
          />
          <span>
            On this PC ({localName})
            <span className="block text-xs text-paper-500">
              Private and offline. Nothing leaves the computer.
            </span>
          </span>
        </label>
        <label
          className={`flex items-start gap-3 text-sm ${hasKey ? 'cursor-pointer text-paper-100' : 'text-paper-500'}`}
        >
          <input
            type="radio"
            name="llm-provider"
            checked={provider === 'claude'}
            disabled={!hasKey}
            onChange={() => onProvider('claude')}
            className="mt-0.5 h-4 w-4 accent-paper-100"
          />
          <span>
            Claude ({llm?.claude.model ?? 'claude-opus-5-5'})
            <span className="block text-xs text-paper-500">
              {hasKey
                ? 'Higher quality. Uses your Anthropic account and needs the internet.'
                : 'Add your Anthropic API key below to use Claude.'}
            </span>
          </span>
        </label>
      </fieldset>

      <div className="space-y-2">
        <p className="eyebrow">Anthropic API key</p>
        {hasKey ? (
          <div className="flex items-center gap-3 text-sm text-paper-100">
            <span className="font-mono">Saved · ends in {key?.hint}</span>
            <button
              type="button"
              disabled={saving}
              onClick={() =>
                run(
                  () => window.api.claude.clearKey(),
                  () => provider === 'claude' && onProvider('local')
                )
              }
              className="rounded-md border border-line-strong px-2.5 py-1 font-mono text-[11px] uppercase tracking-wider text-paper-300 hover:text-paper-50 disabled:opacity-40"
            >
              Remove
            </button>
          </div>
        ) : (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (draft.trim()) run(() => window.api.claude.setKey(draft))
            }}
          >
            <input
              type="password"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={saving || key?.canSave === false}
              placeholder="sk-ant-…"
              autoComplete="off"
              spellCheck={false}
              aria-label="Anthropic API key"
              className="w-80 rounded-md border border-line-strong bg-ink-850 px-2.5 py-2 font-mono text-sm text-paper-100 placeholder:text-paper-700 focus:border-paper-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={saving || !draft.trim()}
              className="rounded-md bg-paper-100 px-3 py-2 text-sm font-medium text-ink-950 hover:bg-paper-50 disabled:opacity-30"
            >
              Save
            </button>
          </form>
        )}
        {keyError && (
          <p className="text-sm text-signal" role="alert">
            {keyError}
          </p>
        )}
        {key?.canSave === false && (
          <p className="text-sm text-signal">
            Windows can&apos;t encrypt the key for this account, so it can&apos;t be saved.
          </p>
        )}
        <p className="text-xs leading-relaxed text-paper-500">
          Create a key at console.anthropic.com. It is encrypted with your Windows account and stays
          on this PC. With Claude selected, the transcript text is sent to Anthropic to write
          minutes, and the passages a question finds are sent to answer it. Audio never leaves the
          PC. Anything Claude writes is marked Cloud.
        </p>
      </div>
    </div>
  )
}

function Row({
  title,
  aside,
  children
}: {
  title: string
  aside?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="grid grid-cols-[180px_1fr_auto] items-start gap-6 py-5">
      <dt className="pt-0.5 text-sm font-medium text-paper-100">{title}</dt>
      <dd>{children}</dd>
      <dd>{aside}</dd>
    </div>
  )
}
