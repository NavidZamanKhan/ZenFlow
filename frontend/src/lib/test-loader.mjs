import path from 'node:path'
import { pathToFileURL } from 'node:url'

const SRC_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const rel = specifier.slice(2)
    const target = path.join(SRC_ROOT, rel.endsWith('.ts') || rel.endsWith('.tsx') ? rel : `${rel}.ts`)
    return { url: pathToFileURL(target).href, shortCircuit: true }
  }
  try {
    return await nextResolve(specifier, context)
  } catch (err) {
    if (specifier.startsWith('.') && !specifier.endsWith('.ts') && !specifier.endsWith('.js') && !specifier.endsWith('.mjs')) {
      try {
        return await nextResolve(specifier + '.ts', context)
      } catch {
        // Fall back to original error
      }
    }
    throw err
  }
}