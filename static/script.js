/* eslint-disable no-undef */

const $ = (id) => document.getElementById(id);

const LS_HISTORY_KEY = "translator_history_v1";
const LS_THEME_KEY = "translator_theme_v1";

let _debounceTimer = null;
let _lastTranslateSignature = "";

function getHistory(){
    try{
        const raw = localStorage.getItem(LS_HISTORY_KEY);
        if(!raw) return [];
        const parsed = JSON.parse(raw);
        if(!Array.isArray(parsed)) return [];
        return parsed;
    }catch{
        return [];
    }
}

function setHistory(items){
    localStorage.setItem(LS_HISTORY_KEY, JSON.stringify(items.slice(0, 12)));
    updateHistoryCount();
}

function updateHistoryCount(){
    const items = getHistory();
    const pill = $("historyCountPill");
    if(pill) pill.textContent = `History: ${items.length}`;
}

function formatLang(code){
    const map = {
        auto: "Auto",
        en: "English",
        hi: "Hindi",
        fr: "French",
        es: "Spanish",
        de: "German",
        ja: "Japanese",
    };
    return map[code] || code;
}

function setLoading(isLoading){
    const translateBtn = $("translateBtn");
    const copyBtn = $("copyBtn");
    const speakBtn = $("speakBtn");
    const downloadBtn = $("downloadBtn");
    const shareBtn = $("shareBtn");

    const loader = $(("loader"));

    if(isLoading){
        translateBtn.disabled = true;
        copyBtn.disabled = true;
        speakBtn.disabled = true;
        downloadBtn.disabled = true;
        shareBtn.disabled = true;

        loader.classList.add("is-loading");
        loader.textContent = "Translating...";
    }else{
        translateBtn.disabled = false;
        const hasOutput = $("outputText").value.trim().length > 0;
        copyBtn.disabled = !hasOutput;
        speakBtn.disabled = !hasOutput || $("targetLang").value === "auto";
        downloadBtn.disabled = !hasOutput;
        shareBtn.disabled = !hasOutput;

        loader.classList.remove("is-loading");
        loader.textContent = "";
    }
}

function clearError(){
    const errorBox = $("errorBox");
    if(errorBox) errorBox.textContent = "";
}

function updateCharCount(){
    const input = $("inputText");
    const counter = $("charCount");
    if(!counter) return;

    const len = input.value.length;
    counter.textContent = `${len} char${len === 1 ? "" : "s"}`;

    // warn at 90% of limit (MAX_TEXT_CHARS=5000 in backend)
    const max = 5000;
    const pct = len / max;
    counter.classList.remove("warn");
    if(pct >= 0.9) counter.classList.add("warn");
}

function setTheme(theme){
    // theme: "dark" | "light"
    const root = document.documentElement;
    root.dataset.theme = theme;

    const icon = $("themeBtn")?.querySelector("i");
    if(icon){
        icon.className = theme === "dark" ? "fa-solid fa-sun" : "fa-solid fa-moon";
    }
    localStorage.setItem(LS_THEME_KEY, theme);
}

function toggleTheme(){
    const current = document.documentElement.dataset.theme || "";
    const next = current === "dark" ? "light" : "dark";
    setTheme(next);
}

