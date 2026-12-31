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

  // Audio element for AI TTS (OpenAI / FPT.AI)
  let aiAudio = null;
  let aiBlobUrl = null;
  let aiAbort = null;

  let callbacks = {
    onStateChange: () => {},
    onParagraphChange: () => {},
    onChapterEnd: () => {},
    onSleepTick: () => {},
    onError: () => {}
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

  function detectPlatform() {
    const ua = navigator.userAgent || '';
    if (/iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
      return 'ios';
    }
    if (/Android/i.test(ua)) {
      return 'android';
    }
    return 'desktop';
  }

  function pickBestDeviceVoice(list, platform = detectPlatform()) {
    if (!list || !list.length) return null;
    const viVoices = list.filter((v) => v.lang && v.lang.toLowerCase().startsWith('vi'));
    if (!viVoices.length) {
      return list.find((v) => v.localService) || list[0];
    }

    const scoreVoice = (v) => {
      let score = 0;
      const name = (v.name || '').toLowerCase();
      if (v.localService) score += 20; // Prefer on-device offline voice data
      if (v.default) score += 5;
      if (platform === 'ios') {
        if (name.includes('linh')) score += 40;
        if (name.includes('enhanced') || name.includes('premium')) score += 15;
      } else if (platform === 'android') {
        if (name.includes('google') || name.includes('vietnam') || name.includes('việt')) score += 30;
        if (name.includes('network') === false) score += 10;
      } else {
        if (name.includes('hoaimy') || name.includes('namminh') || name.includes('linh')) score += 35;
        if (name.includes('natural') || name.includes('online')) score += 10;
      }
      return score;
    };

    return [...viVoices].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0];
  }

  function getSelectedVoice() {
    const settings = window.AppStorage.getSettings();
    if (settings.voiceURI) {
      const found = voices.find((v) => v.voiceURI === settings.voiceURI);
      if (found) return found;
    }
    return pickBestDeviceVoice(voices, detectPlatform());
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

  function stopAiAudio() {
    if (aiAbort) {
      aiAbort.abort();
      aiAbort = null;
    }
    if (aiAudio) {
      aiAudio.onended = null;
      aiAudio.onerror = null;
      aiAudio.pause();
      aiAudio.src = '';
    }
    if (aiBlobUrl) {
      URL.revokeObjectURL(aiBlobUrl);
      aiBlobUrl = null;
    }
  }

  async function speakWithOpenAI(spokenText, settings) {
    if (!settings.openaiApiKey) {
      throw new Error('Chưa nhập OpenAI API Key trong Cài đặt.');
    }
    aiAbort = new AbortController();
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${settings.openaiApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'tts-1',
        input: spokenText.slice(0, 4096),
        voice: settings.openaiVoice || 'alloy',
        speed: Math.max(0.5, Math.min(2.0, Number(settings.rate) || 1.0))
      }),
      signal: aiAbort.signal
    });
    if (!res.ok) throw new Error(`OpenAI TTS lỗi HTTP ${res.status}`);
    const blob = await res.blob();
    aiBlobUrl = URL.createObjectURL(blob);
    playAudioUrl(aiBlobUrl, 1.0);
  }

  async function speakWithFpt(spokenText, settings) {
    if (!settings.fptApiKey) {
      throw new Error('Chưa nhập FPT.AI API Key trong Cài đặt.');
    }
    aiAbort = new AbortController();
    const res = await fetch('https://api.fpt.ai/hmi/tts/v5', {
      method: 'POST',
      headers: {
        'api-key': settings.fptApiKey,
        'voice': settings.fptVoice || 'banmai',
        'speed': String(Math.round(((Number(settings.rate) || 1.0) - 1.0) * 3))
      },
      body: spokenText.slice(0, 4500),
      signal: aiAbort.signal
    });
    if (!res.ok) throw new Error(`FPT.AI TTS lỗi HTTP ${res.status}`);
    const json = await res.json();
    if (!json.async) throw new Error(json.message || 'FPT.AI không trả về link audio.');
    // Small wait for FPT async file generation
    await new Promise((r) => setTimeout(r, 900));
    playAudioUrl(json.async, Number(settings.rate) || 1.0);
  }

  function playAudioUrl(url, playbackRate) {
    if (!aiAudio) aiAudio = new Audio();
    aiAudio.src = url;
    aiAudio.playbackRate = playbackRate;
    aiAudio.onended = () => {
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
    aiAudio.onerror = () => {
      if (!isPlaying || isPaused) return;
      isPlaying = false;
      window.AmbientPlayer.stop();
      callbacks.onError('Không phát được âm thanh AI TTS.');
      callbacks.onStateChange({ isPlaying: false, isPaused: false, currentIndex, total: paragraphs.length });
    };
    aiAudio.play().catch((err) => {
      callbacks.onError(`Lỗi phát audio: ${err.message}`);
    });
  }

  function speakCurrent() {
    if (currentIndex < 0 || currentIndex >= paragraphs.length) {
      stop(false);
      callbacks.onChapterEnd();
      return;
    }

    if (synth) synth.cancel();
    stopAiAudio();

    const rawText = paragraphs[currentIndex];
    const spokenText = applyDictionary(rawText);
    const settings = window.AppStorage.getSettings();

    isPlaying = true;
    isPaused = false;
    callbacks.onParagraphChange(currentIndex);
    callbacks.onStateChange({ isPlaying, isPaused, currentIndex, total: paragraphs.length });
    window.AmbientPlayer.play();

    // AI TTS mode
    if (settings.ttsProvider === 'openai' || settings.ttsProvider === 'fpt') {
      const runner = settings.ttsProvider === 'openai'
        ? speakWithOpenAI(spokenText, settings)
        : speakWithFpt(spokenText, settings);
      runner.catch((err) => {
        if (err.name === 'AbortError') return;
        isPlaying = false;
        window.AmbientPlayer.stop();
        callbacks.onError(err.message);
        callbacks.onStateChange({ isPlaying: false, isPaused: false, currentIndex, total: paragraphs.length });
      });
      return;
    }

    // Browser Web Speech API mode
    if (!synth) {
      callbacks.onError('Trình duyệt không hỗ trợ Web Speech API.');
      return;
    }

    const utter = new SpeechSynthesisUtterance(spokenText);
    const voice = getSelectedVoice();
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    } else {
      utter.lang = 'vi-VN';
    }
    utter.rate = Number(settings.rate) || 1.0;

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

    synth.speak(utter);
  }

  function start(newParagraphs, startIndex = 0, meta = {}) {
    paragraphs = newParagraphs;
    currentIndex = Math.max(0, Math.min(startIndex, paragraphs.length - 1));
    isPlaying = true;
    isPaused = false;
    updateMediaSession(meta.chapterTitle, meta.storyTitle);
    speakCurrent();
  }

  function pause() {
    if (!isPlaying) return;
    if (synth) synth.cancel();
    stopAiAudio();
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
    stopAiAudio();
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
    detectPlatform,
    pickBestDeviceVoice,
    getSelectedVoice,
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
