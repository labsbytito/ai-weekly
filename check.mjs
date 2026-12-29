import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('./dist/', import.meta.url))
const errors = []
const localOrigin = 'https://pilot-check.invalid'
const stats = new Map()
const expected = { stories: 24, sources: 678, domains: 302 }

function expect(condition, message) {
  if (!condition) errors.push(message)
}

function isFile(path) {
  if (!stats.has(path)) stats.set(path, existsSync(path) && statSync(path).isFile())
  return stats.get(path)
}

function fileForRoute(pathname) {
  const decoded = decodeURIComponent(pathname)
  const target = resolve(root, '.' + decoded)
  const rel = relative(root, target)
  if (rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) return null
  for (const candidate of [target, join(target, 'index.html'), target + '.html']) {
    if (isFile(candidate)) return candidate
  }
  return null
}

function* htmlFiles(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) yield* htmlFiles(path)
    else if (entry.isFile() && entry.name.endsWith('.html')) yield path
  }
}

function parseAddress(value, base) {
  try {
    return new URL(value.replaceAll('&amp;', '&'), base)
  } catch {
    return null
  }
}

function includesRealText(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function externalHttp(value) {
  if (!includesRealText(value)) return false
  const address = parseAddress(value)
  return !!address && (address.protocol === 'http:' || address.protocol === 'https:')
}

function stableId(value) {
  return includesRealText(value) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
}

function localReferences(markup) {
  const matches = markup.matchAll(/<[a-z][^>]*>/gi)
  const refs = []
  for (const [tag] of matches) {
    for (const attribute of tag.matchAll(/\s(href|src|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+))/gi)) {
      const [, name, double, single, bare] = attribute
      const value = (double ?? single ?? bare).trim()
      if (name.toLowerCase() === 'srcset' && !value.startsWith('data:')) {
        refs.push(...value.split(',').map(candidate => candidate.trim().split(/\s+/)[0]))
      } else {
        refs.push(value)
      }
    }
  }
  return refs.filter(value => value && !value.startsWith('#'))
}

function documentRoute(file) {
  const path = relative(root, file).split('\\').join('/')
  return '/' + (path === 'index.html' ? '' : path.replace(/\/index\.html$/, '/'))
}

function checkPage(file) {
  const markup = readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '')
  const route = documentRoute(file)
  const title = markup.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1]
  expect(includesRealText(title), route + ' has an empty or missing document title')
  expect(!/\bnoindex\b/i.test(markup), route + ' is marked noindex')
  expect(/<meta\s+name=["']robots["']\s+content=["']index,\s*follow["']/i.test(markup),
    route + ' is missing an index,follow robots tag')
  const canonical = markup.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i)?.[1]
  expect(canonical === 'https://weekly.kiragulabs.com' + route,
    route + ' has the wrong canonical URL: ' + (canonical || '(missing)'))

  const links = new Set()
  const externalLinks = new Set()
  for (const value of localReferences(markup)) {
    const address = parseAddress(value, localOrigin + route)
    expect(address, route + ' has a malformed link or asset URL: ' + value)
    if (!address) continue
    if (address.origin !== localOrigin) {
      if (address.protocol === 'http:' || address.protocol === 'https:') externalLinks.add(address.href)
      continue
    }
    links.add(address.pathname)
    let target
    try {
      target = fileForRoute(address.pathname)
    } catch {
      // A malformed percent-escape is also a broken local link.
    }
    expect(target, route + ' links to a missing file or route: ' + address.pathname)
  }
  return { markup, links, externalLinks }
}

function checkRecords(items, type) {
  const ids = new Set()
  for (const [index, item] of items.entries()) {
    const label = type + ' record ' + (index + 1)
    expect(!!item && typeof item === 'object', label + ' is not an object')
    if (!item || typeof item !== 'object') continue
    expect(includesRealText(item.title), label + ' has an empty title')
    expect(stableId(item.id), label + ' has an invalid URL ID: ' + item.id)
    if (!stableId(item.id)) continue
    expect(!ids.has(item.id), label + ' repeats ID ' + item.id)
    ids.add(item.id)
    expect(fileForRoute('/' + type + '/' + item.id + '/'), label + ' is missing its detail page: ' + item.id)
  }

  const folder = join(root, type)
  const routeCount = existsSync(folder)
    ? readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory() && isFile(join(folder, entry.name, 'index.html'))).length
    : 0
  expect(routeCount === expected[type], type + ' directory contains ' + routeCount + ' detail pages, expected ' + expected[type])
  return ids
}

