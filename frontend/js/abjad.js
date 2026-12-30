/**
 * Abjad (adad / hisab al-jummal) calculator.
 * Everything here runs in the browser: the Arabic text someone types never
 * leaves this page. The only network calls this file makes are to
 * /api/internal/log-usage and /api/internal/log-error, and both carry
 * counts only - never the text itself. See HANDOFF.md for the owner's
 * decisions this file has to respect (no outside AI, no paid service,
 * nothing typed here goes anywhere).
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => n.toLocaleString("en-US");

  function showToast(message, type) {
    const container = $("toast-container");
    if (!container) return;
    const colors = { success: "bg-emerald-700", error: "bg-rose-700", info: "bg-[#1d4d90]" };
    const toast = document.createElement("div");
    toast.className = `${colors[type] || colors.info} text-white text-xs font-semibold px-4 py-2.5 rounded-xl shadow-lg pointer-events-auto animate-in fade-in slide-in-from-bottom-2 duration-200`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.classList.add("opacity-0", "transition-opacity", "duration-300");
      setTimeout(() => toast.remove(), 300);
    }, 2800);
  }

  // Counts only (an action name and a count of 1), never the typed text - see
  // the file header. Best-effort: a logging failure must never interrupt the
  // tool itself, so every call here is fire-and-forget.
  function logUsage(unitLabel) {
    fetch("/api/internal/log-usage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "abjad", units: 1, unit_label: unitLabel }),
    }).catch(() => {});
  }

  function logError(message) {
    fetch("/api/internal/log-error", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "abjad", message: String(message).slice(0, 2000), path: location.pathname }),
    }).catch(() => {});
  }

  // Wraps a function so that an unexpected exception is reported (counts
  // only, via logError above) and shown to the person as a toast instead of
  // silently breaking the page or leaving stale output on screen.
  function guarded(label, fn) {
    return function (...args) {
      try {
        return fn.apply(this, args);
      } catch (e) {
        console.error(`Abjad calculator (${label}):`, e);
        logError(`${label}: ${(e && e.message) || e}`);
        showToast("Something went wrong in the calculator. Try reloading the page.", "error");
      }
    };
  }

  // ===================================================================
  // The abjad table itself
  // ===================================================================

  // Letters in abjad order (abjad hawwaz hutti kalaman sa'fas qarashat
  // thakhadh dazagh) and their standard Mashriqi (Eastern) values.
  const ABJAD_LETTERS = "ابجدهوزحطيكلمنسعفصقرشتثخذضظغ".split("");
  const ABJAD_BASE_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];
  const MASHRIQI = {};
  ABJAD_LETTERS.forEach((letter, i) => (MASHRIQI[letter] = ABJAD_BASE_VALUES[i]));
  // The Maghribi (Western) order keeps the same 28 letters but assigns six of
  // them different values. This is the most commonly cited Maghribi table;
  // scholars differ on some letters here too (hence it being a toggle, not
  // a hidden default).
  const MAGHRIBI = { ...MASHRIQI, ص: 60, ض: 90, س: 300, ظ: 800, غ: 900, ش: 1000 };
  const LETTER_NAMES = {
    ا: "alif", ب: "ba", ج: "jim", د: "dal", ه: "ha", و: "waw", ز: "zay", ح: "ḥa", ط: "ṭa", ي: "ya",
    ك: "kaf", ل: "lam", م: "mim", ن: "nun", س: "sin", ع: "ʿayn", ف: "fa", ص: "ṣad", ق: "qaf", ر: "ra",
    ش: "shin", ت: "ta", ث: "tha", خ: "kha", ذ: "dhal", ض: "ḍad", ظ: "ẓa", غ: "ghayn", ء: "hamza",
  };

  // Maps every glyph variant (hamza forms, ta marbuta, Urdu/Lisan al-Dawat
  // letters, etc.) to the canonical abjad letter it is counted as by
  // default. Rules below can override the value for specific glyphs.
  const CANONICAL_LETTER = {
    ا: "ا", أ: "ا", إ: "ا", ٱ: "ا", آ: "ا", ٲ: "ا", ٳ: "ا",
    ء: "ء",
    ؤ: "و", ئ: "ي",
    ة: "ه", ۃ: "ه",
    ى: "ي",
    // Urdu / Lisan al-Dawat letters count as their Arabic source letter.
    پ: "ب", چ: "ج", ژ: "ز", گ: "ك", ک: "ك", ڪ: "ك", ٹ: "ت", ڈ: "د", ڑ: "ر", ں: "ن",
    ہ: "ه", ھ: "ه", ۀ: "ه", ی: "ي", ے: "ي", ۓ: "ي", ې: "ي", ۍ: "ي",
    ٻ: "ب", ڤ: "ف", ڨ: "ق", ک: "ك", ڭ: "ك",
  };
  ABJAD_LETTERS.forEach((l) => (CANONICAL_LETTER[l] = l));

  // Letters that never join to the letter after them (so they can end a
  // "fusool" segment - used only for the fusool count in the stats panel).
  const NON_JOINING = new Set("اأإٱآٲٳدذرزوؤةۃءىڈڑژےۓۀ".split(""));
  const DOTTED_LETTERS = new Set("بتثجخذزشضظغفقنيةپچژٻڤڨ".split(""));
  const SUN_LETTERS = new Set("تثدذرزسشصضطظلن".split(""));
  const isArabicMark = (c) => /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08E3-\u08FF\u0640]/.test(c);

  const RULES = [
    { id: "nohamza", title: "Ignore hamza", ar: "إهمال الهمزة", desc: "ء counts as 0 instead of 1." },
    { id: "carrier", title: "Hamza on waw and ya counts as hamza", ar: "ؤ ئ همزة", desc: "ؤ and ئ take the hamza value instead of 6 and 10." },
    { id: "tamarb", title: "Ta marbuta as ta", ar: "ة = ت", desc: "ة counts 400 instead of 5." },
    { id: "maqsura", title: "Alif maqsura as alif", ar: "ى = ا", desc: "ى counts 1 instead of 10." },
    { id: "madd", title: "Prolonged alif counts 2", ar: "آ = ٢", desc: "آ, اْ and اٰ count as two alifs." },
    { id: "shadda", title: "Shadda counts twice", ar: "الحرف المشدد مرتين", desc: "A letter with ّ is counted twice." },
  ];

  // ===================================================================
  // Saved state
  // ===================================================================

  const STORAGE_KEY = "lsd_abjad_v1";
  let state = {
    text: "بِسْمِ اللّٰهِ الرَّحْمٰنِ الرَّحِيْمِ",
    order: "m", // 'm' = Mashriqi, 'g' = Maghribi
    rules: {},
    dotFilter: "all", // 'all' | 'dotted' | 'plain'
    font: "Amiri",
    size: "30",
    history: [],
    tarikh: null,
  };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (saved) state = { ...state, ...saved, rules: { ...(saved.rules || {}) } };
  } catch (e) {
    // Private browsing, or a corrupted value - start fresh rather than break the page.
  }
  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      // Storage full or unavailable: the calculator still works, it just won't remember settings.
    }
  }

  // ===================================================================
  // Core analysis: turn text into per-letter, per-word tokens with values
  // ===================================================================

  // Tokenizes text into words of letter tokens, applying the current order
  // and the rules that are turned on. Each token is
  // { ch, canonical, value, appliedRules, isDotted, joinsNext }.
  function analyse(text) {
    const table = state.order === "g" ? MAGHRIBI : MASHRIQI;
    const rules = state.rules;
    const hamzaValue = rules.nohamza ? 0 : 1;
    const words = [];
    let word = null;
    const chars = [...text.normalize("NFC")];

    for (const ch of chars) {
      if (isArabicMark(ch)) {
        if (!word || !word.length) continue;
        const prevToken = word[word.length - 1];
        if (ch === "\u0651" /* shadda */ && rules.shadda && !prevToken.shaddaApplied) {
          prevToken.shaddaApplied = true;
          prevToken.value *= 2;
          prevToken.appliedRules.push("shadda");
        }
        if ((ch === "\u0652" /* sukun */ || ch === "\u0670" /* dagger alif */) && rules.madd && prevToken.canonical === "ا" && !prevToken.maddApplied) {
          prevToken.maddApplied = true;
          prevToken.value *= 2;
          prevToken.appliedRules.push("madd");
        }
        continue;
      }

      const canonical = CANONICAL_LETTER[ch];
      if (!canonical) {
        if (word && word.length) words.push(word);
        word = null;
        continue;
      }
      if (!word) word = [];

      let base = canonical;
      let value = canonical === "ء" ? hamzaValue : table[canonical];
      const appliedRules = [];
      if (ch === "ؤ" || ch === "ئ") {
        if (rules.carrier) { base = "ء"; value = hamzaValue; appliedRules.push("carrier"); }
      } else if (ch === "ة" || ch === "ۃ") {
        if (rules.tamarb) { base = "ت"; value = table["ت"]; appliedRules.push("tamarb"); }
      } else if (ch === "ى") {
        if (rules.maqsura) { base = "ا"; value = 1; appliedRules.push("maqsura"); }
      } else if (ch === "آ" && rules.madd) {
        value = 2; appliedRules.push("madd");
      } else if (canonical === "ء" && rules.nohamza) {
        appliedRules.push("nohamza");
      }

      const isDotted = DOTTED_LETTERS.has(ch);
      if ((state.dotFilter === "dotted" && !isDotted) || (state.dotFilter === "plain" && isDotted)) {
        value = 0;
        appliedRules.push("dots");
      }

      word.push({ ch, canonical: base, value, appliedRules, isDotted, joinsNext: !NON_JOINING.has(ch) });
    }
    if (word && word.length) words.push(word);
    return words;
  }

  const valueOf = (text) => analyse(text).flat().reduce((sum, t) => sum + t.value, 0);

  function greedyLetters(n) {
    const table = state.order === "g" ? MAGHRIBI : MASHRIQI;
    const descending = ABJAD_LETTERS.slice().sort((a, b) => table[b] - table[a]);
    const out = [];
    let remaining = n;
    while (remaining > 0) {
      const letter = descending.find((l) => table[l] <= remaining);
      out.push(letter);
      remaining -= table[letter];
    }
    return out;
  }

  // ===================================================================
  // Main calculator rendering
  // ===================================================================

  // Set by render(): the last computed word list and total, read by the
  // tarikh maker, the share card and the breakdown-copy action.
  let lastWords = [];
  let lastTotal = 0;

  function renderMain() {
    const words = analyse(state.text);
    const allTokens = words.flat();
    const total = allTokens.reduce((sum, t) => sum + t.value, 0);
    lastWords = words;
    lastTotal = total;

    $("total").textContent = fmt(total);
    const saghir = total ? (total % 12) || 12 : 0;
    const digitSum = total ? ((total - 1) % 9) + 1 : 0;
    $("minor").innerHTML = allTokens.length
      ? `<b>${allTokens.length}</b> letters &middot; <b>${words.length}</b> words &middot; saghir (&divide;12) <b>${saghir}</b> &middot; digit sum <b>${digitSum}</b>`
      : "Type or paste Arabic text above";

    const ruleCounts = {};
    allTokens.forEach((t) => t.appliedRules.forEach((r) => (ruleCounts[r] = (ruleCounts[r] || 0) + 1)));
    const activeRules = RULES.filter((r) => state.rules[r.id]).map(
      (r) => `<span>${esc(r.title)}${ruleCounts[r.id] ? " &middot; " + ruleCounts[r.id] : ""}</span>`
    );
    if (state.dotFilter !== "all") activeRules.push(`<span>${state.dotFilter === "dotted" ? "Dotted letters only" : "Undotted letters only"}</span>`);
    $("rulesOn").innerHTML = activeRules.length ? "Rules on: " + activeRules.join("") : "";

    $("words").innerHTML = words.length
      ? words
          .map((w) => {
            const wordSum = w.reduce((sum, t) => sum + t.value, 0);
            const chips = w
              .map(
                (t) =>
                  `<div class="c${t.appliedRules.length ? " mod" : ""}${t.value === 0 ? " zero" : ""}" title="${esc(LETTER_NAMES[t.canonical] || "")}"><span class="l" lang="ar">${esc(t.ch)}</span><span class="v">${t.value}</span></div>`
              )
              .join("");
            return `<div class="w"><div class="wt"><span class="ar" lang="ar">${esc(w.map((t) => t.ch).join(""))}</span><b>${fmt(wordSum)}</b></div><div class="chips">${chips}</div></div>`;
          })
          .join("")
      : '<p class="empty" style="direction:ltr">No Arabic letters yet.</p>';
    $("seq").innerHTML = words.length ? esc(words.map((w) => w.map((t) => t.value).join("\u00b7")).join("  |  ")) : "";

    renderStats(allTokens, words);
    renderFrequency(allTokens);
    renderRootGroups(words);
    renderChart();
    $("o-m").setAttribute("aria-pressed", state.order === "m");
    $("o-g").setAttribute("aria-pressed", state.order === "g");

    renderNumberToLetters();
    if (typeof renderTarikh === "function" && state.tarikh) renderTarikh();
    saveState();
  }

  function renderStats(allTokens, words) {
    const counts = {};
    allTokens.forEach((t) => (counts[t.canonical] = (counts[t.canonical] || 0) + 1));
    const distinctLetters = Object.keys(counts);
    const repeated = distinctLetters.filter((k) => counts[k] > 1);
    const usedOnce = distinctLetters.filter((k) => counts[k] === 1);

    let fusoolCount = 0;
    words.forEach((w) => {
      let open = false;
      w.forEach((t) => {
        if (!open) fusoolCount++;
        open = t.joinsNext;
      });
    });

    const dottedCount = allTokens.filter((t) => t.isDotted).length;
    const sunCount = allTokens.filter((t) => SUN_LETTERS.has(t.canonical)).length;

    const rows = [
      ["Letters", "الحروف", allTokens.length],
      ["Words", "الكلمات", words.length],
      ["Fusool", "الفصول", fusoolCount],
      ["Different letters", "الحروف المختلفة", distinctLetters.length],
      ["Repeated letters", "المكررة", repeated.length],
      ["Used once", "المفردة", usedOnce.length],
      ["Dotted", "المنقوطة", dottedCount],
      ["Undotted", "المهملة", allTokens.length - dottedCount],
      ["Sun letters", "الشمسية", sunCount],
      ["Moon letters", "القمرية", allTokens.length - sunCount],
    ];
    $("stats").innerHTML = rows.map(([en, ar, n]) => `<div class="st"><b>${n}</b><span>${en}</span><span class="ar" lang="ar">${ar}</span></div>`).join("");

    const order = (k) => (k === "ء" ? -1 : ABJAD_LETTERS.indexOf(k));
    const sorted = (arr) => arr.slice().sort((a, b) => order(a) - order(b)).join(" ");
    $("lists").innerHTML = distinctLetters.length
      ? `<div>Repeated: <span class="ar" lang="ar">${esc(sorted(repeated)) || "\u2014"}</span></div><div>Used once: <span class="ar" lang="ar">${esc(sorted(usedOnce)) || "\u2014"}</span></div>`
      : "";
  }

  function renderFrequency(allTokens) {
    const table = state.order === "g" ? MAGHRIBI : MASHRIQI;
    const counts = {};
    const subtotals = {};
    allTokens.forEach((t) => {
      counts[t.canonical] = (counts[t.canonical] || 0) + 1;
      subtotals[t.canonical] = (subtotals[t.canonical] || 0) + t.value;
    });
    const order = (k) => (k === "ء" ? -1 : ABJAD_LETTERS.indexOf(k));
    const keys = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || order(a) - order(b));
    const max = Math.max(1, ...keys.map((k) => counts[k]));

    $("freq").innerHTML = keys.length
      ? keys
          .map((k) => {
            const pct = (counts[k] / max) * 100;
            const unitValue = k === "ء" ? (state.rules.nohamza ? 0 : 1) : table[k];
            const label = `${counts[k]} &times; ${unitValue}`;
            const outside = pct < 35;
            return `<div class="fr"><span class="ar" lang="ar">${k}</span><div class="bar"><i style="width:${pct}%"></i><em class="${outside ? "out" : ""}" style="${outside ? `left:calc(${pct}% + 8px)` : ""}">${label}</em></div><b>${fmt(subtotals[k])}</b></div>`;
          })
          .join("")
      : '<p class="empty">Nothing to count yet.</p>';
  }

  // A simple affix-stripping heuristic, not real morphological analysis: it
  // only knows the definite article, a handful of single-letter clitics,
  // and the common suffix morphemes below. Documented as approximate in the
  // UI's own disclosure (see abjad.html) rather than passed off as a true
  // root extractor.
  // "ك" (kaf of comparison, "like") is deliberately left out: it starts far
  // more real roots (كتب، كرم، كذب...) than it ever appears as a clitic, so
  // stripping it would chop more roots than it would correctly identify.
  const ROOT_CLITIC_PREFIXES = ["و", "ف", "ب", "ل"];
  const ROOT_SUFFIXES = ["ية", "ات", "ون", "ين", "هن", "هم", "كم", "تن", "تم", "نا", "ها", "وا", "ان", "ة"];

  function deriveRootCore(letters) {
    let s = letters;
    if (s.length > 4 && ROOT_CLITIC_PREFIXES.includes(s[0]) && s.slice(1, 3) === "ال") {
      s = s.slice(3);
    } else if (s.length > 3 && s.slice(0, 2) === "ال") {
      s = s.slice(2);
    } else if (s.length > 3 && ROOT_CLITIC_PREFIXES.includes(s[0])) {
      s = s.slice(1);
    }
    for (const suf of ROOT_SUFFIXES) {
      if (s.length - suf.length >= 2 && s.endsWith(suf)) {
        s = s.slice(0, s.length - suf.length);
        break;
      }
    }
    return s.length >= 2 ? s : letters;
  }

  function renderRootGroups(words) {
    const container = $("rootGroups");
    if (!container) return;
    const groups = {};
    words.forEach((w) => {
      const letters = w.map((t) => t.ch).join("");
      if (letters.length < 2) return;
      const core = deriveRootCore(letters);
      const value = w.reduce((sum, t) => sum + t.value, 0);
      (groups[core] || (groups[core] = [])).push({ letters, value });
    });
    const shared = Object.entries(groups).filter(([, members]) => members.length > 1);
    if (!shared.length) {
      container.innerHTML = '<p class="empty">No shared roots found among these words.</p>';
      return;
    }
    shared.sort((a, b) => b[1].length - a[1].length);
    container.innerHTML = shared
      .map(([core, members]) => {
        const total = members.reduce((sum, m) => sum + m.value, 0);
        const chips = members
          .map((m) => `<span class="rg-word" lang="ar">${esc(m.letters)} <b>${fmt(m.value)}</b></span>`)
          .join("");
        return `<div class="rg"><div class="rg-core"><span class="ar" lang="ar">${esc(core)}</span><small>approx. root, ${members.length} words</small></div><div class="rg-members">${chips}</div><div class="rg-total">combined ${fmt(total)}</div></div>`;
      })
      .join("");
  }

  function renderChart() {
    const table = state.order === "g" ? MAGHRIBI : MASHRIQI;
    $("chartSub").textContent =
      state.order === "g"
        ? "Maghribi order. The six letters that differ from Mashriqi are in red."
        : "Mashriqi order, the one most used in the East. Switch to Maghribi above to see the six letters that change.";
    $("chart").innerHTML = ABJAD_LETTERS.map(
      (l) => `<div class="ch${table[l] !== MASHRIQI[l] ? " diff" : ""}"><span class="ar" lang="ar">${l}</span><b>${fmt(table[l])}</b></div>`
    ).join("");
  }

  function renderRules() {
    $("rules").innerHTML =
      RULES.map(
        (r) =>
          `<label class="rule"><input type="checkbox" id="r-${r.id}" ${state.rules[r.id] ? "checked" : ""}><span><b>${esc(r.title)}</b> <span class="ar" lang="ar">${esc(r.ar)}</span><small>${esc(r.desc)}</small></span></label>`
      ).join("") +
      `<label class="rule sel" for="dotFilter"><span><b>Dotted and undotted letters</b><small>Count only one kind, giving the other 0.</small></span><select id="dotFilter"><option value="all">Count all letters</option><option value="dotted">Dotted only (منقوطة)</option><option value="plain">Undotted only (مهملة)</option></select></label>`;
    $("dotFilter").value = state.dotFilter;
  }

  function renderNumberToLetters() {
    const n = parseInt($("num").value, 10);
    if (!(n > 0)) { $("n2l").textContent = ""; $("n2lValue").textContent = ""; return; }
    const table = state.order === "g" ? MAGHRIBI : MASHRIQI;
    const letters = greedyLetters(n);
    $("n2l").textContent = letters.join(" ");
    $("n2lValue").textContent = letters.map((l) => table[l]).join(" + ") + " = " + fmt(n);
  }

  function renderHistory() {
    $("hist").innerHTML = state.history.length
      ? state.history
          .map(
            (h, i) =>
              `<li><button data-load="${i}" class="ar" lang="ar">${esc(h.text)}</button><b>${fmt(h.total)}</b><button data-del="${i}" aria-label="Delete">&#10005;</button></li>`
          )
          .join("")
      : '<li style="display:block;border-style:dashed;color:var(--abjad-mute)">Nothing saved yet. Press Save to keep a text and its value.</li>';
  }

  function applyDisplaySettings() {
    document.documentElement.style.setProperty("--abjad-ar-font", `"${state.font}"`);
    document.documentElement.style.setProperty("--abjad-ar-size", state.size + "px");
    $("font").value = state.font;
    $("size").value = state.size;
  }

  function breakdownText() {
    const rules = RULES.filter((r) => state.rules[r.id]).map((r) => r.title);
    return `${state.text.trim()}\n${lastWords.map((w) => w.map((t) => t.value).join("\u00b7")).join(" | ")}\n= ${lastTotal} (${state.order === "g" ? "Maghribi" : "Mashriqi"}${rules.length ? "; " + rules.join(", ") : ""})`;
  }

  const copyToClipboard = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast("Copied to clipboard", "success");
    } catch (e) {
      showToast("Copying was blocked by the browser here", "error");
    }
  };

  // ===================================================================
  // Tarikh (chronogram) maker
  // ===================================================================

  // A short built-in list of common chronogram words, used only to suggest
  // letters or words that would close a gap to the target year.
  const TARIKH_VOCAB =
    "مبارك سعيد سعادة فرح سرور نور خير بركة رحمة نعمة فتح نصر جميل جمال حسن حسنى كريم كرم عزيز عز شرف فخر مجد بشرى بشارة هدى هداية رضا رضوان سلام أمان أمن إيمان إسلام دين علم حكمة كتاب قلم مسجد دار بيت عرس زفاف ميلاد مولود ولد ابن بنت تاريخ سنة عام يوم شهر طيب طاهر صالح صادق أمين وفاء صفاء زين زينة ربيع زهرة ورد شمس قمر بدر نجم ضياء سراج فلاح نجاح توفيق ذكر شكر حمد فضل عطاء هدية تهنئة دعوة جنة فردوس كوثر بهجة سناء بهاء عيد تمام كمال".split(
      " "
    );

  let tarikhUndoStack = [];
  const tarikhWordParts = () => (window.__abjadTarikhWords || []).map((w) => w.map((t) => t.ch).join(""));

  function setTarikhText(newText) {
    tarikhUndoStack.push(state.tarikh.text);
    if (tarikhUndoStack.length > 30) tarikhUndoStack.shift();
    state.tarikh.text = newText;
    $("tkTxt").value = newText;
    renderTarikh();
    saveState();
  }

  function renderTarikh() {
    const target = parseInt(state.tarikh.year, 10) || 0;
    const words = analyse(state.tarikh.text);
    window.__abjadTarikhWords = words;
    const total = words.flat().reduce((sum, t) => sum + t.value, 0);
    const gap = target - total; // positive: phrase needs more

    const gapEl = $("tkGap").parentElement;
    const meterEl = $("tkMeter");
    const status = gap === 0 && target ? "ok" : gap > 0 ? "short" : "over";
    gapEl.className = "gap " + status;
    meterEl.className = "tkm " + (status === "over" ? "over" : status === "ok" ? "ok" : "");
    $("tkGap").textContent = gap === 0 && target ? fmt(target) : fmt(Math.abs(gap));
    $("tkGapL").textContent = !target
      ? "Enter a year"
      : gap === 0
      ? "Exact match: this phrase is a tarikh for " + target
      : gap > 0
      ? "more needed"
      : "too many";
    $("tkFill").style.width = target ? Math.min(100, (total / target) * 100) + "%" : "0";
    $("tkNums").innerHTML =
      `Phrase <b>${fmt(total)}</b> &middot; target <b>${fmt(target)}</b>` +
      (words.length ? ` &middot; <span class="ar" lang="ar" style="font-size:18px">${esc(words.map((w) => w.reduce((sum, t) => sum + t.value, 0)).join(" + "))}</span>` : "");
    $("tkUndo").disabled = !tarikhUndoStack.length;

    $("tkSug").innerHTML = target && gap !== 0 ? renderTarikhSuggestions(target, gap, words) : "";
    if (typeof checkerLastResult !== "undefined" && checkerLastResult) renderCheckerResults(checkerLastResult);
  }

  function renderTarikhSuggestions(target, gap, words) {
    const table = state.order === "g" ? MAGHRIBI : MASHRIQI;
    const wordInfo = words.map((w) => ({ text: w.map((x) => x.ch).join(""), value: w.reduce((sum, x) => sum + x.value, 0) }));
    const vocabValues = TARIKH_VOCAB.map((t) => ({ text: t, value: valueOf(t) }));
    const suggestButton = (action, arabic, small, data) =>
      `<button class="sb" data-act="${action}" data-a="${esc(data)}"><span class="ar" lang="ar">${esc(arabic)}</span><small>${esc(small)}</small></button>`;

    const groups = [];
    if (gap > 0) {
      const oneLetter = ABJAD_LETTERS.filter((l) => table[l] === gap);
      const oneWord = vocabValues.filter((x) => x.value === gap).slice(0, 12);
      const twoWords = [];
      for (let i = 0; i < vocabValues.length && twoWords.length < 10; i++) {
        for (let j = i; j < vocabValues.length && twoWords.length < 10; j++) {
          if (vocabValues[i].value + vocabValues[j].value === gap) twoWords.push(vocabValues[i].text + " " + vocabValues[j].text);
        }
      }
      if (oneLetter.length) groups.push(["Add one letter", oneLetter.map((l) => suggestButton("appendLetter", l, "+" + table[l], l)).join("")]);
      if (oneWord.length) groups.push(["Add a word", oneWord.map((x) => suggestButton("addWord", x.text, "+" + x.value, x.text)).join("")]);
      if (twoWords.length) groups.push(["Add two words", twoWords.map((t) => suggestButton("addWord", t, "+" + gap, t)).join("")]);
      const letters = greedyLetters(gap);
      groups.push([
        "Letters that make up the gap",
        `<p><span class="ar" lang="ar" style="font-size:28px">${esc(letters.join(" "))}</span> &nbsp;${esc(letters.map((l) => table[l]).join(" + "))} = ${fmt(gap)}</p>`,
      ]);
    } else {
      const need = -gap;
      const removeLetter = [];
      words.forEach((w, wi) => w.forEach((t, ti) => { if (t.value === need && removeLetter.length < 8) removeLetter.push({ wi, ti, ch: t.ch, word: wordInfo[wi].text }); }));
      const removeWord = wordInfo.map((w, i) => ({ ...w, i })).filter((w) => w.value === need);
      if (removeLetter.length) groups.push(["Remove one letter", removeLetter.map((x) => suggestButton("removeLetter", x.ch, "from " + x.word + " \u2212" + need, x.wi + "," + x.ti)).join("")]);
      if (removeWord.length) groups.push(["Remove a word", removeWord.map((w) => suggestButton("removeWord", w.text, "\u2212" + need, String(w.i))).join("")]);
    }
    const swaps = [];
    wordInfo.forEach((w, i) => {
      const needValue = w.value + gap;
      if (needValue > 0) vocabValues.filter((x) => x.value === needValue && x.text !== w.text).slice(0, 4).forEach((x) => { if (swaps.length < 12) swaps.push({ i, from: w.text, to: x.text }); });
    });
    if (swaps.length) groups.push(["Swap a word", swaps.map((x) => suggestButton("swapWord", x.from + " \u2190 " + x.to, "", x.i + "|" + x.to)).join("")]);
    if (!groups.length) groups.push(["", "<p>No single change from the word list closes this gap. Try rewording, or shorten the phrase.</p>"]);

    return groups.map(([title, html]) => `<div class="sg">${title ? `<h3>${title}</h3>` : ""}<div class="row">${html}</div></div>`).join("");
  }

  function handleTarikhSuggestionClick(e) {
    const button = e.target.closest("button[data-act]");
    if (!button) return;
    const data = button.dataset.a;
    const text = state.tarikh.text.trim();
    if (button.dataset.act === "addWord") setTarikhText((text + " " + data).trim());
    else if (button.dataset.act === "appendLetter") setTarikhText(text + data);
    else if (button.dataset.act === "removeWord") { const parts = tarikhWordParts(); parts.splice(+data, 1); setTarikhText(parts.join(" ")); }
    else if (button.dataset.act === "swapWord") { const [i, to] = data.split("|"); const parts = tarikhWordParts(); parts[+i] = to; setTarikhText(parts.join(" ")); }
    else if (button.dataset.act === "removeLetter") {
      const [wi, ti] = data.split(",").map(Number);
      const parts = tarikhWordParts();
      const w = window.__abjadTarikhWords[wi];
      parts[wi] = w.filter((_, k) => k !== ti).map((x) => x.ch).join("");
      setTarikhText(parts.filter(Boolean).join(" "));
    }
  }

  // Hijri <-> Gregorian date conversion, using the tabular (civil, "Kuwaiti
  // algorithm") Islamic calendar: a fixed arithmetic calendar, not based on
  // moon sighting, the same kind many printed Hijri calendars use. It is
  // deterministic and needs no network lookup, but a locally-announced
  // (sighting-based) calendar can land a day or two earlier or later,
  // especially near month boundaries - disclosed in the widget itself.
  const ISLAMIC_EPOCH_IDN = 1948440;
  const GREGORIAN_EPOCH_JD = 1721425.5;
  const HIJRI_MONTHS = [
    "Muharram", "Safar", "Rabi al-Awwal", "Rabi al-Thani", "Jumada al-Ula", "Jumada al-Akhira",
    "Rajab", "Shaban", "Ramadan", "Shawwal", "Dhu al-Qadah", "Dhu al-Hijjah",
  ];

  function dmod(a, b) { return a - b * Math.floor(a / b); }
  function leapGregorian(year) { return (year % 4 === 0) && !(year % 100 === 0 && year % 400 !== 0); }
  function gregorianToJD(year, month, day) {
    return (GREGORIAN_EPOCH_JD - 1) + 365 * (year - 1) + Math.floor((year - 1) / 4) -
      Math.floor((year - 1) / 100) + Math.floor((year - 1) / 400) +
      Math.floor((367 * month - 362) / 12) + (month <= 2 ? 0 : (leapGregorian(year) ? -1 : -2)) + day;
  }
  function jdToGregorian(jd) {
    const wjd = Math.floor(jd - 0.5) + 0.5;
    const depoch = wjd - GREGORIAN_EPOCH_JD;
    const quadricent = Math.floor(depoch / 146097);
    const dqc = dmod(depoch, 146097);
    const cent = Math.floor(dqc / 36524);
    const dcent = dmod(dqc, 36524);
    const quad = Math.floor(dcent / 1461);
    const dquad = dmod(dcent, 1461);
    const yindex = Math.floor(dquad / 365);
    let year = quadricent * 400 + cent * 100 + quad * 4 + yindex;
    if (!(cent === 4 || yindex === 4)) year += 1;
    const yearday = wjd - gregorianToJD(year, 1, 1);
    const leapadj = wjd < gregorianToJD(year, 3, 1) ? 0 : (leapGregorian(year) ? 1 : 2);
    const month = Math.floor(((yearday + leapadj) * 12 + 373) / 367);
    const day = wjd - gregorianToJD(year, month, 1) + 1;
    return { year, month, day };
  }
  function islamicLeap(year) { return dmod(11 * year + 14, 30) < 11; }
  function islamicMonthLength(year, month) {
    if (month === 12) return islamicLeap(year) ? 30 : 29;
    return month % 2 === 1 ? 30 : 29;
  }
  function islamicToIDN(year, month, day) {
    let idn = ISLAMIC_EPOCH_IDN;
    if (year >= 1) { for (let y = 1; y < year; y++) idn += islamicLeap(y) ? 355 : 354; }
    else { for (let y = year; y < 1; y++) idn -= islamicLeap(y) ? 355 : 354; }
    for (let m = 1; m < month; m++) idn += islamicMonthLength(year, m);
    return idn + (day - 1);
  }
  function idnToIslamic(idn) {
    let year = Math.floor((idn - ISLAMIC_EPOCH_IDN) / 354.367) + 1;
    while (islamicToIDN(year, 1, 1) > idn) year--;
    while (islamicToIDN(year + 1, 1, 1) <= idn) year++;
    let month = 1;
    while (month < 12 && islamicToIDN(year, month + 1, 1) <= idn) month++;
    return { year, month, day: idn - islamicToIDN(year, month, 1) + 1 };
  }
  function islamicToJD(year, month, day) { return islamicToIDN(year, month, day) - 0.5; }
  function jdToIslamic(jd) { return idnToIslamic(Math.floor(jd + 0.5)); }
  function gregorianToHijri(year, month, day) { return jdToIslamic(gregorianToJD(year, month, day)); }
  function hijriToGregorian(year, month, day) { return jdToGregorian(islamicToJD(year, month, day)); }

  function initHijriWidget() {
    const hY = $("hjY"), hM = $("hjM"), hD = $("hjD"), gDate = $("hjG"), out = $("hjOut");
    if (!hY || !gDate) return;
    HIJRI_MONTHS.forEach((name, i) => {
      const opt = document.createElement("option");
      opt.value = i + 1;
      opt.textContent = `${i + 1}. ${name}`;
      hM.appendChild(opt);
    });

    function setFromGregorian(y, m, d) {
      const h = gregorianToHijri(y, m, d);
      hY.value = h.year; hM.value = h.month; hD.value = h.day;
      gDate.value = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      out.textContent = `${h.day} ${HIJRI_MONTHS[h.month - 1]} ${h.year} AH`;
    }
    function setFromHijri(y, m, d) {
      const maxDay = islamicMonthLength(y, m);
      d = Math.min(Math.max(1, d), maxDay);
      const g = hijriToGregorian(y, m, d);
      gDate.value = `${String(g.year).padStart(4, "0")}-${String(g.month).padStart(2, "0")}-${String(g.day).padStart(2, "0")}`;
      out.textContent = `${d} ${HIJRI_MONTHS[m - 1]} ${y} AH`;
    }

    const today = new Date();
    setFromGregorian(today.getFullYear(), today.getMonth() + 1, today.getDate());

    [hY, hM, hD].forEach((el) => el.addEventListener("input", () => {
      const y = parseInt(hY.value, 10), m = parseInt(hM.value, 10), d = parseInt(hD.value, 10);
      if (y && m && d) setFromHijri(y, m, d);
    }));
    gDate.addEventListener("input", () => {
      if (!gDate.value) return;
      const [y, m, d] = gDate.value.split("-").map(Number);
      if (y && m && d) setFromGregorian(y, m, d);
    });
    $("hjToday").onclick = () => { const t = new Date(); setFromGregorian(t.getFullYear(), t.getMonth() + 1, t.getDate()); };
    $("hjUseYear").onclick = () => {
      const y = parseInt(hY.value, 10);
      if (!y) return;
      state.tarikh.year = y; $("tkYear").value = y; renderTarikh(); saveState();
    };
  }

  function initTarikh() {
    let hijriYear = null;
    try {
      hijriYear = parseInt(new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", { year: "numeric" }).format(new Date()), 10) || null;
    } catch (e) {
      // Some browsers don't support the Islamic calendar formatter; the Hijri shortcut button is simply disabled below.
    }
    const gregorianYear = new Date().getFullYear();
    state.tarikh = state.tarikh || { year: hijriYear || 1448, text: "نور مبارك" };

    $("tkH").textContent = hijriYear ? `Hijri ${hijriYear}` : "Hijri";
    $("tkH").disabled = !hijriYear;
    $("tkG").textContent = `${gregorianYear} AD`;
    $("tkYear").value = state.tarikh.year;
    $("tkTxt").value = state.tarikh.text;

    $("tkYear").addEventListener("input", (e) => { state.tarikh.year = e.target.value; renderTarikh(); saveState(); });
    $("tkTxt").addEventListener("input", (e) => { state.tarikh.text = e.target.value; renderTarikh(); saveState(); });
    $("tkH").onclick = () => { state.tarikh.year = hijriYear; $("tkYear").value = hijriYear; renderTarikh(); saveState(); };
    $("tkG").onclick = () => { state.tarikh.year = gregorianYear; $("tkYear").value = gregorianYear; renderTarikh(); saveState(); };
    $("tkUse").onclick = () => { if (state.text.trim()) setTarikhText(state.text.trim()); };
    $("tkUndo").onclick = () => {
      if (!tarikhUndoStack.length) return;
      state.tarikh.text = tarikhUndoStack.pop();
      $("tkTxt").value = state.tarikh.text;
      renderTarikh();
      saveState();
    };
    $("tkSug").addEventListener("click", guarded("tarikh suggestion", handleTarikhSuggestionClick));
    renderTarikh();
  }

  // ===================================================================
  // Arabic check: built-in grammar and spelling rules for short phrases
  // Written for this calculator; runs entirely in the page, nothing is sent.
  // ===================================================================

  const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
  const TANWIN = /[\u064B\u064C\u064D]/;
  const stripDiacritics = (w) => w.replace(DIACRITICS, "");
  const plainForm = (w) => stripDiacritics(w).replace(/[أإآٱ]/g, "ا");

  const PREPOSITIONS = new Set(["من", "في", "الى", "على", "عن", "حتى", "منذ", "مذ", "عند", "مع", "بعد", "قبل", "لدى", "نحو", "فوق", "تحت", "بين", "دون", "حول", "لدن"]);
  const NAWASIKH = new Set(["ان", "لكن", "كان", "ليت", "لعل"]);
  // Spelled with a plain alif but needs hamza (the abjad value doesn't change - every alif form counts 1).
  const HAMZA_WORDS = {
    الى: "إلى", اذا: "إذا", انا: "أنا", لان: "لأن", ايضا: "أيضا", اين: "أين", امام: "أمام", الاسلام: "الإسلام",
    الايمان: "الإيمان", الامام: "الإمام", الامة: "الأمة", الانسان: "الإنسان", الاخرة: "الآخرة", الاول: "الأول",
    الاولى: "الأولى", اكبر: "أكبر", اعظم: "أعظم", امير: "أمير", اهل: "أهل", احمد: "أحمد", ابو: "أبو", ابي: "أبي",
    ابا: "أبا", اخو: "أخو",
  };
  // ى written as ي, or ي written as ى (ambiguous words left out on purpose).
  const YA_WORDS = {
    فى: "في", حتي: "حتى", متي: "متى", مصطفي: "مصطفى", موسي: "موسى", عيسي: "عيسى", مرتضي: "مرتضى", مجتبي: "مجتبى",
    الهدي: "الهدى", الضحي: "الضحى", التقوي: "التقوى", الكبري: "الكبرى", العظمي: "العظمى", الحسني: "الحسنى",
    الاعلي: "الأعلى", بشري: "بشرى", ذكري: "ذكرى", الذى: "الذي", التى: "التي",
  };
  // Definite words that rightly end in ه, not ة.
  const HA_OK = new Set([
    "الله", "الاله", "الوجه", "الفقه", "الشبه", "الكره", "الجاه", "المياه", "الشفاه", "الافواه", "السفيه", "الفقيه",
    "النبيه", "الوجيه", "التنبيه", "التوجيه", "التنزيه", "التشبيه", "الانتباه", "الاتجاه", "الاشباه", "المتشابه",
    "المكروه", "الوجوه", "الفواكه", "الالهه",
  ]);
  // Masculine words that end in ة, and feminine words without ة.
  const MASCULINE_WITH_TA = new Set([
    "خليفة", "الخليفة", "علامة", "العلامة", "حمزة", "طلحة", "معاوية", "اسامة", "عروة", "عبيدة", "قتادة", "حذيفة",
    "عكرمة", "رحالة", "الرحالة", "داعية", "الداعية", "نابغة", "النابغة", "عنترة", "ميسرة", "مسلمة", "سلمة", "ثعلبة",
    "جبلة", "عطية", "عتبة", "شيبة", "عقبة", "حارثة", "زرارة", "ربيعة",
  ]);
  const FEMININE_WITHOUT_TA = new Set([
    "دار", "الدار", "شمس", "الشمس", "ارض", "الارض", "نفس", "النفس", "روح", "الروح", "عين", "العين", "يد", "اليد",
    "حرب", "الحرب", "ريح", "الريح", "بئر", "البئر", "نار", "النار", "سماء", "السماء", "دنيا", "الدنيا", "مريم",
    "زينب", "فاطمة",
  ]);
  // Common masculine nouns in tarikh phrases (for هذه/تلك and adjective checks).
  const MASCULINE_NOUNS = new Set([
    "عام", "العام", "يوم", "اليوم", "شهر", "الشهر", "بيت", "البيت", "كتاب", "الكتاب", "مسجد", "المسجد", "نور",
    "النور", "قصر", "القصر", "عيد", "العيد", "ميلاد", "الميلاد", "مولد", "المولد", "مولود", "المولود", "قبر",
    "القبر", "مقام", "المقام", "فتح", "الفتح", "نصر", "النصر", "عرس", "العرس", "زفاف", "الزفاف", "بناء", "البناء",
    "مرقد", "المرقد", "ضريح", "الضريح", "داعي", "الداعي", "امام", "الامام", "سيد", "السيد", "مولانا", "قمر",
    "القمر", "بدر", "البدر", "زمان", "الزمان", "عصر", "العصر", "وقت", "الوقت", "تاريخ", "التاريخ", "دين", "الدين",
    "علم", "العلم", "مجلس", "المجلس", "مكان", "المكان",
  ]);
  // Adjectives (masculine form) that take ة with a feminine noun.
  const AGREEING_ADJECTIVES = new Set([
    "سعيد", "مبارك", "جديد", "جميل", "كريم", "عظيم", "طيب", "كبير", "صغير", "مجيد", "شريف", "حميد", "رشيد", "عزيز",
    "منير", "بديع", "رفيع", "بهيج", "سديد", "وحيد", "قديم", "اول", "عالي", "زاهر", "باهر", "طاهر", "فاخر", "عامر",
    "نافع", "صالح", "واسع", "شامخ", "خالد", "دائم", "مقدس", "معظم", "مكرم", "منور", "مشرف", "محمود", "مسعود",
    "ميمون", "مأمون", "مأنوس", "مرضي", "مقبول", "مشكور", "مبرور", "موفق", "مزهر",
  ]);
  // Past-tense verbs that take ت with a feminine subject.
  const FEMININE_AGREEING_VERBS = new Set([
    "حل", "تم", "جاء", "اتى", "بدا", "ولد", "ظهر", "كان", "اشرق", "طلع", "بزغ", "قام", "فتح", "بني", "شيد", "انتهى",
    "اكتمل", "حصل", "وقع", "صار", "اصبح", "عاد", "مضى", "رحل", "توفي", "زار", "نزل",
  ]);
  // Words ending in ون/ين that are actually singular - no case ending applies.
  const WUN_SINGULAR_OK = new Set([
    "زيتون", "قانون", "صابون", "ليمون", "عربون", "فرعون", "هارون", "قارون", "مضمون", "مكنون", "مخزون", "مأمون",
    "ميمون", "مجنون", "مسنون", "مدفون", "مسكون", "مكون", "مأذون", "كانون", "طاعون", "حلزون", "افلاطون", "شمعون",
    "خاتون", "مسكين", "يقين", "دين", "حين", "عين", "طين", "تين", "امين", "يمين", "سنين", "سجين", "معين", "مبين",
    "حسين", "ياسين", "الدين", "الحين", "العين", "اليقين", "الامين", "اليمين", "الحسين", "المبين",
  ]);

  const isDefinite = (p) => /^(ال|بال|لل|كال|فال|وال)/.test(p) && p.length > 3;
  const stemOf = (p) => p.replace(/^(و|ف)?(ب|ل|ك)?ال/, "").replace(/^لل/, "");
  const endsInTa = (p) => /ة$/.test(p);
  const isFeminine = (p) => (endsInTa(p) && !MASCULINE_WITH_TA.has(p)) || FEMININE_WITHOUT_TA.has(p);
  const addTaMarbuta = (w) => w.replace(/[\u064B-\u0652]*$/, "") + "ة";

  // Checks a short phrase for common tarikh-phrase mistakes. Returns a list
  // of { i, level: 'likely'|'check', title, why, from, to, text } entries,
  // each describing one suggested fix and the full phrase with it applied.
  function arabicCheck(phraseText) {
    const rawWords = phraseText.trim().split(/\s+/).filter(Boolean);
    const plainWords = rawWords.map(plainForm);
    const out = [];
    const suggestFix = (i, replacement, level, title, why) => {
      const words = rawWords.slice();
      if (replacement === null) words.splice(i, 1);
      else words[i] = replacement;
      out.push({ i, level, title, why, from: rawWords[i], to: replacement, text: words.join(" ") });
    };

    plainWords.forEach((p, i) => {
      const word = stripDiacritics(rawWords[i]);
      const prev = i ? plainWords[i - 1] : "";
      const next = plainWords[i + 1] || "";

      // Letters that can only stand at the end of a word.
      if (/ة./.test(word)) suggestFix(i, word.replace(/ة(?=.)/g, "ت"), "likely", "ة in the middle of a word", "ة is only written at the end of a word. In the middle it is ت.");
      if (/ى./.test(word)) suggestFix(i, word.replace(/ى(?=.)/g, "ي"), "likely", "ى in the middle of a word", "ى is only written at the end of a word. In the middle it is ي.");
      // ال together with tanwin.
      if (/^(و|ف)?(ب|ل|ك)?ال/.test(p) && TANWIN.test(rawWords[i])) suggestFix(i, rawWords[i].replace(/[\u064B\u064C\u064D]/g, ""), "likely", "ال with tanwin", "A word with ال cannot also have tanwin (ً ٌ ٍ).");
      // Hamza on common words.
      if (Object.prototype.hasOwnProperty.call(HAMZA_WORDS, word)) {
        const corrected = HAMZA_WORDS[word];
        suggestFix(i, corrected, "likely", "Missing hamza", `Written with hamza: ${corrected}. The value does not change, because every form of alif counts 1.`);
      }
      if (word === "ان") {
        if (i === 0 || prev === "قال" || prev === "وقال") suggestFix(i, "إن", "check", "ان: check the hamza", "At the start of a sentence or after قال it is إنّ.");
        else suggestFix(i, "أن", "check", "ان: check the hamza", "In the middle of a sentence it is usually أنْ or أنّ, sometimes إنّ.");
      }
      // ى / ي confusion.
      if (Object.prototype.hasOwnProperty.call(YA_WORDS, word)) {
        const corrected = YA_WORDS[word];
        const valueChanges = /ى$/.test(corrected) !== /ى$/.test(word);
        suggestFix(i, corrected, "likely", "ى and ي mixed up", `Written ${corrected}.` + (valueChanges ? ' The value changes only if "Alif maqsura as alif" is on.' : ""));
      }
      // Definite word ending in ه that is probably ة.
      if (isDefinite(p) && /ه$/.test(p) && !/(يه|اه)$/.test(p) && !HA_OK.has(p) && !HA_OK.has("ال" + stemOf(p)) && !/^(ب|ل|ك)?الله$|^لله$/.test(p)) {
        suggestFix(i, word.replace(/ه$/, "ة"), "check", "ه or ة at the end?", 'If this is a feminine word such as الجنة or الرحمة, it ends in ة. The value stays the same unless "Ta marbuta as ta" is on, when ة counts 400.');
      }
      // Genitive after a preposition (or ب/ل/ك + ال), accusative after إنّ and its sisters.
      const isGenitive = PREPOSITIONS.has(prev) || (/^(ب|ل|ك)/.test(p) && isDefinite(p) && !/^(ال)/.test(p));
      const isAccusative = NAWASIKH.has(prev) && prev !== "كان";
      if ((isGenitive || isAccusative) && /ون$/.test(p)) {
        const stem = stemOf(p);
        if (stem.length >= 5 && !WUN_SINGULAR_OK.has(stem) && !WUN_SINGULAR_OK.has(p)) {
          suggestFix(i, word.replace(/ون$/, "ين"), "check", "ـون after " + (isGenitive ? "a preposition" : rawWords[i - 1]),
            (isGenitive ? "After a preposition" : "After " + rawWords[i - 1]) + " a sound masculine plural ends in ـين, not ـون (for example في المؤمنين). Skip this if the word is singular.");
        }
      }
      if (isGenitive && (p === "ابو" || p === "اخو" || p === "ذو" || p === "حمو")) {
        suggestFix(i, { ابو: "أبي", اخو: "أخي", ذو: "ذي", حمو: "حمي" }[p], "likely", rawWords[i] + " after a preposition", "After a preposition these nouns end in ي: من أبي بكر, في ذي الحجة.");
      }
      if (isAccusative && (p === "ابو" || p === "اخو" || p === "ذو")) {
        suggestFix(i, { ابو: "أبا", اخو: "أخا", ذو: "ذا" }[p], "likely", rawWords[i] + " after " + rawWords[i - 1], "After إنّ and its sisters these nouns end in ا: إنّ أبا بكر.");
      }
      // Demonstrative agreement.
      if ((p === "هذا" || p === "ذلك") && isDefinite(next) && endsInTa(next) && !MASCULINE_WITH_TA.has(next)) {
        suggestFix(i, p === "هذا" ? "هذه" : "تلك", "check", rawWords[i] + " with a feminine word", `${rawWords[i + 1]} is feminine, so it takes ${p === "هذا" ? "هذه" : "تلك"}.`);
      }
      if ((p === "هذه" || p === "تلك") && MASCULINE_NOUNS.has(next)) {
        suggestFix(i, p === "هذه" ? "هذا" : "ذلك", "check", rawWords[i] + " with a masculine word", `${rawWords[i + 1]} is masculine, so it takes ${p === "هذه" ? "هذا" : "ذلك"}.`);
      }
      // Verb before a feminine subject.
      if (FEMININE_AGREEING_VERBS.has(p) && next && isDefinite(next) && isFeminine(next) && !/^(ب|ل|ك)/.test(next)) {
        const stem = stripDiacritics(rawWords[i]).replace(/[اى]$/, (m) => (m === "ى" ? "ي" : "ا"));
        const specialCases = { اتى: "أتت", بدا: "بدأت", اشرق: "أشرقت", انتهى: "انتهت", مضى: "مضت", اصبح: "أصبحت", بني: "بنيت", توفي: "توفيت" };
        suggestFix(i, specialCases[p] || stem + "ت", "check", "Verb before a feminine subject", `${rawWords[i + 1]} is feminine, so the verb usually takes ت (حلّت السنة, تمّت العمارة).`);
      }
      // Noun + adjective agreement (gender), same definiteness.
      if (i > 0) {
        const noun = plainWords[i - 1];
        const nounIsDefinite = isDefinite(noun);
        const adjIsDefinite = isDefinite(p);
        const adjStem = adjIsDefinite ? stemOf(p) : p;
        if (nounIsDefinite === adjIsDefinite && !PREPOSITIONS.has(noun)) {
          if (isFeminine(noun) && AGREEING_ADJECTIVES.has(adjStem)) {
            suggestFix(i, addTaMarbuta(stripDiacritics(rawWords[i])), "check", "Adjective after a feminine noun",
              `${rawWords[i - 1]} is feminine, so a describing word after it takes ة: ${addTaMarbuta(stripDiacritics(rawWords[i]))}. Skip this if ${rawWords[i]} is not describing ${rawWords[i - 1]}.`);
          } else if (MASCULINE_NOUNS.has(noun) && endsInTa(p) && AGREEING_ADJECTIVES.has(adjStem.replace(/ة$/, ""))) {
            suggestFix(i, stripDiacritics(rawWords[i]).replace(/ة$/, ""), "check", "Adjective after a masculine noun", `${rawWords[i - 1]} is masculine, so a describing word after it has no ة.`);
          }
        }
      }
      // Idafa: the first term never takes ال or tanwin (only checked before الله, where it is certain).
      if (next === "الله" && isDefinite(p) && p !== "الله" && !/^(و|ف)?(ب|ل|ك)?الل/.test(p)) {
        const withoutAl = stripDiacritics(rawWords[i]).replace(/^(و|ف)?(ب|ل|ك)?ال/, (m, a, b) => (a || "") + (b || ""));
        suggestFix(i, withoutAl, "likely", "ال on the first word of an idafa", `In an idafa such as ${withoutAl} الله, the first word has no ال.`);
      }
      if (next === "الله" && !isDefinite(p) && TANWIN.test(rawWords[i]) && !PREPOSITIONS.has(p)) {
        suggestFix(i, rawWords[i].replace(/[\u064B\u064C\u064D]/g, ""), "likely", "Tanwin on the first word of an idafa", "In an idafa the first word has no tanwin.");
      }
      // The same word twice.
      if (i > 0 && p === prev && p !== "الله") suggestFix(i, null, "check", "Word repeated", "The same word appears twice in a row.");
    });

    const seen = new Set();
    return out.filter((fix) => {
      const key = fix.i + "|" + fix.text;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  const bidiWrap = (t) => esc(t).replace(/[\u0600-\u06FF](?:[\u0600-\u06FF\s]*[\u0600-\u06FF])?/g, (m) => `<bdi lang="ar">${m}</bdi>`);

  let checkerLastResult = null;
  function renderCheckerResults(list) {
    const target = parseInt(state.tarikh.year, 10) || 0;
    const currentValue = valueOf(state.tarikh.text);
    const likelyCount = list.filter((f) => f.level === "likely").length;
    const checkCount = list.length - likelyCount;
    let html = `<div class="ckv ${list.length ? "bad" : "good"}"><b>${
      list.length
        ? (likelyCount ? `${likelyCount} likely mistake${likelyCount > 1 ? "s" : ""}` : "Nothing certain") + (checkCount ? `, ${checkCount} thing${checkCount > 1 ? "s" : ""} to check` : "")
        : "No problems found by the built-in rules."
    }</b></div>`;
    html += list
      .map((f) => {
        const newValue = valueOf(f.text);
        const diffFromTarget = target - newValue;
        const diffFromCurrent = newValue - currentValue;
        return `<div class="cks"><span class="cklab">${f.level === "likely" ? "Likely mistake" : "Check this"} &middot; ${esc(f.title)}</span><span class="ar" lang="ar">${esc(f.from)} &larr; ${
          f.to === null ? "(remove)" : esc(f.to)
        }</span><small style="grid-column:1/-1">${bidiWrap(f.why)}</small><span class="gv ${diffFromTarget === 0 ? "ok" : "no"}" style="grid-column:1/-1">Phrase becomes ${fmt(newValue)}${
          diffFromCurrent ? ` (${diffFromCurrent > 0 ? "+" : ""}${diffFromCurrent})` : " (value unchanged)"
        }${target ? (diffFromTarget === 0 ? " &middot; exact tarikh" : diffFromTarget > 0 ? " &middot; " + fmt(diffFromTarget) + " short" : " &middot; " + fmt(-diffFromTarget) + " over") : ""}</span><button class="btn" data-use="${esc(
          f.text
        )}">Use this fix</button></div>`;
      })
      .join("");
    $("ckOut").innerHTML = html;
  }

  function runArabicCheck() {
    const text = state.tarikh.text.trim();
    if (!text) { showToast("Type a phrase first", "info"); return; }
    checkerLastResult = arabicCheck(text);
    renderCheckerResults(checkerLastResult);
    logUsage("arabic checks");
  }

  // ===================================================================
  // Share card (canvas image) and "reopen this calculation" link
  // ===================================================================

  const SITE_CONFIG = Object.assign({ siteName: "", siteUrl: "" }, window.ABJAD_CONFIG || {});
  const APP_NAME = "Abjad calculator";
  const RULE_IDS = RULES.map((r) => r.id);

  const base64UrlEncode = (obj) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(obj)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const base64UrlDecode = (s) => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));

  function buildShareLink() {
    const payload = { t: state.text.trim(), o: state.order, r: RULE_IDS.reduce((acc, id, i) => acc | (state.rules[id] ? 1 << i : 0), 0) };
    if (state.dotFilter !== "all") payload.d = state.dotFilter;
    const base = SITE_CONFIG.siteUrl || location.href;
    return base.split("#")[0] + "#abjad=" + base64UrlEncode(payload);
  }

  function readShareLink(hash) {
    const match = /(?:^#|&)abjad=([A-Za-z0-9_-]+)/.exec(hash || "");
    if (!match) return false;
    try {
      const payload = base64UrlDecode(match[1]);
      if (typeof payload.t !== "string") return false;
      state.text = payload.t;
      state.order = payload.o === "g" ? "g" : "m";
      state.rules = {};
      RULE_IDS.forEach((id, i) => { if (payload.r & (1 << i)) state.rules[id] = true; });
      state.dotFilter = ["dotted", "plain"].includes(payload.d) ? payload.d : "all";
      return true;
    } catch (e) {
      return false;
    }
  }

  function wrapCanvasLines(ctx, words, maxWidth) {
    const lines = [];
    let current = "";
    for (const w of words) {
      const candidate = current ? current + " " + w : w;
      if (ctx.measureText(candidate).width > maxWidth && current) { lines.push(current); current = w; }
      else current = candidate;
    }
    if (current) lines.push(current);
    return lines;
  }

  async function drawShareCard() {
    const size = 1080;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    const arabicFont = `"${state.font}","Amiri","Noto Naskh Arabic",serif`;
    const latinFont = "Figtree,system-ui,sans-serif";
    try {
      await Promise.all([document.fonts.load(`700 80px "${state.font}"`, "ابجد"), document.fonts.load("800 80px Figtree", "0123")]);
    } catch (e) {
      // Font not ready in time: the canvas falls back to the browser default, which is still legible.
    }

    ctx.fillStyle = "#1f3f99";
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = "rgba(255,255,255,.22)";
    ctx.lineWidth = 3;
    ctx.strokeRect(36, 36, size - 72, size - 72);
    ctx.fillStyle = "#d23b22";
    ctx.fillRect(36, size - 150, size - 72, 114);
    ctx.textBaseline = "alphabetic";

    ctx.fillStyle = "#c9d4f5";
    ctx.font = `600 30px ${latinFont}`;
    ctx.textAlign = "left";
    ctx.direction = "ltr";
    if (SITE_CONFIG.siteName || SITE_CONFIG.siteUrl) ctx.fillText(APP_NAME, 84, 112);
    ctx.textAlign = "right";
    ctx.direction = "rtl";
    ctx.font = `400 38px ${arabicFont}`;
    ctx.fillText("حساب الجُمَّل", size - 84, 114);

    const words = lastWords.map((w) => w.map((t) => t.ch).join(""));
    let fontSize = 96;
    let lines = [];
    for (; fontSize >= 44; fontSize -= 6) {
      ctx.font = `700 ${fontSize}px ${arabicFont}`;
      lines = wrapCanvasLines(ctx, words, size - 200);
      if (lines.length <= 3) break;
    }
    if (lines.length > 3) { lines = lines.slice(0, 3); lines[2] = lines[2] + " \u2026"; }
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.direction = "rtl";
    const lineHeight = fontSize * 1.5;
    let y = 200 + fontSize;
    lines.forEach((l) => { ctx.fillText(l, size / 2, y); y += lineHeight; });

    ctx.direction = "ltr";
    ctx.font = `800 ${lastTotal > 99999 ? 170 : 220}px ${latinFont}`;
    ctx.fillText(fmt(lastTotal), size / 2, Math.max(y + 170, 640));

    const sequence = lastWords.map((w) => w.reduce((sum, t) => sum + t.value, 0)).reverse().join(" + ");
    ctx.font = `600 32px ${latinFont}`;
    ctx.fillStyle = "#c9d4f5";
    let shortSeq = sequence;
    while (ctx.measureText(shortSeq).width > size - 200 && shortSeq.length > 4) shortSeq = shortSeq.slice(0, -4);
    if (shortSeq !== sequence) shortSeq = shortSeq.replace(/[ +]*$/, "") + " \u2026";
    if (lastWords.length > 1) ctx.fillText(shortSeq + (shortSeq === sequence ? " = " + fmt(lastTotal) : ""), size / 2, Math.max(y + 240, 710));

    const activeRuleTitles = RULES.filter((r) => state.rules[r.id]).map((r) => r.title);
    ctx.font = `400 28px ${latinFont}`;
    ctx.fillText(
      (state.order === "g" ? "Maghribi order" : "Mashriqi order") + (activeRuleTitles.length ? " \u00b7 " + activeRuleTitles.length + " rule" + (activeRuleTitles.length > 1 ? "s" : "") + " on" : ""),
      size / 2,
      Math.max(y + 300, 770)
    );

    ctx.fillStyle = "#ffffff";
    ctx.font = `700 34px ${latinFont}`;
    ctx.textAlign = "center";
    let host = "";
    try { host = SITE_CONFIG.siteUrl ? new URL(SITE_CONFIG.siteUrl).host.replace(/^www\./, "") : ""; } catch (e) { /* no siteUrl configured */ }
    ctx.fillText([SITE_CONFIG.siteName, host].filter(Boolean).join(" \u00b7 ") || APP_NAME, size / 2, size - 80);
    return canvas;
  }

  let shareCardBlob = null;
  async function openShareCard() {
    if (!lastWords.length) { showToast("Type some Arabic text first", "info"); return; }
    const canvas = await drawShareCard();
    $("cardImg").src = canvas.toDataURL("image/png");
    shareCardBlob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    const file = new File([shareCardBlob], "abjad.png", { type: "image/png" });
    $("dShare").hidden = !(navigator.canShare && navigator.canShare({ files: [file] }));
    $("dCopyI").hidden = !(window.ClipboardItem && navigator.clipboard && navigator.clipboard.write);
    try { $("dlg").showModal(); } catch (e) { $("dlg").setAttribute("open", ""); }
    logUsage("share cards");
  }

  // ===================================================================
  // Wiring everything up
  // ===================================================================

  function initEvents() {
    const safeRenderMain = guarded("render", renderMain);

    $("txt").value = state.text;
    $("txt").addEventListener("input", (e) => { state.text = e.target.value; safeRenderMain(); });
    $("o-m").onclick = () => { state.order = "m"; safeRenderMain(); };
    $("o-g").onclick = () => { state.order = "g"; safeRenderMain(); };
    $("rules").addEventListener("change", (e) => {
      if (e.target.id === "dotFilter") state.dotFilter = e.target.value;
      else if (e.target.id.startsWith("r-")) state.rules[e.target.id.slice(2)] = e.target.checked;
      safeRenderMain();
    });

    $("bSave").onclick = () => {
      const text = state.text.trim();
      if (!text) { showToast("Nothing to save", "info"); return; }
      state.history = [{ text, total: lastTotal, order: state.order }, ...state.history.filter((h) => h.text !== text)].slice(0, 60);
      renderHistory();
      saveState();
      showToast("Saved", "success");
      logUsage("saves");
    };
    $("bCopyT").onclick = () => { copyToClipboard(String(lastTotal)); logUsage("copies"); };
    $("bCopyB").onclick = () => { copyToClipboard(breakdownText()); logUsage("copies"); };
    $("bClear").onclick = () => { state.text = ""; $("txt").value = ""; safeRenderMain(); $("txt").focus(); };
    $("bCard").onclick = guarded("share card", openShareCard);
    $("bLink").onclick = () => { if (!state.text.trim()) { showToast("Nothing to link to yet", "info"); return; } copyToClipboard(buildShareLink()); };

    $("hist").addEventListener("click", (e) => {
      const button = e.target.closest("button");
      if (!button) return;
      if (button.dataset.load != null) {
        const h = state.history[+button.dataset.load];
        state.text = h.text;
        state.order = h.order || state.order;
        $("txt").value = h.text;
        safeRenderMain();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
      if (button.dataset.del != null) { state.history.splice(+button.dataset.del, 1); renderHistory(); saveState(); }
    });

    $("num").addEventListener("input", renderNumberToLetters);
    $("bN2L").onclick = () => { renderNumberToLetters(); logUsage("number conversions"); };
    $("font").onchange = (e) => { state.font = e.target.value; applyDisplaySettings(); saveState(); };
    $("size").onchange = (e) => { state.size = e.target.value; applyDisplaySettings(); saveState(); };

    $("dCopyL").onclick = () => copyToClipboard(buildShareLink());
    $("dClose").onclick = () => $("dlg").close();
    $("dlg").addEventListener("click", (e) => { if (e.target === $("dlg")) $("dlg").close(); });
    $("dDown").onclick = () => {
      if (!shareCardBlob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(shareCardBlob);
      a.download = "abjad-" + lastTotal + ".png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    };
    $("dCopyI").onclick = async () => {
      try { await navigator.clipboard.write([new ClipboardItem({ "image/png": shareCardBlob })]); showToast("Image copied", "success"); }
      catch (e) { showToast("Copying the image was blocked by the browser here", "error"); }
    };
    $("dShare").onclick = async () => {
      try {
        await navigator.share({ files: [new File([shareCardBlob], "abjad-" + lastTotal + ".png", { type: "image/png" })], text: `${state.text.trim()} = ${lastTotal}\n${buildShareLink()}` });
      } catch (e) {
        if (e.name !== "AbortError") showToast("Sharing was blocked by the browser here", "error");
      }
    };

    $("ckBtn").onclick = guarded("arabic check", runArabicCheck);
    $("ckOut").addEventListener("click", (e) => {
      const button = e.target.closest("button[data-use]");
      if (button) { setTarikhText(button.dataset.use); runArabicCheck(); }
    });

    // Opens a shared calculation from the address bar's hash, including when this page is embedded in an iframe and the host page passes its own hash through.
    if (readShareLink(location.hash)) window.__abjadLinked = true;
    window.addEventListener("hashchange", () => { if (readShareLink(location.hash)) { $("txt").value = state.text; renderRules(); safeRenderMain(); } });

    // When embedded in an iframe, tell the host page our height so it can size the frame.
    if (window.parent !== window) {
      const resizeObserver = new ResizeObserver(() => {
        try { window.parent.postMessage({ type: "abjad-height", height: document.documentElement.scrollHeight }, "*"); } catch (e) { /* cross-origin host page: nothing to do */ }
      });
      resizeObserver.observe(document.body);
    }
  }

  // Builds the "select text anywhere, see its abjad value" bookmarklet from
  // the same MASHRIQI table the calculator itself uses, so the two can
  // never drift apart. It is deliberately a fixed snapshot (Mashriqi order,
  // no rule toggles): a bookmarklet is run on pages this site does not
  // control, so it has to stay self-contained rather than loading anything.
  function buildBookmarkletHref() {
    const src =
      "(function(){" +
      "var V=" + JSON.stringify(MASHRIQI) + ";" +
      "var t=(window.getSelection&&String(window.getSelection()))||'';" +
      "if(!t.trim())t=window.prompt('Text to calculate (Abjad):','')||'';" +
      "if(!t.trim())return;" +
      "var s=0,n=0;" +
      "for(var i=0;i<t.length;i++){var c=t[i];if(V[c]!=null){s+=V[c];n++;}}" +
      "alert(n?('Abjad value: '+s+' ('+n+' letters, Mashriqi order, default rules)\\n\\nFor rules, tarikh and more: " + SITE_CONFIG.siteUrl + "'):'No Arabic letters found in the selection.');" +
      "})();";
    return "javascript:" + encodeURIComponent(src);
  }

  function initBookmarklet() {
    const link = $("bookmarkletLink");
    const copyBtn = $("bookmarkletCopy");
    const copyBtnMobile = $("bookmarkletCopyMobile");
    if (!link && !copyBtn && !copyBtnMobile) return;
    const href = buildBookmarkletHref();
    if (link) {
      link.setAttribute("href", href);
      link.addEventListener("dragstart", () => logUsage("bookmarklet"));
    }
    [copyBtn, copyBtnMobile].forEach((btn) => {
      if (!btn) return;
      btn.addEventListener("click", () => { copyToClipboard(href); logUsage("bookmarklet"); });
    });
  }

  function init() {
    applyDisplaySettings();
    renderRules();
    renderHistory();
    guarded("render", renderMain)();
    initTarikh();
    initHijriWidget();
    initEvents();
    initBookmarklet();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
