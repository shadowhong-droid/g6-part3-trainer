/* =========================================================
   G6 Part 3 英文報告跟讀訓練器 — app.js
   Zero-dependency, offline-friendly, iOS Safari safe
   ========================================================= */

(() => {
  'use strict';

  const STORAGE_MASTERED = 'g6.part3.mastered.v1';
  const STORAGE_PREFS = 'g6.part3.prefs.v1';
  const STORAGE_SELECTED = 'g6.part3.selected.v1';
  const PLAYLIST_PAUSE_MS = 720;

  const MEANING_ZH = {
    'moderate': '中等強度的',
    'aerobic': '有氧的',
    'activity': '活動',
    'muscle-strengthening': '增強肌力的',
    'cardio': '有氧運動',
    'organization': '組織',
    'briskly': '快步地、輕快地',
    'endurance': '耐力',
    'improves': '改善、提升',
    'dumbbells': '啞鈴',
    'squats': '深蹲',
    'prevention': '預防',
    'injury': '受傷、傷害',
    'reduce': '降低、減少',
    'controlled': '受控制的、穩定的',
    'gradually': '逐漸地',
    'moderate-aerobic-activity': '中等強度的有氧活動',
  };

  const CLICK_LABELS = {
    16: { 1: '按一下｜有氧 150–300 min', 2: '再按一下｜肌力 2+ days' },
    17: { 1: '按一下｜有氧', 2: '再按一下｜肌力' },
    18: { 1: '按一下｜有氧總計 150 min', 2: '再按一下｜Mon/Thu 肌力', 3: '再按一下｜Sun 休息' },
  };

  const PRESENTER_TAGS = {
    s25: '收尾',
    s26: '交棒給 Hao-Hsin',
  };

  const PRESENTER_TIPS = {
    s22: '講到 squats 時，手指一下右側深蹲姿勢標註框。',
  };

  const PACE_CHECKPOINTS = {
    15: 0,
    16: 14,
    17: 50,
    18: 82,
    19: 126,
    20: 146,
    21: 162,
  };
  const TARGET_SECONDS = 180;
  const COMBO_IDS = new Set(['moderate', 'aerobic', 'activity']);

  const DEFAULT_PREFS = {
    voice: 'en',              // 'en' | 'chisato'
    speed: 1,                 // 0.7 | 0.85 | 1
    repeat: false,
    mode: 'full',             // 'full' | 'cue' | 'blind'
    showZhDefault: false,
    showPhoneticDefault: false,
    drillPause: 2.5,          // 1.5 | 2.5 | 4.0
    drillTwice: false,
  };

  const desktopMQ = window.matchMedia('(min-width: 900px)');

  /* ---------- Utilities ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function formatMMSS(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function formatShortTime(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function formatZhDuration(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    if (m === 0) return `${r} 秒`;
    return `${m} 分 ${String(r).padStart(2, '0')} 秒`;
  }

  function renderSyllables(targetEl, syllablesStr) {
    targetEl.textContent = '';
    const tokens = String(syllablesStr || '').split(/(\s+|-)/);
    for (const tok of tokens) {
      if (!tok) continue;
      if (/^[A-Z]{2,}$/.test(tok)) {
        const span = document.createElement('span');
        span.className = 'syl-stress';
        span.textContent = tok;
        targetEl.appendChild(span);
      } else {
        targetEl.appendChild(document.createTextNode(tok));
      }
    }
  }

  /* ---------- Global App State ---------- */
  const state = {
    manifest: null,
    slides: [],
    sentencesById: new Map(),
    sentencesBySlide: new Map(),
    wordsAll: [],           // 17 items (incl. phrase)
    wordsDrill: [],         // 16 non-phrase boss words
    wordsById: new Map(),
    phraseWord: null,
    wordMatchers: [],       // compiled inline regex matchers for 16 words
    lexicon: {},            // normalized word -> pre-rendered male MP3 URL
    activeSpeakingEl: null,
    mobileSlideCollapsed: false,

    activeTab: 'script',    // 'script' | 'words'
    currentSlideIdx: 0,     // 0..6 (P15..P21)
    prefs: { ...DEFAULT_PREFS },
    mastered: new Set(),
    storageOk: true,

    // Script UI state
    openZhSentences: new Set(),
    peekedSentenceId: null,
    jumpHighlight: null,    // { slide, wordId }
    selectedSids: new Set(),

    // Custom segment playlist state
    playlist: {
      active: false,
      paused: false,
      loop: false,
      queue: [],
      index: 0,
      currentSid: null,
      waitingPause: false,
      pauseTimer: null,
    },

    // Follow-Along (跟著讀) state
    shadow: {
      active: false,
      paused: false,
      phase: 'idle',        // 'idle' | 'listening' | 'speaking' | 'done'
      scope: 'slide',       // 'slide' | 'all' | 'selected'
      gapMult: 1.3,         // 1.0 | 1.3 | 1.7
      repeatCount: 1,       // 1 | 2
      queue: [],
      index: 0,
      pass: 1,
      showZh: true,
      showSlide: false,
      timerId: null,
      rafId: null,
      speakStartAt: 0,
      speakDurationMs: 0,
      message: '準備好了就點下方「開始跟著讀」',
    },

    // Word Help / Detail state
    activeWordId: null,
    activeWordTriggerEl: null,
    whPhoneticOpen: false,
    whZhOpen: false,
    detailPhoneticOpen: false,
    detailZhOpen: false,
    wordFilter: 'all',      // 'all' | 'unmastered' | 'mastered'
    selectedDetailWordId: null,

    // Blind timer state
    blindRunning: false,
    blindPaused: false,
    blindFinished: false,
    blindHintShown: false,
    blindElapsedMs: 0,
    blindStartedAt: 0,
    blindRafId: null,
    blindTimerInterval: null,
    blindMessage: '照自己的速度說。想不起來，隨時可以看提示。',
    blindWarn: false,

    // Auto-loop drill state
    drill: {
      active: false,
      paused: false,
      queue: [],
      index: 0,
      pass: 1,              // 1 or 2 (if drillTwice)
      waitingPause: false,
      pauseTimer: null,
      pauseEndAt: 0,
      pauseRemainingMs: 0,
      currentWordId: null,
      masteredWhilePlaying: new Set(),
    },

    // Self-recording state
    rec: {
      availability: 'available',
      phase: 'idle',        // 'idle'|'requesting'|'recording'|'finalizing'|'recorded'
      stream: null,
      recorder: null,
      chunks: [],
      mimeType: '',
      blobUrl: null,
      durationSec: 0,
      startedAt: 0,
      timerId: null,
      recRequestId: 0,
      message: '',
    },
  };

  /* ---------- Polite Live Announcer ---------- */
  const announcer = $('#live-announcer');
  let announceTimer = null;
  function announce(text) {
    if (!announcer || !text) return;
    clearTimeout(announceTimer);
    announcer.textContent = '';
    announceTimer = setTimeout(() => {
      announcer.textContent = text;
    }, 40);
  }

  /* ---------- Inline Notice Banner ---------- */
  let noticeActionHandler = null;
  let noticeKind = '';
  function showNotice(text, { actionLabel = '', onAction = null, autoHideMs = 0, kind = '' } = {}) {
    const box = $('#inline-notice');
    const txt = $('#inline-notice-text');
    const act = $('#inline-notice-action');
    noticeKind = kind;
    txt.textContent = text;
    if (actionLabel && typeof onAction === 'function') {
      act.textContent = actionLabel;
      act.hidden = false;
      noticeActionHandler = onAction;
    } else {
      act.hidden = true;
      noticeActionHandler = null;
    }
    box.hidden = false;
    clearTimeout(showNotice._t);
    if (autoHideMs > 0) {
      showNotice._t = setTimeout(() => {
        if (noticeKind === kind) {
          box.hidden = true;
          noticeKind = '';
          noticeActionHandler = null;
        }
      }, autoHideMs);
    }
  }

  function hideNotice(onlyKind = '') {
    if (typeof onlyKind === 'string' && onlyKind && noticeKind !== onlyKind) return;
    clearTimeout(showNotice._t);
    $('#inline-notice').hidden = true;
    noticeKind = '';
    noticeActionHandler = null;
  }

  /* ---------- Storage Helpers ---------- */
  function loadPrefs() {
    try {
      const raw = localStorage.getItem(STORAGE_PREFS);
      if (!raw) return { ...DEFAULT_PREFS };
      const parsed = JSON.parse(raw);
      const rawSpd = Number(parsed.speed);
      const normSpd = rawSpd === 0.75 ? 0.7 : ([0.7, 0.85, 1].includes(rawSpd) ? rawSpd : 1);
      return {
        voice: parsed.voice === 'chisato' ? 'chisato' : 'en',
        speed: normSpd,
        repeat: Boolean(parsed.repeat),
        mode: ['full', 'cue', 'blind'].includes(parsed.mode) ? parsed.mode : 'full',
        showZhDefault: Boolean(parsed.showZhDefault),
        showPhoneticDefault: Boolean(parsed.showPhoneticDefault),
        drillPause: [1.5, 2.5, 4.0].includes(Number(parsed.drillPause)) ? Number(parsed.drillPause) : 2.5,
        drillTwice: Boolean(parsed.drillTwice),
      };
    } catch {
      state.storageOk = false;
      return { ...DEFAULT_PREFS };
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_PREFS, JSON.stringify(state.prefs));
    } catch {
      markStorageFailed();
    }
  }

  function loadMastered() {
    const validIds = new Set(state.wordsDrill.map(w => w.id));
    try {
      const raw = localStorage.getItem(STORAGE_MASTERED);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return new Set();
      return new Set(arr.filter(id => typeof id === 'string' && validIds.has(id)));
    } catch {
      markStorageFailed();
      return new Set();
    }
  }

  function saveMastered() {
    try {
      localStorage.setItem(STORAGE_MASTERED, JSON.stringify(Array.from(state.mastered)));
    } catch {
      markStorageFailed();
    }
  }

  function loadSelectedSids() {
    try {
      const raw = localStorage.getItem(STORAGE_SELECTED);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return new Set();
      return new Set(arr.filter(id => typeof id === 'string' && state.sentencesById.has(id)));
    } catch {
      markStorageFailed();
      return new Set();
    }
  }

  function saveSelectedSids() {
    try {
      localStorage.setItem(STORAGE_SELECTED, JSON.stringify(Array.from(state.selectedSids)));
    } catch {
      markStorageFailed();
    }
  }

  function markStorageFailed() {
    state.storageOk = false;
    const warn = $('#storage-warning');
    if (warn) warn.hidden = false;
  }

  /* =========================================================
     Single Centralized AudioManager (Zero Overlap, iOS Safe)
     ========================================================= */
  class AudioManager {
    constructor(audioEl) {
      this.el = audioEl;
      this.phase = 'idle';          // 'idle'|'loading'|'playing'|'paused'|'error'
      this.source = null;           // { type, id, url, label, forceRate }
      this.requestId = 0;
      this.captureLocked = false;
      this.lastBlockedSource = null;

      this.bindEvents();
    }

    getTargetRate(src = this.source) {
      if (src && typeof src.forceRate === 'number') return src.forceRate;
      return state.prefs.speed || 1;
    }

    applyRate(src = this.source) {
      const r = this.getTargetRate(src);
      try {
        // Keep natural vocal timbre without chipmunk/robotic pitch shift
        this.el.preservesPitch = true;
        this.el.mozPreservesPitch = true;
        this.el.webkitPreservesPitch = true;
        this.el.defaultPlaybackRate = r;
        this.el.playbackRate = r;
      } catch {
        // Ignore rate error before metadata on quirky browsers
      }
    }

    bindEvents() {
      this.el.addEventListener('loadedmetadata', () => {
        this.applyRate();
        updateFullTrackProgressUI();
      });

      this.el.addEventListener('playing', () => {
        this.applyRate();
        this.phase = 'playing';
        hideNotice();
        syncPlaybackUI();
      });

      this.el.addEventListener('pause', () => {
        if (!this.el.paused) return;
        if (this.phase === 'playing' || this.phase === 'loading') {
          this.phase = 'paused';
          syncPlaybackUI();
        }
      });

      this.el.addEventListener('timeupdate', () => {
        updateTransportProgressUI();
        if (this.source?.type === 'full') {
          updateFullTrackProgressUI();
        }
      });

      this.el.addEventListener('ended', () => {
        if (state.drill.active && this.source?.type === 'drill-word') {
          onDrillAudioEnded();
          return;
        }
        if (state.playlist.active && this.source?.type === 'playlist') {
          onPlaylistAudioEnded();
          return;
        }
        if (state.shadow.active && this.source?.type === 'shadow') {
          onShadowAudioEnded();
          return;
        }
        const repeatable = this.source && ['slide', 'sentence', 'full'].includes(this.source.type);
        if (repeatable && state.prefs.repeat && !this.captureLocked) {
          this.el.currentTime = 0;
          this.applyRate();
          const myId = this.requestId;
          const p = this.el.play();
          if (p && typeof p.catch === 'function') {
            p.catch(err => this.handlePlayError(err, myId));
          }
          return;
        }
        this.phase = 'idle';
        this.source = null;
        syncPlaybackUI();
        updateFullTrackProgressUI();
      });

      this.el.addEventListener('error', () => {
        if (!this.source) return;
        this.phase = 'error';
        if (state.drill.active && this.source.type === 'drill-word') {
          stopDrill(true);
        }
        if (state.playlist.active && this.source.type === 'playlist') {
          stopPlaylist(true);
        }
        showNotice('音檔暫時打不開，講稿可以照常練。', { autoHideMs: 5000 });
        syncPlaybackUI();
      });
    }

    play(source, { toggleIfSame = false } = {}) {
      if (this.captureLocked) {
        showNotice('錄音中已暫停示範音，停止錄音後即可播放。', { autoHideMs: 3000 });
        return false;
      }

      if (
        toggleIfSame &&
        this.source &&
        this.source.type === source.type &&
        this.source.id === source.id &&
        this.source.url === source.url
      ) {
        if (this.phase === 'playing' || this.phase === 'loading') {
          this.pause();
          return true;
        }
        if (this.phase === 'paused') {
          this.resume();
          return true;
        }
      }

      const myId = ++this.requestId;
      this.source = { ...source };
      this.phase = 'loading';
      this.lastBlockedSource = null;
      hideNotice('autoplay');

      try {
        this.el.pause();
      } catch {}

      const ver = state.manifest?.meta?.audio_ver;
      const playUrl = (ver && source.url && !source.url.includes('?')) ? `${source.url}?v=${encodeURIComponent(ver)}` : source.url;
      this.el.src = playUrl;
      this.applyRate(this.source);

      // IMPORTANT (iOS Safari): invoke play() synchronously inside user gesture
      const playPromise = this.el.play();
      syncPlaybackUI();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (myId !== this.requestId) return;
            this.applyRate(this.source);
            this.phase = 'playing';
            syncPlaybackUI();
          })
          .catch(err => this.handlePlayError(err, myId));
      }
      return true;
    }

    resume() {
      if (!this.source || this.captureLocked) return;
      const myId = ++this.requestId;
      this.applyRate(this.source);
      const p = this.el.play();
      this.phase = 'loading';
      syncPlaybackUI();
      if (p && typeof p.catch === 'function') {
        p.catch(err => this.handlePlayError(err, myId));
      }
    }

    pause() {
      this.requestId++;
      try {
        this.el.pause();
      } catch {}
      if (this.source) {
        this.phase = 'paused';
      }
      syncPlaybackUI();
    }

    stop({ clearSource = true } = {}) {
      this.requestId++;
      try {
        this.el.pause();
        if (clearSource) {
          this.el.removeAttribute('src');
          this.el.load();
        }
      } catch {}
      this.phase = 'idle';
      this.lastBlockedSource = null;
      hideNotice('autoplay');
      if (clearSource) this.source = null;
      syncPlaybackUI();
      updateFullTrackProgressUI();
      updateTransportProgressUI();
    }

    setRate(speed) {
      state.prefs.speed = speed;
      savePrefs();

      const src = this.source;
      if (src && state.prefs.voice === 'en' && (src.type === 'slide' || src.type === 'sentence' || src.type === 'playlist' || src.type === 'shadow')) {
        const item = src.type === 'slide'
          ? state.slides.find(x => String(x.slide) === src.id)
          : state.sentencesById.get(src.id);
        if (item) {
          const next = resolveEnAudio(item, speed);
          if (next.url !== src.url) {
            const prevDur = Number(this.el.duration);
            const prevCur = Number(this.el.currentTime) || 0;
            const frac = (Number.isFinite(prevDur) && prevDur > 0)
              ? Math.min(Math.max(prevCur / prevDur, 0), 0.99)
              : 0;
            const wasPlaying = this.phase === 'playing' || this.phase === 'loading';
            const myId = ++this.requestId;
            this.source = { ...src, url: next.url, forceRate: next.forceRate };
            this.phase = wasPlaying ? 'loading' : 'paused';
            const ver = state.manifest?.meta?.audio_ver;
            const nextPlayUrl = (ver && next.url && !next.url.includes('?')) ? `${next.url}?v=${encodeURIComponent(ver)}` : next.url;
            this.el.src = nextPlayUrl;
            this.applyRate(this.source);

            const restorePos = () => {
              if (myId !== this.requestId) return;
              const newDur = Number(this.el.duration);
              if (frac > 0 && Number.isFinite(newDur) && newDur > 0) {
                try {
                  this.el.currentTime = frac * newDur;
                } catch {}
              }
              this.applyRate(this.source);
            };
            this.el.addEventListener('loadedmetadata', restorePos, { once: true });

            if (wasPlaying && !this.captureLocked) {
              const p = this.el.play();
              if (p && typeof p.then === 'function') {
                p.then(() => {
                  if (myId !== this.requestId) return;
                  this.applyRate(this.source);
                  this.phase = 'playing';
                  syncPlaybackUI();
                }).catch(err => this.handlePlayError(err, myId));
              }
            }
            syncControlButtons();
            syncDurationLabels();
            syncPlaybackUI();
            updateFullTrackProgressUI();
            return;
          }
          // Same underlying URL (e.g. 0.85x <-> 0.75x both on audio_en_slow)
          this.source = { ...src, forceRate: next.forceRate };
        }
      }

      this.applyRate();
      syncControlButtons();
      syncDurationLabels();
      updateFullTrackProgressUI();
    }

    seekFraction(frac) {
      if (!this.source || this.source.type !== 'full') return;
      const dur = Number(this.el.duration);
      if (!Number.isFinite(dur) || dur <= 0) return;
      const clamped = Math.min(Math.max(frac, 0), 1);
      try {
        this.el.currentTime = clamped * dur;
      } catch {}
      updateFullTrackProgressUI();
    }

    handlePlayError(err, myId) {
      if (myId !== this.requestId) return;
      if (err && err.name === 'AbortError') return; // superseded
      if (err && err.name === 'NotAllowedError') {
        if (state.drill.active) pauseDrill();
        if (state.playlist.active) pausePlaylist();
        this.lastBlockedSource = this.source ? { ...this.source } : null;
        this.phase = 'paused';
        showNotice('瀏覽器暫停了自動播放。', {
          kind: 'autoplay',
          actionLabel: '點一下繼續播放',
          onAction: () => {
            if (state.drill.active && state.drill.paused) {
              resumeDrill();
            } else if (state.playlist.active && state.playlist.paused) {
              resumePlaylist();
            } else if (this.lastBlockedSource) {
              this.play(this.lastBlockedSource);
            }
          },
        });
        syncPlaybackUI();
        return;
      }
      this.phase = 'error';
      if (state.drill.active) stopDrill(true);
      if (state.playlist.active) stopPlaylist(true);
      showNotice('音檔暫時打不開，講稿可以照常練。', { autoHideMs: 5000 });
      syncPlaybackUI();
    }
  }

  const audio = new AudioManager($('#player'));

  /* ---------- Convenience Play Actions ---------- */
  function getCurrentSlide() {
    return state.slides[state.currentSlideIdx] || null;
  }

  function resolveEnAudio(item, speed = state.prefs.speed || 1) {
    if (item && speed <= 0.72 && item.audio_en_xslow) {
      return {
        url: item.audio_en_xslow,
        forceRate: 1.0,
        dur: item.dur_en_xslow ?? item.dur_en,
      };
    }
    if (item && speed <= 0.9 && item.audio_en_slow) {
      return {
        url: item.audio_en_slow,
        forceRate: 1.0,
        dur: item.dur_en_slow ?? item.dur_en,
      };
    }
    return {
      url: item.audio_en,
      forceRate: 1.0,
      dur: item.dur_en,
    };
  }

  function syncDurationLabels() {
    const slide = getCurrentSlide();
    if (!slide) return;
    const isChisato = state.prefs.voice === 'chisato';
    const slideDur = isChisato ? slide.dur_chisato : resolveEnAudio(slide).dur;
    const durEl = $('#slide-duration-label');
    if (durEl && Number.isFinite(slideDur)) {
      durEl.textContent = `本頁 ${formatShortTime(slideDur)}`;
    }
    $$('#sentences-list .sentence[data-sid]').forEach(card => {
      const s = state.sentencesById.get(card.dataset.sid);
      if (!s) return;
      const segDur = isChisato ? s.dur_chisato : resolveEnAudio(s).dur;
      const span = $('.sentence-meta-row .tabular', card);
      if (span && Number.isFinite(segDur)) {
        span.textContent = `${segDur.toFixed(1)}s`;
      }
    });
  }

  function playCurrentSlide() {
    if (audio.captureLocked) return;
    stopDrill(true);
    stopPlaylist(true);
    const slide = getCurrentSlide();
    if (!slide) return;
    const isChisato = state.prefs.voice === 'chisato';
    const resolved = isChisato ? { url: slide.audio_chisato, forceRate: undefined } : resolveEnAudio(slide);
    const label = `P${slide.slide} 整段`;
    const isSameSlide = audio.source?.type === 'slide' && audio.source?.id === String(slide.slide);
    audio.play(
      { type: 'slide', id: String(slide.slide), url: resolved.url, label, forceRate: resolved.forceRate },
      { toggleIfSame: isSameSlide }
    );
    announce(audio.phase === 'paused' ? `已暫停 ${label}` : `開始播放 ${label}`);
  }

  function toggleSentence(sid, { forcePlay = false } = {}) {
    if (audio.captureLocked) return;
    stopDrill(true);
    stopPlaylist(true);
    const s = state.sentencesById.get(sid);
    if (!s) return;
    const isChisato = state.prefs.voice === 'chisato';
    const resolved = isChisato ? { url: s.audio_chisato, forceRate: undefined } : resolveEnAudio(s);
    const segIdx = (state.sentencesBySlide.get(s.slide) || []).findIndex(x => x.id === sid) + 1;
    const label = `P${s.slide} 第 ${segIdx} 句`;
    audio.play(
      { type: 'sentence', id: sid, url: resolved.url, label, forceRate: resolved.forceRate },
      { toggleIfSame: !forcePlay }
    );
    announce(audio.phase === 'paused' ? `已暫停 ${label}` : `播放 ${label}`);
  }

  /* ---------- Custom Segment Picker & Playlist Loop ---------- */
  function getCanonicalSelectedQueue() {
    const all = state.manifest?.sentences || [];
    return all.filter(s => state.selectedSids.has(s.id)).map(s => s.id);
  }

  function scrollToSentenceCard(sid) {
    const card = $(`#sentences-list .sentence[data-sid="${sid}"]`);
    if (!card) return;
    const reader = $('#reader');
    if (!reader) return;
    try {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch {
      ensureElementVisibleInReader(card);
    }
  }

  function formatPlaylistLabel(sid, idx, total) {
    const s = state.sentencesById.get(sid);
    if (!s) return `連播已選 ${idx + 1}/${total}`;
    const segIdx = (state.sentencesBySlide.get(s.slide) || []).findIndex(x => x.id === sid) + 1;
    return `連播已選 ${idx + 1}/${total} · P${s.slide} 第 ${segIdx} 句`;
  }

  function syncSelectionUI() {
    const selBar = $('#selection-bar');
    const selCount = $('#selection-count');
    const selPlay = $('#btn-sel-play');
    const selLoop = $('#btn-sel-loop');
    const total = getCanonicalSelectedQueue().length;

    if (selBar) selBar.hidden = total === 0;
    if (selCount) selCount.textContent = `已選 ${total} 句`;
    if (selPlay) {
      const running = state.playlist.active && !state.playlist.paused;
      selPlay.textContent = running ? '❚❚ 暫停連播' : '▶ 連播已選';
      selPlay.classList.toggle('is-playing', running);
      selPlay.disabled = audio.captureLocked || total === 0;
    }
    if (selLoop) {
      selLoop.setAttribute('aria-pressed', state.playlist.loop ? 'true' : 'false');
    }

    // Update per-sentence check pills
    $$('#sentences-list [data-select-seg]').forEach(btn => {
      const sid = btn.dataset.selectSeg;
      const isSel = state.selectedSids.has(sid);
      const s = state.sentencesById.get(sid);
      const segIdx = s ? (state.sentencesBySlide.get(s.slide) || []).findIndex(x => x.id === sid) + 1 : 0;
      btn.classList.toggle('is-selected', isSel);
      btn.setAttribute('aria-pressed', isSel ? 'true' : 'false');
      if (s && segIdx > 0) {
        btn.setAttribute('aria-label', `${isSel ? '取消選取' : '選取'} P${s.slide} 第 ${segIdx} 句`);
      }
      btn.textContent = isSel ? '✓ 已選' : '○ 選';
    });

    // Update segment jump pills & 全選本頁 button
    const slide = getCurrentSlide();
    const slideSentences = slide ? (state.sentencesBySlide.get(slide.slide) || []) : [];
    const activeSid =
      (audio.source?.type === 'sentence' || audio.source?.type === 'playlist')
        ? audio.source.id
        : (state.playlist.active ? state.playlist.currentSid : null);

    $$('#seg-jump-pills .seg-jump-pill').forEach(pill => {
      const sid = pill.dataset.jumpSeg;
      pill.classList.toggle('is-selected', state.selectedSids.has(sid));
      pill.classList.toggle('is-playing', sid === activeSid && (audio.phase === 'playing' || audio.phase === 'loading' || state.playlist.waitingPause));
    });

    const pageBtn = $('#btn-select-page');
    if (pageBtn && slideSentences.length > 0) {
      const allSelected = slideSentences.every(s => state.selectedSids.has(s.id));
      pageBtn.textContent = allSelected ? '取消本頁' : '全選本頁';
      pageBtn.classList.toggle('is-all-selected', allSelected);
      pageBtn.setAttribute('aria-pressed', allSelected ? 'true' : 'false');
    }
  }

  function renderSegJumpBar() {
    const bar = $('#seg-jump-bar');
    const pillsWrap = $('#seg-jump-pills');
    if (!bar || !pillsWrap) return;

    const slide = getCurrentSlide();
    const sentences = slide ? (state.sentencesBySlide.get(slide.slide) || []) : [];
    const showBlindPlaceholder = state.prefs.mode === 'blind' && !state.blindHintShown;

    if (!slide || sentences.length < 2 || showBlindPlaceholder) {
      bar.hidden = true;
      pillsWrap.textContent = '';
      return;
    }

    bar.hidden = false;
    pillsWrap.textContent = '';
    sentences.forEach((s, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'seg-jump-pill tabular';
      btn.dataset.jumpSeg = s.id;
      btn.textContent = String(idx + 1);
      btn.setAttribute('aria-label', `跳到並播放 P${slide.slide} 第 ${idx + 1} 句`);
      pillsWrap.appendChild(btn);
    });
    syncSelectionUI();
  }

  function toggleSelectSegment(sid) {
    if (!state.sentencesById.has(sid)) return;
    if (state.selectedSids.has(sid)) {
      state.selectedSids.delete(sid);
    } else {
      state.selectedSids.add(sid);
    }
    saveSelectedSids();
    const remaining = getCanonicalSelectedQueue();
    if (remaining.length === 0 && state.playlist.active) {
      stopPlaylist(true);
    }
    syncSelectionUI();
  }

  function toggleSelectCurrentPage() {
    const slide = getCurrentSlide();
    if (!slide) return;
    const sentences = state.sentencesBySlide.get(slide.slide) || [];
    if (sentences.length === 0) return;
    const allSelected = sentences.every(s => state.selectedSids.has(s.id));
    if (allSelected) {
      sentences.forEach(s => state.selectedSids.delete(s.id));
    } else {
      sentences.forEach(s => state.selectedSids.add(s.id));
    }
    saveSelectedSids();
    if (getCanonicalSelectedQueue().length === 0 && state.playlist.active) {
      stopPlaylist(true);
    }
    syncSelectionUI();
  }

  function clearSelectedSegments() {
    state.selectedSids.clear();
    saveSelectedSids();
    stopPlaylist(true);
    syncSelectionUI();
    announce('已清除選取的句子');
  }

  function playPlaylistIndex(sid) {
    if (!state.playlist.active || state.playlist.paused) return;
    if (audio.captureLocked) return;
    const queue = getCanonicalSelectedQueue();
    if (queue.length === 0) {
      stopPlaylist(true);
      return;
    }

    const targetSid = queue.includes(sid) ? sid : queue[0];
    const idx = queue.indexOf(targetSid);
    const s = state.sentencesById.get(targetSid);
    if (!s) {
      stopPlaylist(true);
      return;
    }

    state.playlist.queue = queue;
    state.playlist.index = idx;
    state.playlist.currentSid = targetSid;
    state.playlist.waitingPause = false;
    clearTimeout(state.playlist.pauseTimer);
    state.playlist.pauseTimer = null;

    // Auto-switch slide if selected sentence belongs to another page
    const slideIdx = state.slides.findIndex(sl => sl.slide === s.slide);
    if (slideIdx >= 0 && slideIdx !== state.currentSlideIdx) {
      goToSlide(slideIdx, { fromPlaylist: true });
    }

    const isChisato = state.prefs.voice === 'chisato';
    const resolved = isChisato ? { url: s.audio_chisato, forceRate: undefined } : resolveEnAudio(s);
    const label = formatPlaylistLabel(targetSid, idx, queue.length);

    audio.play({
      type: 'playlist',
      id: targetSid,
      url: resolved.url,
      label,
      forceRate: resolved.forceRate,
    });

    syncSelectionUI();
    syncPlaybackUI();
    if (state.prefs.mode !== 'blind' || state.blindHintShown) {
      requestAnimationFrame(() => scrollToSentenceCard(targetSid));
    }
  }

  function startPlaylist() {
    if (audio.captureLocked) {
      showNotice('錄音中無法開始連播。', { autoHideMs: 3000 });
      return;
    }
    const queue = getCanonicalSelectedQueue();
    if (queue.length === 0) return;

    stopDrill(true);
    clearTimeout(state.playlist.pauseTimer);
    state.playlist.pauseTimer = null;
    state.playlist.active = true;
    state.playlist.paused = false;
    state.playlist.waitingPause = false;
    state.playlist.queue = queue;
    state.playlist.index = 0;

    announce(`開始連播已選的 ${queue.length} 句`);
    playPlaylistIndex(queue[0]);
  }

  function advancePlaylistAfterPause() {
    if (!state.playlist.active || state.playlist.paused) return;
    state.playlist.waitingPause = false;
    state.playlist.pauseTimer = null;

    const queue = getCanonicalSelectedQueue();
    if (queue.length === 0) {
      stopPlaylist(true);
      return;
    }

    const allOrder = (state.manifest?.sentences || []).map(x => x.id);
    const prevPos = allOrder.indexOf(state.playlist.currentSid);
    let nextSid = queue.find(id => allOrder.indexOf(id) > prevPos) || null;
    if (!nextSid) {
      if (state.playlist.loop) {
        nextSid = queue[0];
      } else {
        stopPlaylist(true);
        announce('已選段落連播完成');
        return;
      }
    }
    playPlaylistIndex(nextSid);
  }

  function onPlaylistAudioEnded() {
    if (!state.playlist.active || state.playlist.paused) return;

    const queue = getCanonicalSelectedQueue();
    if (queue.length === 0) {
      stopPlaylist(true);
      return;
    }

    const allOrder = (state.manifest?.sentences || []).map(x => x.id);
    const prevPos = allOrder.indexOf(state.playlist.currentSid);
    const hasNext = queue.some(id => allOrder.indexOf(id) > prevPos) || state.playlist.loop;
    if (!hasNext) {
      stopPlaylist(true);
      announce('已選段落連播完成');
      return;
    }

    state.playlist.waitingPause = true;
    syncSelectionUI();
    syncPlaybackUI();
    clearTimeout(state.playlist.pauseTimer);
    state.playlist.pauseTimer = setTimeout(advancePlaylistAfterPause, PLAYLIST_PAUSE_MS);
  }

  function pausePlaylist() {
    if (!state.playlist.active || state.playlist.paused) return;
    state.playlist.paused = true;
    if (state.playlist.waitingPause) {
      clearTimeout(state.playlist.pauseTimer);
      state.playlist.pauseTimer = null;
    } else if (audio.source?.type === 'playlist') {
      audio.pause();
    }
    syncSelectionUI();
    syncPlaybackUI();
    announce('已暫停連播');
  }

  function resumePlaylist() {
    if (!state.playlist.active || !state.playlist.paused) return;
    if (audio.captureLocked) return;
    const queue = getCanonicalSelectedQueue();
    if (queue.length === 0) {
      stopPlaylist(true);
      return;
    }
    state.playlist.paused = false;
    if (state.playlist.waitingPause) {
      advancePlaylistAfterPause();
    } else if (audio.source?.type === 'playlist' && queue.includes(audio.source.id)) {
      audio.resume();
    } else {
      playPlaylistIndex(queue[0]);
    }
    syncSelectionUI();
    syncPlaybackUI();
    announce('繼續連播');
  }

  function stopPlaylist(silent = false) {
    const wasActive = state.playlist.active || Boolean(state.playlist.pauseTimer);
    clearTimeout(state.playlist.pauseTimer);
    state.playlist.pauseTimer = null;
    state.playlist.active = false;
    state.playlist.paused = false;
    state.playlist.waitingPause = false;
    state.playlist.currentSid = null;
    if (audio.source?.type === 'playlist') {
      audio.stop();
    }
    if (wasActive) {
      syncSelectionUI();
      syncPlaybackUI();
      if (!silent) announce('已停止連播');
    }
  }

  function playWordAudio(wordId, { isDrill = false, triggerEl = null } = {}) {
    if (audio.captureLocked) return;
    const w = state.wordsById.get(wordId);
    if (!w) return;
    if (!isDrill) stopDrill(true);
    stopPlaylist(true);
    setSpeakingToken(triggerEl);
    audio.play({
      type: isDrill ? 'drill-word' : 'word',
      id: w.id,
      url: w.audio,
      label: w.display,
      forceRate: 1.0,
    });
  }

  function normalizeLexiconKey(raw) {
    return String(raw || '')
      .toLowerCase()
      .replace(/\u2019/g, "'")
      .replace(/^['-]+|['-]+$/g, '')
      .replace(/'/g, '')
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
  }

  function setSpeakingToken(el) {
    $$('.word-token.is-speaking, .boss-word.is-speaking').forEach(node => {
      node.classList.remove('is-speaking');
    });
    state.activeSpeakingEl = el && document.contains(el) ? el : null;
    if (state.activeSpeakingEl) {
      state.activeSpeakingEl.classList.add('is-speaking');
    }
  }

  function playLexiconWord(key, display, btnEl) {
    if (audio.captureLocked) return;
    const url = state.lexicon && state.lexicon[key];
    if (!url) return;
    stopDrill(true);
    stopPlaylist(true);
    setSpeakingToken(btnEl);
    audio.play({
      type: 'lexicon',
      id: key,
      url,
      label: display || key,
      forceRate: 1.0,
    });
    announce(`發音 ${display || key}`);
  }

  function appendClickableWords(parentEl, slice) {
    if (!slice) return;
    const tokenRe = /([A-Za-z0-9]+(?:['\u2019-][A-Za-z0-9]+)*)/g;
    let lastIdx = 0;
    let m;
    while ((m = tokenRe.exec(slice)) !== null) {
      if (m.index > lastIdx) {
        parentEl.appendChild(document.createTextNode(slice.slice(lastIdx, m.index)));
      }
      const raw = m[0];
      const key = normalizeLexiconKey(raw);
      if (key && state.lexicon && state.lexicon[key]) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'word-token';
        btn.dataset.lexicon = key;
        btn.dataset.display = raw;
        btn.textContent = raw;
        btn.setAttribute('aria-label', `念出 ${raw}`);
        parentEl.appendChild(btn);
      } else {
        parentEl.appendChild(document.createTextNode(raw));
      }
      lastIdx = m.index + raw.length;
    }
    if (lastIdx < slice.length) {
      parentEl.appendChild(document.createTextNode(slice.slice(lastIdx)));
    }
  }

  function playFullTrack(key) {
    if (audio.captureLocked) return;
    stopDrill(true);
    stopPlaylist(true);
    closeWordHelp(false);
    const track = state.manifest?.full_tracks?.[key];
    if (!track) return;
    const isChisato = state.prefs.voice === 'chisato';
    const url = isChisato ? track.audio : (track.audio_en || track.audio);
    const label = isChisato ? `${track.label}（千束）` : `${track.label}（美式男聲 HD）`;
    audio.play(
      { type: 'full', id: key, url, label },
      { toggleIfSame: true }
    );
    announce(audio.phase === 'paused' ? `已暫停 ${label}` : `播放 ${label}`);
  }

  /* =========================================================
     Build Word Matchers (16 non-phrase boss words, longest first)
     ========================================================= */
  function buildWordMatchers() {
    // Strip leading/trailing \b carefully & keep exact case-insensitive regex from manifest
    const ordered = [...state.wordsDrill].sort((a, b) => b.display.length - a.display.length);
    state.wordMatchers = ordered.map(w => ({
      word: w,
      regex: new RegExp(w.match_regex, 'gi'),
    }));
  }

  function appendTextWithBossWords(parentEl, text, { highlightWordId = null } = {}) {
    if (!text) return;
    // Collect non-overlapping matches across all 16 matchers (longest word first wins)
    const matches = [];
    for (const m of state.wordMatchers) {
      m.regex.lastIndex = 0;
      let hit;
      while ((hit = m.regex.exec(text)) !== null) {
        const start = hit.index;
        const end = start + hit[0].length;
        const overlaps = matches.some(existing => !(end <= existing.start || start >= existing.end));
        if (!overlaps) {
          matches.push({ start, end, raw: hit[0], word: m.word });
        }
        if (hit[0].length === 0) break;
      }
    }
    matches.sort((a, b) => a.start - b.start);

    let cursor = 0;
    for (const hit of matches) {
      if (hit.start > cursor) {
        appendClickableWords(parentEl, text.slice(cursor, hit.start));
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'boss-word';
      if (highlightWordId && hit.word.id === highlightWordId) {
        btn.classList.add('is-jump-word');
      }
      btn.dataset.word = hit.word.id;
      btn.setAttribute('aria-expanded', state.activeWordId === hit.word.id ? 'true' : 'false');
      btn.setAttribute('aria-controls', 'word-help');
      btn.textContent = hit.raw;

      // Consume immediately-following punctuation so it never orphans at line start
      let nextCursor = hit.end;
      const tail = text.slice(hit.end);
      const punctMatch = tail.match(/^[.,;:!?)]+/);
      const showInlinePhon = state.prefs.showPhoneticDefault;
      if (punctMatch || showInlinePhon) {
        const wrap = document.createElement('span');
        wrap.className = 'boss-word-wrap';
        wrap.appendChild(btn);
        if (punctMatch) {
          wrap.appendChild(document.createTextNode(punctMatch[0]));
          nextCursor += punctMatch[0].length;
        }
        if (showInlinePhon && hit.word.phonetic_zh) {
          const phon = document.createElement('span');
          phon.className = 'boss-phonetic-tag';
          phon.textContent = hit.word.phonetic_zh;
          wrap.appendChild(phon);
        }
        parentEl.appendChild(wrap);
      } else {
        parentEl.appendChild(btn);
      }
      cursor = nextCursor;
    }
    if (cursor < text.length) {
      appendClickableWords(parentEl, text.slice(cursor));
    }
  }

  /* =========================================================
     Render Slide Nav, Progress & Script Column
     ========================================================= */
  function renderSlideNav() {
    const pills = $('#slide-pills');
    const segs = $('#progress-segments');
    const jumpGrid = $('#jump-grid');
    pills.textContent = '';
    segs.textContent = '';
    jumpGrid.textContent = '';

    state.slides.forEach((sl, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'slide-pill';
      btn.textContent = `P${sl.slide}`;
      btn.dataset.slideIdx = String(idx);
      if (idx === state.currentSlideIdx) {
        btn.setAttribute('aria-current', 'page');
      }
      btn.setAttribute('aria-label', `P${sl.slide} ${sl.title_zh}`);
      pills.appendChild(btn);

      const seg = document.createElement('div');
      seg.className = 'progress-seg';
      if (idx < state.currentSlideIdx) seg.classList.add('done');
      else if (idx === state.currentSlideIdx) seg.classList.add('current');
      segs.appendChild(seg);

      const jBtn = document.createElement('button');
      jBtn.type = 'button';
      jBtn.className = 'jump-page-btn tabular';
      jBtn.textContent = `P${sl.slide}`;
      jBtn.dataset.slideIdx = String(idx);
      if (idx === state.currentSlideIdx) {
        jBtn.setAttribute('aria-current', 'page');
      }
      jumpGrid.appendChild(jBtn);
    });

    $('#btn-prev-slide').disabled = state.currentSlideIdx === 0;
    $('#btn-next-slide').disabled = state.currentSlideIdx === state.slides.length - 1;

    const current = getCurrentSlide();
    if (current) {
      $('#btn-mobile-page').textContent = `P${current.slide}`;
      $('#btn-mobile-page').setAttribute('aria-label', `目前第 ${current.slide} 頁，點擊切換頁面`);
    }

    const activePill = $('.slide-pill[aria-current="page"]', pills);
    if (activePill && typeof activePill.scrollIntoView === 'function') {
      try {
        activePill.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      } catch {}
    }
  }

  function renderCurrentSlide() {
    const slide = getCurrentSlide();
    if (!slide) return;

    renderSlideNav();

    const mode = state.prefs.mode;
    const isBlindHidden = mode === 'blind' && !state.blindHintShown;

    // Slide image
    const img = $('#slide-img');
    const fallback = $('#slide-img-fallback');
    const blindCover = $('#blind-cover');
    blindCover.hidden = mode !== 'blind';
    if (mode === 'blind') {
      img.style.visibility = state.blindHintShown ? 'visible' : 'hidden';
      blindCover.hidden = state.blindHintShown;
    } else {
      img.style.visibility = 'visible';
      blindCover.hidden = true;
    }
    if (img.getAttribute('src') !== slide.image) {
      fallback.hidden = true;
      img.src = slide.image;
      img.alt = `第 ${slide.slide} 頁投影片：${slide.title_zh}`;
    }

    $('#slide-step-label').textContent = `第 ${state.currentSlideIdx + 1} 頁，共 ${state.slides.length} 頁`;
    const dur = state.prefs.voice === 'chisato' ? slide.dur_chisato : resolveEnAudio(slide).dur;
    $('#slide-duration-label').textContent = `本頁 ${formatShortTime(dur)}`;

    // Cue summary card (desktop left column)
    $('#cue-page-tag').textContent = `P${slide.slide}`;
    $('#cue-sheet-note').textContent = slide.cue_sheet || '';
    const kwList = $('#slide-keywords');
    kwList.textContent = '';
    for (const kw of slide.keywords || []) {
      const li = document.createElement('li');
      li.className = 'keyword-chip';
      li.lang = 'en';
      li.textContent = kw;
      kwList.appendChild(li);
    }
    $('#slide-zh-summary').textContent = slide.zh_summary || '';
    $('#slide-zh-details').hidden = mode !== 'full';

    // Show/hide desktop cue summary depending on #word-help & mode
    syncWordHelpPlacement();

    // Blind timer card placement & visibility
    const timerCard = $('#timer-card');
    timerCard.hidden = mode !== 'blind';
    if (mode === 'blind') {
      const targetSlot = desktopMQ.matches ? $('#stage-column') : $('#mobile-timer-slot');
      if (timerCard.parentElement !== targetSlot) {
        if (desktopMQ.matches) {
          const toolsAcc = $('#tools-accordion') || $('#full-tracks-desktop');
          targetSlot.insertBefore(timerCard, toolsAcc);
        } else {
          targetSlot.appendChild(timerCard);
        }
      }
      renderBlindTimerUI();
    }

    // Script Header
    $('#script-page-id').textContent = `P${slide.slide}`;
    $('#script-title').textContent = slide.title_zh;

    const guide = $('#script-guide');
    if (mode === 'full') {
      guide.textContent = '點句子中任一單字立即發音 · 橘線為重點難字 · 點 ▶ 聽整句';
    } else if (mode === 'cue') {
      guide.textContent = '只看大抄提示試著說出來，卡住了隨時可以點「偷看這一句」。';
    } else {
      guide.textContent = state.blindHintShown
        ? '提示已打開，計時不會中斷。講完直接往下一頁。'
        : '照自己的速度說。想不起來，隨時可以看提示。';
    }

    // P15–P21 Chisato note
    const cNote = $('#chisato-note');
    if (state.prefs.voice === 'chisato' && mode === 'full') {
      cNote.textContent =
        slide.slide === 15
          ? '千束 v4 音檔為前版錄製（且多一句 Thank you, Yu-Kai!），文字已更新為最新講稿；要聽 48kHz 無電音新講稿請切回「美式男聲 HD」。'
          : '千束 v4 音檔為前版錄製，文字已更新為最新講稿；要聽 48kHz 無電音新講稿請切回「美式男聲 HD」。';
      cNote.hidden = false;
    } else {
      cNote.hidden = true;
    }

    // Sync slide collapse button
    const slideFrame = $('#slide-frame');
    if (slideFrame) {
      slideFrame.classList.toggle('is-slide-collapsed', state.mobileSlideCollapsed);
    }
    const toggleSlideBtn = $('#btn-toggle-slide');
    if (toggleSlideBtn) {
      toggleSlideBtn.setAttribute('aria-expanded', state.mobileSlideCollapsed ? 'false' : 'true');
      toggleSlideBtn.textContent = state.mobileSlideCollapsed ? '看投影片' : '收起圖';
    }

    // Sentences List
    const list = $('#sentences-list');
    list.textContent = '';

    const sentences = state.sentencesBySlide.get(slide.slide) || [];
    const showBlindPlaceholder = mode === 'blind' && !state.blindHintShown;

    if (showBlindPlaceholder) {
      renderSegJumpBar();
      const box = document.createElement('div');
      box.className = 'surface-card';
      const p = document.createElement('p');
      p.style.margin = '0';
      p.style.color = 'var(--ink-muted)';
      p.textContent = '講稿與投影片暫時隱藏中。準備好就開始計時，需要時點「給我提示」。';
      box.appendChild(p);
      list.appendChild(box);
      return;
    }

    let prevClick = 0;
    let firstJumpMarked = false;
    const jumpWordId =
      state.jumpHighlight && state.jumpHighlight.slide === slide.slide
        ? state.jumpHighlight.wordId
        : null;

    sentences.forEach((s, idx) => {
      // Click marker only when click > 0 and changed (so multiple sentences share one click marker!)
      if (s.click > 0 && s.click !== prevClick) {
        const label = CLICK_LABELS[slide.slide]?.[s.click] || `按一下（Click ${s.click}）`;
        const marker = document.createElement('div');
        marker.className = 'click-marker tag-chamfer';
        marker.textContent = label;
        list.appendChild(marker);
      }
      prevClick = s.click;

      // Presenter reminder marker (P21 s25/s26 where keywords_on_screen is empty)
      if (PRESENTER_TAGS[s.id]) {
        const pTag = document.createElement('div');
        pTag.className = 'presenter-marker';
        pTag.textContent = `講者提醒：${PRESENTER_TAGS[s.id]}`;
        list.appendChild(pTag);
      }

      const card = document.createElement('article');
      card.className = 'sentence';
      card.dataset.sid = s.id;
      card.setAttribute('aria-label', `P${slide.slide} 第 ${idx + 1} 句`);

      const isPlayingThis =
        (audio.source?.type === 'sentence' || audio.source?.type === 'playlist') &&
        audio.source?.id === s.id;
      if (isPlayingThis) card.classList.add('is-active');

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'sentence-play';
      playBtn.dataset.play = s.id;
      playBtn.setAttribute('aria-label', `播放 P${slide.slide} 第 ${idx + 1} 句`);
      playBtn.textContent = isPlayingThis && audio.phase === 'playing' ? '❚❚' : '▶';
      card.appendChild(playBtn);

      const body = document.createElement('div');
      body.className = 'sentence-body';

      // Meta row
      const meta = document.createElement('div');
      meta.className = 'sentence-meta-row';
      const idxSpan = document.createElement('span');
      idxSpan.className = 'sentence-index';
      idxSpan.textContent = `第 ${idx + 1} 句`;
      meta.appendChild(idxSpan);

      const segDur = state.prefs.voice === 'chisato' ? s.dur_chisato : resolveEnAudio(s).dur;
      const durSpan = document.createElement('span');
      durSpan.className = 'tabular';
      durSpan.textContent = `${segDur.toFixed(1)}s`;
      meta.appendChild(durSpan);

      if (isPlayingThis && audio.phase === 'playing') {
        const badge = document.createElement('span');
        badge.className = 'sentence-playing-badge';
        badge.textContent = '播放中';
        meta.appendChild(badge);
      }

      const isCueOrBlindHint = mode === 'cue' || (mode === 'blind' && state.blindHintShown);
      const isPeeked = state.peekedSentenceId === s.id;

      // Right-aligned compact meta actions ([○ 選] + [看中文/偷看])
      const metaActions = document.createElement('div');
      metaActions.className = 'sentence-meta-actions';

      const isSelected = state.selectedSids.has(s.id);
      const selBtn = document.createElement('button');
      selBtn.type = 'button';
      selBtn.className = `seg-check-pill${isSelected ? ' is-selected' : ''}`;
      selBtn.dataset.selectSeg = s.id;
      selBtn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      selBtn.setAttribute('aria-label', `${isSelected ? '取消選取' : '選取'} P${slide.slide} 第 ${idx + 1} 句`);
      selBtn.textContent = isSelected ? '✓ 已選' : '○ 選';
      metaActions.appendChild(selBtn);

      if (mode === 'full') {
        const zhOpen = state.openZhSentences.has(s.id);
        const zhBtn = document.createElement('button');
        zhBtn.type = 'button';
        zhBtn.className = 'inline-action-btn meta-action-btn';
        zhBtn.dataset.toggleZh = s.id;
        zhBtn.setAttribute('aria-expanded', zhOpen ? 'true' : 'false');
        zhBtn.textContent = zhOpen ? '收起中文' : '看中文';
        metaActions.appendChild(zhBtn);
      } else {
        const peekBtn = document.createElement('button');
        peekBtn.type = 'button';
        peekBtn.className = 'inline-action-btn meta-action-btn';
        peekBtn.dataset.peek = s.id;
        peekBtn.setAttribute('aria-expanded', isPeeked ? 'true' : 'false');
        peekBtn.textContent = isPeeked ? '收起' : '偷看';
        metaActions.appendChild(peekBtn);
      }
      meta.appendChild(metaActions);
      body.appendChild(meta);

      // Cue chips (shown in cue / blind-hint mode)
      if (isCueOrBlindHint && Array.isArray(s.keywords_on_screen) && s.keywords_on_screen.length > 0) {
        const cueRow = document.createElement('div');
        cueRow.className = 'sentence-cue-only';
        for (const kw of s.keywords_on_screen) {
          const chip = document.createElement('span');
          chip.className = 'keyword-chip';
          chip.lang = 'en';
          chip.textContent = kw;
          cueRow.appendChild(chip);
        }
        body.appendChild(cueRow);
      }

      // Full English text (in full mode OR when peeked in cue/blind mode)
      if (mode === 'full' || isPeeked) {
        const p = document.createElement('p');
        p.className = 'sentence-text';
        p.lang = 'en';

        let chunks = Array.isArray(s.chunks) && s.chunks.length > 0 ? [...s.chunks] : [s.text];
        if (s.id === 's01' && state.prefs.voice === 'chisato' && s.text_chisato) {
          if (s.text_chisato.startsWith('Thank you, Yu-Kai!')) {
            chunks = ['Thank you, Yu-Kai!', ...chunks];
          }
        }

        let markThisCardJump = false;
        chunks.forEach((chunk, ci) => {
          if (ci > 0) {
            p.appendChild(document.createTextNode('\u00A0'));
            const slash = document.createElement('span');
            slash.className = 'breath';
            slash.setAttribute('aria-hidden', 'true');
            slash.textContent = '/';
            p.appendChild(slash);
            p.appendChild(document.createTextNode(' '));
          }
          const shouldHighlight = !firstJumpMarked && jumpWordId ? jumpWordId : null;
          const beforeCount = p.querySelectorAll('.is-jump-word').length;
          appendTextWithBossWords(p, chunk, { highlightWordId: shouldHighlight });
          if (shouldHighlight && p.querySelectorAll('.is-jump-word').length > beforeCount) {
            firstJumpMarked = true;
            markThisCardJump = true;
          }
        });

        if (markThisCardJump) {
          card.classList.add('is-jump-highlight');
        }
        body.appendChild(p);
      }

      // Presenter tip (P20 squat form)
      if (mode === 'full' && PRESENTER_TIPS[s.id]) {
        const tip = document.createElement('p');
        tip.className = 'sentence-presenter-tip';
        tip.textContent = `小提醒：${PRESENTER_TIPS[s.id]}`;
        body.appendChild(tip);
      }

      if (mode === 'full' && state.openZhSentences.has(s.id)) {
        const zhP = document.createElement('p');
        zhP.className = 'sentence-zh';
        zhP.textContent = s.zh;
        body.appendChild(zhP);
      }

      card.appendChild(body);
      list.appendChild(card);
    });

    renderSegJumpBar();
  }

  /* =========================================================
     Word Help Panel (#word-help) — Relocatable, Non-Modal
     ========================================================= */
  function syncWordHelpPlacement() {
    const wh = $('#word-help');
    const cueContainer = $('#cue-accordion') || $('#cue-summary');
    const isDesktop = desktopMQ.matches;

    if (state.activeTab === 'words' && isDesktop) {
      wh.hidden = true;
      if (cueContainer) cueContainer.hidden = false;
      return;
    }

    if (!state.activeWordId) {
      wh.hidden = true;
      if (cueContainer) {
        cueContainer.hidden = !isDesktop || (state.prefs.mode === 'blind' && !state.blindHintShown);
      }
      return;
    }

    if (isDesktop && state.activeTab === 'script') {
      const slot = $('#desktop-help-slot');
      if (wh.parentElement !== slot) slot.appendChild(wh);
      if (cueContainer) cueContainer.hidden = true;
      wh.hidden = false;
    } else {
      // Mobile: place inside .dock above .transport, OR inline fallback if reader < 200px
      const readerH = $('#reader').clientHeight;
      if (readerH > 0 && readerH < 200 && state.activeTab === 'script') {
        const fallback = $('#inline-help-fallback');
        fallback.hidden = false;
        if (wh.parentElement !== fallback) fallback.appendChild(wh);
      } else {
        $('#inline-help-fallback').hidden = true;
        const dock = $('#dock');
        const settingsSheet = $('#settings-sheet');
        if (wh.parentElement !== dock) dock.insertBefore(wh, settingsSheet);
      }
      wh.hidden = false;
    }
  }

  function openWordHelp(wordId, { triggerEl = null, playAudio = true, focusReplay = false } = {}) {
    const w = state.wordsById.get(wordId);
    if (!w) return;

    const changed = state.activeWordId !== wordId;
    state.activeWordId = wordId;
    state.selectedDetailWordId = wordId;
    if (triggerEl) state.activeWordTriggerEl = triggerEl;

    if (changed) {
      state.whPhoneticOpen = state.prefs.showPhoneticDefault;
      state.whZhOpen = state.prefs.showZhDefault;
      state.detailPhoneticOpen = state.prefs.showPhoneticDefault;
      state.detailZhOpen = state.prefs.showZhDefault;
    }

    // Close mobile sheets so dock stays compact
    closeMobileSheets();

    renderWordHelpContent(w);
    syncWordHelpPlacement();
    syncBossWordExpanded();

    if (state.activeTab === 'words') {
      renderWordsList();
      renderWordDetailDesktop();
    }

    if (playAudio && !audio.captureLocked) {
      playWordAudio(wordId, { triggerEl });
    }

    if (focusReplay && !$('#word-help').hidden) {
      try {
        $('#wh-replay').focus({ preventScroll: true });
      } catch {}
    }

    // Minimal anti-occlusion scroll on mobile when dock grows
    if (!desktopMQ.matches && triggerEl) {
      requestAnimationFrame(() => ensureElementVisibleInReader(triggerEl));
    }
  }

  function closeWordHelp(restoreFocus = true) {
    if (!state.activeWordId) return;
    const prevTrigger = state.activeWordTriggerEl;
    state.activeWordId = null;
    state.activeWordTriggerEl = null;
    if (audio.source?.type === 'word') {
      audio.stop();
    }
    syncWordHelpPlacement();
    syncBossWordExpanded();
    if (restoreFocus && prevTrigger && document.contains(prevTrigger)) {
      try {
        prevTrigger.focus({ preventScroll: true });
      } catch {}
    }
  }

  function syncBossWordExpanded() {
    $$('.boss-word').forEach(btn => {
      btn.setAttribute('aria-expanded', btn.dataset.word === state.activeWordId ? 'true' : 'false');
    });
  }

  function renderWordHelpContent(w) {
    $('#wh-word').textContent = w.display;
    $('#wh-phrase-tag').hidden = !w.is_phrase;
    renderSyllables($('#wh-syllables'), w.syllables);
    $('#wh-tip').textContent = w.tip ? `避雷提示：${w.tip}` : '';

    const pBtn = $('#wh-toggle-phonetic');
    const pBox = $('#wh-phonetic-box');
    pBtn.setAttribute('aria-expanded', state.whPhoneticOpen ? 'true' : 'false');
    pBox.hidden = !state.whPhoneticOpen;
    pBox.textContent = `諧音：${w.phonetic_zh || ''}`;

    const zBtn = $('#wh-toggle-zh');
    const zBox = $('#wh-zh-box');
    zBtn.setAttribute('aria-expanded', state.whZhOpen ? 'true' : 'false');
    zBox.hidden = !state.whZhOpen;
    zBox.textContent = `意思：${MEANING_ZH[w.id] || ''}`;

    // Combo shortcut for moderate / aerobic / activity
    const comboBtn = $('#wh-combo-btn');
    comboBtn.hidden = !COMBO_IDS.has(w.id) || !state.phraseWord;

    // Jump chips & master button (especially helpful on mobile words tab)
    const jumpWrap = $('#wh-jump-wrap');
    const masterBtn = $('#wh-master-btn');
    if (state.activeTab === 'words') {
      jumpWrap.textContent = '';
      for (const sNum of w.slides || []) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'jump-chip tabular';
        chip.dataset.jumpSlide = String(sNum);
        chip.dataset.jumpWord = w.id;
        chip.textContent = `P${sNum}`;
        jumpWrap.appendChild(chip);
      }
      jumpWrap.hidden = false;

      if (!w.is_phrase) {
        const isDone = state.mastered.has(w.id);
        masterBtn.hidden = false;
        masterBtn.textContent = isDone ? '✓ 已會（點此取消）' : '標記為已會';
        masterBtn.dataset.wordId = w.id;
      } else {
        masterBtn.hidden = true;
      }
    } else {
      jumpWrap.hidden = true;
      masterBtn.hidden = true;
    }
  }

  function ensureElementVisibleInReader(el) {
    const reader = $('#reader');
    if (!reader || !el) return;
    const rRect = reader.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const margin = 24;
    if (eRect.bottom > rRect.bottom - margin) {
      reader.scrollBy({ top: eRect.bottom - rRect.bottom + margin, behavior: 'smooth' });
    } else if (eRect.top < rRect.top + margin) {
      reader.scrollBy({ top: eRect.top - rRect.top - margin, behavior: 'smooth' });
    }
  }

  /* =========================================================
     Tab 2: 16 Boss Words Drill & Auto-Loop Drill
     ========================================================= */
  function renderWordsTab() {
    renderMasteryProgress();
    renderComboRow();
    renderWordsList();
    renderWordDetailDesktop();
    syncDrillUI();
  }

  function renderMasteryProgress() {
    const total = state.wordsDrill.length; // 16
    const masteredCount = state.wordsDrill.filter(w => state.mastered.has(w.id)).length;
    const unmasteredCount = total - masteredCount;
    const pct = total > 0 ? Math.round((masteredCount / total) * 100) : 0;

    $('#mastery-score').textContent = `已會 ${masteredCount} / ${total}`;
    $('#tab-words-count').textContent = `${masteredCount}/${total}`;
    $('#mastery-fill').style.width = `${pct}%`;
    const pb = $('#mastery-progressbar');
    pb.setAttribute('aria-valuemax', String(total));
    pb.setAttribute('aria-valuenow', String(masteredCount));

    $('#count-all').textContent = String(total);
    $('#count-unmastered').textContent = String(unmasteredCount);
    $('#count-mastered').textContent = String(masteredCount);

    $$('.filter-btn').forEach(btn => {
      btn.setAttribute('aria-pressed', btn.dataset.filter === state.wordFilter ? 'true' : 'false');
    });

    if (!state.storageOk) {
      $('#storage-warning').hidden = false;
    }
  }

  function renderComboRow() {
    const wrap = $('#combo-row');
    wrap.textContent = '';
    const p = state.phraseWord;
    if (!p) return;

    const card = document.createElement('div');
    card.className = 'combo-card';

    const tag = document.createElement('span');
    tag.className = 'combo-tag tag-chamfer';
    tag.textContent = '連起來念';
    card.appendChild(tag);

    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'combo-play';
    play.setAttribute('aria-label', `播放片語 ${p.display}`);
    play.textContent = '▶';
    play.addEventListener('click', () => {
      stopDrill(true);
      openWordHelp(p.id, { triggerEl: play, playAudio: true });
    });
    card.appendChild(play);

    const info = document.createElement('div');
    info.className = 'combo-info';
    const title = document.createElement('p');
    title.className = 'combo-word';
    title.lang = 'en';
    title.textContent = p.display;
    const syl = document.createElement('p');
    syl.className = 'combo-syl';
    syl.lang = 'en';
    syl.textContent = `${p.syllables}（${MEANING_ZH[p.id] || ''}，額外練習，不算進度）`;
    info.appendChild(title);
    info.appendChild(syl);
    card.appendChild(info);

    const jump = document.createElement('button');
    jump.type = 'button';
    jump.className = 'jump-chip tabular';
    jump.dataset.jumpSlide = '16';
    jump.dataset.jumpWord = 'moderate';
    jump.textContent = 'P16';
    card.appendChild(jump);

    wrap.appendChild(card);
  }

  function getFilteredWords() {
    if (state.wordFilter === 'unmastered') {
      return state.wordsDrill.filter(w => !state.mastered.has(w.id));
    }
    if (state.wordFilter === 'mastered') {
      return state.wordsDrill.filter(w => state.mastered.has(w.id));
    }
    return state.wordsDrill;
  }

  function renderWordsList() {
    const list = $('#words-list');
    const emptyBox = $('#words-empty');
    const emptyText = $('#words-empty-text');
    const emptyAction = $('#words-empty-action');
    list.textContent = '';

    const items = getFilteredWords();
    if (items.length === 0) {
      emptyBox.hidden = false;
      if (state.wordFilter === 'unmastered') {
        emptyText.textContent = '16 個都會了！想複習，點任何一個字就好。';
        emptyAction.hidden = false;
      } else if (state.wordFilter === 'mastered') {
        emptyText.textContent = '念順一個，就按右邊的圈圈標成「已會」。';
        emptyAction.hidden = true;
      }
      return;
    }
    emptyBox.hidden = true;

    items.forEach(w => {
      const globalNum = state.wordsDrill.findIndex(x => x.id === w.id) + 1;
      const isMastered = state.mastered.has(w.id);
      const isSelected = state.selectedDetailWordId === w.id;
      const isDrilling = state.drill.active && state.drill.currentWordId === w.id;
      const isPlaying =
        (audio.source?.type === 'word' || audio.source?.type === 'drill-word') &&
        audio.source?.id === w.id &&
        audio.phase === 'playing';

      const li = document.createElement('li');
      li.className = 'word-row';
      if (isSelected) li.classList.add('is-selected');
      if (isDrilling) li.classList.add('is-drilling');
      if (isPlaying) li.classList.add('is-playing');

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'word-row-main';
      mainBtn.dataset.wordSelect = w.id;
      mainBtn.setAttribute('aria-label', `播放 ${w.display}，${w.syllables}`);

      const num = document.createElement('span');
      num.className = 'word-num';
      num.textContent = String(globalNum).padStart(2, '0');

      const dot = document.createElement('span');
      dot.className = 'word-play-dot';
      dot.setAttribute('aria-hidden', 'true');
      dot.textContent = '▶';

      const textWrap = document.createElement('span');
      textWrap.className = 'word-row-text';
      const en = document.createElement('span');
      en.className = 'word-row-en';
      en.lang = 'en';
      en.textContent = w.display;
      const syl = document.createElement('span');
      syl.className = 'word-row-syl';
      syl.lang = 'en';
      syl.textContent = w.syllables;
      textWrap.appendChild(en);
      textWrap.appendChild(syl);

      mainBtn.appendChild(num);
      mainBtn.appendChild(dot);
      mainBtn.appendChild(textWrap);

      const mBtn = document.createElement('button');
      mBtn.type = 'button';
      mBtn.className = 'word-master-btn';
      mBtn.dataset.masterToggle = w.id;
      mBtn.setAttribute('aria-pressed', isMastered ? 'true' : 'false');
      mBtn.setAttribute('aria-label', isMastered ? `取消 ${w.display} 已會標記` : `標記 ${w.display} 已會`);
      mBtn.textContent = isMastered ? '✓' : '○';

      li.appendChild(mainBtn);
      li.appendChild(mBtn);
      list.appendChild(li);
    });
  }

  function renderWordDetailDesktop() {
    const empty = $('#word-detail-empty');
    const wrap = $('#word-detail-content');
    const w = state.wordsById.get(state.selectedDetailWordId);
    if (!w) {
      empty.hidden = false;
      wrap.hidden = true;
      return;
    }

    empty.hidden = true;
    wrap.hidden = false;
    wrap.textContent = '';

    const card = document.createElement('div');
    card.className = 'wd-card';

    const head = document.createElement('div');
    head.className = 'wd-header';
    const title = document.createElement('h3');
    title.className = 'wd-word';
    title.lang = 'en';
    title.textContent = w.display;

    const replay = document.createElement('button');
    replay.type = 'button';
    replay.className = 'btn-solid-teal';
    replay.textContent = '▶ 聽發音';
    replay.addEventListener('click', () => {
      stopDrill(true);
      playWordAudio(w.id);
    });
    head.appendChild(title);
    head.appendChild(replay);
    card.appendChild(head);

    const syl = document.createElement('p');
    syl.className = 'wd-syllables';
    syl.lang = 'en';
    renderSyllables(syl, w.syllables);
    card.appendChild(syl);

    if (w.tip) {
      const tipBox = document.createElement('div');
      tipBox.className = 'wd-tip-box';
      tipBox.textContent = `避雷提示：${w.tip}`;
      card.appendChild(tipBox);
    }

    const disc = document.createElement('div');
    disc.className = 'wh-disclosures';

    const pBtn = document.createElement('button');
    pBtn.type = 'button';
    pBtn.className = 'wh-toggle-btn';
    pBtn.setAttribute('aria-expanded', state.detailPhoneticOpen ? 'true' : 'false');
    pBtn.textContent = '諧音救命';
    pBtn.addEventListener('click', () => {
      state.detailPhoneticOpen = !state.detailPhoneticOpen;
      renderWordDetailDesktop();
    });

    const zBtn = document.createElement('button');
    zBtn.type = 'button';
    zBtn.className = 'wh-toggle-btn';
    zBtn.setAttribute('aria-expanded', state.detailZhOpen ? 'true' : 'false');
    zBtn.textContent = '中文意思';
    zBtn.addEventListener('click', () => {
      state.detailZhOpen = !state.detailZhOpen;
      renderWordDetailDesktop();
    });

    disc.appendChild(pBtn);
    disc.appendChild(zBtn);
    card.appendChild(disc);

    if (state.detailPhoneticOpen) {
      const pBox = document.createElement('p');
      pBox.className = 'wh-extra';
      pBox.textContent = `諧音：${w.phonetic_zh || ''}`;
      card.appendChild(pBox);
    }

    if (state.detailZhOpen) {
      const zBox = document.createElement('p');
      zBox.className = 'wh-extra';
      zBox.textContent = `意思：${MEANING_ZH[w.id] || ''}`;
      card.appendChild(zBox);
    }

    const foot = document.createElement('div');
    foot.className = 'wh-footer-actions';
    for (const sNum of w.slides || []) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'jump-chip tabular';
      chip.dataset.jumpSlide = String(sNum);
      chip.dataset.jumpWord = w.is_phrase ? 'moderate' : w.id;
      chip.textContent = `跳回 P${sNum}`;
      foot.appendChild(chip);
    }

    if (!w.is_phrase) {
      const isDone = state.mastered.has(w.id);
      const mBtn = document.createElement('button');
      mBtn.type = 'button';
      mBtn.className = 'btn-outline';
      mBtn.textContent = isDone ? '✓ 已會（取消標記）' : '標記為已會';
      mBtn.addEventListener('click', () => toggleMastered(w.id));
      foot.appendChild(mBtn);
    }

    card.appendChild(foot);
    wrap.appendChild(card);
  }

  function toggleMastered(wordId) {
    if (!state.wordsDrill.some(w => w.id === wordId)) return;
    if (state.mastered.has(wordId)) {
      state.mastered.delete(wordId);
      state.drill.masteredWhilePlaying.delete(wordId);
    } else {
      state.mastered.add(wordId);
      if (state.drill.active && state.drill.currentWordId === wordId) {
        state.drill.masteredWhilePlaying.add(wordId);
      }
    }
    saveMastered();
    renderMasteryProgress();
    renderWordsList();
    renderWordDetailDesktop();
    if (state.activeWordId === wordId && state.wordsById.has(wordId)) {
      renderWordHelpContent(state.wordsById.get(wordId));
    }
    syncDrillUI();
  }

  /* ---------- Auto-Loop Drill ---------- */
  function startDrill() {
    if (audio.captureLocked) {
      showNotice('錄音中無法開始自動輪練。', { autoHideMs: 3000 });
      return;
    }
    const queue = state.wordsDrill.filter(w => !state.mastered.has(w.id)).map(w => w.id);
    if (queue.length === 0) {
      showNotice('16 個都會了！想複習，點任何一個字就好。', { autoHideMs: 3500 });
      return;
    }

    // Never allow repeat & drill simultaneously
    if (state.prefs.repeat) {
      state.prefs.repeat = false;
      savePrefs();
      syncControlButtons();
    }

    // Close stale mobile word-help panel before cycling other words
    closeWordHelp(false);

    clearTimeout(state.drill.pauseTimer);
    state.drill.active = true;
    state.drill.paused = false;
    state.drill.queue = queue;
    state.drill.index = 0;
    state.drill.currentWordId = queue[0];
    state.drill.pass = 1;
    state.drill.waitingPause = false;
    state.drill.pauseRemainingMs = 0;
    state.drill.masteredWhilePlaying.clear();

    announce('開始自動輪練不熟的字');
    playCurrentDrillWord(queue[0]);
  }

  function playCurrentDrillWord(preferredId = null) {
    if (!state.drill.active || state.drill.paused) return;
    const remaining = state.wordsDrill.filter(w => !state.mastered.has(w.id)).map(w => w.id);
    if (remaining.length === 0) {
      stopDrill(true);
      announce('16 個魔王單字全部完成');
      showNotice('16 個都會了！想複習，點任何一個字就好。', { autoHideMs: 5000 });
      return;
    }

    state.drill.queue = remaining;
    let id = null;
    if (preferredId && remaining.includes(preferredId)) {
      id = preferredId;
    } else if (state.drill.currentWordId && remaining.includes(state.drill.currentWordId)) {
      // Preserve current word ID on pass-2 replay and resume after a predecessor is mastered
      id = state.drill.currentWordId;
    } else {
      const safeIdx = state.drill.index >= remaining.length ? 0 : Math.max(0, state.drill.index);
      id = remaining[safeIdx];
    }

    state.drill.index = remaining.indexOf(id);
    state.drill.currentWordId = id;
    state.selectedDetailWordId = id;
    state.drill.waitingPause = false;
    syncDrillUI();
    renderWordsList();
    renderWordDetailDesktop();
    playWordAudio(id, { isDrill: true });
  }

  function advanceDrillAfterPause() {
    if (!state.drill.active || state.drill.paused) return;
    state.drill.waitingPause = false;

    const prevId = state.drill.currentWordId;
    const masteredMid = state.drill.masteredWhilePlaying.has(prevId) || state.mastered.has(prevId);
    if (!masteredMid && state.prefs.drillTwice && state.drill.pass === 1) {
      state.drill.pass = 2;
      playCurrentDrillWord(prevId);
      return;
    }

    // Compute stable successor BEFORE rebuilding queue so mastering mid-drill never skips the next word
    const oldQueue = state.drill.queue;
    const oldIdx = oldQueue.indexOf(prevId);
    let nextId = null;
    if (oldIdx >= 0) {
      for (let step = 1; step <= oldQueue.length; step++) {
        const cand = oldQueue[(oldIdx + step) % oldQueue.length];
        if (!state.mastered.has(cand)) {
          nextId = cand;
          break;
        }
      }
    }

    state.drill.pass = 1;
    state.drill.currentWordId = null;
    playCurrentDrillWord(nextId);
  }

  function onDrillAudioEnded() {
    if (!state.drill.active || state.drill.paused) return;
    const ms = Math.round(state.prefs.drillPause * 1000);
    state.drill.waitingPause = true;
    state.drill.pauseRemainingMs = ms;
    state.drill.pauseEndAt = Date.now() + ms;

    syncDrillUI();
    clearTimeout(state.drill.pauseTimer);
    state.drill.pauseTimer = setTimeout(advanceDrillAfterPause, ms);
  }

  function pauseDrill() {
    if (!state.drill.active || state.drill.paused) return;
    state.drill.paused = true;
    if (state.drill.waitingPause) {
      clearTimeout(state.drill.pauseTimer);
      state.drill.pauseRemainingMs = Math.max(0, state.drill.pauseEndAt - Date.now());
    } else if (audio.source?.type === 'drill-word') {
      audio.pause();
    }
    syncDrillUI();
    announce('輪練已暫停');
  }

  function resumeDrill() {
    if (!state.drill.active || !state.drill.paused) return;
    if (audio.captureLocked) return;
    state.drill.paused = false;
    if (state.drill.waitingPause && state.drill.pauseRemainingMs > 0) {
      state.drill.pauseEndAt = Date.now() + state.drill.pauseRemainingMs;
      clearTimeout(state.drill.pauseTimer);
      state.drill.pauseTimer = setTimeout(advanceDrillAfterPause, state.drill.pauseRemainingMs);
    } else if (state.drill.currentWordId && state.mastered.has(state.drill.currentWordId)) {
      advanceDrillAfterPause();
    } else {
      playCurrentDrillWord(state.drill.currentWordId);
    }
    syncDrillUI();
    announce('繼續輪練');
  }

  function stopDrill(silent = false) {
    if (!state.drill.active && !state.drill.pauseTimer) return;
    clearTimeout(state.drill.pauseTimer);
    state.drill.pauseTimer = null;
    state.drill.active = false;
    state.drill.paused = false;
    state.drill.waitingPause = false;
    state.drill.currentWordId = null;
    if (audio.source?.type === 'drill-word') {
      audio.stop();
    }
    syncDrillUI();
    renderWordsList();
    if (!silent) announce('已停止輪練');
  }

  function syncDrillUI() {
    const unmasteredCount = state.wordsDrill.filter(w => !state.mastered.has(w.id)).length;
    const startBtn = $('#btn-drill-start');
    const pauseBtn = $('#btn-drill-pause');
    const stopBtn = $('#btn-drill-stop');
    const status = $('#drill-status');

    if (state.drill.active) {
      startBtn.hidden = true;
      pauseBtn.hidden = false;
      stopBtn.hidden = false;
      pauseBtn.textContent = state.drill.paused ? '繼續輪練' : '暫停輪練';
      const w = state.wordsById.get(state.drill.currentWordId);
      const wordName = w ? w.display : '';
      if (state.drill.paused) {
        status.textContent = `已暫停｜${wordName}`;
      } else if (state.drill.waitingPause) {
        status.textContent = `換你念：${wordName}（停 ${state.prefs.drillPause} 秒）`;
      } else {
        const passLabel = state.prefs.drillTwice ? `（第 ${state.drill.pass}/2 次）` : '';
        status.textContent = `輪練中：${wordName}${passLabel}`;
      }
      status.hidden = false;
    } else {
      startBtn.hidden = false;
      pauseBtn.hidden = true;
      stopBtn.hidden = true;
      startBtn.disabled = unmasteredCount === 0;
      startBtn.textContent = unmasteredCount === 0 ? '全部 16 個都會了' : `開始練不熟的字（${unmasteredCount}）`;
      status.hidden = true;
    }

    $$('[data-drill-pause]').forEach(btn => {
      btn.setAttribute('aria-pressed', Number(btn.dataset.drillPause) === state.prefs.drillPause ? 'true' : 'false');
    });
    $('#btn-drill-twice').setAttribute('aria-pressed', state.prefs.drillTwice ? 'true' : 'false');
  }

  /* =========================================================
     Blind Timer (Gentle 3-min Count-Up Pacing Gauge)
     ========================================================= */
  function renderPaceTicks() {
    const ticks = $('#pace-ticks');
    ticks.textContent = '';
    Object.entries(PACE_CHECKPOINTS).forEach(([slNum, sec]) => {
      if (sec <= 0 || sec >= TARGET_SECONDS) return;
      const tick = document.createElement('div');
      tick.className = 'pace-tick';
      tick.style.left = `${(sec / TARGET_SECONDS) * 100}%`;
      tick.title = `P${slNum} 參考 ${formatMMSS(sec)}`;
      ticks.appendChild(tick);
    });
  }

  function startBlindTimer() {
    state.blindRunning = true;
    state.blindPaused = false;
    state.blindFinished = false;
    state.blindStartedAt = performance.now() - state.blindElapsedMs;
    state.blindMessage = '穩穩說，換氣沒關係。';
    state.blindWarn = false;
    clearInterval(state.blindTimerInterval);
    state.blindTimerInterval = setInterval(tickBlindTimer, 200);
    announce('開始盲講計時');
    renderBlindTimerUI();
  }

  function pauseBlindTimer() {
    if (!state.blindRunning || state.blindPaused) return;
    state.blindElapsedMs = performance.now() - state.blindStartedAt;
    state.blindPaused = true;
    clearInterval(state.blindTimerInterval);
    announce('已暫停計時');
    renderBlindTimerUI();
  }

  function resumeBlindTimer() {
    if (!state.blindRunning || !state.blindPaused) return;
    state.blindPaused = false;
    state.blindStartedAt = performance.now() - state.blindElapsedMs;
    clearInterval(state.blindTimerInterval);
    state.blindTimerInterval = setInterval(tickBlindTimer, 200);
    announce('繼續計時');
    renderBlindTimerUI();
  }

  function finishBlindTimer() {
    if (state.blindRunning && !state.blindPaused) {
      state.blindElapsedMs = performance.now() - state.blindStartedAt;
    }
    clearInterval(state.blindTimerInterval);
    const totalSec = Math.floor(state.blindElapsedMs / 1000);
    state.blindRunning = false;
    state.blindPaused = false;
    state.blindFinished = true;
    state.blindMessage = `這次說了 ${formatZhDuration(totalSec)}。要再練哪一頁？`;
    state.blindWarn = false;
    announce(`結束練習，總共說了 ${formatZhDuration(totalSec)}`);
    renderBlindTimerUI();
  }

  function resetBlindTimer() {
    clearInterval(state.blindTimerInterval);
    state.blindRunning = false;
    state.blindPaused = false;
    state.blindFinished = false;
    state.blindElapsedMs = 0;
    state.blindMessage = '照自己的速度說。想不起來，隨時可以看提示。';
    state.blindWarn = false;
    renderBlindTimerUI();
  }

  function tickBlindTimer() {
    if (!state.blindRunning || state.blindPaused) return;
    state.blindElapsedMs = performance.now() - state.blindStartedAt;
    const sec = Math.floor(state.blindElapsedMs / 1000);
    if (sec >= TARGET_SECONDS) {
      state.blindMessage = '三分鐘到了，把這句說完就好。';
      state.blindWarn = true;
    } else if (sec >= 160) {
      state.blindMessage = '可以準備收尾了，記得交棒給 Hao-Hsin。';
      state.blindWarn = true;
    }
    renderBlindTimerNumbers();
  }

  function evaluateBlindSlideAdvance(newSlideNum) {
    if (state.prefs.mode !== 'blind' || !state.blindRunning || state.blindPaused) return;
    const expected = PACE_CHECKPOINTS[newSlideNum];
    if (typeof expected !== 'number') return;
    const sec = state.blindElapsedMs / 1000;
    if (sec < TARGET_SECONDS && expected - sec > 12) {
      state.blindMessage = '時間很夠，下一句可以慢慢說。';
      state.blindWarn = false;
      renderBlindTimerNumbers();
    } else if (sec < 160) {
      state.blindMessage = '穩穩說，換氣沒關係。';
      state.blindWarn = false;
      renderBlindTimerNumbers();
    }
  }

  function renderBlindTimerNumbers() {
    const sec = state.blindElapsedMs / 1000;
    $('#timer-display').textContent = formatMMSS(sec);
    const pct = Math.min(100, (sec / TARGET_SECONDS) * 100);
    const fill = $('#pace-fill');
    fill.style.width = `${pct}%`;
    fill.classList.toggle('warn', state.blindWarn);
    const msg = $('#pace-message');
    msg.textContent = state.blindMessage;
    msg.classList.toggle('warn', state.blindWarn);
  }

  function renderBlindTimerUI() {
    renderBlindTimerNumbers();
    const startBtn = $('#btn-timer-start');
    const pauseBtn = $('#btn-timer-pause');
    const hintBtn = $('#btn-blind-hint');
    const finishBtn = $('#btn-timer-finish');
    const summary = $('#blind-summary');

    if (!state.blindRunning && !state.blindFinished) {
      startBtn.hidden = false;
      startBtn.textContent = '準備好了，開始';
      pauseBtn.hidden = true;
      hintBtn.hidden = false;
      finishBtn.hidden = true;
      summary.hidden = true;
    } else if (state.blindRunning) {
      startBtn.hidden = true;
      pauseBtn.hidden = false;
      pauseBtn.textContent = state.blindPaused ? '繼續計時' : '暫停計時';
      hintBtn.hidden = false;
      finishBtn.hidden = false;
      summary.hidden = true;
    } else {
      startBtn.hidden = false;
      startBtn.textContent = '再計時一次';
      pauseBtn.hidden = true;
      hintBtn.hidden = false;
      finishBtn.hidden = true;
      summary.hidden = false;
      $('#blind-summary-text').textContent = state.blindMessage;
      const jumps = $('#blind-summary-jumps');
      jumps.textContent = '';
      state.slides.forEach((sl, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'jump-chip tabular';
        b.textContent = `P${sl.slide}`;
        b.addEventListener('click', () => {
          setStageMode('full');
          goToSlide(idx);
        });
        jumps.appendChild(b);
      });
    }

    hintBtn.setAttribute('aria-pressed', state.blindHintShown ? 'true' : 'false');
    hintBtn.textContent = state.blindHintShown ? '隱藏提示' : '給我提示';
  }

  /* =========================================================
     Shared Mounts: Full Tracks & Self-Recording Widget
     ========================================================= */
  function initSharedMounts() {
    const ftTpl = $('#tpl-full-tracks');
    $$('[data-mount="full-tracks"]').forEach(mount => {
      mount.textContent = '';
      mount.appendChild(ftTpl.content.cloneNode(true));
      $$('.track-btn', mount).forEach(btn => {
        btn.addEventListener('click', () => playFullTrack(btn.dataset.fullTrack));
      });
      const seek = $('.track-seek', mount);
      seek.addEventListener('input', () => {
        audio.seekFraction(Number(seek.value) / 100);
      });
    });

    const recTpl = $('#tpl-record');
    $$('[data-mount="record"]').forEach(mount => {
      mount.textContent = '';
      mount.appendChild(recTpl.content.cloneNode(true));
      $('.record-start-btn', mount).addEventListener('click', startRecording);
      $('.record-cancel-btn', mount).addEventListener('click', cancelRecordingRequest);
      $('.record-stop-btn', mount).addEventListener('click', stopRecording);
      $('.record-play-btn', mount).addEventListener('click', playRecording);
      $('.record-rerecord-btn', mount).addEventListener('click', startRecording);
      $('.record-delete-btn', mount).addEventListener('click', deleteRecording);
    });

    // Check recording availability: ALWAYS check window.isSecureContext first!
    if (!window.isSecureContext) {
      state.rec.availability = 'insecure';
    } else if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      state.rec.availability = 'unsupported';
    } else {
      state.rec.availability = 'available';
    }
    syncRecordingUI();
  }

  function updateTransportProgressUI() {
    const fill = $('#transport-progress-fill');
    if (!fill) return;
    const dur = Number(audio.el.duration);
    const cur = Number(audio.el.currentTime) || 0;
    const active = audio.source && ['loading', 'playing', 'paused'].includes(audio.phase);
    if (!active || !Number.isFinite(dur) || dur <= 0) {
      fill.style.width = '0%';
      return;
    }
    const pct = Math.max(0, Math.min(100, (cur / dur) * 100));
    fill.style.width = `${pct.toFixed(1)}%`;

    const status = $('#transport-status');
    if (status && audio.phase === 'playing') {
      status.textContent = audio.source.type === 'playlist'
        ? `${audio.source.label} ${formatShortTime(cur)}/${formatShortTime(dur)}（${audio.getTargetRate()}×）`
        : `播放中：${audio.source.label} ${formatShortTime(cur)}/${formatShortTime(dur)}（${audio.getTargetRate()}×）`;
    }
  }

  function syncFullTrackLabels() {
    const isChisato = state.prefs.voice === 'chisato';
    const tracks = state.manifest?.full_tracks || {};
    $$('#full-tracks-desktop .meta-note, #settings-sheet .meta-note').forEach(el => {
      el.textContent = isChisato ? '千束原檔時長' : '美式男聲 HD';
    });
    $$('[data-mount="full-tracks"] .track-btn').forEach(btn => {
      const key = btn.dataset.fullTrack;
      const track = tracks[key];
      if (!track) return;
      const durSec = isChisato ? track.dur : (track.dur_en || track.dur);
      const durEl = $('.track-dur', btn);
      if (durEl && Number.isFinite(durSec)) {
        durEl.textContent = formatShortTime(durSec);
      }
    });
  }

  function updateFullTrackProgressUI() {
    syncFullTrackLabels();
    const isFull = audio.source?.type === 'full';
    const dur = Number(audio.el.duration);
    const cur = Number(audio.el.currentTime) || 0;
    const rate = audio.getTargetRate() || 1;

    $$('[data-mount="full-tracks"]').forEach(mount => {
      $$('.track-btn', mount).forEach(btn => {
        const active = isFull && audio.source?.id === btn.dataset.fullTrack;
        btn.classList.toggle('is-active', active);
        const icon = $('.track-icon', btn);
        if (icon) {
          icon.textContent = active && audio.phase === 'playing' ? '❚❚' : '▶';
        }
      });

      const prog = $('.track-progress', mount);
      if (!isFull || !Number.isFinite(dur) || dur <= 0) {
        prog.hidden = true;
        return;
      }
      prog.hidden = false;
      const seek = $('.track-seek', mount);
      seek.value = String((cur / dur) * 100);
      $('.track-elapsed', mount).textContent = formatShortTime(cur);
      const rem = Math.max(0, (dur - cur) / rate);
      $('.track-remaining', mount).textContent = `剩餘 ${formatShortTime(rem)}`;
    });
  }

  /* ---------- MediaRecorder Self-Recording State Machine ---------- */
  function pickRecorderMimeType() {
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus',
    ];
    for (const c of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(c)) return c;
      } catch {}
    }
    return '';
  }

  function releaseMicStream() {
    if (state.rec.stream) {
      state.rec.stream.getTracks().forEach(t => {
        try { t.stop(); } catch {}
      });
      state.rec.stream = null;
    }
  }

  function startRecording() {
    if (state.rec.availability !== 'available') return;
    if (state.rec.phase === 'recording' || state.rec.phase === 'requesting') return;

    // Stop all playback & drill BEFORE requesting mic
    stopDrill(true);
    stopPlaylist(true);
    audio.stop();
    audio.captureLocked = true;
    const myRecId = ++state.rec.recRequestId;
    state.rec.phase = 'requesting';
    state.rec.message = '';
    syncRecordingUI();
    syncPlaybackUI();

    navigator.mediaDevices.getUserMedia({ audio: true })
      .then(stream => {
        if (myRecId !== state.rec.recRequestId) {
          stream.getTracks().forEach(t => { try { t.stop(); } catch {} });
          return;
        }
        state.rec.stream = stream;
        state.rec.chunks = [];
        const mime = pickRecorderMimeType();
        state.rec.mimeType = mime;

        let mr;
        try {
          mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        } catch {
          releaseMicStream();
          state.rec.recorder = null;
          audio.captureLocked = false;
          state.rec.phase = state.rec.blobUrl ? 'recorded' : 'idle';
          state.rec.message = '這個瀏覽器暫時無法建立錄音檔，可以用手機內建的錄音程式。';
          syncRecordingUI();
          syncPlaybackUI();
          return;
        }
        state.rec.recorder = mr;

        mr.ondataavailable = e => {
          if (e.data && e.data.size > 0) state.rec.chunks.push(e.data);
        };

        mr.onstop = () => {
          const duration = Math.max(0, (Date.now() - state.rec.startedAt) / 1000);
          releaseMicStream();
          clearInterval(state.rec.timerId);
          audio.captureLocked = false;

          if (state.rec.chunks.length === 0) {
            state.rec.message = '這次沒有錄到聲音，可以再試一次。';
            state.rec.phase = state.rec.blobUrl ? 'recorded' : 'idle';
          } else {
            const blob = new Blob(state.rec.chunks, {
              type: state.rec.mimeType || mr.mimeType || 'audio/webm',
            });
            if (blob.size < 200) {
              state.rec.message = '這次沒有錄到聲音，可以再試一次。';
              state.rec.phase = state.rec.blobUrl ? 'recorded' : 'idle';
            } else {
              // Revoke old URL ONLY after new recording succeeds
              if (state.rec.blobUrl) {
                try { URL.revokeObjectURL(state.rec.blobUrl); } catch {}
              }
              state.rec.blobUrl = URL.createObjectURL(blob);
              state.rec.durationSec = duration;
              state.rec.phase = 'recorded';
              state.rec.message = '';
              announce('錄音完成，可以點聽聽看');
            }
          }
          state.rec.recorder = null;
          state.rec.chunks = [];
          syncRecordingUI();
          syncPlaybackUI();
        };

        try {
          mr.start();
        } catch {
          releaseMicStream();
          state.rec.recorder = null;
          state.rec.chunks = [];
          audio.captureLocked = false;
          state.rec.phase = state.rec.blobUrl ? 'recorded' : 'idle';
          state.rec.message = '無法開始錄音，可以用手機內建的錄音程式。';
          syncRecordingUI();
          syncPlaybackUI();
          return;
        }
        state.rec.startedAt = Date.now();
        state.rec.phase = 'recording';
        state.rec.message = '';
        state.rec.timerId = setInterval(updateRecordTimerText, 250);
        announce('開始錄音');
        syncRecordingUI();
      })
      .catch(err => {
        if (myRecId !== state.rec.recRequestId) return;
        audio.captureLocked = false;
        state.rec.phase = state.rec.blobUrl ? 'recorded' : 'idle';
        if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
          state.rec.message = '麥克風權限已關閉。請在網站設定允許麥克風，再試一次。';
        } else if (err && (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError')) {
          state.rec.message = '找不到可用的麥克風，請檢查裝置或關閉其他錄音程式。';
        } else {
          state.rec.message = '無法啟動麥克風，可以用手機內建的錄音程式。';
        }
        syncRecordingUI();
        syncPlaybackUI();
      });
  }

  function cancelRecordingRequest() {
    state.rec.recRequestId++;
    audio.captureLocked = false;
    state.rec.message = '';
    state.rec.phase = state.rec.blobUrl ? 'recorded' : 'idle';
    syncRecordingUI();
    syncPlaybackUI();
  }

  function stopRecording() {
    if (state.rec.phase !== 'recording' || !state.rec.recorder) return;
    state.rec.phase = 'finalizing';
    clearInterval(state.rec.timerId);
    syncRecordingUI();
    try {
      state.rec.recorder.stop();
    } catch {
      releaseMicStream();
      audio.captureLocked = false;
      state.rec.phase = state.rec.blobUrl ? 'recorded' : 'idle';
      syncRecordingUI();
      syncPlaybackUI();
    }
  }

  function playRecording() {
    if (!state.rec.blobUrl || audio.captureLocked) return;
    stopDrill(true);
    // Forced 1.0x rate (never inherit 0.75x slow setting!)
    audio.play(
      { type: 'recording', id: 'self', url: state.rec.blobUrl, label: '我的錄音', forceRate: 1 },
      { toggleIfSame: true }
    );
  }

  function deleteRecording() {
    if (audio.source?.type === 'recording') audio.stop();
    if (state.rec.blobUrl) {
      try { URL.revokeObjectURL(state.rec.blobUrl); } catch {}
    }
    state.rec.blobUrl = null;
    state.rec.durationSec = 0;
    state.rec.phase = 'idle';
    state.rec.message = '';
    syncRecordingUI();
  }

  function updateRecordTimerText() {
    const sec = Math.floor((Date.now() - state.rec.startedAt) / 1000);
    $$('.record-timer').forEach(el => {
      el.textContent = `錄音中 ${formatMMSS(sec)}`;
    });
  }

  function syncRecordingUI() {
    const av = state.rec.availability;
    const ph = state.rec.phase;
    const isPlayingRec = audio.source?.type === 'recording' && audio.phase === 'playing';

    $$('[data-mount="record"]').forEach(mount => {
      $('.record-insecure', mount).hidden = av !== 'insecure';
      $('.record-unsupported', mount).hidden = av !== 'unsupported';
      $('.record-active-ui', mount).hidden = av !== 'available';
      if (av !== 'available') return;

      const startBtn = $('.record-start-btn', mount);
      const cancelBtn = $('.record-cancel-btn', mount);
      const stopBtn = $('.record-stop-btn', mount);
      const timerWrap = $('.record-timer-wrap', mount);
      const playback = $('.record-playback', mount);
      const msg = $('.record-msg', mount);

      startBtn.hidden = ph !== 'idle';
      cancelBtn.hidden = ph !== 'requesting';
      stopBtn.hidden = ph !== 'recording';
      timerWrap.hidden = ph !== 'recording' && ph !== 'finalizing';
      if (ph === 'finalizing') {
        $('.record-timer', mount).textContent = '正在整理錄音…';
      }

      playback.hidden = ph !== 'recorded';
      if (ph === 'recorded') {
        $('.record-play-btn', mount).textContent = isPlayingRec ? '❚❚ 暫停' : '聽聽看（1.0×）';
        $('.record-meta', mount).textContent = `${formatShortTime(state.rec.durationSec)}`;
      }

      const displayMsg = ph === 'requesting' ? (state.rec.message || '請允許使用麥克風…') : (state.rec.message || '');
      msg.textContent = displayMsg;
      msg.hidden = !displayMsg;
    });
  }

  /* =========================================================
     Control Synchronization & Navigation
     ========================================================= */
  function syncControlButtons() {
    $$('[data-voice]').forEach(btn => {
      btn.setAttribute('aria-pressed', btn.dataset.voice === state.prefs.voice ? 'true' : 'false');
    });
    $$('[data-speed]').forEach(btn => {
      btn.setAttribute('aria-pressed', Number(btn.dataset.speed) === state.prefs.speed ? 'true' : 'false');
    });
    $('#btn-repeat').setAttribute('aria-pressed', state.prefs.repeat ? 'true' : 'false');

    $('#btn-pref-phonetic').setAttribute('aria-pressed', state.prefs.showPhoneticDefault ? 'true' : 'false');
    $('#btn-pref-zh').setAttribute('aria-pressed', state.prefs.showZhDefault ? 'true' : 'false');
    $('#pref-phonetic-mobile').setAttribute('aria-pressed', state.prefs.showPhoneticDefault ? 'true' : 'false');
    $('#pref-zh-mobile').setAttribute('aria-pressed', state.prefs.showZhDefault ? 'true' : 'false');

    const mSpeed = $('#btn-mobile-speed');
    if (mSpeed) {
      const spd = state.prefs.speed || 1;
      mSpeed.textContent = `${spd === 1 ? '1.0' : spd}×`;
      mSpeed.setAttribute('aria-label', `播放速度 ${spd} 倍，點擊切換`);
    }

    $$('input[name="stage-mode"]').forEach(input => {
      input.checked = input.value === state.prefs.mode;
    });
    syncFullTrackLabels();
  }

  function syncPlaybackUI() {
    const locked = audio.captureLocked;
    const playBtn = $('#btn-play-slide');
    const playIcon = $('#play-slide-icon');
    const playLabel = $('#play-slide-label');
    const status = $('#transport-status');
    const slide = getCurrentSlide();

    playBtn.disabled = locked;
    const isSlideActive = slide && audio.source?.type === 'slide' && audio.source?.id === String(slide.slide);
    if (state.activeTab === 'words') {
      playIcon.textContent = '▶';
      playLabel.textContent = '回講稿並播放';
    } else if (isSlideActive && audio.phase === 'playing') {
      playIcon.textContent = '❚❚';
      playLabel.textContent = '暫停語音';
    } else {
      playIcon.textContent = '▶';
      playLabel.textContent = '播放整段語音';
    }

    if (state.playlist.active && state.playlist.waitingPause && !state.playlist.paused && state.playlist.currentSid) {
      const queue = getCanonicalSelectedQueue();
      const idx = Math.max(0, queue.indexOf(state.playlist.currentSid));
      status.textContent = formatPlaylistLabel(state.playlist.currentSid, idx, queue.length);
    } else if (audio.source && (audio.phase === 'playing' || audio.phase === 'loading')) {
      if (audio.source.type === 'playlist') {
        status.textContent = audio.source.label;
      } else if (audio.source.type === 'lexicon' || audio.source.type === 'word') {
        status.textContent = `🔊 ${audio.source.label}`;
      } else {
        status.textContent = `播放中：${audio.source.label}（${audio.getTargetRate()}×）`;
      }
    } else if (audio.source && audio.phase === 'paused') {
      status.textContent = `已暫停：${audio.source.label}`;
    } else if (locked) {
      status.textContent = '錄音中（示範音已鎖定）';
    } else {
      status.textContent = '';
    }

    // Clear active token highlight when audio stops / finishes / switches away from word/lexicon
    if (
      state.activeSpeakingEl &&
      (audio.phase === 'idle' ||
        audio.phase === 'error' ||
        (audio.source?.type !== 'lexicon' && audio.source?.type !== 'word'))
    ) {
      setSpeakingToken(null);
    }

    // Update sentence card active states without full re-render
    $$('.sentence').forEach(card => {
      const sid = card.dataset.sid;
      const active =
        (audio.source?.type === 'sentence' || audio.source?.type === 'playlist') &&
        audio.source?.id === sid;
      card.classList.toggle('is-active', active);
      const pBtn = $('.sentence-play', card);
      if (pBtn) pBtn.textContent = active && audio.phase === 'playing' ? '❚❚' : '▶';
      const meta = $('.sentence-meta-row', card);
      const metaActions = meta ? $('.sentence-meta-actions', meta) : null;
      const existingBadge = meta ? $('.sentence-playing-badge', meta) : null;
      if (active && audio.phase === 'playing') {
        if (!existingBadge && meta) {
          const b = document.createElement('span');
          b.className = 'sentence-playing-badge';
          b.textContent = '播放中';
          if (metaActions) meta.insertBefore(b, metaActions);
          else meta.appendChild(b);
        }
      } else if (existingBadge) {
        existingBadge.remove();
      }
    });

    syncSelectionUI();
    updateFullTrackProgressUI();
    updateTransportProgressUI();
    syncRecordingUI();
    if (state.activeTab === 'words') renderWordsList();
  }

  function closeMobileSheets() {
    $('#settings-sheet').hidden = true;
    $('#slide-jump-sheet').hidden = true;
    $('#btn-settings').setAttribute('aria-expanded', 'false');
    $('#btn-mobile-page').setAttribute('aria-expanded', 'false');
  }

  function goToSlide(idx, { preserveJump = false, fromPlaylist = false } = {}) {
    const clamped = Math.max(0, Math.min(state.slides.length - 1, idx));
    const oldIdx = state.currentSlideIdx;
    state.currentSlideIdx = clamped;
    state.peekedSentenceId = null;
    if (!preserveJump) state.jumpHighlight = null;

    if (!fromPlaylist) {
      stopPlaylist(true);
      if (audio.source?.type === 'slide' || audio.source?.type === 'sentence') {
        audio.stop();
      }
    }
    audio.lastBlockedSource = null;
    hideNotice('autoplay');
    closeWordHelp(false);
    closeMobileSheets();

    const newSlide = getCurrentSlide();
    if (clamped > oldIdx && newSlide) {
      evaluateBlindSlideAdvance(newSlide.slide);
    }

    renderCurrentSlide();
    syncPlaybackUI();
    if (!fromPlaylist) $('#reader').scrollTop = 0;
  }

  function setStageMode(mode) {
    if (!['full', 'cue', 'blind'].includes(mode)) return;
    state.prefs.mode = mode;
    savePrefs();
    state.peekedSentenceId = null;
    closeWordHelp(false);
    if (mode !== 'blind') {
      resetBlindTimer();
      state.blindHintShown = false;
    } else {
      state.blindHintShown = false;
      resetBlindTimer();
    }
    syncControlButtons();
    const cueAcc = $('#cue-accordion');
    if (cueAcc) {
      cueAcc.open = mode === 'cue';
    }
    renderCurrentSlide();
  }

  /* =========================================================
     Interactive Follow-Along (跟著讀 / Shadowing) Engine
     ========================================================= */
  function clearShadowTimers() {
    if (state.shadow.timerId) {
      clearTimeout(state.shadow.timerId);
      state.shadow.timerId = null;
    }
    if (state.shadow.rafId) {
      cancelAnimationFrame(state.shadow.rafId);
      state.shadow.rafId = null;
    }
  }

  function buildShadowQueue() {
    if (state.shadow.scope === 'all') {
      return state.manifest ? state.manifest.sentences.map(s => s.id) : [];
    }
    if (state.shadow.scope === 'selected') {
      const sel = getCanonicalSelectedQueue();
      if (sel.length > 0) return sel;
    }
    const sl = getCurrentSlide();
    return sl ? [...sl.sentence_ids] : [];
  }

  function stopShadow(silent = false) {
    clearShadowTimers();
    const wasShadow = audio.source?.type === 'shadow';
    state.shadow.active = false;
    state.shadow.paused = false;
    state.shadow.phase = 'idle';
    state.shadow.pass = 1;
    state.shadow.message = '準備好了就點下方「開始跟著讀」';
    if (!silent && wasShadow) {
      audio.stop();
    }
    renderShadowUI();
  }

  function renderShadowUI() {
    const panel = $('#panel-shadow');
    if (!panel) return;
    const sh = state.shadow;
    const queue = sh.queue.length ? sh.queue : buildShadowQueue();
    if (!sh.active) {
      sh.queue = queue;
      if (sh.index >= sh.queue.length) sh.index = 0;
    }
    const sid = sh.queue[sh.index];
    const s = sid ? state.sentencesById.get(sid) : null;
    const sl = s ? state.slides.find(x => x.slide === s.slide) : getCurrentSlide();

    $$('[data-shadow-scope]').forEach(btn => {
      btn.setAttribute('aria-pressed', btn.dataset.shadowScope === sh.scope ? 'true' : 'false');
      if (btn.dataset.shadowScope === 'selected') {
        const cnt = getCanonicalSelectedQueue().length;
        btn.textContent = cnt > 0 ? `已選 ${cnt} 句` : '已選段落';
      }
    });
    $$('[data-shadow-gap]').forEach(btn => {
      btn.setAttribute('aria-pressed', Math.abs(Number(btn.dataset.shadowGap) - sh.gapMult) < 0.01 ? 'true' : 'false');
    });
    $$('[data-shadow-repeat]').forEach(btn => {
      btn.setAttribute('aria-pressed', Number(btn.dataset.shadowRepeat) === sh.repeatCount ? 'true' : 'false');
    });
    const zhBtn = $('#btn-shadow-zh');
    if (zhBtn) zhBtn.setAttribute('aria-pressed', sh.showZh ? 'true' : 'false');
    const slBtn = $('#btn-shadow-slide');
    if (slBtn) slBtn.setAttribute('aria-pressed', sh.showSlide ? 'true' : 'false');

    const slBox = $('#shadow-slide-box');
    const slImg = $('#shadow-slide-img');
    if (slBox && slImg) {
      slBox.hidden = !sh.showSlide || !sl;
      if (sh.showSlide && sl) {
        if (slImg.getAttribute('src') !== sl.image) slImg.src = sl.image;
        slImg.alt = `P${sl.slide} ${sl.title_zh}`;
      }
    }

    const prog = $('#shadow-progress');
    if (prog && s) {
      const localIdx = (state.sentencesBySlide.get(s.slide) || []).findIndex(x => x.id === s.id) + 1;
      prog.textContent = sh.scope === 'slide'
        ? `P${s.slide} · 第 ${sh.index + 1} / ${sh.queue.length} 句`
        : `第 ${sh.index + 1} / ${sh.queue.length} 句（P${s.slide} 第 ${localIdx} 句）`;
    }

    const passBadge = $('#shadow-pass-badge');
    if (passBadge) {
      passBadge.hidden = sh.repeatCount < 2;
      passBadge.textContent = `第 ${sh.pass}/${sh.repeatCount} 遍`;
    }

    const phaseBar = $('#shadow-phase-bar');
    const phaseText = $('#shadow-phase-text');
    const phaseTimer = $('#shadow-phase-timer');
    const fill = $('#shadow-countdown-fill');
    if (phaseBar && phaseText && phaseTimer && fill) {
      phaseBar.classList.remove('is-idle', 'is-listening', 'is-speaking', 'is-done');
      if (sh.phase === 'listening') {
        phaseBar.classList.add('is-listening');
        phaseText.textContent = sh.paused ? '已暫停（示範音）' : '🔊 聽示範 — 注意逗號與句尾語調';
        phaseTimer.textContent = '';
        fill.style.width = '100%';
      } else if (sh.phase === 'speaking') {
        phaseBar.classList.add('is-speaking');
        phaseText.textContent = sh.paused ? '已暫停（跟讀中）' : '🗣️ 換你跟著念！';
        if (!sh.paused && sh.speakDurationMs > 0) {
          const left = Math.max(0, (sh.speakStartAt + sh.speakDurationMs - performance.now()) / 1000);
          phaseTimer.textContent = `剩餘 ${left.toFixed(1)}s`;
        }
      } else if (sh.phase === 'done') {
        phaseBar.classList.add('is-done');
        phaseText.textContent = '🎉 太棒了！這輪跟讀完成';
        phaseTimer.textContent = '';
        fill.style.width = '100%';
      } else {
        phaseBar.classList.add('is-idle');
        phaseText.textContent = sh.message || '準備好了就點下方「開始跟著讀」';
        phaseTimer.textContent = '';
        fill.style.width = '0%';
      }
    }

    const sentEl = $('#shadow-sentence-text');
    if (sentEl) {
      sentEl.textContent = '';
      if (s) {
        const chunks = Array.isArray(s.chunks) && s.chunks.length > 0 ? s.chunks : [s.text];
        chunks.forEach((chunk, ci) => {
          if (ci > 0) {
            sentEl.appendChild(document.createTextNode('\u00A0'));
            const slash = document.createElement('span');
            slash.className = 'breath';
            slash.setAttribute('aria-hidden', 'true');
            slash.textContent = '/';
            sentEl.appendChild(slash);
            sentEl.appendChild(document.createTextNode(' '));
          }
          appendTextWithBossWords(sentEl, chunk);
        });
      }
    }
    const zhEl = $('#shadow-sentence-zh');
    if (zhEl) {
      zhEl.hidden = !sh.showZh || !s;
      zhEl.textContent = s ? s.zh : '';
    }

    const mainBtn = $('#btn-shadow-toggle');
    if (mainBtn) {
      if (sh.active && !sh.paused) {
        mainBtn.textContent = '❚❚ 暫停';
      } else if (sh.active && sh.paused) {
        mainBtn.textContent = '▶ 繼續跟著讀';
      } else {
        mainBtn.textContent = '▶ 開始跟著讀';
      }
    }
  }

  function playShadowCurrent() {
    clearShadowTimers();
    const sh = state.shadow;
    if (!sh.queue.length) sh.queue = buildShadowQueue();
    if (!sh.queue.length) return;
    sh.index = Math.max(0, Math.min(sh.queue.length - 1, sh.index));
    const sid = sh.queue[sh.index];
    const s = state.sentencesById.get(sid);
    if (!s) return;

    const slideIdx = state.slides.findIndex(x => x.slide === s.slide);
    if (slideIdx >= 0) state.currentSlideIdx = slideIdx;

    stopDrill(true);
    stopPlaylist(true);
    sh.active = true;
    sh.paused = false;
    sh.phase = 'listening';

    const isChisato = state.prefs.voice === 'chisato';
    const resolved = isChisato
      ? { url: s.audio_chisato, forceRate: undefined, dur: s.dur_chisato }
      : resolveEnAudio(s, state.prefs.speed);
    const localIdx = (state.sentencesBySlide.get(s.slide) || []).findIndex(x => x.id === s.id) + 1;
    const label = `跟著讀 P${s.slide} 第 ${localIdx} 句`;
    audio.play({
      type: 'shadow',
      id: s.id,
      url: resolved.url,
      label,
      forceRate: resolved.forceRate,
    });
    renderShadowUI();
  }

  function onShadowAudioEnded() {
    const sh = state.shadow;
    if (!sh.active || sh.paused) return;
    const sid = sh.queue[sh.index];
    const s = sid ? state.sentencesById.get(sid) : null;
    if (!s) return;

    const isChisato = state.prefs.voice === 'chisato';
    const activeDur = isChisato
      ? (s.dur_chisato || 3.5) / (state.prefs.speed || 1)
      : (resolveEnAudio(s, state.prefs.speed).dur || 3.5);
    const speakMs = Math.max(2500, Math.round(activeDur * 1000 * sh.gapMult));
    sh.phase = 'speaking';
    sh.speakStartAt = performance.now();
    sh.speakDurationMs = speakMs;

    const fill = $('#shadow-countdown-fill');
    const phaseTimer = $('#shadow-phase-timer');
    const tick = () => {
      if (!sh.active || sh.paused || sh.phase !== 'speaking') return;
      const elapsed = performance.now() - sh.speakStartAt;
      const frac = Math.min(1, Math.max(0, elapsed / speakMs));
      if (fill) fill.style.width = `${(1 - frac) * 100}%`;
      if (phaseTimer) {
        const left = Math.max(0, (speakMs - elapsed) / 1000);
        phaseTimer.textContent = `剩餘 ${left.toFixed(1)}s`;
      }
      if (elapsed < speakMs) {
        sh.rafId = requestAnimationFrame(tick);
      }
    };
    tick();
    renderShadowUI();

    sh.timerId = setTimeout(() => {
      if (!sh.active || sh.paused) return;
      if (sh.pass < sh.repeatCount) {
        sh.pass += 1;
        playShadowCurrent();
      } else if (sh.index + 1 < sh.queue.length) {
        sh.index += 1;
        sh.pass = 1;
        playShadowCurrent();
      } else if (state.prefs.repeat) {
        sh.index = 0;
        sh.pass = 1;
        playShadowCurrent();
      } else {
        sh.active = false;
        sh.paused = false;
        sh.phase = 'done';
        audio.phase = 'idle';
        audio.source = null;
        renderShadowUI();
        syncPlaybackUI();
      }
    }, speakMs);
  }

  function toggleShadow() {
    const sh = state.shadow;
    if (!sh.active) {
      sh.queue = buildShadowQueue();
      if (sh.index >= sh.queue.length) sh.index = 0;
      sh.pass = 1;
      playShadowCurrent();
      return;
    }
    if (sh.paused) {
      sh.paused = false;
      if (sh.phase === 'listening' && audio.source?.type === 'shadow') {
        audio.resume();
      } else {
        playShadowCurrent();
      }
      renderShadowUI();
    } else {
      sh.paused = true;
      clearShadowTimers();
      if (audio.source?.type === 'shadow') audio.pause();
      renderShadowUI();
    }
  }

  function stepShadow(delta) {
    const sh = state.shadow;
    clearShadowTimers();
    if (!sh.queue.length) sh.queue = buildShadowQueue();
    if (!sh.queue.length) return;
    if (delta === 0) {
      sh.pass = 1;
    } else {
      sh.index = (sh.index + delta + sh.queue.length) % sh.queue.length;
      sh.pass = 1;
    }
    playShadowCurrent();
  }

  function switchTab(tab) {
    state.activeTab = tab;
    const isScript = tab === 'script';
    const isShadow = tab === 'shadow';
    const isWords = tab === 'words';
    $('#tab-script').setAttribute('aria-selected', isScript ? 'true' : 'false');
    const tabSh = $('#tab-shadow');
    if (tabSh) tabSh.setAttribute('aria-selected', isShadow ? 'true' : 'false');
    $('#tab-words').setAttribute('aria-selected', isWords ? 'true' : 'false');
    $('#panel-script').hidden = !isScript;
    const panelSh = $('#panel-shadow');
    if (panelSh) panelSh.hidden = !isShadow;
    $('#panel-words').hidden = !isWords;

    if (!isWords) stopDrill(true);
    if (!isScript) stopPlaylist(true);
    if (!isShadow) stopShadow(true);

    if (isShadow) {
      if (audio.source?.type === 'slide' || audio.source?.type === 'sentence') audio.stop();
      state.shadow.queue = buildShadowQueue();
      state.shadow.index = Math.min(state.shadow.index, Math.max(0, state.shadow.queue.length - 1));
      renderShadowUI();
    } else if (isWords) {
      if (audio.source?.type === 'slide' || audio.source?.type === 'sentence' || audio.source?.type === 'shadow') {
        audio.stop();
      }
      renderWordsTab();
    }
    audio.lastBlockedSource = null;
    hideNotice('autoplay');
    closeWordHelp(false);
    closeMobileSheets();
    syncWordHelpPlacement();
    syncPlaybackUI();
    $('#reader').scrollTop = 0;
  }

  function jumpToSlideWithWord(slideNum, wordId) {
    stopDrill(true);
    stopShadow(true);
    audio.stop();
    const idx = state.slides.findIndex(sl => sl.slide === Number(slideNum));
    if (idx < 0) return;

    state.prefs.mode = 'full';
    savePrefs();
    state.jumpHighlight = { slide: Number(slideNum), wordId };
    state.activeTab = 'script';
    $('#tab-script').setAttribute('aria-selected', 'true');
    const tabSh = $('#tab-shadow');
    if (tabSh) tabSh.setAttribute('aria-selected', 'false');
    $('#tab-words').setAttribute('aria-selected', 'false');
    $('#panel-script').hidden = false;
    const panelSh = $('#panel-shadow');
    if (panelSh) panelSh.hidden = true;
    $('#panel-words').hidden = true;
    closeWordHelp(false);
    closeMobileSheets();
    syncControlButtons();
    goToSlide(idx, { preserveJump: true });

    requestAnimationFrame(() => {
      const target = $('.boss-word.is-jump-word');
      if (target) ensureElementVisibleInReader(target);
    });
  }

  /* =========================================================
     Event Wiring
     ========================================================= */
  function bindEvents() {
    // Retry manifest
    $('#btn-retry-manifest').addEventListener('click', loadManifest);

    // Inline notice
    $('#inline-notice-close').addEventListener('click', () => hideNotice());
    $('#inline-notice-action').addEventListener('click', () => {
      const fn = noticeActionHandler;
      hideNotice();
      if (fn) fn();
    });

    // Primary tabs
    $('#tab-script').addEventListener('click', () => switchTab('script'));
    const tabShadowEl = $('#tab-shadow');
    if (tabShadowEl) tabShadowEl.addEventListener('click', () => switchTab('shadow'));
    $('#tab-words').addEventListener('click', () => switchTab('words'));

    // Follow-Along (跟著讀) bindings
    $$('[data-shadow-scope]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextScope = btn.dataset.shadowScope;
        if (nextScope === 'selected' && getCanonicalSelectedQueue().length === 0) {
          showNotice('還沒勾選段落，先幫你練目前這頁！', { autoHideMs: 2500 });
        }
        state.shadow.scope = nextScope;
        stopShadow(false);
        state.shadow.queue = buildShadowQueue();
        state.shadow.index = 0;
        renderShadowUI();
      });
    });
    $$('[data-shadow-gap]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.shadow.gapMult = Number(btn.dataset.shadowGap);
        renderShadowUI();
      });
    });
    $$('[data-shadow-repeat]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.shadow.repeatCount = Number(btn.dataset.shadowRepeat);
        state.shadow.pass = 1;
        renderShadowUI();
      });
    });
    const shZh = $('#btn-shadow-zh');
    if (shZh) shZh.addEventListener('click', () => { state.shadow.showZh = !state.shadow.showZh; renderShadowUI(); });
    const shSl = $('#btn-shadow-slide');
    if (shSl) shSl.addEventListener('click', () => { state.shadow.showSlide = !state.shadow.showSlide; renderShadowUI(); });
    const shTog = $('#btn-shadow-toggle');
    if (shTog) shTog.addEventListener('click', toggleShadow);
    const shPrev = $('#btn-shadow-prev');
    if (shPrev) shPrev.addEventListener('click', () => stepShadow(-1));
    const shNext = $('#btn-shadow-next');
    if (shNext) shNext.addEventListener('click', () => stepShadow(1));
    const shRep = $('#btn-shadow-replay');
    if (shRep) shRep.addEventListener('click', () => stepShadow(0));

    const shSentText = $('#shadow-sentence-text');
    if (shSentText) {
      shSentText.addEventListener('click', e => {
        const bossBtn = e.target.closest('.boss-word');
        if (bossBtn) {
          e.stopPropagation();
          if (state.shadow.active && !state.shadow.paused) {
            state.shadow.paused = true;
            clearShadowTimers();
          }
          openWordHelp(bossBtn.dataset.word, { triggerEl: bossBtn, playAudio: true });
          renderShadowUI();
          return;
        }
        const wordBtn = e.target.closest('.word-token');
        if (wordBtn) {
          e.stopPropagation();
          if (state.shadow.active && !state.shadow.paused) {
            state.shadow.paused = true;
            clearShadowTimers();
          }
          playLexiconWord(wordBtn.dataset.lexicon, wordBtn.dataset.display, wordBtn);
          renderShadowUI();
        }
      });
    }

    // Slide nav
    $('#btn-prev-slide').addEventListener('click', () => goToSlide(state.currentSlideIdx - 1));
    $('#btn-next-slide').addEventListener('click', () => goToSlide(state.currentSlideIdx + 1));
    $('#slide-pills').addEventListener('click', e => {
      const btn = e.target.closest('.slide-pill');
      if (!btn) return;
      goToSlide(Number(btn.dataset.slideIdx));
    });
    $('#jump-grid').addEventListener('click', e => {
      const btn = e.target.closest('.jump-page-btn');
      if (!btn) return;
      goToSlide(Number(btn.dataset.slideIdx));
    });

    // Mobile LAN info drawer (optional if relocated/hidden)
    const lanBtn = $('#btn-lan-info');
    if (lanBtn) lanBtn.addEventListener('click', async () => {
      const drawer = $('#lan-popover');
      if (!drawer) return;
      const next = drawer.hidden;
      const kbdPop = $('#kbd-popover');
      const kbdBtn = $('#btn-kbd-help');
      if (kbdPop) kbdPop.hidden = true;
      if (kbdBtn) kbdBtn.setAttribute('aria-expanded', 'false');
      drawer.hidden = !next;
      lanBtn.setAttribute('aria-expanded', next ? 'true' : 'false');
      if (next) {
        const urlEl = $('#lan-url-text');
        const labelEl = $('#lan-popover .lan-label');
        const hintEl = $('#lan-popover .lan-hint');
        const host = window.location.hostname || '';
        const isPrivate =
          host === 'localhost' ||
          host === '127.0.0.1' ||
          host.startsWith('10.') ||
          host.startsWith('192.168.') ||
          /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
        const isCloud = window.location.protocol === 'https:' || (host && !isPrivate);
        if (isCloud) {
          urlEl.textContent = window.location.href.split('#')[0];
          if (labelEl) labelEl.textContent = '手機永久網址（學校 Wi-Fi / 4G / 5G 皆可用）';
          if (hintEl) hintEl.textContent = '在手機瀏覽器打開後，可點「加入主畫面」當成 App 使用，且 HTTPS 支援手機網頁錄音！';
        } else {
          try {
            const r = await fetch('/api/info', { cache: 'no-cache' });
            if (!r.ok) throw new Error('no api');
            const info = await r.json();
            urlEl.textContent = info.lan_url || info.local_url || window.location.origin;
          } catch {
            urlEl.textContent = window.location.origin || '請先用 Start-Trainer.bat 啟動';
          }
        }
      }
    });
    const copyLanBtn = $('#btn-copy-lan');
    if (copyLanBtn) copyLanBtn.addEventListener('click', async () => {
      const text = ($('#lan-url-text').textContent || '').trim();
      if (!text || text.includes('載入')) return;
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
        } else {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        copyLanBtn.textContent = '已複製';
        setTimeout(() => { copyLanBtn.textContent = '複製網址'; }, 1800);
      } catch {
        showNotice(`請手動複製網址：${text}`, { autoHideMs: 4000 });
      }
    });

    // Keyboard help drawer (optional if relocated/hidden)
    const kbdHelpBtn = $('#btn-kbd-help');
    if (kbdHelpBtn) kbdHelpBtn.addEventListener('click', () => {
      const drawer = $('#kbd-popover');
      if (!drawer) return;
      const next = drawer.hidden;
      const lanPop = $('#lan-popover');
      if (lanPop) lanPop.hidden = true;
      if (lanBtn) lanBtn.setAttribute('aria-expanded', 'false');
      drawer.hidden = !next;
      kbdHelpBtn.setAttribute('aria-expanded', next ? 'true' : 'false');
    });

    // Mobile slide collapse toggle
    const toggleSlideBtn = $('#btn-toggle-slide');
    if (toggleSlideBtn) {
      toggleSlideBtn.addEventListener('click', () => {
        state.mobileSlideCollapsed = !state.mobileSlideCollapsed;
        const sf = $('#slide-frame');
        if (sf) sf.classList.toggle('is-slide-collapsed', state.mobileSlideCollapsed);
        toggleSlideBtn.setAttribute('aria-expanded', state.mobileSlideCollapsed ? 'false' : 'true');
        toggleSlideBtn.textContent = state.mobileSlideCollapsed ? '看投影片' : '收起圖';
      });
    }

    // Mobile 1-tap speed cycle button
    const mobileSpeedBtn = $('#btn-mobile-speed');
    if (mobileSpeedBtn) {
      mobileSpeedBtn.addEventListener('click', () => {
        const order = [1, 0.85, 0.7];
        const curIdx = order.indexOf(state.prefs.speed || 1);
        const nextSpeed = order[(curIdx + 1) % order.length];
        audio.setRate(nextSpeed);
        syncControlButtons();
      });
    }

    // Slide image error fallback
    $('#slide-img').addEventListener('error', () => {
      $('#slide-img-fallback').hidden = false;
    });

    // Stage mode radios
    $$('input[name="stage-mode"]').forEach(input => {
      input.addEventListener('change', () => {
        if (input.checked) setStageMode(input.value);
      });
    });

    // Blind timer buttons
    $('#btn-timer-start').addEventListener('click', () => {
      if (state.blindFinished) resetBlindTimer();
      startBlindTimer();
    });
    $('#btn-timer-pause').addEventListener('click', () => {
      if (state.blindPaused) resumeBlindTimer();
      else pauseBlindTimer();
    });
    $('#btn-blind-hint').addEventListener('click', () => {
      state.blindHintShown = !state.blindHintShown;
      renderCurrentSlide();
    });
    $('#btn-timer-finish').addEventListener('click', finishBlindTimer);

    // Selection Playback Bar
    const selPlayBtn = $('#btn-sel-play');
    if (selPlayBtn) {
      selPlayBtn.addEventListener('click', () => {
        if (state.playlist.active && !state.playlist.paused) {
          pausePlaylist();
        } else if (state.playlist.active && state.playlist.paused) {
          resumePlaylist();
        } else {
          startPlaylist();
        }
      });
    }
    const selLoopBtn = $('#btn-sel-loop');
    if (selLoopBtn) {
      selLoopBtn.addEventListener('click', () => {
        state.playlist.loop = !state.playlist.loop;
        syncSelectionUI();
        announce(state.playlist.loop ? '已開啟循環連播' : '已關閉循環連播');
      });
    }
    const selClearBtn = $('#btn-sel-clear');
    if (selClearBtn) {
      selClearBtn.addEventListener('click', clearSelectedSegments);
    }

    // Compact Segment Jump Bar
    const jumpPills = $('#seg-jump-pills');
    if (jumpPills) {
      jumpPills.addEventListener('click', e => {
        const pill = e.target.closest('[data-jump-seg]');
        if (!pill) return;
        const sid = pill.dataset.jumpSeg;
        scrollToSentenceCard(sid);
        toggleSentence(sid, { forcePlay: true });
      });
    }
    const selectPageBtn = $('#btn-select-page');
    if (selectPageBtn) {
      selectPageBtn.addEventListener('click', toggleSelectCurrentPage);
    }

    // Sentence list delegation (STRICT non-nested button & selection guard)
    $('#sentences-list').addEventListener('click', e => {
      const selBtn = e.target.closest('[data-select-seg]');
      if (selBtn) {
        e.stopPropagation();
        toggleSelectSegment(selBtn.dataset.selectSeg);
        return;
      }

      const bossBtn = e.target.closest('.boss-word');
      if (bossBtn) {
        e.stopPropagation();
        openWordHelp(bossBtn.dataset.word, { triggerEl: bossBtn, playAudio: true });
        return;
      }

      const wordBtn = e.target.closest('.word-token');
      if (wordBtn) {
        e.stopPropagation();
        playLexiconWord(wordBtn.dataset.lexicon, wordBtn.dataset.display, wordBtn);
        return;
      }

      const playBtn = e.target.closest('.sentence-play');
      if (playBtn) {
        e.stopPropagation();
        toggleSentence(playBtn.dataset.play);
        return;
      }

      const zhBtn = e.target.closest('[data-toggle-zh]');
      if (zhBtn) {
        e.stopPropagation();
        const sid = zhBtn.dataset.toggleZh;
        if (state.openZhSentences.has(sid)) state.openZhSentences.delete(sid);
        else state.openZhSentences.add(sid);
        renderCurrentSlide();
        return;
      }

      const peekBtn = e.target.closest('[data-peek]');
      if (peekBtn) {
        e.stopPropagation();
        const sid = peekBtn.dataset.peek;
        state.peekedSentenceId = state.peekedSentenceId === sid ? null : sid;
        renderCurrentSlide();
        return;
      }

      const card = e.target.closest('.sentence');
      if (!card) return;
      if (e.target.closest('button,a,input,select,textarea,summary,label')) return;
      const sel = window.getSelection?.();
      if (sel && !sel.isCollapsed) return;
      toggleSentence(card.dataset.sid);
    });

    // Word Help Panel Controls
    $('#wh-replay').addEventListener('click', () => {
      if (state.activeWordId) playWordAudio(state.activeWordId);
    });
    $('#wh-close').addEventListener('click', () => closeWordHelp(true));
    $('#wh-toggle-phonetic').addEventListener('click', () => {
      state.whPhoneticOpen = !state.whPhoneticOpen;
      const w = state.wordsById.get(state.activeWordId);
      if (w) renderWordHelpContent(w);
    });
    $('#wh-toggle-zh').addEventListener('click', () => {
      state.whZhOpen = !state.whZhOpen;
      const w = state.wordsById.get(state.activeWordId);
      if (w) renderWordHelpContent(w);
    });
    $('#wh-combo-btn').addEventListener('click', () => {
      if (state.phraseWord) {
        playWordAudio(state.phraseWord.id);
      }
    });
    $('#wh-master-btn').addEventListener('click', e => {
      const id = e.currentTarget.dataset.wordId;
      if (id) toggleMastered(id);
    });

    // Global jump-chip handler (works in combo row, desktop detail, mobile word-help)
    document.addEventListener('click', e => {
      const chip = e.target.closest('.jump-chip[data-jump-slide]');
      if (!chip) return;
      jumpToSlideWithWord(chip.dataset.jumpSlide, chip.dataset.jumpWord || null);
    });

    // Transport Controls
    $('#btn-play-slide').addEventListener('click', () => {
      if (state.activeTab === 'words') {
        switchTab('script');
      }
      playCurrentSlide();
    });

    $$('[data-voice]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextVoice = btn.dataset.voice;
        if (nextVoice === state.prefs.voice) return;
        state.prefs.voice = nextVoice;
        savePrefs();
        syncControlButtons();
        // Swap audio cleanly if currently playing slide/sentence/playlist
        if (audio.source?.type === 'slide' || audio.source?.type === 'sentence' || audio.source?.type === 'playlist') {
          stopPlaylist(true);
          audio.stop();
        }
        renderCurrentSlide();
        syncPlaybackUI();
      });
    });

    $$('[data-speed]').forEach(btn => {
      btn.addEventListener('click', () => {
        audio.setRate(Number(btn.dataset.speed));
      });
    });

    const toggleRepeat = () => {
      if (state.drill.active) {
        stopDrill(true);
      }
      state.prefs.repeat = !state.prefs.repeat;
      savePrefs();
      syncControlButtons();
      announce(state.prefs.repeat ? '已開啟重複播放' : '已關閉重複播放');
    };
    $('#btn-repeat').addEventListener('click', toggleRepeat);

    const togglePrefPhonetic = () => {
      state.prefs.showPhoneticDefault = !state.prefs.showPhoneticDefault;
      savePrefs();
      syncControlButtons();
      state.whPhoneticOpen = state.prefs.showPhoneticDefault;
      state.detailPhoneticOpen = state.prefs.showPhoneticDefault;
      if (state.activeWordId) {
        const w = state.wordsById.get(state.activeWordId);
        if (w) renderWordHelpContent(w);
      }
      if (state.selectedDetailWordId) renderWordDetailDesktop();
      renderCurrentSlide();
      announce(state.prefs.showPhoneticDefault ? '已顯示諧音提示' : '已隱藏諧音提示');
    };
    const togglePrefZh = () => {
      state.prefs.showZhDefault = !state.prefs.showZhDefault;
      savePrefs();
      syncControlButtons();
      state.whZhOpen = state.prefs.showZhDefault;
      state.detailZhOpen = state.prefs.showZhDefault;
      state.openZhSentences.clear();
      if (state.prefs.showZhDefault) {
        for (const sid of state.sentencesById.keys()) {
          state.openZhSentences.add(sid);
        }
      }
      if (state.activeWordId) {
        const w = state.wordsById.get(state.activeWordId);
        if (w) renderWordHelpContent(w);
      }
      if (state.selectedDetailWordId) renderWordDetailDesktop();
      renderCurrentSlide();
      announce(state.prefs.showZhDefault ? '已展開中文翻譯' : '已收起中文翻譯');
    };
    $('#btn-pref-phonetic').addEventListener('click', togglePrefPhonetic);
    $('#pref-phonetic-mobile').addEventListener('click', togglePrefPhonetic);
    $('#btn-pref-zh').addEventListener('click', togglePrefZh);
    $('#pref-zh-mobile').addEventListener('click', togglePrefZh);

    // Mobile Sheets
    $('#btn-settings').addEventListener('click', () => {
      const sheet = $('#settings-sheet');
      const willOpen = sheet.hidden;
      closeMobileSheets();
      if (willOpen) {
        closeWordHelp(false);
        sheet.hidden = false;
        $('#btn-settings').setAttribute('aria-expanded', 'true');
      }
    });
    $('#btn-close-settings').addEventListener('click', closeMobileSheets);

    $('#btn-mobile-page').addEventListener('click', () => {
      const sheet = $('#slide-jump-sheet');
      const willOpen = sheet.hidden;
      closeMobileSheets();
      if (willOpen) {
        closeWordHelp(false);
        sheet.hidden = false;
        $('#btn-mobile-page').setAttribute('aria-expanded', 'true');
      }
    });
    $('#btn-close-jump').addEventListener('click', closeMobileSheets);

    // Tab 2: Filters & Words List
    $$('.filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        stopDrill(true);
        state.wordFilter = btn.dataset.filter;
        renderMasteryProgress();
        renderWordsList();
      });
    });

    $('#words-empty-action').addEventListener('click', () => {
      state.wordFilter = 'all';
      renderMasteryProgress();
      renderWordsList();
    });

    $('#words-list').addEventListener('click', e => {
      const mBtn = e.target.closest('[data-master-toggle]');
      if (mBtn) {
        e.stopPropagation();
        toggleMastered(mBtn.dataset.masterToggle);
        return;
      }
      const rowBtn = e.target.closest('[data-word-select]');
      if (rowBtn) {
        stopDrill(true);
        openWordHelp(rowBtn.dataset.wordSelect, { triggerEl: rowBtn, playAudio: true });
      }
    });

    // Auto-Loop Drill Controls
    $('#btn-drill-start').addEventListener('click', startDrill);
    $('#btn-drill-pause').addEventListener('click', () => {
      if (state.drill.paused) resumeDrill();
      else pauseDrill();
    });
    $('#btn-drill-stop').addEventListener('click', () => stopDrill(false));

    $$('[data-drill-pause]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.prefs.drillPause = Number(btn.dataset.drillPause);
        savePrefs();
        syncDrillUI();
      });
    });

    $('#btn-drill-twice').addEventListener('click', () => {
      state.prefs.drillTwice = !state.prefs.drillTwice;
      savePrefs();
      syncDrillUI();
    });

    // Responsive relocation on breakpoint change
    desktopMQ.addEventListener('change', () => {
      syncWordHelpPlacement();
      renderCurrentSlide();
      if (state.activeTab === 'words') renderWordDetailDesktop();
    });

    window.addEventListener('resize', () => {
      if (!desktopMQ.matches && state.activeWordId) {
        syncWordHelpPlacement();
      }
    });

    // Pause drill cleanly when tab goes to background
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && state.drill.active && !state.drill.paused) {
        pauseDrill();
      }
    });

    // Keyboard shortcuts (respect native focus & recording lock)
    document.addEventListener('keydown', e => {
      if (e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (audio.captureLocked) return;

      const active = document.activeElement;
      const inEditable = active && active.matches('input,textarea,select,[contenteditable="true"]');
      if (inEditable) return;

      if (e.key === 'Escape') {
        if (!$('#settings-sheet').hidden || !$('#slide-jump-sheet').hidden) {
          closeMobileSheets();
          return;
        }
        const kbdPop = $('#kbd-popover');
        if (kbdPop && !kbdPop.hidden) {
          kbdPop.hidden = true;
          const kbdBtn = $('#btn-kbd-help');
          if (kbdBtn) kbdBtn.setAttribute('aria-expanded', 'false');
          return;
        }
        if (state.activeWordId) {
          closeWordHelp(true);
          return;
        }
        if (state.drill.active) {
          stopDrill(false);
          return;
        }
        if (state.playlist.active) {
          stopPlaylist(false);
          return;
        }
        if (state.shadow.active) {
          stopShadow(false);
          return;
        }
        if (audio.phase === 'playing' || audio.phase === 'loading') {
          audio.stop();
          return;
        }
        if (state.blindRunning && !state.blindPaused) {
          pauseBlindTimer();
        }
        return;
      }

      const inControl = active && active.matches('button,a,summary,[role="tab"],[role="radio"]');
      const inTabOrRadio = active && active.closest('[role="tablist"],[role="radiogroup"],.mode-switch');

      if (e.key === ' ' && !inControl) {
        e.preventDefault();
        if (state.drill.active) {
          if (state.drill.paused) resumeDrill();
          else pauseDrill();
          return;
        }
        if (state.playlist.active) {
          if (state.playlist.paused) resumePlaylist();
          else pausePlaylist();
          return;
        }
        if (audio.source && (audio.phase === 'playing' || audio.phase === 'loading')) {
          audio.pause();
          return;
        }
        if (audio.source && audio.phase === 'paused') {
          audio.resume();
          return;
        }
        if (state.activeTab === 'script' && state.prefs.mode === 'blind') {
          if (!state.blindRunning) {
            if (state.blindFinished) resetBlindTimer();
            startBlindTimer();
          } else if (state.blindPaused) resumeBlindTimer();
          else pauseBlindTimer();
          return;
        }
        if (state.activeTab === 'script') {
          playCurrentSlide();
        }
        return;
      }

      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !inTabOrRadio && state.activeTab === 'script') {
        e.preventDefault();
        goToSlide(state.currentSlideIdx + (e.key === 'ArrowRight' ? 1 : -1));
        return;
      }

      if ((e.key === 'r' || e.key === 'R') && !inControl) {
        e.preventDefault();
        toggleRepeat();
      }
    });
  }

  /* =========================================================
     Bootstrap
     ========================================================= */
  async function loadManifest() {
    $('#fatal-error').hidden = true;
    try {
      const res = await fetch('data/manifest.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      state.manifest = data;
      state.slides = Array.isArray(data.slides) ? data.slides : [];
      state.sentencesById = new Map();
      state.sentencesBySlide = new Map();

      for (const s of data.sentences || []) {
        state.sentencesById.set(s.id, s);
        if (!state.sentencesBySlide.has(s.slide)) state.sentencesBySlide.set(s.slide, []);
        state.sentencesBySlide.get(s.slide).push(s);
      }

      state.wordsAll = Array.isArray(data.words) ? data.words : [];
      state.wordsDrill = state.wordsAll.filter(w => !w.is_phrase);
      state.phraseWord = state.wordsAll.find(w => w.is_phrase) || null;
      state.wordsById = new Map(state.wordsAll.map(w => [w.id, w]));
      state.lexicon = data.lexicon && typeof data.lexicon === 'object' ? data.lexicon : {};

      state.prefs = loadPrefs();
      state.mastered = loadMastered();
      state.selectedSids = loadSelectedSids();
      state.whPhoneticOpen = state.prefs.showPhoneticDefault;
      state.detailPhoneticOpen = state.prefs.showPhoneticDefault;
      state.whZhOpen = state.prefs.showZhDefault;
      state.detailZhOpen = state.prefs.showZhDefault;
      if (state.prefs.showZhDefault) {
        for (const sid of state.sentencesById.keys()) {
          state.openZhSentences.add(sid);
        }
      }

      buildWordMatchers();
      renderPaceTicks();
      syncControlButtons();
      renderMasteryProgress();
      renderCurrentSlide();
      syncPlaybackUI();

      // Default desktop word detail selection
      if (state.wordsDrill.length > 0 && !state.selectedDetailWordId) {
        state.selectedDetailWordId = state.wordsDrill[0].id;
      }
    } catch (err) {
      $('#fatal-error-text').textContent = window.location.protocol === 'file:'
        ? '偵測到直接開啟 HTML 檔：請雙擊資料夾內的 Start-Trainer.bat 啟動本機網站（瀏覽器會擋住直接讀取本機音檔與講稿）。'
        : '讀不到講稿，請確認電腦上的練習網站已開啟。';
      $('#fatal-error').hidden = false;
      console.error('Failed to load manifest.json:', err);
    }
  }

  initSharedMounts();
  bindEvents();
  loadManifest();
})();
