import {cp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const root = fileURLToPath(new URL('.', import.meta.url));
const dist = join(root, 'dist');
const origin = 'https://weekly.kiragulabs.com';
const catalog = JSON.parse(await readFile(join(root,'catalog/catalog.json'),'utf8'));
const {stories,sources} = catalog;
const sections = [
  ['Must Read','must-read','The stories that put the rest in perspective.'],
  ['News','news','The releases, decisions and rollouts to know about.'],
  ['Entertainment','entertainment','Film, music and things worth watching.'],
  ['Curiosity','curiosity','Unexpected ideas and tools worth a closer look.']
];
const cover = stories.find(story => /riemann/i.test(story.title)) ?? stories[0];
const imageCredits = await readFile(join(root,'web/media/credits.json'),'utf8')
  .then(JSON.parse).catch(() => ({}));
const images = Array.isArray(imageCredits) ? Object.fromEntries(imageCredits.map(i=>[i.key,i])) : imageCredits;
const safe = (v='') => String(v ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const url = (v) => {
  try { const u = new URL(v); return ['https:','http:'].includes(u.protocol) ? safe(u.href) : ''; }
  catch { return ''; }
};
const date = (value) => {
  const match = /^2026-11-(\d{2})$/.exec(value ?? '');
  return match ? `${Number(match[1])} Nov 2026` : safe(value ?? '');
};
const mark = '<span class="wordmark">AI<span class="mark-separator">.</span>Weekly</span>';
const storyHref = (story) => `/stories/${encodeURIComponent(story.id)}/`;
const sourceHref = (source) => `/sources/${encodeURIComponent(source.id)}/`;
const findHref = (s) => `/find/?q=${encodeURIComponent(s)}`;
const detailMap = new Map(sources.map(s=>[s.url,s]));
const pagePath = (path='') => path ? `/${String(path).replace(/^\/|\/$/g,'')}/` : '/';
const canonicalUrl = (path='') => origin + pagePath(path);

function imageEntry(story) {
  const t = story.title.toLowerCase();
  const key = /riemann/.test(t)?'riemann':/grok/.test(t)?'team':/blender|fable/.test(t)?'editing':
    /festival|star weaver/.test(t)?'cinema':/wajo|\bfo\b/.test(t)?'desk':
    /genie/.test(t)?'projector':/suno/.test(t)?'audio':/climate|cop31/.test(t)?'night':
    /chip|amd/.test(t)?'chip':/nairobi/.test(t)?'team':null;
  if (!key && story.shelf==='News' && /siri|apple/i.test(t)) return {...images.desk, key:'desk'};
  return key ? {...images[key==='riemann'?'riemann-portrait':key],key} : null;
}
function art(story, hero=false) {
  const asset = imageEntry(story);
  if (!asset?.url) {
    return hero ? '<div class="hero-art text-art" aria-hidden="true"><span>ζ</span><i></i></div>' : '';
  }
  return `<figure class="${hero ? 'hero-art' : 'story-art'} ${safe(asset.key||'')}">
    <img src="${url(asset.url)}" alt="${safe(asset.alt||'')}" ${hero?'fetchpriority="high"':'loading="lazy"'} decoding="async"${asset.focal?` style="--focal:${safe(asset.focal)}"`:''}>
    ${asset.credit ? `<figcaption>${asset.source ? `<a href="${url(asset.source)}">${safe(asset.credit)}</a>` : safe(asset.credit)}</figcaption>` : ''}
  </figure>`;
}
function shell(title, body, {section, description, archive=false, path=''}={}) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safe(title==='AI Weekly' ? title : title+' · AI Weekly')}</title>
<meta name="description" content="${safe(description ?? 'An independent weekly program for what changed in AI.')}">
<meta name="robots" content="index,follow">
<link rel="canonical" href="${safe(canonicalUrl(path))}">
<meta name="theme-color" content="#f8f2e9">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/site.css"><link rel="stylesheet" href="/edition-switch.css">
${archive ? '<link rel="stylesheet" href="/archive.css"><script type="module" src="/archive.js"></script>' : ''}
</head><body>
<a class="skip" href="#main">Skip to content</a>
<header class="mast"><div class="mast-inner">
  <a class="brand" href="/" aria-label="AI Weekly home">${mark}</a>
  <nav aria-label="Sections">${sections.map(([label,slug])=>`<a href="/#${slug}" ${section===label?'aria-current="location"':''}>${label}</a>`).join('')}</nav>
  <form class="site-find" role="search" aria-label="Site search" action="/find/">
    <label class="sr-only" for="mast-query">Search AI Weekly</label>
    <input id="mast-query" type="search" name="q" placeholder="Search stories &amp; sources">
    <button aria-label="Search"><span class="search-icon" aria-hidden="true"></span></button>
  </form>
</div></header>
<main id="main">${body}</main>
<footer class="foot"><div class="wrap foot-inner"><a href="/" class="brand" aria-label="AI Weekly home">${mark}</a>
<div><a href="/find/?view=sources">Source archive</a><a href="/about/">How we source stories</a></div></div></footer>
</body></html>`;
}
function card(story, illustrated) {
  const image = illustrated ? art(story) : '';
  return `<article class="tile${image?' tile-image':''}">
    ${image}
    <div class="tile-text"><p class="meta">${safe(story.dateLabel)||date(story.date)}</p>
    <h3><a href="${storyHref(story)}">${safe(story.title)}</a></h3>
    <p>${safe(story.summary)}</p></div>
  </article>`;
}
function shelfCards(label) {
  const selected = stories.filter(story=>story.shelf===label&&story.id!==cover.id&&!frontPicks.includes(story));
  const lead = selected.find(story=>imageEntry(story)?.url);
  return (lead ? [lead,...selected.filter(story=>story!==lead)] : selected)
    .map(story=>card(story,story===lead)).join('');
}
const frontPicks = ['News', 'Entertainment'].map(label => stories.find(story => story.shelf === label)).filter(Boolean);

function editionSwitch(current) {
  const links = [['Editorial','/'], ['Cinema','/cinema/']];
  return `<nav class="edition-switch" aria-label="Non-clutter toggle">${links.map(([label,path])=>
    `<a href="${path}"${label===current?' aria-current="page"':''}>${label}</a>`).join('')}</nav>`;
}
async function cinemaEdition() {
  return (await readFile(join(root,'editions/cinema.html'),'utf8'))
    .replace('<title>AI Weekly</title>', '<title>AI Weekly · Cinema edition</title>')
    .replace('href="/site.css"', 'href="/cinema.css"><link rel="stylesheet" href="/edition-switch.css"')
    .replace('</div></header>', `</div><div class="wrap cinema-switch">${editionSwitch('Cinema')}</div></header>`);
}

function home() {
  return shell('AI Weekly', `<div class="screen">
  <div class="wrap">
  <div class="issue"><span>November edition <time datetime="2026-11-24">1–24 November 2026</time></span>${editionSwitch('Editorial')}</div>
  <div class="front-page">
  <section class="feature" aria-labelledby="lead-title">
    <div class="hero-copy"><p class="eyebrow">Cover story</p><h1 id="lead-title"><a href="${storyHref(cover)}">${safe(cover.title)}</a></h1>
    <p class="hero-deck">An AI-assisted proof answers a question about prime numbers that stood for more than a century. Independent checks confirmed the formal proof.</p></div>
    ${art(cover,true)}
  </section>
  <aside class="front-picks" aria-labelledby="front-picks-heading">
    <h2 id="front-picks-heading">Also in this edition</h2>
    ${frontPicks.map(story=>`<article><a class="meta" href="/#${sections.find(([label])=>label===story.shelf)[1]}">${safe(story.shelf)}</a><h3><a href="${storyHref(story)}">${safe(story.title)}</a></h3></article>`).join('')}
  </aside>
  </div></div></div>
  <div class="wrap edition">
  ${sections.map(([label,slug,deck])=>`<section class="shelf" id="${slug}" aria-labelledby="${slug}-heading">
      <div class="shelf-head"><div><h2 id="${slug}-heading">${label}</h2><p>${deck}</p></div>
    </div><div class="tiles">${shelfCards(label)}</div></section>`).join('')}
  <section class="archive-call"><div><h2>Source archive</h2><p>${sources.length} sources across ${new Set(sources.map(s=>s.publisher)).size} domains, searchable by title, publisher and topic.</p></div><a class="primary" href="/find/?view=sources">Browse the source archive</a></section>
  </div>`);
}
function relatedTags(topics=[]) {
  return topics.length ? `<ul class="topics" aria-label="Related topics">${topics.map(t=>`<li><a href="/find/?topic=${encodeURIComponent(t)}">${safe(t)}</a></li>`).join('')}</ul>` : '';
}
function editorialSources(story) {
  const primary = story.sources?.filter(s=>url(s.url)) ?? [];
  return primary.map((s,i)=>{
    const match = detailMap.get(s.url);
    const host = new URL(s.url).hostname.replace(/^www\./,'');
    return `<li><div><span class="source-kind">${safe(s.role || (i===0?'Lead source':'Further reading'))}</span><a href="${url(s.url)}">${safe(s.title||host)}</a></div>
    <div class="source-meta">${safe(host)}${match?` · <a href="${sourceHref(match)}">Source record</a>`:''}</div></li>`;
  }).join('');
}
function story(story) {
  const more = [...new Set((Array.isArray(story.details)?story.details:[story.details]).filter(Boolean))].filter(x=>x!==story.summary&&x!==story.why);
  const elsewhere = stories.filter(x=>x.shelf===story.shelf&&x.id!==story.id).slice(0,3);
  return shell(story.title,`<article class="wrap story-page">
    <div class="article-top"><div class="crumb"><a href="/">The edition</a><span>/</span><a href="/#${sections.find(([s])=>s===story.shelf)?.[1]??'news'}">${safe(story.shelf)}</a></div>
    <h1>${safe(story.title)}</h1><p class="standfirst">${safe(story.summary)}</p>
    <p class="meta">${safe(story.dateLabel)||date(story.date)}${story.status ? ' · '+safe(story.status):''}</p></div>
    ${imageEntry(story)?.key==='riemann'?art(story):''}
    <div class="article-body"><section><h2>Why it matters</h2><p>${safe(story.why||story.summary)}</p></section>
    ${more.length?`<details class="depth"><summary>Look closer</summary>${more.map(x=>`<p>${safe(x)}</p>`).join('')}</details>`:''}
    <section class="evidence" aria-labelledby="evidence-title"><h2 id="evidence-title">Sources</h2>
    <ul class="evidence-list">${editorialSources(story)}</ul></section>
    ${relatedTags(story.topics)}</div>
    <aside class="related"><h2>More from ${safe(story.shelf)}</h2><ul>${elsewhere.map(s=>`<li><a href="${storyHref(s)}">${safe(s.title)}</a></li>`).join('')}</ul></aside>
    </article>`, {section:story.shelf,description:story.summary,path:`stories/${story.id}`});
}
function source(row) {
  const matching = stories.filter(s=>s.sources?.some(x=>x.url===row.url));
  return shell(row.title,`<article class="wrap story-page source-page">
  <div class="article-top"><div class="crumb"><a href="/find/?view=sources">Source archive</a><span>/</span><a href="${findHref(row.publisher)}">${safe(row.publisher)}</a></div>
  <p class="eyebrow">Source record</p><h1>${safe(row.title)}</h1>
  <p class="standfirst">${safe(row.publisher)}</p></div>
  <div class="article-body"><dl class="record">
    <div><dt>Date</dt><dd>${date(row.date)}${row.dateBasis?' · '+safe(row.dateBasis):''}</dd></div>
    <div><dt>Review status</dt><dd>${safe(row.status||'Indexed source')}</dd></div>
    ${row.evidence?`<div><dt>Evidence</dt><dd>${safe(row.evidence)}</dd></div>`:''}
  </dl>
  ${row.note?`<p class="source-note">${safe(row.note)}</p>`:''}
  <a class="primary" href="${url(row.url)}">Open original at ${safe(row.publisher)}</a>
  ${matching.length?`<section class="evidence"><h2>In the edition</h2><ul class="evidence-list">${matching.map(s=>`<li><a href="${storyHref(s)}">${safe(s.title)}</a></li>`).join('')}</ul></section>`:''}
  ${relatedTags(row.topics)}
  </div></article>`,{description:`Source record from ${row.publisher} in the AI Weekly archive.`,path:`sources/${row.id}`});
}
async function page(path,html) {
  const dir=join(dist,path); await mkdir(dir,{recursive:true});
  await writeFile(join(dir,'index.html'),html);
}
if (!stories.length || !sources.length) throw new Error('Missing catalog content');
await rm(dist,{force:true,recursive:true}); await mkdir(dist,{recursive:true});
await cp(join(root,'web'),dist,{recursive:true});
await writeFile(join(dist,'catalog.json'),JSON.stringify(catalog));
await Promise.all([
  page('',home()),
  page('cinema',await cinemaEdition()),
  page('find',shell('Find', '<div id="archive-app"><p>Loading the archive…</p><noscript><p>JavaScript is required for search. <a href="/sources/">Browse the source index</a>.</p></noscript></div>',{archive:true,path:'find'})),
  page('about',shell('How we source stories',`<article class="wrap story-page"><div class="article-top"><p class="eyebrow">About the edition</p><h1>How we source stories</h1><p class="standfirst">What changed in AI, why it matters, and where you can check it yourself.</p></div><div class="article-body"><h2>The edition</h2><p>We pick 24 developments and write short explanations in plain English. Our links take you to release notes, research, reporting, or a creator’s original work. We identify demonstrations, proposals, and limited access where those distinctions matter.</p><h2>The source archive</h2><p>Indexed records include original reporting, announcements, and leads gathered for further checking. Each record states how it was dated and classed in the research. Several sources can cover one event.</p><p><a href="/find/?view=sources">Find a source</a></p></div></article>`,{path:'about'})),
  page('sources',shell('Source index',`<div class="wrap simple-index"><h1>Source index</h1><p><a href="/find/?view=sources">Search and filter sources</a></p><ul>${sources.map(s=>`<li><a href="${sourceHref(s)}">${safe(s.title)}</a> · ${safe(s.publisher)}</li>`).join('')}</ul></div>`,{path:'sources'})),
  ...stories.map(s=>page(`stories/${s.id}`,story(s))),
  ...sources.map(s=>page(`sources/${s.id}`,source(s)))
]);
const sitemapPaths = [
  '',
  'cinema',
  'find',
  'about',
  'sources',
  ...stories.map(s=>`stories/${s.id}`),
  ...sources.map(s=>`sources/${s.id}`)
];
await writeFile(join(dist,'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
await writeFile(join(dist,'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapPaths.map(path=>`  <url><loc>${canonicalUrl(path)}</loc></url>`).join('\n')}\n</urlset>\n`);
console.log(`Built ${stories.length} stories, ${sources.length} source pages, ${new Set(sources.map(s=>s.publisher)).size} domains`);
