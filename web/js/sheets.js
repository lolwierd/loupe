// Dialogs: every write that sends something somewhere (a review, a commit, a push, a pull request) opens as one dialog in the middle of the window. One column, sized to what you write: the title says
// what will happen once the daemon has read it, the body is what you write, and the footer says where it goes,
// beside the button that sends it. The button runs exactly that preview's guard; change anything and the preview is
// read again first.
import { S, $, $$, esc, h, api, wsApi, I, toast, plural, pref } from './core.js';
import { statusGlyph } from './cards.js';
import { icon, spark } from './pixel.js';
import { md } from './md.js';
import { preview, run } from './actions.js';
import { armRoll, rollNext } from './acts.js';
import { flipCommitId } from './receipt.js';
import { hooks } from './hooks.js';
import './plate.js'; // what opens over the page pulls a plate of it
import { modelKind, runBtn, runOf } from './ui.js';
import { reviewEventBlock } from './review-state.js';

// ------------------------------------------------------------------ the branch, read from git (checkouts only)
let loading = null;
export async function loadShip(force = false, again = true) {
  if (S.ws?.kind !== 'local') { loading = null; S.ship = null; return null; }
  if (loading && loading.id === S.id && !force) return loading.promise;
  const request = loading = { id: S.id };
  const current = () => loading === request && request.id === S.id;
  request.promise = api(wsApi('/ship')).then((st) => {
    if (!current()) return S.ship;
    S.ship = st;
    S.shipSel ||= new Set();
    const known = S.shipKnown ||= new Set();
    // new files start picked, but not under an open commit sheet, whose list was drawn without them: they are picked when
    // it next opens
    if (cur?.kind !== 'commit') for (const f of st.wip) if (!known.has(f.path)) { known.add(f.path); S.shipSel.add(f.path); }
    const paths = new Set(st.wip.map((f) => f.path));
    for (const p of S.shipSel) if (!paths.has(p)) S.shipSel.delete(p);
    return st;
  }).catch((e) => { if (current()) S.ship = { error: e.message }; return S.ship; }).finally(() => {
    if (!current()) return;
    loading = null; hooks.shipChanged?.();
    // read before the daemon had GitHub's answer, which the page has now (it landed while this was on its way): once more
    if (again && S.ship?.githubRead === false && S.github?.at) loadShip(true, false);
  });
  return request.promise;
}
const picked = () => (S.ship?.wip || []).filter((f) => S.shipSel.has(f.path)).map((f) => f.path);

