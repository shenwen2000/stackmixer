import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, relative, dirname } from 'node:path'
import { rolldown } from 'rolldown'

// The release tarball is installable offline. Keep source checkouts on normal npm
// dependency resolution so contributors can debug and upgrade Zod in one place.
export async function stage(root, output) {
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  await mkdir(output, { recursive: true })
  for (const name of [
    'dist',
    'examples',
    'LICENSE',
    'schema.json',
    'THIRD_PARTY.md',
    'README.md',
    'README.zh-CN.md'
  ]) {
    await cp(join(root, name), join(output, name), {
      recursive: true,
      filter: (path) => !path.includes('.stackmixer')
    }).catch((error) => {
      if (error.code !== 'ENOENT' || !name.startsWith('README')) throw error
    })
  }
  delete manifest.scripts
  delete manifest.devDependencies
  delete manifest.dependencies
  await writeFile(join(output, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
  const dist = join(output, 'dist')
  const vendor = join(dist, 'vendor')
  for (const file of await readdir(dist, { recursive: true })) {
    if (!/\.(js|d\.ts)$/.test(file) || file.startsWith('studio')) continue
    const path = join(dist, file)
    const code = await readFile(path, 'utf8')
    if (!code.includes("from 'zod'")) continue
    let spec = relative(dirname(path), join(vendor, 'index.js')).replaceAll('\\', '/')
    if (!spec.startsWith('.')) spec = './' + spec
    await writeFile(path, code.replaceAll("from 'zod'", `from '${spec}'`))
  }
  const lib = join(root, 'node_modules', 'zod')
  await mkdir(vendor, { recursive: true })
  const bundle = await rolldown({ input: join(lib, 'index.js'), platform: 'node' })
  try {
    await bundle.write({ file: join(vendor, 'index.js'), format: 'esm', minify: true })
  } finally {
    await bundle.close()
  }
  await cp(join(lib, 'LICENSE'), join(vendor, 'LICENSE'))
  for (const file of await readdir(lib, { recursive: true })) {
    if (!file.endsWith('.d.ts') || (file !== 'index.d.ts' && !file.replaceAll('\\', '/').startsWith('v4/')))
      continue
    await cp(join(lib, file), join(vendor, file))
  }
}
