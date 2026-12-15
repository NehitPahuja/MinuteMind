import { useCallback, useEffect, useState } from 'react'
import type { HardwareReport, LlmReport, ModelDownloads, Settings } from '@shared/models'
import { useBackend } from '../lib/contexts'
import { AiModelSettings } from './SettingsPage'

const STEPS = ['This computer', 'Models', 'AI model', 'Recording'] as const

/** First-run setup: check the hardware, download the models up front, pick
 * the AI model (optionally add an Anthropic key) and read the consent note. */
export function SetupPage({ onDone }: { onDone: () => void }): React.JSX.Element {
  const { client } = useBackend()
  const [step, setStep] = useState(0)
  const [hardware, setHardware] = useState<HardwareReport | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [llm, setLlm] = useState<LlmReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    if (!client) return
    let active = true
    Promise.all([
      client.get<HardwareReport>('/system/hardware'),
      client.get<Settings>('/settings'),
      client.get<LlmReport>('/system/llm')
    ]).then(
      ([h, s, l]) => {
        if (!active) return
        setHardware(h)
        setSettings(s)
        setLlm(l)
      },
      (err: Error) => active && setError(err.message)
    )
    return () => {
      active = false
    }
  }, [client, version])

  const finish = (): void => {
    if (!client) return
    client
      .patch<Settings>('/settings', { setup_done: true })
      .then(onDone, (err: Error) => setError(err.message))
  }

  const changeProvider = (llm_provider: Settings['llm_provider']): void => {
    if (!client) return
    setSettings((s) => (s ? { ...s, llm_provider } : s))
    client.patch<Settings>('/settings', { llm_provider }).then(
      (s) => {
        setSettings(s)
        setVersion((v) => v + 1)
      },
      (err: Error) => setError(err.message)
    )
  }

  return (
    <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center py-4">
      <div className="mb-8 flex items-center justify-between">
        <p className="eyebrow">Set up MinuteMind</p>
        <button
          type="button"
          onClick={finish}
          className="font-mono text-[11px] uppercase tracking-wider text-paper-500 hover:text-paper-100"
        >
          Skip setup
        </button>
      </div>

      <ol className="mb-8 grid grid-cols-4 gap-2" aria-label="Setup steps">
        {STEPS.map((name, i) => (
          <li key={name} aria-current={i === step ? 'step' : undefined}>
            <span className={`block h-0.5 ${i <= step ? 'bg-paper-100' : 'bg-line-strong'}`} />
            <span
              className={`mt-2 block font-mono text-[11px] uppercase tracking-wider ${
                i === step ? 'text-paper-100' : 'text-paper-500'
              }`}
            >
              {i + 1}. {name}
            </span>
          </li>
        ))}
      </ol>

      <section className="rounded-lg border border-line bg-ink-900 p-8">
        {step === 0 && <HardwareStep hardware={hardware} />}
        {step === 1 && <ModelsStep hardware={hardware} />}
        {step === 2 && (
          <>
            <StepTitle
              title="Which AI writes the minutes?"
              lede="You can change this any time in Settings."
            />
            <AiModelSettings
              settings={settings}
              llm={llm}
              localName={hardware?.llm.name ?? 'local model'}
              onProvider={changeProvider}
              onKeyChanged={() => setVersion((v) => v + 1)}
            />
          </>
        )}
        {step === 3 && <ConsentStep />}

        {error && (
          <p className="mt-6 text-sm text-signal" role="alert">
            {error}
          </p>
        )}
      </section>

      <div className="mt-6 flex justify-between">
        <button
          type="button"
          onClick={() => setStep((s) => s - 1)}
          disabled={step === 0}
          className="rounded-md border border-line-strong px-4 py-2 text-sm text-paper-300 hover:border-paper-500 hover:text-paper-50 disabled:invisible"
        >
          Back
        </button>
        {step < STEPS.length - 1 ? (
          <button
            type="button"
            onClick={() => setStep((s) => s + 1)}
            className="rounded-md bg-paper-100 px-4 py-2 text-sm font-medium text-ink-950 hover:bg-paper-50"
          >
            Next
          </button>
        ) : (
          <button
            type="button"
            onClick={finish}
            className="rounded-md bg-paper-100 px-4 py-2 text-sm font-medium text-ink-950 hover:bg-paper-50"
          >
            Start using MinuteMind
          </button>
        )}
      </div>
    </div>
  )
}

function StepTitle({ title, lede }: { title: string; lede: string }): React.JSX.Element {
  return (
    <div className="mb-6">
      <h1 className="text-xl font-medium text-paper-50">{title}</h1>
      <p className="mt-1 text-sm leading-relaxed text-paper-500">{lede}</p>
    </div>
  )
}

