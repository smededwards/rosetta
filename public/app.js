const form = document.querySelector('#form');
const input = document.querySelector('#url');
const file = document.querySelector('#url-file');
const list = document.querySelector('#library');
const status = document.querySelector('#status');
const result = document.querySelector('#result');
const transcript = document.querySelector('#transcript');
const next = document.querySelector('#next');
const all = document.querySelector('#all');
const clear = document.querySelector('#clear');
const exportButton = document.querySelector('#export');
let items = [], active = null, batching = false, selected = null, timer;

function message(text, error = false) {
  status.hidden = false;
  status.className = `status${error ? ' error' : ''}`;
  status.textContent = text;
}

async function api(url, body) {
  const response = await fetch(url, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

function download(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function render() {
  list.replaceChildren();
  const complete = items.filter(item => item.status === 'complete').length;
  document.querySelector('#count').textContent = `${complete} of ${items.length} complete`;
  const busy = Boolean(active || batching);
  next.disabled = all.disabled = busy || !items.some(item => item.status === 'pending');
  exportButton.disabled = !complete;
  clear.disabled = busy || !items.length;
  for (const item of items) {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.className = 'source';
    label.textContent = item.url;
    const state = document.createElement('small');
    state.textContent = item.status === 'complete' ? `Complete · ${item.provider}` :
      item.status === 'running' ? 'Transcribing…' : item.status === 'failed' ? 'Failed' : 'Waiting';
    row.append(label, state);
    if (item.error) {
      const error = document.createElement('p');
      error.className = 'item-error';
      error.textContent = item.error;
      row.append(error);
    }
    const actions = document.createElement('div');
    actions.className = 'actions';
    function button(text, action, disabled = false) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'quiet';
      el.textContent = text;
      el.disabled = disabled;
      el.addEventListener('click', action);
      actions.append(el);
    }
    if (item.status === 'complete') button('View', () => { selected = item.id; showResult(); });
    else if (item.status !== 'running') {
      button(item.status === 'failed' ? 'Retry locally' : 'Transcribe', () => start(item.id), busy);
      if (item.status === 'failed') button('Try Supadata (uses credits)', () => start(item.id, true), busy);
    }
    row.append(actions);
    list.append(row);
  }
  showResult();
}

function showResult() {
  const item = items.find(entry => entry.id === selected && entry.status === 'complete');
  result.hidden = !item;
  if (!item) return;
  document.querySelector('#result-source').textContent = item.url;
  transcript.textContent = item.text;
}

async function refresh() {
  clearTimeout(timer);
  try {
    const data = await api('/api/library');
    items = data.items;
    active = data.active;
    if (batching && !data.batching) message('Batch finished. Check the library for completed and failed videos.');
    batching = data.batching;
    render();
  } catch (error) { message(error.message, true); }
  if (active || batching) timer = setTimeout(refresh, 2500);
}

async function start(id, supadata = false) {
  try {
    await api(`/api/library/${id}/${supadata ? 'supadata' : 'transcribe'}`, {});
    message(supadata ? 'Supadata is processing this video.' : 'Whisper is processing this video locally.');
    await refresh();
  } catch (error) { message(error.message, true); await refresh(); }
}

file.addEventListener('change', async () => {
  try {
    if (file.files[0]) input.value = await file.files[0].text();
  } catch { message('Could not read the selected file.', true); }
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const data = await api('/api/library', { text: input.value });
    input.value = '';
    file.value = '';
    message(`Added ${data.added} URL(s). Skipped ${data.skipped} duplicate or unsupported URL(s).`);
    await refresh();
  } catch (error) { message(error.message, true); }
});

clear.addEventListener('click', async () => {
  if (!window.confirm('Clear the entire library? This permanently deletes all links and saved transcripts.')) return;
  clear.disabled = true;
  try {
    await api('/api/library/clear', {});
    selected = null;
    message('Library cleared.');
  } catch (error) { message(error.message, true); }
  await refresh();
});

all.addEventListener('click', async () => {
  all.disabled = next.disabled = true;
  try {
    await api('/api/library/transcribe-all', {});
    message('Transcribing waiting videos locally, one at a time. Failed videos will be marked and processing will continue.');
  } catch (error) { message(error.message, true); }
  await refresh();
});

next.addEventListener('click', () => {
  const item = items.find(entry => entry.status === 'pending');
  if (item) start(item.id);
});
function markdown(item) {
  return `## ${item.url}\n\n${item.text}\n`;
}

exportButton.addEventListener('click', () => {
  const text = items.filter(item => item.status === 'complete')
    .map(markdown).join('\n\n---\n\n');
  download(text, 'rosetta-transcripts.md', 'text/markdown;charset=utf-8');
});
document.querySelector('#download').addEventListener('click', () => {
  const item = items.find(entry => entry.id === selected);
  if (item) download(markdown(item), 'rosetta-transcript.md', 'text/markdown;charset=utf-8');
});
document.querySelector('#copy').addEventListener('click', async event => {
  const button = event.currentTarget;
  try {
    await navigator.clipboard.writeText(transcript.textContent);
    button.textContent = 'Copied!';
    setTimeout(() => { button.textContent = 'Copy'; }, 1600);
  } catch { message('Could not copy automatically. Select the transcript and copy it manually.', true); }
});

refresh();
