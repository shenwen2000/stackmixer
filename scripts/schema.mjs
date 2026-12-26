import { writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { fileShape } from '../dist/domain/schema.js'

const schema = z.toJSONSchema(fileShape)
schema.title = 'StackMixer workspace'
schema.description = 'Version 1 · see docs/workspace.md for semantics and examples.'
await writeFile(new URL('../schema.json', import.meta.url), JSON.stringify(schema, null, 2) + '\n')
