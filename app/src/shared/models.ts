// Shapes returned by the Python backend's HTTP API and WebSocket.

export type MeetingStatus = 'recording' | 'paused' | 'completed' | 'recovered' | 'failed'

export type TranscriptStatus = 'none' | 'queued' | 'running' | 'done' | 'failed'

export interface Meeting {
  id: number
  title: string
  created_at: string
  ended_at: string | null
  duration_ms: number
  status: MeetingStatus
  mic_device: string | null
  system_device: string | null
  has_mic: boolean
  has_system: boolean
  transcript_status: TranscriptStatus
  transcript_error: string | null
  transcript_model: string | null
  transcript_device: string | null
  speakers_status: 'none' | 'done' | 'failed'
  speakers_error: string | null
  minutes_status: MinutesStatus
  minutes_error: string | null
  index_status: 'none' | 'done' | 'failed'
}

/** A passage Ask found, numbered as the answer cites it ([1], [2]...). */
export interface AskSource {
  n: number
  chunk_id: number
  meeting_id: number
  meeting_title: string
  meeting_created_at: string
  kind: 'transcript' | 'minutes'
  start_ms: number
  end_ms: number
  /** Where a citation opens the meeting: the best-matching line. Null for
   * a minutes passage with no matching line. */
  at_ms: number | null
  text: string
  /** The cited line ("Name: text"), once the answer is done. */
  quote: string | null
}

/** One line of the /ask stream (newline-delimited JSON). */
export type AskEvent =
  | { type: 'sources'; sources: AskSource[]; model?: { name: string; cloud: boolean } }
  | { type: 'status'; state: 'queued' | 'waiting' | 'loading' | 'answering' }
  | { type: 'token'; text: string }
  | {
      type: 'done'
      answer: string
      not_found: boolean
      cited: number[]
      sources: AskSource[]
    }
  | { type: 'error'; message: string }

export type MinutesStatus = 'none' | 'queued' | 'running' | 'done' | 'failed'

export interface ActionItem {
  task: string
  owner: string | null
  due: string | null
}

export interface MinutesContent {
  summary: string
  decisions: string[]
  action_items: ActionItem[]
  /** start_ms is where the topic begins, when the model gave a usable time. */
  topics: { title: string; start_ms: number | null }[]
}

export interface MinutesReport {
  status: MinutesStatus
  error: string | null
  minutes: MinutesContent | null
  model: string | null
  /** 'GPU' or 'CPU' on this PC, or 'Cloud' when Claude wrote them. */
  device: string | null
  created_at: string | null
}

export interface TranscriptSegment {
  id: number
  /** 'mic' is you, 'system' is the other people on the call. */
  source: 'mic' | 'system'
  /** For PC sound: which person ('S1', 'S2', ...), once speakers are detected. */
  speaker: string | null
  start_ms: number
  end_ms: number
  text: string
}

export interface Speaker {
  label: string
  display_name: string
  lines: number
}

export interface Transcript {
  status: TranscriptStatus
  error: string | null
  model: string | null
  device: string | null
  speakers_status: 'none' | 'done' | 'failed'
  speakers_error: string | null
  speakers: Speaker[]
  segments: TranscriptSegment[]
}

export interface TranscriptionJobs {
  current: {
    meeting_id: number
    kind: 'full' | 'speakers' | 'minutes'
    stage: 'starting' | 'downloading' | 'transcribing' | 'speakers' | 'minutes-download' | 'minutes'
    progress: number
  } | null
  queued: number[]
  /** True while recording: final transcripts wait for the GPU. */
  paused?: boolean
}

export interface HardwareReport {
  info: {
    gpu_name: string | null
    vram_total_mb: number | null
    vram_free_mb: number | null
    cuda_available: boolean
    ram_total_mb: number
    cpu_threads: number
  }
  profile: { name: 'gpu' | 'small_gpu' | 'cpu'; device: string; label: string }
  model: { name: string; downloaded: boolean }
  llm: {
    name: string
    local: boolean
    downloaded: boolean
    /** Which llama.cpp build runs here: no NVIDIA driver means 'cpu' (or 'missing'). */
    build: 'cuda' | 'cpu' | 'missing'
  }
}

/** GET /models: the models the first-run setup can download ahead of time. */
export interface ModelDownloads {
  items: {
    key: 'speech' | 'ai' | 'search'
    label: string
    size: string
    state: 'idle' | 'queued' | 'downloading' | 'done' | 'failed'
    progress: number
    error: string | null
  }[]
  busy: boolean
}

export interface Settings {
  processing: 'auto' | 'gpu' | 'cpu'
  auto_transcribe: boolean
  live_transcript: boolean
  speaker_labels: boolean
  auto_minutes: boolean
  llm_provider: 'local' | 'claude'
  consent_notice: boolean
  setup_done: boolean
}

/** GET /system/llm: which AI writes minutes and answers. */
export interface LlmReport {
  provider: 'local' | 'claude'
  name: string
  cloud: boolean
  claude: { model: string; key_set: boolean }
}

export interface Note {
  id: number
  meeting_id: number
  /** Moment in the meeting the note refers to. */
  ts_ms: number
  text: string
  created_at: string
  updated_at: string
}

export interface LiveLine {
  id: number
  source: 'mic' | 'system'
  start_ms: number
  end_ms: number
  text: string
}

export type LiveState = 'off' | 'starting' | 'waiting' | 'loading' | 'listening' | 'error'

export interface LiveTranscript {
  meetingId: number | null
  state: LiveState
  detail: string | null
  /** Sorted by start time. */
  lines: LiveLine[]
}

export interface AudioDevice {
  id: number
  name: string
  channels: number
  rate: number
  is_default: boolean
}

export interface AudioDevices {
  inputs: AudioDevice[]
  loopbacks: AudioDevice[]
}

export type RecordingState = 'idle' | 'recording' | 'paused'

export interface RecordingStatus {
  state: RecordingState
  meeting: Meeting | null
  elapsed_ms: number
  levels: { mic: number; system: number } | null
  errors: string[]
}

export type AudioTrack = 'mix' | 'mic' | 'system'