// ------------------------------------------------------------------ parts
// A commit message is one string (subject, blank line, body); the dialog edits the two halves apart.
const splitMsg = (m = '') => { const i = m.indexOf('\n'); return i < 0 ? [m, ''] : [m.slice(0, i), m.slice(i + 1).replace(/^\n/, '')]; };
const joinMsg = (subj, body) => (body.trim() ? `${subj}\n\n${body}` : subj);
// the subject against git's 72 columns: the first line is what every log and PR list shows
const countText = (subj) => `${subj.length}/72`;
const pxbox = (attrs, on) => `<input type="checkbox" class="pxcb" ${attrs}${on ? ' checked' : ''}><span class="pxbox" aria-hidden="true">${icon('check', '--on-act')}</span>`;
const pxcheck = (id, on, label) => `<label class="pxl">${pxbox(`id="${id}"`, on)}<span>${esc(label)}</span></label>`;
const draftRun = () => ({ model: pref.get('draftModel', S.app.defaults.briefModel), effort: pref.get('draftEffort', 'low') });
// the model first, then what it does, as beside every send button and Regenerate
const writeBtn = (what) => `<span class="wpair">${runBtn(draftRun(), { purpose: 'draft' })}<button class="btn ghost sm wbtn" data-sh="draft" data-what="${what}" title="Draft from the change, in this repository's style"><span>Write it</span></button></span>`;
// the isolate keeps a leading dot or slash where it is when the list cuts a long path at its left (a .github path would otherwise
// show its dot at the end), and unlike an invisible mark in the text it leaves a copied path clean
const splitPath = (p) => { const k = p.lastIndexOf('/'); return `<bdi dir="ltr"><span class="d">${esc(p.slice(0, k + 1))}</span>${esc(p.slice(k + 1))}</bdi>`; };
function filesHTML() {
  const st = S.ship;
  return `<section class="part"><div class="sh"><span>Files</span><span class="n" id="shn">${picked().length} of ${st.wip.length}</span><span class="sp"></span><button class="link" data-sh="all">All</button><button class="link" data-sh="none">None</button></div>` +
    `<div class="flist">${st.wip.map((f) => `<label class="frow">${pxbox(`data-sp="${esc(f.path)}"`, S.shipSel.has(f.path))}${statusGlyph(f)}<span class="p" title="${esc(f.path)}">${splitPath(f.path)}</span><span class="num"><span class="add">+${f.added}</span><span class="del">−${f.deleted}</span></span></label>`).join('')}</div></section>`;
}
function commitsHTML() {
  const cs = S.ws?.commits || [];
  if (!cs.length) return '';
  return `<section class="part"><div class="sh"><span>Commits</span><span class="n">${cs.length}</span></div>` +
    `<div class="clist">${cs.slice(0, 12).map((c) => `<div class="crow"><span class="sha">${esc(c.short.slice(0, 7))}</span><span class="s" title="${esc(c.subject)}">${esc(c.subject)}</span></div>`).join('')}${cs.length > 12 ? `<div class="crow more"><span></span><span>and ${cs.length - 12} more</span></div>` : ''}</div></section>`;
}

