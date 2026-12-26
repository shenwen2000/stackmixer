import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { HistoryEntry, Run, Trace, Sweep } from '../domain/models.js'
import type { Mix, Scenario } from '../domain/schema.js'

type Table = 'traces' | 'runs' | 'sweeps'
type Row = { data: string }
const decode = <T>(rows: unknown[]) => (rows as Row[]).map((r) => JSON.parse(r.data) as T)
const limits = { traces: 2000, runs: 150, sweeps: 12 }

/** A single writer. Definitions are local overlays. The source manifest is never mutated here. */
export class Store {
  private readonly db: DatabaseSync
  private traceCount = 0
  private closed = false
  constructor(readonly filename = ':memory:') {
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true })
    this.db = new DatabaseSync(filename)
    this.db.exec(`
      PRAGMA busy_timeout=2000;
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=NORMAL;
      CREATE TABLE IF NOT EXISTS history (
        seq INTEGER PRIMARY KEY, mix TEXT NOT NULL, revision INTEGER NOT NULL,
        at INTEGER NOT NULL, data TEXT NOT NULL, UNIQUE(mix, revision)
      );
      CREATE TABLE IF NOT EXISTS recipes (
        id TEXT PRIMARY KEY, data TEXT NOT NULL
      );
    `)
    for (const table of ['traces', 'runs', 'sweeps']) {
      this.db.exec(
        `CREATE TABLE IF NOT EXISTS ${table} (seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, data TEXT NOT NULL)`
      )
    }
  }

  latest(): HistoryEntry[] {
    return decode(
      this.db
        .prepare(
          'SELECT data FROM history WHERE seq IN (SELECT max(seq) FROM history GROUP BY mix) ORDER BY seq'
        )
        .all()
    )
  }

  history(id: string): HistoryEntry[] {
    return decode(this.db.prepare('SELECT data FROM history WHERE mix = ? ORDER BY revision DESC').all(id))
  }

  save(mix: Mix, revision: number, source: HistoryEntry['source'], followsManifest: boolean) {
    const at = Date.now()
    const data = JSON.stringify({ mix, revision, at, source, followsManifest })
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db
        .prepare('INSERT INTO history (mix, revision, at, data) VALUES (?, ?, ?, ?)')
        .run(mix.id, revision, at, data)
      this.db.prepare('DELETE FROM history WHERE mix = ? AND revision <= ?').run(mix.id, revision - 40)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  drop(id: string) {
    this.db.prepare('DELETE FROM history WHERE mix = ?').run(id)
  }

  recipes(): Scenario[] {
    return decode(this.db.prepare('SELECT data FROM recipes ORDER BY rowid').all())
  }

  saveRecipe(recipe: Scenario) {
    this.db
      .prepare('INSERT OR REPLACE INTO recipes (id, data) VALUES (?, ?)')
      .run(recipe.id, JSON.stringify(recipe))
  }
  dropRecipe(id: string) {
    this.db.prepare('DELETE FROM recipes WHERE id = ?').run(id)
  }

  private append(table: Table, item: Trace | Run | Sweep) {
    if (this.closed) return
    this.db.prepare(`INSERT INTO ${table} (id, data) VALUES (?, ?)`).run(item.id, JSON.stringify(item))
    if (table !== 'traces' || ++this.traceCount % 50 === 0) {
      this.db
        .prepare(`DELETE FROM ${table} WHERE seq <= (SELECT max(seq) FROM ${table}) - ?`)
        .run(limits[table])
    }
  }

  private recent<T>(table: Table, count: number): T[] {
    return decode(this.db.prepare(`SELECT data FROM ${table} ORDER BY seq DESC LIMIT ?`).all(count))
  }

  writeTrace(item: Trace) {
    this.append('traces', item)
  }
  writeRun(item: Run) {
    this.append('runs', item)
  }
  writeSweep(item: Sweep) {
    this.append('sweeps', item)
  }
  traces(count = 150) {
    return this.recent<Trace>('traces', count)
  }
  runs(count = 30) {
    return this.recent<Run>('runs', count)
  }
  sweeps(count = 1) {
    return this.recent<Sweep>('sweeps', count)
  }
  clear() {
    this.db.exec('DELETE FROM traces; DELETE FROM runs; DELETE FROM sweeps;')
  }
  close() {
    if (this.closed) return
    this.closed = true
    this.db.close()
  }
}