try {
  const catalog = JSON.parse(readFileSync(join(root, 'catalog.json'), 'utf8'))
  const stories = Array.isArray(catalog.stories) ? catalog.stories : []
  const sources = Array.isArray(catalog.sources) ? catalog.sources : []
  const topics = Array.isArray(catalog.topics) ? catalog.topics : []
  expect(stories.length === expected.stories, 'Catalog has ' + stories.length + ' stories, expected ' + expected.stories)
  expect(sources.length === expected.sources, 'Catalog has ' + sources.length + ' sources, expected ' + expected.sources)
  expect(topics.length > 0, 'Catalog is missing archive topics')
  const storyIds = checkRecords(stories, 'stories')
  checkRecords(sources, 'sources')

  const urlSet = new Set()
  const domainSet = new Set()
  for (const source of sources.filter(Boolean)) {
    if (includesRealText(source.publisher)) domainSet.add(source.publisher.trim().toLowerCase())
    expect(externalHttp(source.url), source.id + ' has an invalid external URL')
    expect(!urlSet.has(source.url), 'Duplicate source URL: ' + source.url)
    urlSet.add(source.url)
  }
  expect(urlSet.size === expected.sources, 'Catalog has ' + urlSet.size + ' unique URLs, expected ' + expected.sources)
  expect(domainSet.size === expected.domains, 'Catalog has ' + domainSet.size + ' publisher domains, expected ' + expected.domains)

  const pages = new Map()
  for (const file of htmlFiles(root)) pages.set(file, checkPage(file))
  for (const source of sources.filter(Boolean)) {
    if (!stableId(source.id) || !externalHttp(source.url)) continue
    const route = '/sources/' + source.id + '/'
    const page = pages.get(fileForRoute(route))
    expect(page?.externalLinks.has(parseAddress(source.url).href), route + ' omits its original source URL')
  }
  const home = pages.get(fileForRoute('/'))
  const find = pages.get(fileForRoute('/find/'))
  expect(home, 'Home page is missing')
  expect(find, 'Find page is missing')
  if (home) {
    for (const id of storyIds) {
      const linked = Array.from(home.links).some(path => path.replace(/\/$/, '') === '/stories/' + id)
      expect(linked, 'Home page does not link to story ' + id)
    }
    expect(Array.from(home.links).some(path => path.replace(/\/$/, '') === '/find') ||
      /\baction\s*=\s*["']\/find\/?["']/i.test(home.markup),
    'Home page needs a direct route into Find')
  }
  if (find) {
    expect(/\bid\s*=\s*["']archive-app["']/i.test(find.markup) ||
      /<(?:form|input)\b[^>]*(?:type\s*=\s*["']search["']|role\s*=\s*["']search["'])/i.test(find.markup),
    'Find page is missing its archive mount or search form')
    expect(find.links.has('/archive.js') || /<script\b[^>]*\btype\s*=\s*["']module["']/i.test(find.markup),
    'Find page does not load its search module')
  }

  const robotsPath = join(root, 'robots.txt')
  expect(isFile(robotsPath), 'robots.txt is missing')
  if (isFile(robotsPath)) {
    const robots = readFileSync(robotsPath, 'utf8')
    expect(/^\s*Allow:\s*\/\s*$/m.test(robots), 'robots.txt does not Allow: /')
    expect(!/^\s*Disallow:\s*\S+/m.test(robots), 'robots.txt contains a Disallow rule')
    expect(robots.includes('Sitemap: https://weekly.kiragulabs.com/sitemap.xml'),
      'robots.txt does not point to the sitemap')
  }

  const sitemapPath = join(root, 'sitemap.xml')
  expect(isFile(sitemapPath), 'sitemap.xml is missing')
  if (isFile(sitemapPath)) {
    const sitemap = readFileSync(sitemapPath, 'utf8')
    const locs = Array.from(sitemap.matchAll(/<loc>([^<]+)<\/loc>/g), match => match[1])
    const expectedPaths = [
      '/',
      '/cinema/',
      '/find/',
      '/about/',
      '/sources/',
      ...stories.filter(story => stableId(story.id)).map(story => '/stories/' + story.id + '/'),
      ...sources.filter(source => stableId(source.id)).map(source => '/sources/' + source.id + '/'),
    ]
    expect(locs.length === expectedPaths.length, 'Sitemap lists ' + locs.length + ' URLs, expected ' + expectedPaths.length)
    for (const path of expectedPaths) {
      const loc = 'https://weekly.kiragulabs.com' + path
      expect(locs.includes(loc), 'Sitemap is missing ' + loc)
      expect(fileForRoute(path), 'Sitemap lists a missing route: ' + path)
    }
    for (const loc of locs) {
      const address = parseAddress(loc)
      expect(address && address.origin === 'https://weekly.kiragulabs.com', 'Sitemap has a non-canonical URL: ' + loc)
      if (address) expect(fileForRoute(address.pathname), 'Sitemap URL does not resolve: ' + loc)
    }
  }

  if (!errors.length) {
    console.log('Verified ' + pages.size + ' HTML pages, ' + stories.length + ' stories, and ' + urlSet.size + ' distinct sources across ' + domainSet.size + ' domains.')
  }
} catch (error) {
  errors.push(error.message)
}

if (errors.length) {
  for (const error of errors.slice(0, 40)) console.error('FAIL: ' + error)
  if (errors.length > 40) console.error('…and ' + (errors.length - 40) + ' more problems.')
  process.exitCode = 1
}