// what goes with a review: said again whenever GitHub's copy of your pending review changes, so the count beside the
// button is the count that will be sent
const pendingNote = () => { const n = S.github?.pending?.comments?.length || 0; return n ? `${plural(n, 'comment')} on lines go${n === 1 ? 'es' : ''} with it: your pending review on GitHub.` : 'No comments on lines yet: select lines and press c to add one.'; };
// ------------------------------------------------------------------ the dialogs
const EVENTS = [['COMMENT', 'Comment'], ['REQUEST_CHANGES', 'Request changes'], ['APPROVE', 'Approve']];
const reviewDraft = () => S.reviewDraft ?? S.github?.pending?.body ?? '';
// How hard each write is to undo, which is how heavy the tone screen behind its dialog is: a commit stays on this
// machine and can be amended; the rest go where other people read them; a push that overwrites the remote is
// destructive, for as long as its latest preview says it will (refresh() sets it again on every preview).
const WEIGHT = { commit: 'local', close: 'local', review: 'public', push: 'public', openpr: 'public', stacklink: 'public' };
const overwrites = (c) => c.kind === 'push' && (c.pv?.needsForce || c.pv?.tone === 'danger');
const weightOf = (c) => (overwrites(c) ? 'destructive' : WEIGHT[c.kind] || 'public');
const SHEETS = {
  review: {
    title: (c) => { const n = S.github?.number || S.ws?.pr?.number, repo = S.github?.repoFull || S.ws?.repoFull, f = n && repo ? `${repo}#${n}` : 'the pull request'; return c.opts.event === 'APPROVE' ? `Approve ${f}` : `${EVENTS.find(([e]) => e === c.opts.event)?.[1] || 'Comment'} on ${f}`; }, focus: 'textarea',
    idle: (c) => EVENTS.find(([e]) => e === c.opts.event)?.[1] || 'Submit',
    form(c) {
      return `<div class="seg verdict" id="shev" role="group" aria-label="Verdict">${EVENTS.map(([e, l]) => {
        const block = reviewEventBlock(S.github?.pr, e);
        const label = block && !S.github?.pr?.viewerIsAuthor ? (e === 'APPROVE' ? 'Approved' : 'Changes requested') : l;
        return `<button data-ev="${e}" aria-pressed="${c.opts.event === e}"${block ? ` disabled title="${esc(block)}"` : ''}>${label}</button>`;
      }).join('')}</div>` +
        `<div class="box"><textarea class="body prose" rows="6" data-f="reviewDraft" placeholder="What you think of the change as a whole. GitHub needs it for Comment and Request changes." aria-label="Review summary">${esc(reviewDraft())}</textarea></div>` +
        `<p class="note" id="shrn">${esc(pendingNote())}</p>`;
    },
    bind(c, el) {
      el.querySelector('#shev').addEventListener('click', (e) => {
        const b = e.target.closest('[data-ev]'); if (!b || b.disabled) return;
        c.opts.event = b.dataset.ev;
        for (const x of $$('#shev button', el)) x.setAttribute('aria-pressed', String(x === b));
        $('#sht', el).textContent = titleOf(c);
        refreshSoon();
      });
    },
    payload: (c) => ({ event: c.opts.event, body: reviewDraft(), displayedHead: c.opts.displayedHead, pendingBody: c.opts.pendingBody }),
    after(r, c, payload) { S.reviewDraft = undefined; if (payload.event === 'APPROVE') hooks.stamp?.({ head: r.head, at: Date.now() }); },
  },
  commit: {
    title: () => `${S.shipAmend ? 'Amend the last commit' : `Commit ${plural(picked().length, 'file')}`} on ${(S.shipBranch || '').trim() || S.ship?.branch || 'this branch'}`, focus: '[data-m="subj"]',
    idle: () => (S.shipAmend ? 'Amend' : `Commit ${plural(picked().length, 'file')}`),
    form() {
      const st = S.ship, [subj, body] = splitMsg(S.shipMsg || '');
      return (st.onDefault ? `<label class="labeled"><span class="sh">New branch</span><input class="field mono" data-f="shipBranch" placeholder="You are on ${esc(st.branch)}: name a branch to commit on" value="${esc(S.shipBranch || '')}" autocomplete="off" spellcheck="false"></label>` : '') +
        `<div class="box msg"><div class="subjrow"><input class="subj" data-m="subj" placeholder="Subject: what this commit does" value="${esc(subj)}" autocomplete="off" aria-label="Subject"><span class="cnt${subj.length > 72 ? ' over' : ''}" id="shcnt" title="The subject line against git's 72 columns">${countText(subj)}</span></div>` +
        `<textarea class="body" data-m="body" rows="5" placeholder="Why, if the subject does not say it" aria-label="Body">${esc(body)}</textarea></div>` +
        `<div class="tools">${writeBtn('commit')}<span class="sp"></span>${pxcheck('shamend', S.shipAmend, 'Amend the last commit')}</div>` +
        filesHTML();
    },
    bind(c, el) {
      el.addEventListener('change', (e) => {
        const cb = e.target.closest('[data-sp]');
        if (cb) { cb.checked ? S.shipSel.add(cb.dataset.sp) : S.shipSel.delete(cb.dataset.sp); countFiles(); refreshSoon(); }
        if (e.target.id === 'shamend') { S.shipAmend = e.target.checked; refreshSoon(); }
      });
    },
    payload: () => ({ paths: picked(), message: S.shipMsg || '', amend: !!S.shipAmend, branch: S.shipBranch || '' }),
    async after() { S.shipMsg = ''; S.shipAmend = false; S.shipBranch = ''; S.shipKnown = new Set(); await loadShip(true); },
  },
  push: {
    title: () => `Push ${S.ship?.branch || 'this branch'}`, idle: () => 'Push',
    // what a push is: this branch to that one, and the commits that go, as a route and a list rather than a sentence
    body(pv) {
      const r = pv.route; if (!r) return null;
      const list = pv.commits || [], total = Math.max(r.sending || 0, list.length), more = total - Math.min(list.length, 12);
      return `<div class="route"><code class="chip" title="This branch">${esc(r.from)}</code><span class="arr" aria-hidden="true">→</span><code class="chip" title="On the remote">${esc(r.to)}</code>${r.fresh ? '<span class="pill">new</span>' : ''}</div>` +
        (list.length ? `<section class="part"><div class="sh"><span>Commits</span><span class="n">${total}</span></div><div class="clist">${list.slice(0, 12).map((c) => `<div class="crow"><span class="sha">${esc(c.sha)}</span><span class="s" title="${esc(c.subject)}">${esc(c.subject)}</span></div>`).join('')}${more > 0 ? `<div class="crow more"><span></span><span>and ${more} more</span></div>` : ''}</div></section>` : '') +
        (pv.items || []).slice(1).map((x) => `<p class="note">${esc(x)}</p>`).join('');
    },
    payload: (c) => ({ force: !!c.opts.force }),
    async after() { await loadShip(true); },
  },
  openpr: {
    title: () => `Open a ${pref.get('prDraft', true) ? 'draft ' : ''}pull request${S.ship?.repo ? ` on ${S.ship.repo}` : ''}`, focus: '[data-f="prTitle"]',
    idle: () => (pref.get('prDraft', true) ? 'Open draft' : 'Open'),
    form() {
      const st = S.ship, base = S.prBase || st.base || '';
      return `<div class="route"><code class="chip" title="This branch">${esc(st.branch)}</code><span class="arr" aria-hidden="true">→</span><input class="field mono base" data-f="prBase" value="${esc(base)}" placeholder="Base branch" style="width:${Math.max(12, base.length + 3)}ch" aria-label="Into (base branch)" spellcheck="false" title="Into: the base branch"></div>` +
        `<input class="field lg" data-f="prTitle" placeholder="Title" value="${esc(S.prTitle || '')}" autocomplete="off" aria-label="Title">` +
        `<div class="box"><div class="mdtabs" role="tablist" aria-label="Description"><button class="tab" role="tab" data-mdv="write" aria-selected="true">Write</button><button class="tab" role="tab" data-mdv="preview" aria-selected="false">Preview</button><span class="sp"></span><span class="hint">GitHub markdown</span></div>` +
        `<textarea class="body prose" rows="10" data-f="prBody" placeholder="Why, what changed, how it was tested" aria-label="Description">${esc(S.prBody ?? st.template ?? '')}</textarea><div class="mdpv md" hidden></div></div>` +
        `<div class="tools">${writeBtn('pr')}<span class="sp"></span>${pxcheck('shdraft', pref.get('prDraft', true), 'Open as a draft')}</div>` +
        commitsHTML();
    },
    bind(c, el) {
      el.addEventListener('change', (e) => { if (e.target.id === 'shdraft') { pref.set('prDraft', e.target.checked); refreshSoon(); } });
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-mdv]'); if (!b) return;
        const pv = b.dataset.mdv === 'preview', ta = el.querySelector('[data-f="prBody"]'), out = el.querySelector('.mdpv');
        for (const x of el.querySelectorAll('[data-mdv]')) x.setAttribute('aria-selected', String(x === b));
        if (pv) { out.innerHTML = md(ta.value || '*Nothing written yet.*'); out.style.minHeight = ta.offsetHeight + 'px'; }
        ta.hidden = pv; out.hidden = !pv;
        if (!pv) ta.focus();
      });
    },
    payload: () => ({ title: S.prTitle || '', body: S.prBody ?? S.ship?.template ?? '', base: S.prBase || S.ship?.base, draft: pref.get('prDraft', true) }),
    async after(r) { const n = Number(/\/pull\/(\d+)/.exec(r.url || '')?.[1]); if (n) S.lastPr = n; S.prTitle = ''; S.prBody = undefined; await loadShip(true); hooks.loadStack?.(); },
  },
  // Closing a change here is loupe's own write: nothing is sent, so its preview is read here, not from the daemon. It
  // takes the change off home; what you wrote here stays on disk and comes back when it is opened again, and a pull
  // request's checkout is loupe's own copy, fetched again then. Undone by opening it, so it weighs what a commit does.
  close: {
    title: () => (S.ws?.pr ? `Close #${S.ws.pr.number} here` : `Close ${S.ws?.branch || 'this change'} here`), local: true, idle: () => 'Close',
    payload: () => ({ id: S.id }),
    preview() {
      const r = S.review, pr = S.ws?.pr;
      const n = [(r.threads || []).length && plural(r.threads.length, 'mark'), (r.chats || []).length && plural(r.chats.length, 'chat')].filter(Boolean);
      return {
        title: pr ? `Close #${pr.number} here` : `Close ${S.ws?.branch || 'this change'} here`,
        items: [
          'Takes it off home and out of ⌘K',
          n.length ? `Keeps its ${n.join(' and ')} for when you open it again` : 'Nothing to keep: no marks or chats yet',
          pr ? "Removes loupe's own checkout of the pull request, with anything edited in it; opening it again fetches a fresh one" : 'Your checkout and its branch are untouched',
        ],
        where: 'Back to home after', confirm: 'Close',
      };
    },
    async send() { await api(`/api/w/${S.id}`, { method: 'DELETE' }); location.href = '/home'; },
  },
  stacklink: {
    title: (c) => `Add #${c.opts.pr} to GitHub stack #${c.opts.stackNumber}`, idle: () => 'Add to stack',
    payload: (c) => ({ stackNumber: c.opts.stackNumber, pr: c.opts.pr }),
    after() { S.lastPr = null; hooks.loadStack?.(); },
  },
};

