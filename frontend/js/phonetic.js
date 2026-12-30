/**
 * Phonetic Typing Page Controller.
 * The dictionary (16,758-word base + community additions) lives only in our
 * database - nothing is shipped to the browser in bulk. Conversion happens
 * word by word as you finish each word (a space or punctuation mark after
 * it): only newly-finished words not already in the client-side cache are
 * sent to /api/phonetic/convert-words, so most keystrokes cost no network
 * round trip at all and the word you're currently typing shows instantly,
 * unconverted, until it's done - closer to how a phone keyboard feels.
 * Wires the Add/Correct Word flow into the shared suggestions pipeline
 * (preset = "phonetic_dictionary").
 */

document.addEventListener('DOMContentLoaded', () => {
    const PHONETIC_PRESET = "phonetic_dictionary";

    const phoneticInput = document.getElementById('phonetic-input');
    const phoneticOutput = document.getElementById('phonetic-output');
    const btnPhoneticClear = document.getElementById('btn-phonetic-clear');
    const btnPhoneticCopy = document.getElementById('btn-phonetic-copy');
    const btnSwapDirection = document.getElementById('btn-swap-direction');
    const phoneticInputLabel = document.getElementById('phonetic-input-label');
    const phoneticOutputLabel = document.getElementById('phonetic-output-label');
    const phoneticInfoText = document.getElementById('phonetic-info-text');

    let direction = 'en-to-lsd'; // or 'lsd-to-en'

    function applyDirectionUI() {
        if (direction === 'en-to-lsd') {
            phoneticInput.setAttribute('dir', 'ltr');
            phoneticInput.classList.remove('font-amiri', 'text-xl');
            phoneticInput.classList.add('text-lg');
            phoneticInput.placeholder = 'Type phonetically, e.g. mane kehjo';
            phoneticOutput.setAttribute('dir', 'rtl');
            phoneticOutput.setAttribute('data-placeholder', 'Your transliteration will appear here...');
            phoneticInputLabel.innerHTML = '<span class="material-symbols-outlined text-body-md text-light-on-surface-variant" aria-hidden="true">keyboard</span> English (Phonetic)';
            phoneticOutputLabel.innerHTML = '<span class="material-symbols-outlined text-body-md text-light-primary" aria-hidden="true">auto_fix_high</span> Lisanul Dawat Output';
            phoneticInfoText.querySelector('span').textContent = 'Type English phonetically (e.g. "mane kehjo") - works for WhatsApp-style messages too - and see it transliterated into Lisanul Dawat live. A word shown with a dotted underline isn\'t in the dictionary yet, so it\'s left unchanged — click it to add the correct spelling and help grow the shared dictionary.';
        } else {
            phoneticInput.setAttribute('dir', 'rtl');
            phoneticInput.classList.add('font-amiri', 'text-xl');
            phoneticInput.classList.remove('text-lg');
            phoneticInput.placeholder = 'پیسٹ یا ٹائپ کریں...';
            phoneticOutput.setAttribute('dir', 'ltr');
            phoneticOutput.setAttribute('data-placeholder', 'Your phonetic guess will appear here...');
            phoneticInputLabel.innerHTML = '<span class="material-symbols-outlined text-body-md text-light-on-surface-variant" aria-hidden="true">auto_fix_high</span> Lisanul Dawat (Script)';
            phoneticOutputLabel.innerHTML = '<span class="material-symbols-outlined text-body-md text-light-primary" aria-hidden="true">keyboard</span> English (Phonetic) Output';
            phoneticInfoText.querySelector('span').textContent = 'Paste or type Lisanul Dawat script - e.g. from an old WhatsApp message - and see the phonetic English spelling live. A word shown with a dotted underline isn\'t in the dictionary yet, so it\'s left unchanged — click it to add the correct spelling and help grow the shared dictionary.';
        }
    }

    const modal = document.getElementById('phonetic-word-modal');
    const btnCloseModal = document.getElementById('btn-close-phonetic-modal');
    const btnCancelModal = document.getElementById('btn-cancel-phonetic-word');
    const btnSubmitModal = document.getElementById('btn-submit-phonetic-word');
    const englishField = document.getElementById('phonetic-word-english');
    const lsdField = document.getElementById('phonetic-word-lsd');
    const statusMsg = document.getElementById('phonetic-word-status-msg');

    // Word-by-word live conversion: the dictionary lives only in our database,
    // never sent to the browser, so every lookup still needs a request - but
    // most keystrokes (the ones in the middle of typing a word) cost nothing
    // at all. Only a word that has just been *finished* (a space or
    // punctuation mark typed after it) is sent for conversion, one small
    // request per newly-finished word, and the result is cached so retyping
    // or editing around an already-converted word never re-fetches it. The
    // word still being typed is shown exactly as typed - no lookup, no
    // delay - until it's finished, the same way a phone keyboard only
    // commits a suggestion once you move past the word.
    //
    // wordCache key: `${direction}\u0000${word}` -> converted HTML span.
    // Unlike the old whole-text request, a word's result only ever depends
    // on that word's own text and direction - never on what else is on the
    // page - so several word-batches can be safely in flight at once and
    // merged into the cache as each resolves; nothing here is ever stale or
    // contradictory, so there's no need to cancel an older request just
    // because a newer one started (doing so was an earlier bug: typing a
    // second word while the first word's request was still in flight kept
    // aborting it, so a fast typist's early words never finished
    // converting). pendingFetches just avoids asking twice for a word
    // that's already in flight.
    const wordCache = new Map();
    const pendingFetches = new Set();

    // Mirrors backend/phonetic_engine.py's _WORD_RUN_RE / _LSD_RUN_RE exactly,
    // so the client splits text into the same word-runs vs separator-runs the
    // server would, and the two can never disagree about word boundaries.
    const FORWARD_WORD_RE = /[A-Za-z0-9_'-]+/g;
    const REVERSE_WORD_RE = /[\u0600-\u06FF]+/g;

    function cacheKey(word) { return `${direction}\u0000${word}`; }

    // Splits text into alternating {sep, word} tokens using the regex for the
    // current direction. The very last word-run, if the text doesn't yet end
    // with a trailing separator after it, is "pending" (still being typed) -
    // not looked up, rendered as-is - unless forceAll is set, for the cases
    // where the whole box was just replaced in one go (paste, direction
    // swap, losing focus) rather than typed, so there's no "still typing"
    // word to wait on.
    function tokenize(text, forceAll) {
        const re = direction === 'en-to-lsd' ? FORWARD_WORD_RE : REVERSE_WORD_RE;
        re.lastIndex = 0;
        const tokens = [];
        let lastEnd = 0;
        let m;
        while ((m = re.exec(text)) !== null) {
            if (m.index > lastEnd) tokens.push({ sep: text.slice(lastEnd, m.index) });
            tokens.push({ word: m[0], complete: forceAll || m.index + m[0].length < text.length });
            lastEnd = m.index + m[0].length;
        }
        if (lastEnd < text.length) tokens.push({ sep: text.slice(lastEnd) });
        return tokens;
    }

    function escapeHtml(s) {
        return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    // Renders synchronously from cache (zero network cost for anything
    // already seen), then kicks a single batched request for whatever
    // complete words aren't cached yet.
    function renderPhoneticOutput(forceAll) {
        if (!phoneticInput || !phoneticOutput) return;
        const text = phoneticInput.value;
        if (!text) {
            phoneticOutput.innerHTML = '';
            updateOpenConverterVisibility();
            return;
        }

        const tokens = tokenize(text, forceAll);
        const needed = [];
        let html = '';
        for (const t of tokens) {
            if (t.sep !== undefined) { html += escapeHtml(t.sep); continue; }
            if (!t.complete) { html += escapeHtml(t.word); continue; }
            const key = cacheKey(t.word);
            const cached = wordCache.get(key);
            if (cached != null) {
                html += cached;
            } else {
                html += escapeHtml(t.word);
                if (!pendingFetches.has(key) && !needed.includes(t.word)) needed.push(t.word);
            }
        }
        // Only touch the DOM when something actually changed. This matters
        // beyond just avoiding pointless work: replacing innerHTML destroys
        // and recreates every span, so a click landing on a word (which
        // blurs the input, which calls this with forceAll) would otherwise
        // detach the very span being clicked before the click event can
        // bubble up to the delegated handler below - silently breaking the
        // click-to-correct and ambiguous-picker UI. When nothing pending
        // needed finalizing, forceAll produces identical html to what's
        // already there, so this skips the replace and the click lands
        // normally.
        if (html !== phoneticOutput.innerHTML) {
            phoneticOutput.innerHTML = html;
        }
        updateOpenConverterVisibility();

        // If forceAll finalized a word that would otherwise still look
        // "being typed" (the swap/paste/blur cases), remember that - and the
        // exact text it applied to - so the eventual re-render once that
        // word's fetch resolves still renders it finalized. Otherwise that
        // later renderPhoneticOutput() call (with no forceAll of its own)
        // would re-decide the trailing word is still being typed and ignore
        // its now-cached value, leaving it stuck unconverted forever.
        if (needed.length) fetchMissingWords(needed, forceAll ? text : null);
    }

    async function fetchMissingWords(words, forceAllTextSnapshot) {
        const thisDirection = direction;
        const keys = words.map(cacheKey);
        keys.forEach(k => pendingFetches.add(k));
        try {
            const res = await fetch('/api/phonetic/convert-words', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    words,
                    direction: thisDirection === 'en-to-lsd' ? 'forward' : 'reverse'
                }),
            });
            const data = await res.json();
            if (!data.success) return;
            for (let i = 0; i < words.length; i++) {
                const html = data.results[words[i]];
                if (html !== undefined) wordCache.set(keys[i], html);
            }
            // The input may have moved on while this was in flight (more
            // text typed, or even a direction swap); re-render from its
            // *current* value either way - a harmless no-op if nothing
            // relevant changed, and otherwise just fills in these words now
            // that they're cached. Still forceAll if nothing has been typed
            // since the fetch that needed it started.
            const stillSameText = forceAllTextSnapshot !== null && phoneticInput.value === forceAllTextSnapshot;
            renderPhoneticOutput(stillSameText);
        } catch (e) {
            console.error("Error converting phonetic word(s):", e);
        } finally {
            keys.forEach(k => pendingFetches.delete(k));
        }
    }

    // The "Open in Converter" hand-off only ever makes sense with real
    // Lisanul Dawat script in hand -- which box holds that depends on which
    // direction is currently active (see applyDirectionUI/direction above).
    function getLsdScriptText() {
        return (direction === 'en-to-lsd' ? phoneticOutput.textContent : phoneticInput.value) || '';
    }

    function updateOpenConverterVisibility() {
        const btn = document.getElementById('btn-phonetic-open-converter');
        if (btn) btn.classList.toggle('hidden', !getLsdScriptText().trim());
    }

    if (phoneticInput) {
        phoneticInput.addEventListener('input', () => {
            renderPhoneticOutput();
            // In lsd-to-en mode the input box itself holds the LSD text, so
            // visibility can update immediately without waiting on the
            // debounced fetch above.
            updateOpenConverterVisibility();
        });
        // A paste replaces a chunk of text in one go rather than being typed
        // letter by letter, so there's no "still typing the last word" to
        // wait on - convert everything, the pasted last word included.
        phoneticInput.addEventListener('paste', () => {
            setTimeout(() => renderPhoneticOutput(true), 0);
        });
        // Leaving the box (done typing, e.g. tabbing away or about to copy)
        // finalizes whatever word was left hanging mid-type, the same way a
        // phone keyboard commits your last word once you move on.
        phoneticInput.addEventListener('blur', () => renderPhoneticOutput(true));
    }

    if (btnSwapDirection) {
        btnSwapDirection.addEventListener('click', () => {
            direction = (direction === 'en-to-lsd') ? 'lsd-to-en' : 'en-to-lsd';
            // Swap the current content over to the other box so a round trip is easy
            const prevInputValue = phoneticInput.value;
            const prevOutputText = phoneticOutput.textContent;
            phoneticInput.value = prevOutputText || '';
            applyDirectionUI();
            // The whole box was just replaced, not typed - no trailing word
            // is "still being typed", so convert it in full right away.
            renderPhoneticOutput(true);
            updateOpenConverterVisibility();
        });
    }

    if (btnPhoneticClear) {
        btnPhoneticClear.addEventListener('click', () => {
            phoneticInput.value = '';
            renderPhoneticOutput();
            updateOpenConverterVisibility();
        });
    }

    const btnOpenConverter = document.getElementById('btn-phonetic-open-converter');
    if (btnOpenConverter) {
        btnOpenConverter.addEventListener('click', () => {
            const text = getLsdScriptText().trim();
            if (!text) return;
            sessionStorage.setItem('lsd_handoff_text', text);
            window.location.href = '/converter';
        });
    }

    applyDirectionUI();
    updateOpenConverterVisibility();

    if (btnPhoneticCopy) {
        btnPhoneticCopy.addEventListener('click', () => {
            const plain = phoneticOutput.textContent || '';
            navigator.clipboard.writeText(plain).then(() => {
                const orig = btnPhoneticCopy.innerHTML;
                btnPhoneticCopy.innerHTML = `<span class="material-symbols-outlined text-emerald-600" aria-hidden="true">check</span> Copied!`;
                setTimeout(() => { btnPhoneticCopy.innerHTML = orig; }, 1500);
            }).catch(err => console.error("Copy error:", err));
        });
    }

    // Click an unverified or community-added (unreviewed) word to open the Add/Correct modal prefilled
    if (phoneticOutput) {
        phoneticOutput.addEventListener('click', (e) => {
            const ambiguous = e.target.closest('.phonetic-ambiguous');
            if (ambiguous) {
                openAmbiguousPicker(ambiguous);
                return;
            }
            const span = e.target.closest('.phonetic-unverified, .phonetic-community');
            if (!span) return;
            if (direction === 'en-to-lsd') {
                // forward: data-word is the English core, span text is the guessed LSD
                openPhoneticModal(span.getAttribute('data-word') || '', span.textContent || '');
            } else {
                // reverse: data-lsd-word is the original LSD core, span text is the guessed English
                openPhoneticModal(span.textContent || '', span.getAttribute('data-lsd-word') || '');
            }
        });
    }

    // A word that genuinely matches more than one real entry (e.g. two Lisan
    // words that happen to sound the same when typed phonetically): a small
    // picker instead of the full modal, since the person usually just needs to
    // pick which one they meant, not write a correction from scratch.
    let activePicker = null;

    function closeAmbiguousPicker() {
        if (activePicker) {
            activePicker.remove();
            activePicker = null;
        }
        document.removeEventListener('click', onOutsideClick, true);
    }

    function onOutsideClick(e) {
        if (activePicker && !activePicker.contains(e.target)) closeAmbiguousPicker();
    }

    function openAmbiguousPicker(span) {
        closeAmbiguousPicker();
        let options;
        try {
            options = JSON.parse(span.getAttribute('data-options') || '[]');
        } catch (e) {
            options = [];
        }
        if (!options.length) return;

        const isForward = direction === 'en-to-lsd';
        // forward: data-word is the typed English core; options are candidate LSD spellings.
        // reverse: data-lsd-word is the typed LSD core; options are candidate English spellings.
        const core = isForward ? (span.getAttribute('data-word') || '') : (span.getAttribute('data-lsd-word') || '');

        const picker = document.createElement('div');
        picker.className = 'phonetic-picker';
        picker.innerHTML = `<div class="phonetic-picker-hint">More than one word matches - which did you mean?</div>`;

        options.forEach(opt => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'phonetic-picker-option';
            if (isForward) {
                btn.setAttribute('dir', 'rtl');
                btn.classList.add('font-al-fatemi');
            }
            btn.textContent = opt;
            btn.addEventListener('click', () => pickAmbiguousOption(span, core, opt, isForward));
            picker.appendChild(btn);
        });

        const otherBtn = document.createElement('button');
        otherBtn.type = 'button';
        otherBtn.className = 'phonetic-picker-other';
        otherBtn.textContent = "None of these — suggest a spelling";
        otherBtn.addEventListener('click', () => {
            closeAmbiguousPicker();
            if (isForward) {
                openPhoneticModal(core, span.textContent || '');
            } else {
                openPhoneticModal(span.textContent || '', core);
            }
        });
        picker.appendChild(otherBtn);

        document.body.appendChild(picker);
        const rect = span.getBoundingClientRect();
        const pickerRect = picker.getBoundingClientRect();
        let top = rect.bottom + 6;
        let left = rect.left;
        if (left + pickerRect.width > window.innerWidth - 8) left = window.innerWidth - pickerRect.width - 8;
        if (top + pickerRect.height > window.innerHeight - 8) top = rect.top - pickerRect.height - 6;
        picker.style.top = `${Math.max(8, top)}px`;
        picker.style.left = `${Math.max(8, left)}px`;

        activePicker = picker;
        setTimeout(() => document.addEventListener('click', onOutsideClick, true), 0);
    }

    async function pickAmbiguousOption(span, core, chosen, isForward) {
        closeAmbiguousPicker();
        span.textContent = chosen;
        span.classList.remove('phonetic-ambiguous');
        span.removeAttribute('title');

        const payload = isForward
            ? { original_snippet: core.toLowerCase(), corrected_snippet: chosen }
            : { original_snippet: chosen.toLowerCase(), corrected_snippet: core };

        try {
            await fetch('/api/suggestions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...payload,
                    context: "phonetic typing tab - picked from options",
                    preset: PHONETIC_PRESET
                })
            });
            if (window.showToast) window.showToast("Got it, thanks for confirming!", "success");
        } catch (e) {
            console.error("Error recording picked option:", e);
        }
    }

    function openPhoneticModal(englishWord, guessedLsd) {
        englishField.value = englishWord || '';
        lsdField.value = guessedLsd || '';
        statusMsg.classList.add('hidden');
        modal.classList.remove('hidden');
        lsdField.focus();
    }

    function closePhoneticModal() {
        modal.classList.add('hidden');
    }

    if (btnCloseModal) btnCloseModal.addEventListener('click', closePhoneticModal);
    if (btnCancelModal) btnCancelModal.addEventListener('click', closePhoneticModal);

    // A generic "Add Word" entry point even without clicking a specific guess
    window.openAddPhoneticWord = () => openPhoneticModal('', '');

    if (btnSubmitModal) {
        btnSubmitModal.addEventListener('click', async () => {
            const english = englishField.value.trim();
            const lsd = lsdField.value.trim();

            if (!english || !lsd) {
                statusMsg.textContent = "Please fill in both the English word and its Lisanul Dawat spelling.";
                statusMsg.className = "text-xs text-rose-600";
                statusMsg.classList.remove('hidden');
                return;
            }

            btnSubmitModal.disabled = true;
            btnSubmitModal.textContent = "Submitting...";

            try {
                const res = await fetch('/api/suggestions', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        original_snippet: english.toLowerCase(),
                        corrected_snippet: lsd,
                        context: "phonetic typing tab",
                        preset: PHONETIC_PRESET
                    })
                });
                const data = await res.json();
                if (data.success) {
                    statusMsg.textContent = "Thanks! It's live now — may be reviewed later.";
                    statusMsg.className = "text-xs text-emerald-700";
                    statusMsg.classList.remove('hidden');
                    setTimeout(() => {
                        closePhoneticModal();
                        if (window.showToast) window.showToast("Word added — it's live now, thank you!", "success");
                    }, 1000);
                } else {
                    statusMsg.textContent = "Error: " + (data.detail || "Could not submit.");
                    statusMsg.className = "text-xs text-rose-600";
                    statusMsg.classList.remove('hidden');
                }
            } catch (err) {
                statusMsg.textContent = "Network error: " + err.message;
                statusMsg.className = "text-xs text-rose-600";
                statusMsg.classList.remove('hidden');
            } finally {
                btnSubmitModal.disabled = false;
                btnSubmitModal.textContent = "Submit";
            }
        });
    }

});
