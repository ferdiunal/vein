// Draws the cover: the DOM tree of a page as an angiogram.
//
//     vein fetch https://en.wikipedia.org/wiki/Vein -o page.html
//     node docs/cover/make.mjs page.html 'title="Blood"' cover.html
//
//     vein fetch https://tr.wikipedia.org/wiki/Toplardamar -o page.html
//     node docs/cover/make.mjs page.html 'title="Kan"' cover.html tr
//
// Then take a picture of cover.html at 1280 x 640. Every end of a vessel is a leaf of the tree. A vessel that
// feeds n leaves has a radius that grows with the cube root of n, as Murray's law has it for real ones. The
// red vessel leads from the root to the first element with the given attribute.
import { readFileSync, writeFileSync } from 'node:fs'

const SLOGANS = { en: 'written in Blood, flows like a vein', tr: 'Blood ile yazıldı, damar gibi akar' }
const [page, wanted, target, language = 'en'] = process.argv.slice(2)
const html = readFileSync(page, 'utf8')

// `vein` closes every element that it prints, so counting tags is enough to get the tree back.
const VOID = new Set('area base br col embed hr img input link meta source track wbr'.split(' '))
const root = { children: [] }
let open = [root]
let nodes = 0
let found = null
for (const [all, close, name, attributes] of html.matchAll(/<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<(\/?)([a-zA-Z][^\s>]*)((?:"[^"]*"|[^>"])*)>|[^<]+/g)) {
  const at = open[open.length - 1]
  if (close) { open.pop(); continue }
  const node = { children: [] }
  nodes++
  at.children.push(node)
  if (!name) continue
  if (!found && attributes.includes(wanted)) found = node
  if (!VOID.has(name)) open.push(node)
}

const count = (n) => (n.leaves = n.children.length ? n.children.reduce((sum, c) => sum + count(c), 0) : 1)
count(root)
const holds = (n) => (n.hit = n === found || n.children.map(holds).includes(true))
holds(root)

const tree = JSON.stringify(root, (k, v) => ((k === 'children' && !v.length) || v === false ? undefined : v))
const parts = { LANG: language, SLOGAN: SLOGANS[language], WANTED: wanted, '"TREE"': tree }
writeFileSync(target, readFileSync(new URL('cover.html', import.meta.url), 'utf8')
  .replace(/LANG|SLOGAN|WANTED|"TREE"/g, (part) => parts[part]))
console.log(`${nodes} nodes, ${root.leaves} leaves, ${found ? 'found' : 'NOT found'}`)