// ------------------------------------------------------------------ open, read, send
let cur = null, rt = null, opener = null;
// a dialog's title is what it will do (a verb and its object), before any preview has said it more exactly
const titleOf = (c) => (typeof c.def.title === 'function' ? c.def.title(c) : c.def.title);
export function openSheet(kind, opts = {}) {
  const def = SHEETS[kind];
  if (!def || !S.ws) return;
  if (kind === 'review') {
    if (S.github?.pr?.state !== 'OPEN') return;
    if (!opts.event || reviewEventBlock(S.github.pr, opts.event)) opts = { ...opts, event: 'COMMENT' };
    const pendingBody = S.github.pending?.body || '';
    const source = JSON.stringify([S.id, S.github.number, S.github.pending?.id, pendingBody]);
    if (S.reviewSource !== source) { S.reviewDraft = pendingBody; S.reviewSource = source; }
    opts = { ...opts, displayedHead: S.displayedHead || null, pendingBody };
  }
  if ((kind === 'commit' || kind === 'openpr') && !S.ship?.wip) { loadShip().then(() => S.ship?.wip && openSheet(kind, opts)); return; }
  if (kind === 'commit' && cur?.kind !== 'commit') S.shipAmend = false;
  closeSheet();
  opener = document.activeElement;
  const c = cur = { id: S.id, kind, opts: { ...opts }, def, pv: null, key: null, seq: 0 };
  const el = c.el = h(`<div class="sheet k-${esc(kind)}${def.form ? '' : ' small'}" role="dialog" aria-modal="true" aria-labelledby="sht">` +
    `<header class="shh"><h2 class="t" id="sht">${esc(titleOf(c))}</h2><button class="icon" data-sh="close" title="Close (esc)" aria-label="Close">${I.x}</button></header>` +
    `<div class="shb">${def.form ? def.form(c) : ''}<ul class="items" id="shitems"${def.form ? ' hidden' : ''}></ul></div>` +
    `<div class="shwarn" id="shwarn" hidden></div>` +
    `<footer class="shf"><span class="what" id="shpv"></span><button class="btn ghost lg" data-sh="close">Cancel</button><button class="btn primary lg go" data-sh="go" disabled><span class="gl">${esc(def.idle?.(c) || 'Go')}</span><kbd>⌘↵</kbd></button></footer></div>`);
  const scrim = c.scrim = h('<div class="sheetscrim"></div>');
  scrim.dataset.weight = weightOf(c);
  scrim.append(el);
  // a click on the dim around it closes it; what you typed is kept for the next time it opens
  scrim.addEventListener('mousedown', (e) => { if (e.target === scrim) closeSheet(); });
  document.body.append(scrim);
  hooks.mote?.sync();
  def.bind?.(c, el);
  for (const ta of $$('textarea', el)) fit(ta);
  refresh();
  requestAnimationFrame(() => (def.focus && el.querySelector(def.focus) || el.querySelector('[data-sh="go"]'))?.focus());
}
export function closeSheet() {
  if (!cur) return;
  cur.scrim.remove(); cur = null; clearTimeout(rt);
  hooks.mote?.sync();
  if (opener?.isConnected) opener.focus();
  opener = null;
}
export const sheetOpen = () => !!cur;

