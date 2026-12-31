(function () {
  const SALT = 'audiotruyen_salt_2026:';
  const EXPECTED_HASH = '06d29885cc2f0e51cfd91d9c889b6b4f1c967e58ac4bdac1d0b43565ae5763b8';
  const STORAGE_KEY = 'audiotruyen_access_token_v1';
  const MAX_ATTEMPTS = 5;
  const LOCK_SECONDS = 30;

  let failCount = 0;
  let lockUntil = 0;
  let lockInterval = null;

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
    window.dispatchEvent(new CustomEvent('audiotruyen:unlocked'));
  }

  function lockUI() {
    sessionStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(STORAGE_KEY);
    if (window.TTSEngine) window.TTSEngine.stop(true);
    document.body.classList.add('locked');
    const gate = document.getElementById('authGate');
    const input = document.getElementById('authPassInput');
    const err = document.getElementById('authError');
    if (gate) gate.classList.remove('hidden');
    if (err) err.textContent = '';
    if (input) {
      input.type = 'password';
      input.value = '';
      setTimeout(() => input.focus(), 50);
    }
    const toggleBtn = document.getElementById('btnTogglePass');
    if (toggleBtn) toggleBtn.textContent = 'Hiện';
  }

  function startCooldown(input, submitBtn, err) {
    lockUntil = Date.now() + LOCK_SECONDS * 1000;
    input.disabled = true;
    if (submitBtn) submitBtn.disabled = true;

    const updateTick = () => {
      const left = Math.max(0, Math.ceil((lockUntil - Date.now()) / 1000));
      if (left <= 0) {
        clearInterval(lockInterval);
        lockInterval = null;
        failCount = 0;
        input.disabled = false;
        if (submitBtn) submitBtn.disabled = false;
        err.textContent = '';
        input.focus();
      } else {
        err.textContent = `Bạn đã nhập sai ${MAX_ATTEMPTS} lần. Vui lòng thử lại sau ${left} giây.`;
      }
    };

    updateTick();
    lockInterval = setInterval(updateTick, 1000);
  }

  // Clear any previous persistent token and check per-tab sessionStorage only
  localStorage.removeItem(STORAGE_KEY);
  if (sessionStorage.getItem(STORAGE_KEY) === EXPECTED_HASH) {
    unlockUI();
  }

  document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('authForm');
    const input = document.getElementById('authPassInput');
    const submitBtn = document.getElementById('btnAuthSubmit');
    const toggleBtn = document.getElementById('btnTogglePass');
    const err = document.getElementById('authError');
    const lockBtn = document.getElementById('btnLockApp');

    // Auto-focus password input on desktop when locked
    if (document.body.classList.contains('locked') && input && window.innerWidth > 640) {
      setTimeout(() => input.focus(), 60);
    }

    if (toggleBtn && input) {
      toggleBtn.onclick = () => {
        const isHidden = input.type === 'password';
        input.type = isHidden ? 'text' : 'password';
        toggleBtn.textContent = isHidden ? 'Ẩn' : 'Hiện';
        input.focus();
      };
    }

    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (Date.now() < lockUntil) return;
        const pass = (input.value || '').trim();
        if (!pass) return;

        try {
          const hash = await sha256Hex(SALT + pass);
          if (hash === EXPECTED_HASH) {
            failCount = 0;
            sessionStorage.setItem(STORAGE_KEY, EXPECTED_HASH);
            if (err) err.textContent = '';
            unlockUI();
          } else {
            failCount += 1;
            if (failCount >= MAX_ATTEMPTS) {
              window.location.href = './empty.html';
            } else {
              const remain = MAX_ATTEMPTS - failCount;
              if (err) err.textContent = `Mật khẩu không đúng (còn ${remain} lần thử).`;
              input.select();
            }
          }
        } catch {
          if (err) err.textContent = 'Trình duyệt yêu cầu kết nối HTTPS để xác thực mật khẩu.';
        }
      };
    }

    if (lockBtn) {
      lockBtn.onclick = () => lockUI();
    }
  });
})();
