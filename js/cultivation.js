window.CultivationSystem = (function () {
  const KEY = 'audiotruyen_cultivation_v1';

  // 9 Đại Cảnh Giới, mỗi cảnh giới chia 9 tầng nhỏ.
  // Luyện Khí = 48h, mỗi lần đột phá đại cảnh giới thì số giờ yêu cầu gấp đôi cảnh giới trước.
  const REALMS = [
    { name: 'Luyện Khí', hours: 48 },
    { name: 'Trúc Cơ', hours: 96 },
    { name: 'Kim Đan', hours: 192 },
    { name: 'Nguyên Anh', hours: 384 },
    { name: 'Hóa Thần', hours: 768 },
    { name: 'Luyện Hư', hours: 1536 },
    { name: 'Hợp Thể', hours: 3072 },
    { name: 'Đại Thừa', hours: 6144 },
    { name: 'Độ Kiếp', hours: 12288 }
  ];

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function getStats() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          totalSeconds: Number(parsed.totalSeconds) || 0,
          dailyLog: parsed.dailyLog && typeof parsed.dailyLog === 'object' ? parsed.dailyLog : {}
        };
      }
    } catch {}
    return { totalSeconds: 0, dailyLog: {} };
  }

  function saveStats(stats) {
    localStorage.setItem(KEY, JSON.stringify(stats));
  }

  function addListenSeconds(sec) {
    const delta = Math.max(0, Number(sec) || 0);
    if (!delta) return getStats();
    const stats = getStats();
    const today = todayStr();
    stats.totalSeconds += delta;
    stats.dailyLog[today] = (stats.dailyLog[today] || 0) + delta;
    saveStats(stats);
    return stats;
  }

  function calculateStatus(totalSeconds) {
    const totalHours = totalSeconds / 3600;
    let accumulated = 0;

    for (let i = 0; i < REALMS.length; i++) {
      const realm = REALMS[i];
      const endHours = accumulated + realm.hours;

      if (totalHours < endHours) {
        const hoursInRealm = totalHours - accumulated;
        const hoursPerStage = realm.hours / 9;
        const stage = Math.min(9, Math.floor(hoursInRealm / hoursPerStage) + 1);
        const realmPercent = Math.min(100, (hoursInRealm / realm.hours) * 100);
        const nextStageHours = stage * hoursPerStage;
        const hoursToNextStage = Math.max(0, nextStageHours - hoursInRealm);
        const hoursToBreakthrough = Math.max(0, realm.hours - hoursInRealm);

        return {
          realmIndex: i,
          realmName: realm.name,
          stage,
          isPeak: stage === 9 && realmPercent >= 99.5,
          label: `${realm.name} — Tầng ${stage}`,
          hoursInRealm,
          realmHours: realm.hours,
          realmPercent,
          hoursPerStage,
          hoursToNextStage,
          hoursToBreakthrough,
          nextRealmName: REALMS[i + 1] ? REALMS[i + 1].name : 'Phi Thăng Tiên Giới',
          totalHours
        };
      }
      accumulated = endHours;
    }

    return {
      realmIndex: REALMS.length - 1,
      realmName: 'Phi Thăng Tiên Giới',
      stage: 9,
      isPeak: true,
      label: 'Phi Thăng Tiên Giới — Viên Mãn',
      hoursInRealm: REALMS[REALMS.length - 1].hours,
      realmHours: REALMS[REALMS.length - 1].hours,
      realmPercent: 100,
      hoursPerStage: REALMS[REALMS.length - 1].hours / 9,
      hoursToNextStage: 0,
      hoursToBreakthrough: 0,
      nextRealmName: 'Viên Mãn',
      totalHours
    };
  }

  function formatDuration(totalSeconds) {
    const s = Math.max(0, Math.floor(totalSeconds));
    const days = Math.floor(s / 86400);
    const hours = Math.floor((s % 86400) / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const parts = [];
    if (days > 0) parts.push(`${days} ngày`);
    if (hours > 0 || days > 0) parts.push(`${hours} giờ`);
    parts.push(`${mins} phút`);
    return parts.join(' ');
  }

  function formatHours(h) {
    if (h < 1) return `${Math.round(h * 60)} phút`;
    return `${h.toFixed(1)} giờ`;
  }

  return {
    REALMS,
    getStats,
    saveStats,
    addListenSeconds,
    calculateStatus,
    formatDuration,
    formatHours,
    todayStr
  };
})();
