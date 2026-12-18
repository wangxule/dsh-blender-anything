/** Child-process execution with timeout, abort support, log capture and structured result parsing. */
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

export async function runProcess(options) {
  const { command, args = [], cwd, env, timeoutMs = 120000, signal, logPath } = options
  const started = Date.now()
  if (signal?.aborted) {
    return { exitCode: null, signal: null, timedOut: false, aborted: true, durationMs: 0, stdout: '', stderr: '', spawnError: null }
  }
  let out = ''
  let err = ''
  const MAX_CAPTURE = 8 * 1024 * 1024
  const result = await new Promise((resolve) => {
    let child
    try {
      child = spawn(command, args, { cwd, env: { ...process.env, ...(env || {}) }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      resolve({ exitCode: null, signal: null, timedOut: false, aborted: false, durationMs: Date.now() - started, stdout: '', stderr: '', spawnError: error instanceof Error ? error.message : String(error) })
      return
    }
    let settled = false
    let timedOut = false
    let aborted = false
    let spawnError = null
    let timer = null
    const onAbort = () => {
      aborted = true
      try { child.kill('SIGKILL') } catch { /* process may already be gone */ }
    }
    const settle = (code, termSignal) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
      resolve({
        exitCode: code,
        signal: termSignal || null,
        timedOut,
        aborted,
        durationMs: Date.now() - started,
        stdout: out,
        stderr: err,
        spawnError,
      })
    }
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { out += chunk; if (out.length > MAX_CAPTURE) out = out.slice(-MAX_CAPTURE) })
    child.stderr.on('data', (chunk) => { err += chunk; if (err.length > MAX_CAPTURE) err = err.slice(-MAX_CAPTURE) })
    child.on('error', (error) => {
      spawnError = error instanceof Error ? error.message : String(error)
      settle(null, null)
    })
    child.on('close', (code, termSignal) => settle(code, termSignal))
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true
        try { child.kill('SIGKILL') } catch { /* process may already be gone */ }
      }, timeoutMs)
      timer.unref?.()
    }
  })
  if (logPath) {
    await mkdir(path.dirname(logPath), { recursive: true })
    const header = `# command: ${command} ${args.map((arg) => (/\s/.test(arg) ? JSON.stringify(arg) : arg)).join(' ')}\n# exit: ${String(result.exitCode)}\n# duration: ${result.durationMs} ms\n\n`
    await writeFile(logPath, header + '--- stdout ---\n' + result.stdout + '\n--- stderr ---\n' + result.stderr + '\n', 'utf8')
  }
  return result
}

export function describeProcessFailure(result) {
  if (result.spawnError) return `Could not start process: ${result.spawnError}`
  if (result.timedOut) return 'Process timed out'
  if (result.aborted) return 'Process was cancelled'
  if (result.signal) return `Process ended by signal ${result.signal}`
  if (result.exitCode !== 0) return `Process exited with code ${result.exitCode}`
  return ''
}
