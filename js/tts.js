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
  let pauseTimerId = null;

  // Audio element for AI TTS (OpenAI / FPT.AI / Google / Azure)
  let aiAudio = null;
  let aiBlobUrl = null;
  let aiAbort = null;

  // Silent Audio Keep-Alive + Wake Lock for background/screen-off stability
  let keepAliveAudio = null;
  let keepAliveUrl = null;
  let wakeLockSentinel = null;

  function createSilentWavUrl() {
    if (keepAliveUrl) return keepAliveUrl;
    const sampleRate = 8000;
    const numSamples = sampleRate; // 1 second of silence
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);
    const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 2, true);
    keepAliveUrl = URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
    return keepAliveUrl;
  }

  function startKeepAlive() {
    try {
      if (!keepAliveAudio) {
        keepAliveAudio = new Audio(createSilentWavUrl());
        keepAliveAudio.loop = true;
        keepAliveAudio.volume = 0.01;
      }
      keepAliveAudio.play().catch(() => {});
    } catch {}
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = 'playing'; } catch {}
    }
    requestWakeLock();
  }

  function stopKeepAlive(paused = false) {
    if (keepAliveAudio) {
      try { keepAliveAudio.pause(); } catch {}
    }
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = paused ? 'paused' : 'none'; } catch {}
    }
    releaseWakeLock();
  }

  async function requestWakeLock() {
    const settings = window.AppStorage.getSettings();
    if (!settings.keepScreenOn || !('wakeLock' in navigator)) return;
    if (wakeLockSentinel) return;
    try {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel.addEventListener('release', () => { wakeLockSentinel = null; });
    } catch {}
  }

  function releaseWakeLock() {
    if (wakeLockSentinel) {
      try { wakeLockSentinel.release(); } catch {}
      wakeLockSentinel = null;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && isPlaying && !isPaused) {
      requestWakeLock();
    }
  });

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

  async function speakWithGoogleCloud(spokenText, settings) {
    if (!settings.googleCloudApiKey) {
      throw new Error('Chưa nhập Google Cloud API Key trong Cài đặt.');
    }
    aiAbort = new AbortController();
    const voiceName = settings.googleCloudVoice || 'vi-VN-Neural2-A';
    const res = await fetch(
      `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(settings.googleCloudApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: { text: spokenText.slice(0, 4500) },
          voice: { languageCode: 'vi-VN', name: voiceName },
          audioConfig: {
            audioEncoding: 'MP3',
            speakingRate: Math.max(0.5, Math.min(2.0, Number(settings.rate) || 1.0))
          }
        }),
        signal: aiAbort.signal
      }
    );
    if (!res.ok) throw new Error(`Google Cloud TTS lỗi HTTP ${res.status}`);
    const json = await res.json();
    if (!json.audioContent) throw new Error('Google Cloud không trả về dữ liệu âm thanh.');
    playAudioUrl(`data:audio/mp3;base64,${json.audioContent}`, 1.0);
  }

  function escapeXml(str) {
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  async function speakWithAzure(spokenText, settings) {
    if (!settings.azureApiKey) {
      throw new Error('Chưa nhập Azure Speech Key trong Cài đặt.');
    }
    aiAbort = new AbortController();
    const region = (settings.azureRegion || 'eastasia').trim();
    const voice = settings.azureVoice || 'vi-VN-HoaiMyNeural';
    const ratePct = Math.round(((Number(settings.rate) || 1.0) - 1.0) * 100);
    const rateAttr = `${ratePct >= 0 ? '+' : ''}${ratePct}%`;
    const ssml = `<speak version='1.0' xml:lang='vi-VN'><voice name='${voice}'><prosody rate='${rateAttr}'>${escapeXml(spokenText.slice(0, 4000))}</prosody></voice></speak>`;

    const res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': settings.azureApiKey,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-16khz-128kbitrate-mono-mp3'
      },
      body: ssml,
      signal: aiAbort.signal
    });
    if (!res.ok) throw new Error(`Azure TTS lỗi HTTP ${res.status}`);
    const blob = await res.blob();
    aiBlobUrl = URL.createObjectURL(blob);
    playAudioUrl(aiBlobUrl, 1.0);
  }

  function splitShortChunks(text, maxLen = 175) {
    const chunks = [];
    const sentences = text.split(/(?<=[.!?…;:\n])\s+/);
    let buf = '';
    for (const s of sentences) {
      if ((buf + ' ' + s).trim().length <= maxLen) {
        buf = (buf + ' ' + s).trim();
      } else {
        if (buf) chunks.push(buf);
        if (s.length <= maxLen) {
          buf = s;
        } else {
          // Hard split very long sentences by spaces
          const words = s.split(/\s+/);
          let wbuf = '';
          for (const w of words) {
            if ((wbuf + ' ' + w).trim().length <= maxLen) wbuf = (wbuf + ' ' + w).trim();
            else { if (wbuf) chunks.push(wbuf); wbuf = w; }
          }
          buf = wbuf;
        }
      }
    }
    if (buf) chunks.push(buf);
    return chunks;
  }

  function speakWithGoogleFree(spokenText, settings) {
    const chunks = splitShortChunks(spokenText, 175);
    let idx = 0;
    const rate = Math.max(0.6, Math.min(2.0, Number(settings.rate) || 1.0));

    const playNextChunk = () => {
      if (!isPlaying || isPaused) return;
      if (idx >= chunks.length) {
        currentIndex += 1;
        if (currentIndex < paragraphs.length) speakCurrent();
        else {
          isPlaying = false;
          window.AmbientPlayer.stop();
          callbacks.onStateChange({ isPlaying: false, isPaused: false, currentIndex, total: paragraphs.length });
          callbacks.onChapterEnd();
        }
        return;
      }
      const q = encodeURIComponent(chunks[idx++]);
      const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=vi&q=${q}`;
      if (!aiAudio) aiAudio = new Audio();
      aiAudio.src = url;
      aiAudio.playbackRate = rate;
      aiAudio.onended = playNextChunk;
      aiAudio.onerror = () => {
        if (!isPlaying || isPaused) return;
        isPlaying = false;
        window.AmbientPlayer.stop();
        callbacks.onError('Google Free TTS bị giới hạn trên trình duyệt này. Hãy chuyển sang giọng trên máy hoặc Google Cloud/Azure.');
        callbacks.onStateChange({ isPlaying: false, isPaused: false, currentIndex, total: paragraphs.length });
      };
      aiAudio.play().catch((err) => {
        callbacks.onError(`Không phát được Google Free TTS: ${err.message}`);
      });
    };
    playNextChunk();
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

  function parseExpressiveSegments(text) {
    // Split dialogue ("..." or “...”) separately from narration, then split by sentence endings
    const parts = text.split(/(["“][^"”]{2,400}["”])/g).filter((s) => s && s.trim());
    const segments = [];

    for (const part of parts) {
      const trimmed = part.trim();
      const isDialogue = /^["“].*["”]$/.test(trimmed);
      const cleanPart = isDialogue ? trimmed.slice(1, -1).trim() : trimmed;
      const sentences = cleanPart.split(/(?<=[.!?…])\s+/).filter((s) => s && s.trim());

      for (const s of sentences) {
        const str = s.trim();
        let pitch = isDialogue ? 1.08 : 1.0;
        let rateMult = isDialogue ? 1.03 : 1.0;
        let pauseMs = 200;

        if (str.endsWith('!')) {
          pitch = Math.min(1.16, pitch + 0.08);
          rateMult *= 1.04;
          pauseMs = 320;
        } else if (str.endsWith('?')) {
          pitch = Math.min(1.14, pitch + 0.06);
          rateMult *= 0.98;
          pauseMs = 320;
        } else if (str.endsWith('...') || str.endsWith('…')) {
          pitch = Math.max(0.9, pitch - 0.05);
          rateMult *= 0.92;
          pauseMs = 420;
        }

        segments.push({ text: str, pitch, rateMult, pauseMs });
      }
    }

    return segments.length ? segments : [{ text, pitch: 1.0, rateMult: 1.0, pauseMs: 260 }];
  }

  function speakBrowserExpressive(spokenText, settings) {
    const voice = getSelectedVoice();
    const baseRate = Number(settings.rate) || 1.0;
    const segments = settings.expressiveMode !== false
      ? parseExpressiveSegments(spokenText)
      : [{ text: spokenText, pitch: 1.0, rateMult: 1.0, pauseMs: 180 }];

    let segIdx = 0;

    const speakNextSegment = () => {
      if (!isPlaying || isPaused) return;
      if (segIdx >= segments.length) {
        pauseTimerId = setTimeout(() => {
          if (!isPlaying || isPaused) return;
          currentIndex += 1;
          if (currentIndex < paragraphs.length) {
            speakCurrent();
          } else {
            isPlaying = false;
            window.AmbientPlayer.stop();
            stopKeepAlive(false);
            callbacks.onStateChange({ isPlaying: false, isPaused: false, currentIndex, total: paragraphs.length });
            callbacks.onChapterEnd();
          }
        }, settings.expressiveMode !== false ? 360 : 120);
        return;
      }

      const seg = segments[segIdx++];
      const utter = new SpeechSynthesisUtterance(seg.text);
      if (voice) {
        utter.voice = voice;
        utter.lang = voice.lang;
      } else {
        utter.lang = 'vi-VN';
      }
      utter.rate = Math.max(0.5, Math.min(2.0, baseRate * seg.rateMult));
      utter.pitch = seg.pitch;

      utter.onend = () => {
        if (!isPlaying || isPaused) return;
        pauseTimerId = setTimeout(speakNextSegment, seg.pauseMs);
      };

      utter.onerror = (e) => {
        if (e.error === 'interrupted' || e.error === 'canceled') return;
        isPlaying = false;
        window.AmbientPlayer.stop();
        stopKeepAlive(false);
        callbacks.onStateChange({ isPlaying: false, isPaused: false, currentIndex, total: paragraphs.length });
      };

      synth.speak(utter);
    };

    speakNextSegment();
  }

  function speakCurrent() {
    if (pauseTimerId) { clearTimeout(pauseTimerId); pauseTimerId = null; }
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
    startKeepAlive();

    // Auto-fallback to on-device offline voice when offline
    const useCloudProvider = settings.ttsProvider && settings.ttsProvider !== 'browser';
    if (useCloudProvider && navigator.onLine === false) {
      if (!speakCurrent._notifiedOffline) {
        speakCurrent._notifiedOffline = true;
        callbacks.onError('Đang offline — tự chuyển sang giọng đọc trên máy.');
      }
    } else {
      speakCurrent._notifiedOffline = false;
      // Free Google Translate TTS (no API key)
      if (settings.ttsProvider === 'google_free') {
        speakWithGoogleFree(spokenText, settings);
        return;
      }

      // Cloud AI TTS modes (Google Cloud / Azure / OpenAI / FPT.AI)
      if (['google_cloud', 'azure', 'openai', 'fpt'].includes(settings.ttsProvider)) {
        let runner;
        if (settings.ttsProvider === 'google_cloud') runner = speakWithGoogleCloud(spokenText, settings);
        else if (settings.ttsProvider === 'azure') runner = speakWithAzure(spokenText, settings);
        else if (settings.ttsProvider === 'openai') runner = speakWithOpenAI(spokenText, settings);
        else runner = speakWithFpt(spokenText, settings);

        runner.catch((err) => {
          if (err.name === 'AbortError') return;
          isPlaying = false;
          window.AmbientPlayer.stop();
          stopKeepAlive(false);
          callbacks.onError(err.message);
          callbacks.onStateChange({ isPlaying: false, isPaused: false, currentIndex, total: paragraphs.length });
        });
        return;
      }
    }

    // Browser Web Speech API mode (with expressive prosody & natural pauses)
    if (!synth) {
      callbacks.onError('Trình duyệt không hỗ trợ Web Speech API.');
      return;
    }
    speakBrowserExpressive(spokenText, settings);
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
    if (pauseTimerId) { clearTimeout(pauseTimerId); pauseTimerId = null; }
    if (synth) synth.cancel();
    stopAiAudio();
    stopKeepAlive(true);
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
    if (pauseTimerId) { clearTimeout(pauseTimerId); pauseTimerId = null; }
    if (synth) synth.cancel();
    stopAiAudio();
    stopKeepAlive(false);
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
