(function () {
  const SALT = 'audiotruyen_salt_2026:';
  const EXPECTED_HASH = '06d29885cc2f0e51cfd91d9c889b6b4f1c967e58ac4bdac1d0b43565ae5763b8';
  const STORAGE_KEY = 'audiotruyen_access_token_v1';

  async function sha256Hex(text) {
    const data = new TextEncoder().encode(text);
    const buf = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  function unlockUI() {
    document.body.classList.remove('locked');
    const gate = document.getElementById('authGate');
    if (gate) gate.classList.add('hidden');
  }

  function lockUI() {
    localStorage.removeItem(STORAGE_KEY);
    if (window.TTSEngine) window.TTSEngine.stop(true);
    document.body.classList.add('locked');
    const gate = document.getElementById('authGate');
    const input = document.getElementById('authPassInput');
    const err = document.getElementById('authError');
    if (gate) gate.classList.remove('hidden');
    if (err) err.textContent = '';
    if (input) {
      input.value = '';
      setTimeout(() => input.focus(), 50);
    }
  }

  // Check existing session immediately
  if (localStorage.getItem(STORAGE_KEY) === EXPECTED_HASH) {
    unlockUI();
  }

  document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('authForm');
    const input = document.getElementById('authPassInput');
    const err = document.getElementById('authError');
    const lockBtn = document.getElementById('btnLockApp');

    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const pass = (input.value || '').trim();
        if (!pass) return;
        const hash = await sha256Hex(SALT + pass);
        if (hash === EXPECTED_HASH) {
          localStorage.setItem(STORAGE_KEY, EXPECTED_HASH);
          if (err) err.textContent = '';
          unlockUI();
        } else {
          if (err) err.textContent = 'Mật khẩu không đúng. Vui lòng thử lại.';
          input.select();
        }
      };
    }

    if (lockBtn) {
      lockBtn.onclick = () => lockUI();
    }
  });
})();
