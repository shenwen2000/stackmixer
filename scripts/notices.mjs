import { readFile, writeFile } from 'node:fs/promises'

const names = [
  'zod',
  'react',
  'react-dom',
  'scheduler',
  'lucide-react',
  '@fontsource-variable/inter',
  '@fontsource/ibm-plex-mono'
]
const sections = [
  '# Third-party notices',
  'StackMixer includes the following libraries and fonts in its packaged CLI and local studio. Their respective license texts follow.'
]
for (const name of names) {
  const base = new URL('../node_modules/' + name + '/', import.meta.url)
  const { version } = JSON.parse(await readFile(new URL('package.json', base), 'utf8'))
  const license = await readFile(new URL('LICENSE', base), 'utf8')
  sections.push(
    '## ' + name + ' ' + version,
    '```text\n' +
      license
        .replaceAll('\r', '')
        .split('\n')
        .map((s) => s.trimEnd())
        .join('\n')
        .trim() +
      '\n```'
  )
}
await writeFile(new URL('../THIRD_PARTY.md', import.meta.url), sections.join('\n\n') + '\n')