hooks.reviewActionsChanged = () => {
  const c = cur;
  if (c?.kind !== 'review' || c.sending) return;
  const note = $('#shrn', c.el);
  if (note && note.textContent !== pendingNote()) { note.textContent = pendingNote(); refreshSoon(); } // what goes changed: the preview (and its guard) is read again
  const pr = S.github?.pr;
  if (pr?.state !== 'OPEN') return closeSheet();
  for (const [event, label] of EVENTS) {
    const b = c.el.querySelector(`[data-ev="${event}"]`);
    const block = reviewEventBlock(pr, event);
    b.disabled = !!block;
    b.title = block;
    b.textContent = block && !pr.viewerIsAuthor ? (event === 'APPROVE' ? 'Approved' : 'Changes requested') : label;
  }
  if (reviewEventBlock(pr, c.opts.event)) {
    c.el.querySelector('[data-ev="COMMENT"]').click();
  }
};

// where it goes, said short: a checkout's path keeps its last two folders (the full path is in the title)
// a sentence starts with a capital, except when it starts with the branch's name: that is a name, and names keep their case
const sentence = (t = '') => { const b = S.ship?.branch || S.ws?.branch; return !t || (b && t.startsWith(b)) ? t : t[0].toUpperCase() + t.slice(1); };
const shortWhere = (w = '') => sentence(w.replace(/(\/[^\s,]+)/g, (p) => { const parts = p.split('/').filter(Boolean); return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : p; }));
// textareas grow with what is in them, up to a cap, so the dialog is never bigger than its text
function fit(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, innerHeight * 0.42) + 'px'; }
function countFiles() { const n = $('#shn', cur?.el); if (n) n.textContent = `${picked().length} of ${S.ship.wip.length}`; }

