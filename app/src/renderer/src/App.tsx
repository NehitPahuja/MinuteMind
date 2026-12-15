import { useEffect, useState } from 'react'
import type { Meeting, Settings } from '@shared/models'
import { Sidebar, type Page } from './components/Sidebar'
import { BackendProvider } from './lib/BackendProvider'
import { RecordingProvider } from './lib/RecordingProvider'
import { useBackend } from './lib/contexts'
import { AskPage } from './pages/AskPage'
import { MeetingsPage } from './pages/MeetingsPage'
import { RecordPage } from './pages/RecordPage'
import { SettingsPage } from './pages/SettingsPage'
import { SetupPage } from './pages/SetupPage'
import type { Jump } from './pages/MeetingsPage'

/** 'checking' until the backend answers; 'setup' on a first run. */
type Gate = 'checking' | 'setup' | 'app'

function useFirstRunGate(): [Gate, () => void] {
  const { client } = useBackend()
  const [gate, setGate] = useState<Gate>('checking')
  useEffect(() => {
    if (!client || gate !== 'checking') return
    let active = true
    Promise.all([client.get<Settings>('/settings'), client.get<Meeting[]>('/meetings')]).then(
      ([settings, meetings]) => {
        if (!active) return
        if (settings.setup_done) return setGate('app')
        // Someone upgrading from an earlier version already has meetings.
        if (meetings.length > 0) {
          client.patch('/settings', { setup_done: true }).catch(() => undefined)
          return setGate('app')
        }
        setGate('setup')
      },
      () => active && setGate('app') // never lock people out of their meetings
    )
    return () => {
      active = false
    }
  }, [client, gate])
  return [gate, () => setGate('app')]
}

function Shell(): React.JSX.Element {
  const [page, setPage] = useState<Page>('meetings')
  const [selectedMeeting, setSelectedMeeting] = useState<number | null>(null)
  const [jump, setJump] = useState<Jump | null>(null)
  const [gate, finishSetup] = useFirstRunGate()

  if (gate === 'setup') {
    return (
      <main className="h-screen overflow-y-auto bg-ink-950 px-12 py-12 text-paper-100">
        <SetupPage onDone={finishSetup} />
      </main>
    )
  }

  return (
    <div className="flex h-screen text-paper-100">
      <Sidebar page={page} onNavigate={setPage} />
      <main className="flex-1 overflow-y-auto bg-ink-950">
        <div className="mx-auto max-w-4xl px-12 py-12">
          {page === 'meetings' && (
            <MeetingsPage
              selectedId={selectedMeeting}
              onSelect={setSelectedMeeting}
              jump={jump}
              onRecord={() => setPage('record')}
            />
          )}
          {page === 'record' && (
            <RecordPage
              onStopped={(id) => {
                setSelectedMeeting(id)
                setPage('meetings')
              }}
            />
          )}
          {page === 'ask' && (
            <AskPage
              onOpen={(meetingId, ms) => {
                setSelectedMeeting(meetingId)
                setJump((j) => ({ meetingId, ms, nonce: (j?.nonce ?? 0) + 1 }))
                setPage('meetings')
              }}
            />
          )}
          {page === 'settings' && <SettingsPage />}
        </div>
      </main>
    </div>
  )
}

function App(): React.JSX.Element {
  return (
    <BackendProvider>
      <RecordingProvider>
        <Shell />
      </RecordingProvider>
    </BackendProvider>
  )
}

export default App
