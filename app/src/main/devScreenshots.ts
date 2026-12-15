import { app, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'

/**
 * Development aid: when MINUTEMIND_SCREENSHOT_DIR is set, visit each page,
 * save a PNG of it to that folder, and quit. Lets the UI be checked visually
 * from scripts without a browser. Does nothing in normal use.
 *
 * With MINUTEMIND_SCREENSHOT_RECORD=<seconds> it also runs a real recording of
 * that length through the UI and captures the live and finished states. Point
 * MINUTEMIND_DATA_DIR at a scratch folder so test meetings don't land in your
 * real library. Add MINUTEMIND_SCREENSHOT_QUIT_WHILE_RECORDING=1 to quit the
 * app mid-recording instead of pressing stop.
 *
 * With MINUTEMIND_SCREENSHOT_TRANSCRIPT=<seconds> it opens the newest meeting,
 * waits up to that long for its transcript, and clicks the second line.
 *
 * With MINUTEMIND_SCREENSHOT_ASK="question|question" it asks each question on
 * the Ask page, then clicks the last answer's first citation.
 */
const PAGES = [
  { file: 'meetings.png', button: 'Meetings' },
  { file: 'record.png', button: 'New recording' },
  { file: 'ask.png', button: 'Ask' },
  { file: 'settings.png', button: 'Settings' }
]

export async function captureScreenshotsIfRequested(
  win: BrowserWindow,
  backendReady: Promise<void>
): Promise<void> {
  const dir = process.env['MINUTEMIND_SCREENSHOT_DIR']
  if (!dir) return
  mkdirSync(dir, { recursive: true })

  await new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()))
  await backendReady
  await run(win, 'document.fonts.ready.then(() => true)')
  await sleep(800) // let pages fetch their first data

  const shoot = async (file: string): Promise<void> => {
    await sleep(300)
    // Wait for two animation frames so the capture reflects the latest render.
    await run(
      win,
      'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))'
    )
    writeFileSync(join(dir, file), (await win.webContents.capturePage()).toPNG())
    console.log(`[minutemind] screenshot ${file}`)
  }

  // First-run setup (a fresh data folder): shoot each step, then skip it.
  const inSetup = await run(win, `!!document.querySelector('[aria-label="Setup steps"]')`)
  if (inSetup) {
    for (let i = 1; i <= 4; i++) {
      await sleep(i === 2 ? 1200 : 300) // the models step fetches its list
      await shoot(`setup-${i}.png`)
      await run(
        win,
        `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Next')?.click()`
      )
    }
    await run(
      win,
      `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Skip setup')?.click()`
    )
    await sleep(800)
  }

  for (const page of PAGES) {
    await clickSidebar(win, page.button)
    await shoot(page.file)
  }
  // The end of Settings (AI model and the Anthropic key), below the fold.
  await run(
    win,
    `for (const el of [document.scrollingElement, ...document.querySelectorAll('main, main *')]) el?.scrollTo?.(0, 1e6); true`
  )
  await shoot('settings-ai.png')

  const transcriptWait = Number(process.env['MINUTEMIND_SCREENSHOT_TRANSCRIPT'] ?? 0)
  if (transcriptWait > 0) {
    // Open the newest meeting, wait for its transcript, then click a line.
    await clickSidebar(win, 'Meetings')
    await sleep(800)
    await run(win, `document.querySelector('main ol > li > button')?.click()`)
    const deadline = Date.now() + transcriptWait * 1000
    let lines = 0
    while (Date.now() < deadline) {
      // Spoken lines are buttons directly inside the list item; notes are not.
      lines = Number(
        await run(
          win,
          `document.querySelectorAll('section[aria-label="Transcript"] ol li > button').length`
        )
      )
      if (lines > 0) break
      await sleep(1000)
    }
    console.log(`[minutemind] transcript lines: ${lines}`)
    await shoot('transcript.png')
    await run(
      win,
      `document.querySelectorAll('section[aria-label="Transcript"] ol li > button')[1]?.click()`
    )
    await sleep(1500)
    const position = await run(win, `document.querySelector('audio')?.currentTime.toFixed(2)`)
    console.log(`[minutemind] clicked line 2, player at ${position}s`)
    await shoot('transcript-playing.png')

    // Rename the first detected speaker, if there is one.
    const renamed = await run(
      win,
      `(async () => {
        const chip = document.querySelector('button[title="Click to rename"]');
        if (!chip) return 'no speakers';
        chip.click();
        await new Promise((r) => setTimeout(r, 200));
        const input = document.querySelector('input[aria-label^="Rename"]');
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        set.call(input, 'Priya'); input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return 'renamed';
      })()`
    )
    await sleep(800)
    console.log(`[minutemind] speaker rename: ${renamed}`)
    await shoot('transcript-renamed.png')
  }

  // Ask each question (separated by "|"), wait for the answer, then click the
  // first citation of the last answer and check the player jumped there.
  const questions = (process.env['MINUTEMIND_SCREENSHOT_ASK'] ?? '')
    .split('|')
    .map((q) => q.trim())
    .filter(Boolean)
  for (const [i, question] of questions.entries()) {
    await clickSidebar(win, 'Ask')
    await sleep(500)
    await run(
      win,
      `(() => { const input = document.querySelector('input[aria-label="Question"]');
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        set.call(input, ${JSON.stringify(question)}); input.dispatchEvent(new Event('input', { bubbles: true }));
        input.form.requestSubmit(); })()`
    )
    const deadline = Date.now() + 120_000
    while (Date.now() < deadline) {
      const asking = await run(
        win,
        `[...document.querySelectorAll('form button')].some((b) => b.textContent.trim() === 'Stop')`
      )
      if (!asking) break
      await sleep(500)
    }
    const answer = await run(win, `document.querySelector('main ol > li [aria-live]')?.innerText`)
    console.log(`[minutemind] ask: ${question} -> ${JSON.stringify(answer)}`)
    await shoot(`ask-${i + 1}.png`)
  }
  if (questions.length > 0) {
    const cited = await run(
      win,
      `(() => { const b = document.querySelector('main ol > li [aria-live] button');
        if (!b) return null; const label = b.textContent; b.click(); return label; })()`
    )
    await sleep(2000)
    const position = await run(win, `document.querySelector('audio')?.currentTime.toFixed(2)`)
    console.log(`[minutemind] clicked citation ${JSON.stringify(cited)}, player at ${position}s`)
    await shoot('ask-citation.png')
  }

  const recordSeconds = Number(process.env['MINUTEMIND_SCREENSHOT_RECORD'] ?? 0)
  if (recordSeconds > 0) {
    await clickSidebar(win, 'New recording')
    await sleep(800) // device list
    await run(
      win,
      `(() => { const i = document.querySelector('input[placeholder^="Optional"]');
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        set.call(i, 'Screenshot test'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`
    )
    await clickLabel(win, 'Start recording')
    // Type a note a few seconds in, as a user would.
    await sleep(Math.min(5, recordSeconds / 2) * 1000)
    await run(
      win,
      `(() => { const t = document.querySelector('textarea[aria-label="New note"]');
        if (!t) return;
        const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
        set.call(t, 'Follow up on the hosting quote'); t.dispatchEvent(new Event('input', { bubbles: true }));
        t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`
    )
    await sleep((recordSeconds - Math.min(5, recordSeconds / 2)) * 1000)
    const liveLines = await run(win, `document.querySelectorAll('[aria-live="polite"] li').length`)
    console.log(`[minutemind] live transcript lines: ${liveLines}`)
    await shoot('recording-live.png')
    if (process.env['MINUTEMIND_SCREENSHOT_QUIT_WHILE_RECORDING']) {
      // Quit mid-recording: the app must stop and save the meeting on its way out.
      app.quit()
      return
    }
    await clickLabel(win, 'Stop recording')
    await sleep(1500)
    await shoot('recording-done.png')
    await clickLabel(win, 'Play')
    await sleep(1500)
    const position = await run(
      win,
      `document.querySelector('audio') && document.querySelector('audio').currentTime.toFixed(2)`
    )
    console.log(`[minutemind] playback position after 1.5 s: ${position}`)
    await shoot('playback.png')
  }
  app.quit()
}

function run(win: BrowserWindow, code: string): Promise<unknown> {
  return win.webContents.executeJavaScript(code)
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

function clickSidebar(win: BrowserWindow, text: string): Promise<unknown> {
  return run(
    win,
    `[...document.querySelectorAll('aside button')].find(b => b.textContent.trim().endsWith(${JSON.stringify(text)}))?.click()`
  )
}

function clickLabel(win: BrowserWindow, label: string): Promise<unknown> {
  return run(win, `document.querySelector('[aria-label=${JSON.stringify(label)}]')?.click()`)
}
