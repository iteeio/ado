window.AppStorage = (function () {
  const KEYS = {
    SETTINGS: 'audiotruyen_settings_v1',
    DICTIONARY: 'audiotruyen_dict_v1',
    PROGRESS: 'audiotruyen_progress_v1',
    FAVORITES: 'audiotruyen_favorites_v1',
    BOOKMARKS: 'audiotruyen_bookmarks_v1'
  };

  const DEFAULT_SETTINGS = {
    theme: 'light',
    font: 'serif',
    fontSize: 19,
    ttsProvider: 'browser', // browser | google_free | google_cloud | azure | openai | fpt
    voiceURI: '',
    googleCloudApiKey: '',
    googleCloudVoice: 'vi-VN-Neural2-A',
    azureApiKey: '',
    azureRegion: 'eastasia',
    azureVoice: 'vi-VN-HoaiMyNeural',
    openaiApiKey: '',
    openaiVoice: 'alloy',
    fptApiKey: '',
    fptVoice: 'banmai',
    rate: 1.0,
    autoNext: true,
    expressiveMode: true,
    keepScreenOn: false,
    ambient: 'none',
    ambientVolume: 0.25
  };

  const DEFAULT_DICT = [
    { from: 'Main', to: 'Nhân vật chính' },
    { from: 'HĐ', to: 'Huynh đệ' },
    { from: 'ko', to: 'không' }
  ];

  // IndexedDB for user-imported stories
  const DB_NAME = 'AudioTruyenDB';
  const STORE_NAME = 'stories';
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function getUserStories() {
    const db = await openDB();
    if (!db) return [];
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveUserStory(story) {
    const db = await openDB();
    if (!db) throw new Error('Trình duyệt không hỗ trợ IndexedDB');
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(story);
      tx.oncomplete = () => resolve(story);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function deleteUserStory(id) {
    const db = await openDB();
    if (!db) return;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function getSettings() {
    try {
      const raw = localStorage.getItem(KEYS.SETTINGS);
      return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function saveSettings(partial) {
    const next = { ...getSettings(), ...partial };
    localStorage.setItem(KEYS.SETTINGS, JSON.stringify(next));
    return next;
  }

  function getDictionary() {
    try {
      const raw = localStorage.getItem(KEYS.DICTIONARY);
      return raw ? JSON.parse(raw) : [...DEFAULT_DICT];
    } catch {
      return [...DEFAULT_DICT];
    }
  }

  function saveDictionary(list) {
    localStorage.setItem(KEYS.DICTIONARY, JSON.stringify(list));
  }

  function getAllProgress() {
    try {
      const raw = localStorage.getItem(KEYS.PROGRESS);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function getStoryProgress(storyId) {
    const all = getAllProgress();
    return all[storyId] || null;
  }

  function saveStoryProgress(storyId, chapterIndex, paragraphIndex = 0) {
    const all = getAllProgress();
    all[storyId] = {
      chapterIndex,
      paragraphIndex,
      updatedAt: Date.now()
    };
    localStorage.setItem(KEYS.PROGRESS, JSON.stringify(all));
  }

  // Favorites
  function getFavorites() {
    try {
      const raw = localStorage.getItem(KEYS.FAVORITES);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function isFavorite(storyId) {
    return getFavorites().includes(storyId);
  }

  function toggleFavorite(storyId) {
    const list = getFavorites();
    const idx = list.indexOf(storyId);
    if (idx >= 0) list.splice(idx, 1);
    else list.unshift(storyId);
    localStorage.setItem(KEYS.FAVORITES, JSON.stringify(list));
    return idx === -1;
  }

  // Bookmarks
  function getBookmarks(storyId = null) {
    try {
      const raw = localStorage.getItem(KEYS.BOOKMARKS);
      const all = raw ? JSON.parse(raw) : [];
      return storyId ? all.filter((b) => b.storyId === storyId) : all;
    } catch {
      return [];
    }
  }

  function addBookmark(bm) {
    const all = getBookmarks();
    const entry = { id: 'bm-' + Date.now(), createdAt: Date.now(), ...bm };
    all.unshift(entry);
    localStorage.setItem(KEYS.BOOKMARKS, JSON.stringify(all));
    return entry;
  }

  function deleteBookmark(id) {
    const all = getBookmarks().filter((b) => b.id !== id);
    localStorage.setItem(KEYS.BOOKMARKS, JSON.stringify(all));
  }

  // Full Backup / Restore (JSON)
  async function exportBackup() {
    const userStories = await getUserStories();
    const settings = getSettings();
    // Strip API keys from backup by default? Keep user settings cleanly
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      settings,
      dictionary: getDictionary(),
      progress: getAllProgress(),
      favorites: getFavorites(),
      bookmarks: getBookmarks(),
      cultivation: window.CultivationSystem ? window.CultivationSystem.getStats() : null,
      userStories
    };
  }

  async function importBackup(data) {
    if (!data || typeof data !== 'object') throw new Error('File sao lưu không hợp lệ.');
    if (data.settings) saveSettings(data.settings);
    if (Array.isArray(data.dictionary)) saveDictionary(data.dictionary);
    if (data.progress && typeof data.progress === 'object') {
      localStorage.setItem(KEYS.PROGRESS, JSON.stringify(data.progress));
    }
    if (Array.isArray(data.favorites)) {
      localStorage.setItem(KEYS.FAVORITES, JSON.stringify(data.favorites));
    }
    if (Array.isArray(data.bookmarks)) {
      localStorage.setItem(KEYS.BOOKMARKS, JSON.stringify(data.bookmarks));
    }
    if (data.cultivation && window.CultivationSystem) {
      window.CultivationSystem.saveStats(data.cultivation);
    }
    if (Array.isArray(data.userStories)) {
      for (const st of data.userStories) {
        if (st && st.id && st.title && Array.isArray(st.chapters)) {
          await saveUserStory(st);
        }
      }
    }
  }

  return {
    getUserStories,
    saveUserStory,
    deleteUserStory,
    getSettings,
    saveSettings,
    getDictionary,
    saveDictionary,
    getAllProgress,
    getStoryProgress,
    saveStoryProgress,
    getFavorites,
    isFavorite,
    toggleFavorite,
    getBookmarks,
    addBookmark,
    deleteBookmark,
    exportBackup,
    importBackup
  };
})();
