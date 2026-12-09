// Compila el helper SMTC (autocontenido) a resources/smtc-helper/. Solo Windows.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const project = join(root, 'native', 'smtc-helper', 'SmtcHelper.csproj')
const out = join(root, 'resources', 'smtc-helper')

const result = spawnSync(
  'dotnet',
  ['publish', project, '-c', 'Release', '-r', 'win-x64', '--self-contained', 'true', '-p:PublishSingleFile=false', '-o', out],
  { stdio: 'inherit', cwd: root }
)
if (result.error) {
  console.error('No se pudo ejecutar dotnet (instala el SDK de .NET):', result.error.message)
  process.exit(1)
}
if (result.status !== 0) process.exit(result.status ?? 1)
if (!existsSync(join(out, 'smtc-helper.exe'))) {
  console.error('No se generó smtc-helper.exe')
  process.exit(1)
}
console.log('Helper SMTC listo en', out)