function goBtn(label, tone, disabled) {
  const b = cur?.el.querySelector('[data-sh="go"]');
  if (!b) return;
  b.querySelector('.gl').textContent = label; b.disabled = !!disabled;
  b.classList.toggle('danger', tone === 'danger');
}
function refreshSoon() { if (cur?.sending) return; clearTimeout(rt); if (cur) { cur.key = null; cur.seq++; cur.el.querySelector('[data-sh="go"]').disabled = true; } rt = setTimeout(refresh, 260); }
async function refresh() {
  const c = cur;
  if (!c || c.sending || S.id !== c.id) return;
  const payload = c.def.payload(c), key = JSON.stringify(payload), seq = ++c.seq;
  const btn = c.el.querySelector('[data-sh="go"]'); btn.disabled = true;
  try {
    const pv = c.def.local ? c.def.preview(c) : await preview(c.kind, payload);
    if (cur !== c || seq !== c.seq || S.id !== c.id) return;
    c.pv = pv; c.key = key;
    $('#sht', c.el).textContent = pv.title;
    const what = $('#shpv', c.el); what.textContent = shortWhere(pv.where); what.title = pv.where || ''; what.classList.remove('hint');
    const items = $('#shitems', c.el);
    const own = !c.def.form && c.def.body?.(pv);
    let ob = $('.ownbody', c.el);
    if (own) { if (!ob) { ob = h('<div class="ownbody"></div>'); items.before(ob); } ob.innerHTML = own; items.hidden = true; }
    else { ob?.remove(); if (!c.def.form) { items.hidden = false; items.innerHTML = (pv.items || []).map((x) => `<li>${esc(x)}</li>`).join('') || '<li>Nothing else.</li>'; } }
    const warn = $('#shwarn', c.el); warn.hidden = !pv.warnings?.length; warn.innerHTML = (pv.warnings || []).map((x) => `<p>${esc(x)}</p>`).join('');
    c.scrim.dataset.weight = weightOf(c);
    if (pv.needsForce) goBtn('Overwrite…', 'danger');
    else goBtn(pv.confirm || c.def.idle?.(c) || 'Go', pv.tone);
  } catch (e) {
    if (cur !== c || seq !== c.seq || S.id !== c.id) return;
    c.pv = null; c.key = null; c.scrim.dataset.weight = weightOf(c);
    // not ready yet (no message, no title): said once, quietly, where the destination would be; the button keeps
    // its name, so you know what it will do
    $('#sht', c.el).textContent = titleOf(c);
    $('.ownbody', c.el)?.remove();
    if (!c.def.form) { const items = $('#shitems', c.el); items.hidden = true; items.innerHTML = ''; }
    const what = $('#shpv', c.el); what.textContent = sentence(e.message); what.title = ''; what.classList.add('hint');
    $('#shwarn', c.el).hidden = true;
    goBtn(c.def.idle?.(c) || 'Go', '', true);
  }
}
async function go() {
  const c = cur;
  if (!c?.pv || c.sending || S.id !== c.id || c.el.querySelector('[data-sh="go"]').disabled) return;
  if (c.pv.needsForce) { c.opts.force = true; return refresh(); }
  const payload = c.def.payload(c);
  if (JSON.stringify(payload) !== c.key) return refresh(); // changed since its preview: read it again, then you decide
  const gb = c.el.querySelector('[data-sh="go"]');
  gb.disabled = true; gb.classList.add('sending');
  gb.querySelector('.gl').innerHTML = `<span class="launch">${icon('arrow', '--on-act')}</span>Sending…`;
  c.sending = true;
  if (c.def.local) { try { await c.def.send(c); } catch (e) { toast(e.message, { fail: true }); c.sending = false; gb.classList.remove('sending'); refresh(); } return; }
  const parent = S.ship?.head || ''; // a commit's toast turns its new id over from this one
  const arm = armRoll(); // and the next step, as it is now, will turn over to the one after it
  try {
    const r = await run(c.kind, payload, c.pv.guard);
    toast(r.message);
    if (c.kind === 'commit') flipCommitId(parent);
    if (S.id !== c.id) return;
    if (cur === c) closeSheet();
    rollNext(arm); // after the dialog has given focus back to what opened it
    if (!cur) await c.def.after?.(r, c, payload);
    if (S.id === c.id) hooks.afterAct?.(c.kind, r);
    hooks.sound?.wrote(c.kind);
    hooks.mote?.acted(true, () => (c.kind === 'review' ? $('canvas.impress') || $('canvas.impress-sm') : $('#go'))); // then a look at what came of it: the stamp, or the next step
  } catch (e) {
    toast(e.message, { fail: true }); c.sending = false;
    hooks.mote?.acted(false);
    hooks.sound?.play('knock');
    if (cur === c) { gb.classList.remove('sending'); gb.classList.add('failed'); setTimeout(() => gb.classList.remove('failed'), 400); refresh(); }
  }
}

