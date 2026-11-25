const views = ['all', 'stories', 'sources'];
const pageSize = 24;
const stopWords = new Set(['a', 'an', 'and', 'for', 'in', 'of', 'on', 'the', 'to']);
const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function normalize(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{Mark}/gu, '')
    .toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, ' ').trim();
}

function indexRecord(record, kind, relatedLabels) {
  const headline = normalize(record.title);
  const keyFields = normalize(kind === 'stories'
    ? [record.title, ...(record.aliases ?? []), record.shelf].join(' ')
    : [record.title, record.publisher, record.family].join(' '));
  const otherFields = normalize([
    ...(record.topics ?? []), record.shelf, record.summary, record.why,
    record.details, record.evidence, record.note, record.status, record.url,
    ...(record.sources ?? []).flatMap(({ title, url }) => [title, url]),
  ].filter(Boolean).join(' '));
  return {
    record,
    headline,
    keyFields,
    otherFields,
    keyWords: new Set(keyFields.split(' ')),
    otherWords: new Set(otherFields.split(' ')),
    relatedWords: new Set(normalize(relatedLabels.join(' ')).split(' ')),
  };
}

function indexCatalog({ stories, sources }) {
  const sourcesById = new Map(sources.map((source) => [source.id, source]));
  const storyLabelsBySource = new Map();
  const storyEntries = stories.map((story) => {
    const sourceIds = new Set([
      ...(story.relatedSourceIds ?? []),
      ...(story.sources ?? []).map(({ sourceId }) => sourceId),
    ]);
    const sourceLabels = [];
    for (const sourceId of sourceIds) {
      const source = sourcesById.get(sourceId);
      if (!source) continue;
      sourceLabels.push(source.title, source.family);
      const labels = storyLabelsBySource.get(sourceId) ?? [];
      labels.push(story.title, ...(story.aliases ?? []));
      storyLabelsBySource.set(sourceId, labels);
    }
    return indexRecord(story, 'stories', sourceLabels);
  });
  return {
    stories: storyEntries,
    sources: sources.map((source) => indexRecord(source, 'sources', storyLabelsBySource.get(source.id) ?? [])),
  };
}

function wordWeight(term, words) {
  if (words.has(term)) return 4;
  if (term.length < 3) return 0;
  for (const word of words) {
    if (word.startsWith(term)) return 2;
  }
  return 0;
}

function score(entry, phrase, queryWords) {
  let total = 0;
  for (const term of queryWords) {
    const weight = Math.max(
      wordWeight(term, entry.keyWords) * 3,
      wordWeight(term, entry.otherWords),
      wordWeight(term, entry.relatedWords) / 2,
    );
    if (!weight) return 0;
    total += weight;
  }
  if (entry.headline.includes(phrase)) total += 18;
  else if (entry.keyFields.includes(phrase)) total += 8;
  else if (entry.otherFields.includes(phrase)) total += 3;
  return total;
}

function search(entries, state) {
  const topicEntries = state.topic === 'unclassified'
    ? entries.filter(({ record }) => !record.topics?.length)
    : entries.filter(({ record }) => !state.topic || record.topics?.includes(state.topic));
  const phrase = normalize(state.q);
  if (!phrase) return state.q ? [] : topicEntries.map(({ record }) => record);
  const words = phrase.split(' ');
  const meaningful = words.filter((word) => !stopWords.has(word));
  const queryWords = [...new Set(meaningful.length ? meaningful : words)];
  return topicEntries.map((entry, index) => ({
    record: entry.record,
    relevance: score(entry, phrase, queryWords),
    index,
  })).filter(({ relevance }) => relevance > 0)
    .sort((first, second) => second.relevance - first.relevance || first.index - second.index)
    .map(({ record }) => record);
}

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function routeFor(kind, record) {
  return `/${kind}/${encodeURIComponent(record.id)}/`;
}