function initTheme(){
    const saved = localStorage.getItem(LS_THEME_KEY);
    if(saved === "dark" || saved === "light") setTheme(saved);
    else setTheme(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

    $("themeBtn").addEventListener("click", () => toggleTheme());
}

function signatureOf({text, source, target, style}){
    return JSON.stringify({text: text.trim(), source, target, style});
}

async function translateText({force=false} = {}){
    clearError();

    const inputEl = $("inputText");
    const text = inputEl.value.trim();
    const source = $("sourceLang").value;
    const target = $("targetLang").value;
    const style = $("styleMode").value;

    if(!text){
        $("errorBox").textContent = "Please enter text to translate.";
        return;
    }

    const sig = signatureOf({text, source, target, style});
    if(!force && sig === _lastTranslateSignature) return;
    _lastTranslateSignature = sig;

    setLoading(true);

    try{
        const response = await fetch("/translate",{
            method:"POST",
            headers:{
                "Content-Type":"application/json"
            },
            body: JSON.stringify({
                text,
                source,
                target,
                style
            })
        });

        const data = await response.json();

        if(data.success){
            $("outputText").value = data.translated_text || "";

            // Detected language pill (best-effort)
            const detected = data.detected_language ? formatLang(data.detected_language) : "—";
            $("detectedPill").textContent = `Detected: ${detected}`;

            // Enable buttons
            const hasOutput = $("outputText").value.trim().length > 0;
            $("copyBtn").disabled = !hasOutput;
            $("speakBtn").disabled = !hasOutput || $("targetLang").value === "auto";
            $("downloadBtn").disabled = !hasOutput;
            $("shareBtn").disabled = !hasOutput;

            persistHistory({
                text,
                translated_text: $("outputText").value,
                source,
                target,
                style,
                ts: Date.now(),
            });

            if($("learningToggle").checked){
                buildLearningHints($("outputText").value, target);
            }else{
                clearLearningHints();
            }
        }else{
            $("outputText").value = "";
            $("errorBox").textContent = data.error || "Translation failed.";
        }
    }catch(e){
        $("outputText").value = "";
        $("errorBox").textContent = "Network error. Please try again.";
    }finally{
        setLoading(false);
    }
}

function persistHistory(entry){
    const items = getHistory();

    // dedupe by signature
    const sig = `${entry.source}|${entry.target}|${entry.style}|${entry.text}`;
    const filtered = items.filter(x => `${x.source}|${x.target}|${x.style}|${x.text}` !== sig);

    filtered.unshift({
        ...entry,
        id: `${entry.ts}-${Math.random().toString(16).slice(2)}`,
    });

    setHistory(filtered);
    renderHistory();
}

function truncate(s, n){
    const str = (s || "");
    if(str.length <= n) return str;
    return str.slice(0, n - 1) + "…";
}

function escapeHtml(str){
    return (str || "").replace(/[&<>"']/g, (c) => ({
        "&":"&amp;",
        "<":"<",
        ">":">",
        '"':'"',
        "'":"&#039;"
    }[c]));
}

function renderHistory(){
    const list = $("historyList");
    if(!list) return;

    const items = getHistory();

    if(items.length === 0){
        list.innerHTML = `<div class="history-empty">No translations yet. Try translating something!</div>`;
        return;
    }

    list.innerHTML = items.map(item => {
        const title = `${formatLang(item.source)} → ${formatLang(item.target)} (${item.style})`;
        return `
            <button type="button" class="history-item" data-id="${escapeHtml(item.id)}" aria-label="Load translation">
                <div class="history-top">
                    <span class="history-title">${escapeHtml(title)}</span>
                    <span class="history-time">${new Date(item.ts).toLocaleTimeString()}</span>
                </div>
                <div class="history-text">
                    <div class="history-input">${escapeHtml(truncate(item.text, 80))}</div>
                    <div class="history-output">${escapeHtml(truncate(item.translated_text, 90))}</div>
                </div>
            </button>
        `;
    }).join("");

    list.querySelectorAll(".history-item").forEach(btn => {
        btn.addEventListener("click", () => {
            const id = btn.getAttribute("data-id");
            const items2 = getHistory();
            const item = items2.find(x => x.id === id);
            if(!item) return;

            $("inputText").value = item.text;
            $("sourceLang").value = item.source;
            $("targetLang").value = item.target;
            $("styleMode").value = item.style;
            $("outputText").value = item.translated_text;

            updateCharCount();
            const hasOutput = $("outputText").value.trim().length > 0;
            $("copyBtn").disabled = !hasOutput;
            $("speakBtn").disabled = !hasOutput || $("targetLang").value === "auto";

            if($("learningToggle").checked){
                buildLearningHints(item.translated_text, item.target);
            }

            // Update detected pill (unknown when loading history)
            $("detectedPill").textContent = "Detected: —";
        });
    });
}