// Keep any edits the reviewer makes while the draft runs.
async function draft(b) {
  const what = b.dataset.what;
  if (what === 'commit' && !picked().length) return toast('Pick the files first.');
  const c = cur, label = b.innerHTML;
  const selection = runOf(b.parentElement);
  b.disabled = true; b.innerHTML = `${modelKind(selection.model) === 'claude' ? spark(16, false, 'writing') : ''}<span>Writing…</span>`;
  const box = c.el.querySelector(what === 'commit' ? '.box.msg' : '.box');
  box?.classList.add('drafting'); if (what === 'pr') c.el.querySelector('[data-f="prTitle"]')?.classList.add('drafting');
  const before = { msg: S.shipMsg, title: S.prTitle, body: S.prBody, branch: S.ship?.branch, ws: S.id };
  try {
    const d = await api(wsApi('/draft'), { method: 'POST', body: { what, paths: picked(), ...selection } });
    if (S.id !== before.ws || S.ship?.branch !== before.branch || cur !== c) return;
    const same = (now, then) => (now || '') === (then || '');
    const put = (sel, v) => { const el = c.el.querySelector(sel); if (el) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); } };
    if (what === 'commit') {
      if (same(S.shipMsg, before.msg)) { put('[data-m="subj"]', d.subject || ''); put('[data-m="body"]', (d.body || '').trim()); }
      else toast('You edited the message while the draft was running: kept yours.');
    } else {
      if (same(S.prTitle, before.title)) put('[data-f="prTitle"]', d.title);
      if (same(S.prBody, before.body)) put('[data-f="prBody"]', d.body); else toast('You edited the description while the draft was running: kept yours.');
    }
    box?.classList.add('drafted'); setTimeout(() => box?.classList.remove('drafted'), 700);
  } catch (err) { toast(err.message, { fail: true }); }
  finally {
    box?.classList.remove('drafting'); c.el.querySelector('.field.lg')?.classList.remove('drafting');
    if (b.isConnected) { b.disabled = false; b.innerHTML = label; }
  }
}