function recordDate(record) {
  if (record.dateLabel) return record.dateLabel;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(record.date ?? '')) return record.date ?? '';
  const date = new Date(`${record.date}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? record.date : dateFormat.format(date);
}

function resultItem(kind, record) {
  const item = makeElement('li', 'archive-result');
  const metadata = kind === 'stories'
    ? [record.shelf, recordDate(record)]
    : [record.publisher, recordDate(record), record.status];
  item.append(makeElement('p', 'archive-result__meta', metadata.filter(Boolean).join(' · ')));
  const headline = makeElement('h3', 'archive-result__title');
  const link = makeElement('a', '', record.title);
  link.href = routeFor(kind, record);
  headline.append(link);
  item.append(headline);
  if (kind === 'stories' && record.summary) {
    item.append(makeElement('p', 'archive-result__deck', record.summary));
  }
  return item;
}

function buildStateLink(base, next, label, className) {
  const url = new URL(base, location.origin);
  if (next.q) url.searchParams.set('q', next.q);
  if (next.view !== 'all') url.searchParams.set('view', next.view);
  if (next.topic) url.searchParams.set('topic', next.topic);
  if (next.page > 1) url.searchParams.set('page', String(next.page));
  const a = makeElement('a', className, label);
  a.href = url;
  a.dataset.archiveState = '';
  return a;
}

function readState(knownTopics) {
  const params = new URLSearchParams(location.search);
  const view = params.get('view');
  const topic = params.get('topic');
  const page = Number(params.get('page') ?? '1');
  return {
    q: (params.get('q') ?? '').trim().slice(0, 160),
    view: views.includes(view) ? view : 'all',
    topic: knownTopics.includes(topic) || topic === 'unclassified' ? topic : '',
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

function addGroup(container, records, kind, state, archivePath) {
  const section = makeElement('section', 'archive-group');
  const heading = makeElement('h2', 'archive-group__heading', kind === 'stories' ? 'Stories' : 'Sources');
  heading.id = `archive-${kind}-results`;
  heading.tabIndex = -1;
  section.setAttribute('aria-labelledby', heading.id);
  const header = makeElement('div', 'archive-group__header');
  header.append(heading);

  const preview = state.view === 'all';
  const limit = preview ? (kind === 'stories' ? 5 : 10) : pageSize;
  const pages = Math.max(1, Math.ceil(records.length / limit));
  const page = preview ? 1 : Math.min(state.page, pages);
  if (preview && records.length > limit) {
    header.append(buildStateLink(archivePath, { ...state, view: kind, page: 1 }, `See all ${records.length}`, 'archive-text-link'));
  }
  section.append(header);
  const list = makeElement('ul', 'archive-results');
  for (const record of records.slice((page - 1) * limit, page * limit)) {
    list.append(resultItem(kind, record));
  }
  section.append(list);
  if (!preview && pages > 1) {
    const pagination = makeElement('nav', 'archive-pagination');
    pagination.setAttribute('aria-label', `${heading.textContent} result pages`);
    if (page > 1) pagination.append(buildStateLink(archivePath, { ...state, page: page - 1 }, 'Previous', 'archive-text-link'));
    pagination.append(makeElement('span', '', `Page ${page} of ${pages}`));
    if (page < pages) pagination.append(buildStateLink(archivePath, { ...state, page: page + 1 }, 'Next', 'archive-text-link'));
    section.append(pagination);
  }
  container.append(section);
}

function buildArchive(root, data) {
  const topicNames = data.topics ?? [];
  const archivePath = location.pathname;
  const entries = indexCatalog(data);
  const publishers = new Set(data.sources.map((source) => source.publisher).filter(Boolean));

  const header = makeElement('header', 'archive-header');
  const intro = makeElement('div', 'archive-inner');
  const title = makeElement('h1', 'archive-title', root.dataset.title || 'Find');
  const subtitle = makeElement('p', 'archive-intro',
    `Search ${data.stories.length} stories and ${data.sources.length} sources across ${publishers.size} domains.`);
  const form = makeElement('form', 'archive-form');
  form.action = archivePath;
  form.setAttribute('role', 'search');
  form.setAttribute('aria-label', 'Archive search');

  const termField = makeElement('div', 'archive-field');
  const termLabel = makeElement('label', '', 'Search stories and sources');
  termLabel.htmlFor = 'archive-query';
  const termInput = makeElement('input', 'archive-query');
  termInput.id = 'archive-query';
  termInput.name = 'q';
  termInput.type = 'search';
  termInput.placeholder = 'Try “AI agents” or “Grok”';
  termInput.maxLength = 160;
  termField.append(termLabel, termInput);

  const topicField = makeElement('div', 'archive-field');
  const topicLabel = makeElement('label', '', 'Topic');
  topicLabel.htmlFor = 'archive-topic';
  const topicSelect = makeElement('select', 'archive-topic');
  topicSelect.name = 'topic';
  topicSelect.id = 'archive-topic';
  topicSelect.add(new Option('All topics', ''));
  for (const topic of topicNames) topicSelect.add(new Option(topic, topic));
  topicSelect.add(new Option('Unclassified sources', 'unclassified'));
  topicField.append(topicLabel, topicSelect);

  const submit = makeElement('button', 'archive-submit', 'Search');
  submit.type = 'submit';
  form.append(termField, topicField, submit);
  intro.append(title, subtitle, form);
  header.append(intro);

  const body = makeElement('div', 'archive-body');
  const contents = makeElement('div', 'archive-inner');
  const controls = makeElement('div', 'archive-controls');
  const filters = makeElement('nav', 'archive-views');
  filters.setAttribute('aria-label', 'Result type');
  const summary = makeElement('p', 'archive-result-count');
  summary.setAttribute('role', 'status');
  controls.append(filters, summary);
  const results = makeElement('div', 'archive-content');
  results.tabIndex = -1;
  contents.append(controls, results);
  body.append(contents);
  root.replaceChildren(header, body);

  let state = readState(topicNames);

  function render() {
    termInput.value = state.q;
    topicSelect.value = state.topic;
    const matches = {
      stories: search(entries.stories, state),
      sources: search(entries.sources, state),
    };
    const storyCount = matches.stories.length;
    const sourceCount = matches.sources.length;
    const counts = {
      stories: `${storyCount} ${storyCount === 1 ? 'story' : 'stories'}`,
      sources: `${sourceCount} ${sourceCount === 1 ? 'source' : 'sources'}`,
    };
    const descriptions = {
      all: `${counts.stories} · ${counts.sources}`,
      stories: counts.stories,
      sources: counts.sources,
    };
    summary.textContent = descriptions[state.view];
    filters.replaceChildren();
    for (const [view, label] of [['all', 'All'], ['stories', 'Stories'], ['sources', 'Sources']]) {
      const filter = buildStateLink(archivePath, { ...state, view, page: 1 }, label, 'archive-view');
      const count = view === 'all' ? storyCount + sourceCount : matches[view].length;
      filter.append(makeElement('span', 'archive-view__count', String(count)));
      filter.setAttribute('aria-label', `${label}, ${count} ${count === 1 ? 'result' : 'results'}`);
      if (state.view === view) filter.setAttribute('aria-current', 'page');
      filters.append(filter);
    }
    const kinds = state.view === 'all' ? ['stories', 'sources'] : [state.view];
    results.replaceChildren();
    for (const kind of kinds) {
      if (matches[kind].length) addGroup(results, matches[kind], kind, state, archivePath);
    }
    if (state.q && state.view === 'all' && !storyCount && sourceCount) {
      results.prepend(makeElement('p', 'archive-source-note', 'No edited stories match. Browse the relevant source coverage below.'));
    }
    if (!results.childElementCount) {
      const empty = makeElement('div', 'archive-empty');
      empty.append(makeElement('h2', '', 'No matches'));
      const otherView = state.view === 'stories' ? 'sources' : 'stories';
      if (state.view !== 'all' && matches[otherView].length) {
        empty.append(buildStateLink(archivePath, { ...state, view: otherView, page: 1 },
          `Show ${descriptions[otherView]}`, 'archive-text-link'));
      } else {
        empty.append(makeElement('p', '', 'Try a shorter query or search all topics.'));
      }
      const clear = { q: '', view: 'all', topic: '', page: 1 };
      empty.append(buildStateLink(archivePath, clear, 'Clear search and filters', 'archive-text-link'));
      results.append(empty);
    }
  }

  function navigate(url, focusTarget) {
    if (url === location.href) return;
    history.pushState(null, '', url);
    state = readState(topicNames);
    render();
    if (focusTarget === 'results') {
      (results.querySelector('.archive-group__heading') ?? results).focus();
    } else if (focusTarget === 'view') {
      filters.querySelector('[aria-current]')?.focus();
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const next = { ...state, view: 'all', q: termInput.value.trim(), topic: topicSelect.value, page: 1 };
    navigate(buildStateLink(archivePath, next, '').href, 'results');
  });
  topicSelect.addEventListener('change', () => {
    const next = { ...state, q: termInput.value.trim(), topic: topicSelect.value, page: 1 };
    navigate(buildStateLink(archivePath, next, '').href);
  });
  root.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-archive-state]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(link.href, link.classList.contains('archive-view') ? 'view' : 'results');
  });
  window.addEventListener('popstate', () => {
    state = readState(topicNames);
    render();
  });
  render();
}

const root = document.querySelector('#archive-app');
if (root) {
  const message = makeElement('p', 'archive-loading', 'Loading the archive…');
  message.setAttribute('role', 'status');
  root.replaceChildren(message);
  fetch(root.dataset.catalogUrl || '/catalog.json')
    .then((response) => {
      if (!response.ok) throw new Error('Archive request failed');
      return response.json();
    })
    .then((data) => buildArchive(root, data))
    .catch(() => {
      message.textContent = 'The archive could not load. Refresh to try again.';
      const button = makeElement('button', 'archive-submit', 'Refresh');
      button.type = 'button';
      button.addEventListener('click', () => location.reload());
      root.replaceChildren(message, button);
    });
}