function clearLearningHints(){
    $("wordChips").innerHTML = "";
    $("wordHints").innerHTML = "";
}

function pickKeyWords(text){
    const cleaned = (text || "")
        .replace(/[^\p{L}\p{N}\s']/gu, " ")
        .toLowerCase();

    const parts = cleaned.split(/\s+/).filter(Boolean);
    const stop = new Set([
        "the","a","an","and","or","but","to","of","in","on","for","with","is","are","was","were","be","as","at","by","it","this","that","i","you","he","she","they","we","from","or"
    ]);

    const freq = new Map();
    for(const p of parts){
        if(p.length < 3) continue;
        if(stop.has(p)) continue;
        freq.set(p, (freq.get(p) || 0) + 1);
    }

    const sorted = Array.from(freq.entries()).sort((a,b) => b[1]-a[1]);
    return sorted.slice(0, 8).map(x => x[0]);
}

function heuristicAlternatives(word){
    const alts = [];

    // tiny heuristic only: common suffix/prefix variations
    const w = word.toLowerCase();
    const variants = [
        w,
        w + "s",
        w.endsWith("y") ? w.slice(0,-1) + "ies" : null,
        w.endsWith("e") ? w.slice(0,-1) : null,
        w + "ly",
    ].filter(Boolean);

    for(const v of variants){
        if(v !== w) alts.push(v);
    }

    // fallback pseudo alternatives
    if(alts.length < 3){
        alts.push(w + " (meaning)", w + " (context)");
    }

    return alts.slice(0, 5);
}

function buildLearningHints(translatedText, target){
    const chips = $("wordChips");
    const hints = $("wordHints");
    if(!chips || !hints) return;

    const words = pickKeyWords(translatedText);

    if(words.length === 0){
        clearLearningHints();
        return;
    }

    chips.innerHTML = words.map(w => {
        return `<button type="button" class="chip" data-word="${escapeHtml(w)}">${escapeHtml(w)}</button>`;
    }).join("");

    function renderForWord(word){
        const alternatives = heuristicAlternatives(word);
        hints.innerHTML = alternatives.map(a => `
            <div class="hint">
                <div class="hint-term">${escapeHtml(a)}</div>
                <div class="hint-sub">Try using it in a sentence to remember.</div>
            </div>
        `).join("");
    }

    chips.querySelectorAll(".chip").forEach(btn => {
        btn.addEventListener("click", () => {
            const word = btn.getAttribute("data-word");
            renderForWord(word);
        });
    });

    // default select first
    renderForWord(words[0]);
}

async function copyText(){
    const text = $("outputText").value;
    if(!text.trim()) return;

    const btn = $("copyBtn");

    try{
        await navigator.clipboard.writeText(text);
        const icon = btn.querySelector("i");
        btn.disabled = true;
        btn.innerHTML = `${icon ? icon.outerHTML : ""} Copied`;

        setTimeout(() => {
            btn.innerHTML = `${icon ? icon.outerHTML : ""} Copy`;
            btn.disabled = !$("outputText").value.trim();
        }, 1200);
    }catch(e){
        $("errorBox").textContent = "Copy failed. Your browser may block clipboard access.";
    }
}

async function copyInputText(){
    const text = $("inputText").value;
    if(!text.trim()) return;
    try{
        await navigator.clipboard.writeText(text);
    }catch{
        // ignore
    }
}



function speakText(){
    const text = $("outputText").value.trim();
    if(!text) return;

    const target = $("targetLang").value;
    if(target === "auto"){
        $("errorBox").textContent = "Please select a target language for speech.";
        return;
    }

    if(!window.speechSynthesis){
        $("errorBox").textContent = "Speech synthesis is not supported in this browser.";
        return;
    }

    const speech = new SpeechSynthesisUtterance(text);
    speech.lang = target;


    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(speech);
}

function downloadText(){
    const text = $("outputText").value.trim();
    if(!text) return;

    const source = $("sourceLang").value;
    const target = $("targetLang").value;
    const style = $("styleMode").value;

    const blob = new Blob([
        `Language Translator\n` +
        `From: ${source}\n` +
        `To: ${target}\n` +
        `Style: ${style}\n` +
        `\n${text}\n`
    ], {type: "text/plain;charset=utf-8"});

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `translation_${source}_to_${target}_${Date.now()}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

async function shareText(){
    const text = $("outputText").value.trim();
    if(!text) return;

    const source = $("sourceLang").value;
    const target = $("targetLang").value;

    const payload = `Translation (${source} → ${target}):\n\n${text}`;

    if(navigator.share){
        try{
            await navigator.share({
                title: "Language Translator",
                text: payload
            });
            return;
        }catch{
            // fallthrough
        }
    }

    // fallback: copy to clipboard
    try{
        await navigator.clipboard.writeText(payload);
        $("errorBox").textContent = "Shared via clipboard.";
        setTimeout(() => { $("errorBox").textContent = ""; }, 1200);
    }catch{
        $("errorBox").textContent = "Sharing not supported in this browser.";
    }
}



function initEvents(){
    $("swapBtn").addEventListener("click", () =>{
        const s = $("sourceLang");
        const t = $("targetLang");
        const temp = s.value;
        s.value = t.value;
        t.value = temp;

        // Disable speak if needed
        const hasOutput = $("outputText").value.trim().length > 0;
        $("speakBtn").disabled = !hasOutput || t.value === "auto";
    });

    $("clearBtn").addEventListener("click", () =>{
        $("inputText").value = "";
        $("outputText").value = "";
        clearError();
        $("detectedPill").textContent = "Detected: —";
        updateCharCount();
        $("copyBtn").disabled = true;
        $("speakBtn").disabled = true;
        clearLearningHints();
    });

    $("clearOutputBtn").addEventListener("click", () =>{
        $("outputText").value = "";
        clearError();
        $("copyBtn").disabled = true;
        $("speakBtn").disabled = true;
        $("downloadBtn").disabled = true;
        $("shareBtn").disabled = true;
        if($("learningToggle").checked) clearLearningHints();
    });

    $("copyInputBtn").addEventListener("click", () => copyInputText());

    $("translatorForm").addEventListener("submit", (e) =>{
        e.preventDefault();
        translateText({force:true});
    });

    window.addEventListener("keydown", (e) =>{
        const isMac = navigator.platform.toUpperCase().includes("MAC");
        const mod = isMac ? e.metaKey : e.ctrlKey;

        if(mod && e.key === "Enter"){
            e.preventDefault();
            translateText({force:true});
        }
        if(e.key === "Escape"){
            clearError();
        }
    });

    // Character count + enable buttons on output changes
    $("inputText").addEventListener("input", () =>{
        updateCharCount();
        clearError();

        const live = $("liveToggle").checked;
        if(!live) return;

        const text = $("inputText").value.trim();
        if(text.length === 0){
            // don't auto translate empty
            return;
        }

        if(_debounceTimer) clearTimeout(_debounceTimer);
        _debounceTimer = setTimeout(() => translateText({force:true}), 650);
    });

    $("learningToggle").addEventListener("change", () =>{
        if(!$("learningToggle").checked){
            clearLearningHints();
        }else{
            const out = $("outputText").value;
            if(out.trim()) buildLearningHints(out, $("targetLang").value);
        }
    });

    $("clearHistoryBtn").addEventListener("click", () =>{
        localStorage.removeItem(LS_HISTORY_KEY);
        updateHistoryCount();
        renderHistory();
    });

    $("downloadBtn").addEventListener("click", () => downloadText());
    $("shareBtn").addEventListener("click", () => shareText());
}

function init(){

    updateCharCount();
    initTheme();


    // initial states
    $("copyBtn").disabled = true;
    $("speakBtn").disabled = true;
    $("downloadBtn").disabled = true;
    $("shareBtn").disabled = true;

    updateHistoryCount();
    renderHistory();

    clearLearningHints();

    initEvents();
}

init();