// ------------------------------------------------------------------ events
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('.sheet [data-sh]');
  if (!b || !cur) return;
  const a = b.dataset.sh;
  if (a === 'close') closeSheet();
  if (a === 'go') go();
  if (a === 'draft') draft(b);
  if (a === 'all' || a === 'none') {
    // the files the sheet shows (one found since it opened is not on it, so not in the commit)
    for (const cb of $$('[data-sp]', cur.el)) { cb.checked = a === 'all'; if (a === 'all') S.shipSel.add(cb.dataset.sp); else S.shipSel.delete(cb.dataset.sp); }
    countFiles(); refreshSoon();
  }
});
document.addEventListener('input', (e) => {
  if (!cur || !e.target.closest?.('.sheet')) return;
  const t = e.target;
  if (t.tagName === 'TEXTAREA') fit(t);
  if (t.dataset.m) {
    const subj = $('[data-m="subj"]', cur.el).value.replace(/\n/g, ' '), body = $('[data-m="body"]', cur.el).value;
    S.shipMsg = joinMsg(subj, body);
    const n = $('#shcnt', cur.el); n.textContent = countText(subj); n.classList.toggle('over', subj.length > 72);
    return refreshSoon();
  }
  if (t.dataset.f) {
    S[t.dataset.f] = t.value;
    if (t.dataset.f === 'prBase') t.style.width = `${Math.max(8, t.value.length + 3)}ch`;
    refreshSoon();
  }
});
addEventListener('keydown', (e) => {
  if (!cur) return;
  if (e.key === 'Escape' && !document.querySelector('.menu')) { e.preventDefault(); e.stopPropagation(); return closeSheet(); }
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); return go(); }
  // Enter in the subject moves to the body, as in a terminal editor's message
  if (e.key === 'Enter' && e.target.dataset?.m === 'subj') { e.preventDefault(); return $('[data-m="body"]', cur.el)?.focus(); }
  // Tab stays inside the dialog
  if (e.key === 'Tab') {
    const f = $$('button:not([disabled]), input:not([disabled]), textarea:not([hidden]), [tabindex]:not([tabindex="-1"])', cur.el).filter((x) => x.offsetParent !== null || x.classList.contains('pxcb'));
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f.at(-1).focus(); }
    else if (!e.shiftKey && (i === -1 || i === f.length - 1)) { e.preventDefault(); f[0].focus(); }
  }
}, true);
Object.assign(hooks, { openSheet, closeSheet });
