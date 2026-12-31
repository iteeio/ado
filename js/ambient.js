window.AmbientPlayer = (function () {
  let audioCtx = null;
  let noiseNode = null;
  let gainNode = null;
  let customAudio = null;
  let customUrl = null;
  let currentMode = 'none';
  let currentVolume = 0.25;
  let isPlaying = false;

  function stopNoise() {
    if (noiseNode) {
      try { noiseNode.stop(); } catch {}
      noiseNode.disconnect();
      noiseNode = null;
    }
    if (gainNode) {
      gainNode.disconnect();
      gainNode = null;
    }
  }

  function startSynthesizedNoise(mode) {
    stopNoise();
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    if (!audioCtx) audioCtx = new AudioContext();
    if (audioCtx.state === 'suspended') audioCtx.resume();

    const bufferSize = audioCtx.sampleRate * 3;
    const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);

    // Smooth brown-like noise for gentle rain/wind ambience
    let lastOut = 0.0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      data[i] = (lastOut + 0.02 * white) / 1.02;
      lastOut = data[i];
      data[i] *= mode === 'rain' ? 2.4 : 1.6;
    }

    const source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = mode === 'rain' ? 900 : 380;

    const gain = audioCtx.createGain();
    gain.gain.value = currentVolume * 0.45;

    source.connect(filter);
    filter.connect(gain);
    gain.connect(audioCtx.destination);
    source.start();

    noiseNode = source;
    gainNode = gain;
  }

  function setCustomFile(file) {
    if (customUrl) URL.revokeObjectURL(customUrl);
    customUrl = URL.createObjectURL(file);
    if (!customAudio) {
      customAudio = new Audio();
      customAudio.loop = true;
    }
    customAudio.src = customUrl;
    customAudio.volume = currentVolume;
    if (isPlaying && currentMode === 'custom') {
      customAudio.play().catch(() => {});
    }
  }

  function setMode(mode) {
    currentMode = mode;
    if (isPlaying) {
      stop();
      play();
    }
  }

  function setVolume(vol) {
    currentVolume = Math.max(0, Math.min(1, Number(vol)));
    if (gainNode) gainNode.gain.value = currentVolume * 0.45;
    if (customAudio) customAudio.volume = currentVolume;
  }

  function play() {
    isPlaying = true;
    if (currentMode === 'none') {
      stopNoise();
      if (customAudio) customAudio.pause();
      return;
    }
    if (currentMode === 'custom') {
      stopNoise();
      if (customAudio && customAudio.src) {
        customAudio.volume = currentVolume;
        customAudio.play().catch(() => {});
      }
      return;
    }
    if (customAudio) customAudio.pause();
    startSynthesizedNoise(currentMode);
  }

  function stop() {
    isPlaying = false;
    stopNoise();
    if (customAudio) customAudio.pause();
  }

  return {
    setMode,
    setVolume,
    setCustomFile,
    play,
    stop
  };
})();
