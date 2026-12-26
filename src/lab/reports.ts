import type { Run } from '../domain/models.js'

function escape(text: string) {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

export function junit(runs: Run[]) {
  const duration = runs.reduce((total, run) => total + run.durationMs, 0)
  const rows = runs.map((run) => {
    const failed = run.steps.find((s) => !s.passed)
    const description = run.unverified
      ? 'No upstream response from ' + run.unverified.join(', ')
      : failed?.error || JSON.stringify(failed?.assertions.filter((a) => !a.passed)) || 'Scenario failed'
    const failure = run.passed
      ? ''
      : `<failure message="${escape(failed?.name ?? 'Failed')}">${escape(description)}</failure>`
    const name = [run.name, ...Object.entries(run.routes).map(([s, v]) => s + '=' + v)].join(' · ')
    return `  <testcase name="${escape(name)}" classname="${escape(run.mix)}" time="${run.durationMs / 1000}">${failure}</testcase>`
  })
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<testsuite name="StackMixer" tests="${runs.length}" failures="${runs.filter((r) => !r.passed).length}" time="${duration / 1000}">`,
    ...rows,
    '</testsuite>',
    ''
  ].join('\n')
}

export function summary(run: Run) {
  if (run.unverified)
    return `UNVERIFIED  ${run.name} · No upstream response from ${run.unverified.join(', ')}`
  const step = run.steps.find((s) => !s.passed)
  const detail =
    step?.error ??
    step?.assertions
      .filter((a) => !a.passed)
      .map((assertion) => {
        const rule = assertion.rule
        const expected = 'value' in rule ? JSON.stringify(rule.value) : 'present'
        return `${'path' in rule ? rule.path : rule.op} expected ${expected}, got ${JSON.stringify(assertion.actual)}`
      })
      .join(', ')
  const row = `${run.passed ? 'PASS' : 'FAIL'}  ${run.mixName} / ${run.name} (${run.durationMs}ms)`
  return step ? `${row}\n      ${step.method} ${step.path} · ${detail}` : row
}

/** A portable, script-free report. It omits logs, full bodies and local paths. */
export function htmlReport(runs: Run[], minimalFailures: string[][] = []) {
  const passed = runs.filter((r) => r.passed).length
  const missed = runs.filter((r) => !!r.unverified).length
  const conflicts = minimalFailures
    .map(
      (changes) =>
        `<p class="conflict">${changes.length ? escape(changes.join(' + ')) : 'Baseline failed'}</p>`
    )
    .join('')
  const entries = runs
    .map((r, index) => {
      const status = r.unverified ? 'Unverified' : r.passed ? 'Passed' : 'Failed'
      const variants = Object.entries(r.routes)
        .map(([s, v]) => {
          const git = r.sources?.[s]
          const ref = git?.commit ? ' · ' + git.commit.slice(0, 8) + (git.dirty ? '*' : '') : ''
          return `<code>${escape(s + '@' + v + ref)}</code>`
        })
        .join(' ')
      const steps = r.steps
        .map((s) => {
          const checks = s.assertions
            .map((a) => {
              const rule = a.rule
              const key = 'path' in rule ? rule.path : rule.op
              const expected = 'value' in rule ? JSON.stringify(rule.value) : 'present'
              return `<li class="${a.passed ? '' : 'failure'}">${a.passed ? '✓' : '×'} ${escape(key)} &nbsp; expected ${escape(expected)}, got ${escape(JSON.stringify(a.actual) ?? 'missing')}</li>`
            })
            .join('')
          return `<div class="step"><b>${escape(s.name)}</b><p>${escape(s.method + ' ' + s.path)} · HTTP ${s.status} · ${s.durationMs} ms</p>
        ${s.error ? '<p class="failure">' + escape(s.error) + '</p>' : ''}<ul>${checks}</ul></div>`
        })
        .join('')
      return `<details${r.passed ? '' : ' open'}><summary><span class="${status}">${status}</span>
      ${index + 1}. ${escape(r.mixName + ' / ' + r.name)} <small>${r.durationMs} ms</small>
      <div>${variants}</div></summary>
      ${r.unverified ? '<p class="notice">No upstream response for ' + escape(r.unverified.join(', ')) + '</p>' : ''}
      ${steps}<footer>${escape(r.id)} · r${r.revision} · ${new Date(r.at).toISOString()}</footer></details>`
    })
    .join('\n')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>StackMixer · ${passed} of ${runs.length} passed</title>
<style>
*{box-sizing:border-box}body{background:#f6f7fb;color:#1b2130;margin:0;font:15px/1.55 system-ui,sans-serif}
main{max-width:940px;padding:36px 18px;margin:auto}h1{letter-spacing:-1px;margin:9px 0}header{color:#6244de;font-weight:700}
small,footer,p{color:#596174;font-size:13px}details{margin:12px 0;border:1px solid #e0e4ee;background:white;border-radius:12px;overflow-wrap:anywhere}
summary{padding:18px;font-weight:600;cursor:pointer}summary div{margin:7px 0 0 15px}code{display:inline-block;background:#f4f5fa;padding:3px 8px;color:#495069;font-size:12px;border-radius:5px;margin:3px}
summary span{font-size:12px;padding:4px 8px;border-radius:5px;margin-right:8px}.Failed,.conflict{background:#ffe6ec;color:#a12341}
.Passed{background:#d9f7ea;color:#11674a}.Unverified{background:#fff0d5;color:#8f4c17}.step,footer,.notice{border-top:1px solid #eef0f5;padding:14px 20px}
.step p,.step ul{margin:5px 0}.step ul{list-style:none;padding:0;font:13px/1.75 monospace;color:#405465}.failure{color:#b52644}.conflict{padding:12px 16px;border-radius:8px}
@media print{body{background:white}details{break-inside:avoid}}
</style></head><body><main><header>◈ StackMixer &nbsp; / &nbsp; Run report</header>
<h1>${passed} of ${runs.length} passed</h1><p>${runs.length - passed - missed} failed · ${missed} unverified · Expand a result to review its assertions. An asterisk marks a modified checkout.</p>
${conflicts ? '<h3>Minimal failing changes</h3>' + conflicts : ''}
${entries}</main></body></html>`
}
