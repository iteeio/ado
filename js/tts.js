window.TTSEngine = (function () {
  const synth = window.speechSynthesis;
  let voices = [];
  let paragraphs = [];
  let currentIndex = 0;
  let isPlaying = false;
  let isPaused = false;
  let sleepTimerId = null;
  let sleepEndTime = null;
  let sleepCountdownId = null;

  let callbacks = {
    onStateChange: () => {},
    onParagraphChange: () => {},
    onChapterEnd: () => {},
    onSleepTick: () => {}
  };

  function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function applyDictionary(text) {
    const dict = window.AppStorage.getDictionary();
    let result = text;
    for (const item of dict) {
      if (!item.from) continue;
      const pattern = new RegExp(`(?<!\\p{L})${escapeRegExp(item.from)}(?!\\p{L})`, 'giu');
      result = result.replace(pattern, item.to || '');
    }
    return result;
  }

  function loadVoices(onReady) {
    if (!synth) return;
    const populate = () => {
      voices = synth.getVoices() || [];
      if (onReady) onReady(voices);
    };
    populate();
    if (synth.onvoiceschanged !== undefined) {
      synth.onvoiceschanged = populate;
    }
  }

  function getSelectedVoice() {
    const settings = window.AppStorage.getSettings();
    if (settings.voiceURI) {
      const found = voices.find((v) => v.voiceURI === settings.voiceURI);
      if (found) return found;
    }
    return voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('vi')) || voices[0] || null;
  }

  function updateMediaSession(metaTitle, metaArtist) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: metaTitle || 'AudioTruyen',
        artist: metaArtist || 'TTS Reader'
      });
      navigator.mediaSession.setActionHandler('play', () => resume());
      navigator.mediaSession.setActionHandler('pause', () => pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => prev());
      navigator.mediaSession.setActionHandler('nexttrack', () => next());
    } catch {}
  }

  function speakCurrent() {
    if (!synth) return;
    if (currentIndex < 0 || currentIndex >= paragraphs.length) {
      stop(false);
      callbacks.onChapterEnd();
      return;
    }

    synth.cancel();
    const rawText = paragraphs[currentIndex];
    const spokenText = applyDictionary(rawText);
    const settings = window.AppStorage.getSettings();

    const utter = new SpeechSynthesisUtterance(spokenText);
    const voice = getSelectedVoice();
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    } else {
      utter.lang = 'vi-VN';
    }
    utter.rate = Number(settings.rate) || 1.0;

    utter.onstart = () => {
      isPlaying = true;
      isPaused = false;
      callbacks.onParagraphChange(currentIndex);
      callbacks.onStateChange({ isPlaying, isPaused, currentIndex, total: paragraphs.length });
    };

    utter.onend = () => {
      if (!isPlaying || isPaused) return;
      currentIndex += 1;
      if (currentIndex < paragraphs.length) {
        speakCurrent();
      } else {
        isPlaying = false;
        window.AmbientPlayer.stop();
        callbacks.onStateChange({ isPlaying: false, isPaused: false, currentIndex, total: paragraphs.length });
        callbacks.onChapterEnd();
      }
    };

    utter.onerror = (e) => {
      if (e.error === 'interrupted' || e.error === 'canceled') return;
      isPlaying = false;
      window.AmbientPlayer.stop();
      callbacks.onStateChange({ isPlaying: false, isPaused: false, currentIndex, total: paragraphs.length });
    };

    window.AmbientPlayer.play();
    synth.speak(utter);
  }

  function start(newParagraphs, startIndex = 0, meta = {}) {
    if (!synth) {
      alert('Trình duyệt của bạn không hỗ trợ Web Speech API.');
      return;
    }
    paragraphs = newParagraphs;
    currentIndex = Math.max(0, Math.min(startIndex, paragraphs.length - 1));
    isPlaying = true;
    isPaused = false;
    updateMediaSession(meta.chapterTitle, meta.storyTitle);
    speakCurrent();
  }

  function pause() {
    if (!synth || !isPlaying) return;
    synth.cancel();
    isPaused = true;
    window.AmbientPlayer.stop();
    callbacks.onStateChange({ isPlaying, isPaused, currentIndex, total: paragraphs.length });
  }

  function resume() {
    if (!paragraphs.length) return;
    isPlaying = true;
    isPaused = false;
    speakCurrent();
  }

  function toggle() {
    if (isPlaying && !isPaused) pause();
    else resume();
  }

  function prev() {
    if (!paragraphs.length) return;
    currentIndex = Math.max(0, currentIndex - 1);
    isPlaying = true;
    isPaused = false;
    speakCurrent();
  }

  function next() {
    if (!paragraphs.length) return;
    if (currentIndex + 1 < paragraphs.length) {
      currentIndex += 1;
      isPlaying = true;
      isPaused = false;
      speakCurrent();
    } else {
      stop(false);
      callbacks.onChapterEnd();
    }
  }

  function stop(clearTimer = true) {
    if (synth) synth.cancel();
    isPlaying = false;
    isPaused = false;
    window.AmbientPlayer.stop();
    if (clearTimer) setSleepTimer(0);
    callbacks.onStateChange({ isPlaying: false, isPaused: false, currentIndex, total: paragraphs.length });
  }

  function setSleepTimer(minutes) {
    if (sleepTimerId) clearTimeout(sleepTimerId);
    if (sleepCountdownId) clearInterval(sleepCountdownId);
    sleepTimerId = null;
    sleepCountdownId = null;
    sleepEndTime = null;

    const mins = Number(minutes);
    if (!mins || mins <= 0) {
      callbacks.onSleepTick(0);
      return;
    }

    sleepEndTime = Date.now() + mins * 60 * 1000;
    callbacks.onSleepTick(mins);

    sleepTimerId = setTimeout(() => {
      stop(true);
    }, mins * 60 * 1000);

    sleepCountdownId = setInterval(() => {
      const leftMs = sleepEndTime - Date.now();
      const leftMin = Math.max(0, Math.ceil(leftMs / 60000));
      callbacks.onSleepTick(leftMin);
    }, 15000);
  }

  function setCallbacks(cbs) {
    callbacks = { ...callbacks, ...cbs };
  }

  function getState() {
    return { isPlaying, isPaused, currentIndex, total: paragraphs.length };
  }

  return {
    loadVoices,
    start,
    pause,
    resume,
    toggle,
    prev,
    next,
    stop,
    setSleepTimer,
    setCallbacks,
    getState
  };
})();