function HardwareStep({ hardware }: { hardware: HardwareReport | null }): React.JSX.Element {
  if (!hardware) {
    return (
      <>
        <StepTitle title="Checking this computer" lede="This takes a few seconds." />
        <p className="text-sm text-paper-500">Looking for a graphics card…</p>
      </>
    )
  }
  const { info, profile, llm } = hardware
  const verdict =
    profile.name === 'gpu'
      ? 'This PC has a capable NVIDIA graphics card. Transcripts and minutes run on it, fast.'
      : profile.name === 'small_gpu'
        ? 'This PC has an NVIDIA graphics card with little video memory. MinuteMind uses smaller settings on it.'
        : 'No usable NVIDIA graphics card was found, so MinuteMind runs on the processor. It works, but a one-hour meeting can take a long time to transcribe.'
  return (
    <>
      <StepTitle title="This computer" lede={verdict} />
      <dl className="grid grid-cols-[120px_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-paper-500">Graphics</dt>
        <dd className="text-paper-100">
          {info.gpu_name ?? 'No NVIDIA GPU found'}
          {info.vram_total_mb ? ` · ${(info.vram_total_mb / 1024).toFixed(0)} GB video memory` : ''}
        </dd>
        <dt className="text-paper-500">Memory</dt>
        <dd className="text-paper-100">
          {(info.ram_total_mb / 1024).toFixed(0)} GB RAM · {info.cpu_threads} processor threads
        </dd>
        <dt className="text-paper-500">Will run on</dt>
        <dd className="text-paper-100">{profile.label}</dd>
        {llm.build !== 'cuda' && (
          <>
            <dt className="text-paper-500">Local AI</dt>
            <dd className={llm.build === 'missing' ? 'text-signal' : 'text-paper-100'}>
              {llm.build === 'cpu'
                ? 'Processor only, because no NVIDIA driver was found.'
                : "Can't run on this PC. You can use Claude instead in the next steps."}
            </dd>
          </>
        )}
      </dl>
    </>
  )
}

function ModelsStep({ hardware }: { hardware: HardwareReport | null }): React.JSX.Element {
  const { client } = useBackend()
  const [models, setModels] = useState<ModelDownloads | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(() => {
    if (!client) return Promise.resolve()
    return client
      .get<ModelDownloads>('/models')
      .then(setModels, (err: Error) => setError(err.message))
  }, [client])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Poll while something is downloading.
  const busy = models?.busy ?? false
  useEffect(() => {
    if (!busy) return
    const timer = window.setInterval(() => void refresh(), 1000)
    return () => window.clearInterval(timer)
  }, [busy, refresh])

  const missing = models?.items.filter((i) => i.state !== 'done') ?? []
  const download = (): void => {
    if (!client || missing.length === 0) return
    setError(null)
    client
      .post<ModelDownloads>('/models/download', { keys: missing.map((i) => i.key) })
      .then(setModels, (err: Error) => setError(err.message))
  }

  return (
    <>
      <StepTitle
        title="Download the models"
        lede="MinuteMind's AI runs on this PC, so it needs a few large files once. You can skip this: each one downloads the first time it's needed."
      />
      {hardware && hardware.llm.build === 'missing' && (
        <p className="mb-4 text-sm text-paper-300">
          The local AI model can&apos;t run on this PC, so you only need it if you add an NVIDIA
          driver later.
        </p>
      )}
      <ul className="divide-y divide-line border-y border-line">
        {(models?.items ?? []).map((item) => (
          <li key={item.key} className="flex items-center justify-between gap-4 py-3 text-sm">
            <span>
              <span className="text-paper-100">{item.label}</span>
              <span className="block text-xs text-paper-500">{item.size}</span>
              {item.error && <span className="block text-xs text-signal">{item.error}</span>}
            </span>
            <ModelState state={item.state} progress={item.progress} />
          </li>
        ))}
        {!models && <li className="py-3 text-sm text-paper-500">Checking what&apos;s there…</li>}
      </ul>
      <div className="mt-5 flex items-center gap-4">
        <button
          type="button"
          onClick={download}
          disabled={!models || busy || missing.length === 0}
          className="rounded-md border border-line-strong px-4 py-2 text-sm text-paper-100 hover:border-paper-500 disabled:opacity-40"
        >
          {missing.length === 0 && models
            ? 'All downloaded'
            : busy
              ? 'Downloading…'
              : 'Download now'}
        </button>
        <span className="text-xs text-paper-500">
          Downloads keep going if you move on, and resume if they&apos;re interrupted.
        </span>
      </div>
      {error && (
        <p className="mt-4 text-sm text-signal" role="alert">
          {error}
        </p>
      )}
    </>
  )
}

function ModelState({
  state,
  progress
}: {
  state: ModelDownloads['items'][number]['state']
  progress: number
}): React.JSX.Element {
  if (state === 'done') return <span className="font-mono text-xs text-ok">Ready</span>
  if (state === 'failed') return <span className="font-mono text-xs text-signal">Failed</span>
  if (state === 'queued') return <span className="font-mono text-xs text-paper-500">Waiting</span>
  if (state === 'downloading') {
    return (
      <span className="flex w-32 items-center gap-2">
        <span className="h-1 flex-1 overflow-hidden rounded-full bg-ink-800">
          <span
            className="block h-full bg-paper-100"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </span>
        <span className="w-9 text-right font-mono text-xs tabular-nums text-paper-300">
          {Math.round(progress * 100)}%
        </span>
      </span>
    )
  }
  return <span className="font-mono text-xs text-paper-500">Not downloaded</span>
}

function ConsentStep(): React.JSX.Element {
  return (
    <>
      <StepTitle
        title="Before you record"
        lede="MinuteMind records your microphone and what your PC plays, including everyone else on a call."
      />
      <ul className="space-y-3 text-sm leading-relaxed text-paper-300">
        <li>
          <span className="text-paper-100">Tell people you&apos;re recording.</span> In many places
          recording a conversation without everyone&apos;s consent is against the law. Say so at the
          start of the meeting, or ask first.
        </li>
        <li>
          <span className="text-paper-100">Recordings stay on this PC.</span> Audio, transcripts and
          minutes are kept in your user folder and never uploaded. If you choose Claude, only the
          transcript text is sent to Anthropic, and those results are marked Cloud.
        </li>
        <li>
          <span className="text-paper-100">You can delete anything.</span> Deleting a meeting
          removes its audio and transcript. Uninstalling MinuteMind offers to remove all of it.
        </li>
      </ul>
    </>
  )
}
