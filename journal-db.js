// =========================================================================
// js/state/journal-db.js — IndexedDB Photo, Video & Equipment Maintenance Store
// =========================================================================
import { AppState, $, esc, display, validDate, today } from './store.js';
import { download } from '../reporting/exporters.js';

let db = new Proxy({}, { get: (_, p) => AppState.db[p], set: (_, p, v) => { AppState.db[p] = v; return true; } });

// INDEXEDDB PHOTO & EQUIPMENT JOURNAL
    // =========================================================================
    let journalDB;
    function openJournal() {
      if (journalDB) return journalDB;
      journalDB = new Promise((resolve, reject) => {
        try {
          const req = indexedDB.open('hydro-studio-journal-v1', 1);
          req.onupgradeneeded = () => req.result.createObjectStore('entries', { keyPath: 'id' });
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
          req.onblocked = () => reject(Error('Database upgrade blocked by another tab'));
        } catch (e) { reject(e); }
      });
      journalDB.catch(() => { journalDB = null; });
      return journalDB;
    }

    async function journalOp(mode, fn) {
      const d = await openJournal();
      return new Promise((resolve, reject) => {
        const tx = d.transaction('entries', mode);
        let request;
        try { request = fn(tx.objectStore('entries')); } catch (e) { tx.abort(); reject(e); return; }
        tx.oncomplete = () => resolve(request?.result);
        tx.onerror = () => reject(tx.error || Error('Journal transaction failed'));
        tx.onabort = () => reject(tx.error || Error('Journal transaction aborted'));
      });
    }

    const journalEntries = () => journalOp('readonly', s => s.getAll());
    const photoPattern = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
    const videoPattern = /^data:video\/(mp4|webm|quicktime|x-m4v|ogg);base64,[A-Za-z0-9+/=]+$/;

    function validateEntry(x) {
      if (!x || typeof x !== 'object' || Array.isArray(x) || typeof x.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(x.id) || !validDate(x.date) || !['Observation', 'Calibration', 'Maintenance', 'Equipment inventory'].includes(x.type)) throw Error('Invalid journal entry');
      const out = { id: x.id, date: x.date, type: x.type };
      for (const [k, max] of [['subject', 120], ['title', 160], ['notes', 10000]]) {
        if (typeof x[k] !== 'string' || x[k].length > max || (k !== 'notes' && !x[k].trim())) throw Error('Invalid journal ' + k);
        out[k] = x[k];
      }
      if (x.photo !== '' && (typeof x.photo !== 'string' || x.photo.length > 350000000 || (!photoPattern.test(x.photo) && !videoPattern.test(x.photo)))) throw Error('Invalid media attachment');
      out.photo = x.photo;
      return out;
    }

    function validateJournal(x) {
      if (!x || x.kind !== 'hydro-studio-journal' || x.version !== 1 || !Array.isArray(x.entries) || x.entries.length > 5000) throw Error('Invalid journal archive');
      const rows = x.entries.map(validateEntry);
      if (new Set(rows.map(r => r.id)).size !== rows.length) throw Error('Duplicate journal IDs');
      return rows;
    }

    function readJournalMedia(file) {
      return new Promise((resolve, reject) => {
        if (!file) { resolve(''); return; }
        const isImg = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
        const isVid = file.type.startsWith('video/');
        if (!isImg && !isVid) {
          reject(Error('Choose a JPEG, PNG, WebP photo or MP4/WebM/MOV video'));
          return;
        }
        if (isImg) {
          if (file.size > 50e6) { reject(Error('Photo exceeds 50 MB limit')); return; }
          // Compress photos > 3.5 MB down to 1600px JPEG so high-res Android 12MP–50MP photos save reliably
          if (file.size > 3.5e6) {
            const reader = new FileReader();
            reader.onerror = () => reject(reader.error);
            reader.onload = () => {
              const img = new Image();
              img.onerror = () => reject(Error('Could not decode photo'));
              img.onload = () => {
                const maxDim = 1600;
                let w = img.width, h = img.height;
                if (w > maxDim || h > maxDim) {
                  if (w > h) { h = Math.round(h * (maxDim / w)); w = maxDim; }
                  else { w = Math.round(w * (maxDim / h)); h = maxDim; }
                }
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                canvas.getContext('2d').drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL('image/jpeg', 0.86));
              };
              img.src = reader.result;
            };
            reader.readAsDataURL(file);
            return;
          }
        } else {
          if (file.size > 250e6) { reject(Error('Video exceeds 250 MB limit')); return; }
        }
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(r.error);
        r.readAsDataURL(file);
      });
    }

    $('journal-form').onsubmit = async e => {
      e.preventDefault();
      const btn = e.target.querySelector('button[type=submit]');
      btn.disabled = true;
      display('journal-status', 'Processing & saving media locally...');
      try {
        const row = validateEntry({
          id: crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2),
          date: $('j-date').value,
          type: $('j-type').value,
          subject: $('j-subject').value,
          title: $('j-title').value,
          notes: $('j-notes').value,
          photo: await readJournalMedia($('j-photo').files[0])
        });
        await journalOp('readwrite', s => s.add(row));
        e.target.reset();
        $('j-date').value = db.active;
        display('journal-status', 'Entry & media saved locally.');
        renderJournal();
      } catch (err) {
        display('journal-status', 'Not saved: ' + err.message);
      } finally {
        btn.disabled = false;
      }
    };

    function clearJournalSearch() {
      $('j-search').value = '';
      renderJournal();
    }

    function focusJournalEntry(id) {
      $('j-search').value = '';
      renderJournal().then(() => {
        const el = document.getElementById('j-entry-' + id);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.style.background = '#edf4ef';
          setTimeout(() => { el.style.background = ''; }, 1800);
        }
      });
    }

    let journalRenderSequence = 0;
    async function renderJournal() {
      const seq = ++journalRenderSequence;
      try {
        const allSorted = (await journalEntries()).sort((a, b) => b.date.localeCompare(a.date));
        if (seq !== journalRenderSequence) return;

        display('j-total-badge', `${allSorted.length} saved entr${allSorted.length === 1 ? 'y' : 'ies'}`);

        // Always render Last 5 Recent Entries regardless of search filter
        const recent5 = allSorted.slice(0, 5);
        $('j-recent-list').innerHTML = recent5.length
          ? recent5.map(r => {
              const hasImg = r.photo && photoPattern.test(r.photo);
              const hasVid = r.photo && videoPattern.test(r.photo);
              const badge = hasVid ? '🎥 Video' : (hasImg ? '📷 Photo' : '📝 Note');
              return `<button type="button" onclick="focusJournalEntry('${esc(r.id)}')" style="width:100%;display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 9px;min-height:34px;background:#fff;border:1px solid var(--line);border-radius:6px;text-align:left;font-size:12px;">
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><strong>${esc(r.date)}</strong> &middot; ${esc(r.title)} <span class="sub">(${esc(r.subject)})</span></span>
                <span class="mono" style="font-size:10.5px;color:var(--calc-ink);flex-shrink:0;">${badge}</span>
              </button>`;
            }).join('')
          : '<span class="sub">No saved entries yet. Add one on the left (or above on mobile) and tap Save journal entry.</span>';

        const q = ($('j-search').value || '').trim().toLowerCase();
        const entries = q
          ? allSorted.filter(r => [r.date, r.type, r.subject, r.title, r.notes].join(' ').toLowerCase().includes(q))
          : allSorted;

        $('j-list').innerHTML = entries.length
          ? entries.map(r => {
              let mediaHtml = '';
              if (r.photo && photoPattern.test(r.photo)) {
                mediaHtml = `<img loading="lazy" alt="Attached observation photo" src="${esc(r.photo)}" onclick="window.open(this.src,'_blank')" style="cursor:zoom-in;" title="Tap to view full resolution">`;
              } else if (r.photo && videoPattern.test(r.photo)) {
                mediaHtml = `<video controls playsinline preload="metadata" style="display:block;max-width:100%;max-height:260px;border-radius:8px;margin:8px 0;background:#000;" src="${esc(r.photo)}"></video>`;
              }
              return `<article id="j-entry-${esc(r.id)}" class="journal-entry" style="transition:background 0.3s;padding:12px 6px;border-radius:6px;"><div class="entry-head"><small>${esc(r.date)} · ${esc(r.type)}</small><button type="button" data-delete-entry="${esc(r.id)}">Delete</button></div><h3>${esc(r.title)}</h3><small>${esc(r.subject)}</small><p>${esc(r.notes)}</p>${mediaHtml}</article>`;
            }).join('')
          : (allSorted.length
              ? `<p class="sub">No entries match "${esc(q)}". <button type="button" onclick="clearJournalSearch()" style="padding:2px 8px;min-height:26px;font-size:11.5px;">Clear Search</button></p>`
              : '<p class="sub">No journal entries saved yet.</p>');
      } catch (e) {
        display('j-list', 'Journal storage unavailable: ' + e.message);
      }
    }

    $('j-search').oninput = renderJournal;
    $('j-list').onclick = async e => {
      const id = e.target.closest('[data-delete-entry]')?.dataset.deleteEntry;
      if (!id || !confirm('Delete this journal entry?')) return;
      try { await journalOp('readwrite', s => s.delete(id)); renderJournal(); } catch (err) { display('journal-status', err.message); }
    };
    $('journal-backup').onclick = async () => {
      try { download('studio-journal-' + today() + '.json', JSON.stringify({ kind: 'hydro-studio-journal', version: 1, entries: await journalEntries() }), 'application/json'); } catch (e) { display('journal-status', 'Export failed: ' + e.message); }
    };
    $('journal-restore').onclick = () => $('journal-file').click();
    $('journal-file').onchange = async e => {
      try {
        const f = e.target.files[0];
        if (!f) return;
        if (f.size > 500e6) throw Error('Journal backup exceeds 500 MB');
        const rows = validateJournal(JSON.parse(await f.text()));
        if (!confirm('Import ' + rows.length + ' entries? Matching IDs will be replaced.')) return;
        await journalOp('readwrite', s => { for (const r of rows) s.put(r); });
        display('journal-status', 'Journal import completed.');
        renderJournal();
      } catch (err) {
        display('journal-status', 'Import rejected: ' + err.message);
      } finally {
        e.target.value = '';
      }
    };

    // =========================================================================

export {
  openJournal, journalOp, journalEntries, photoPattern, videoPattern,
  validateEntry, validateJournal, readJournalMedia,
  clearJournalSearch, focusJournalEntry, renderJournal
};
