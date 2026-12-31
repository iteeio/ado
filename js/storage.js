window.AppStorage = (function () {
  const KEYS = {
    SETTINGS: 'audiotruyen_settings_v1',
    DICTIONARY: 'audiotruyen_dict_v1',
    PROGRESS: 'audiotruyen_progress_v1'
  };

  const DEFAULT_SETTINGS = {
    theme: 'light',
    font: 'serif',
    fontSize: 19,
    voiceURI: '',
    rate: 1.0,
    autoNext: true,
    ambient: 'none',
    ambientVolume: 0.25
  };

  const DEFAULT_DICT = [
    { from: 'Main', to: 'Nhân vật chính' },
    { from: 'HĐ', to: 'Huynh đệ' },
    { from: 'ko', to: 'không' }
  ];

  // IndexedDB for user-imported stories (supports large texts)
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

  return {
    getUserStories,
    saveUserStory,
    deleteUserStory,
    getSettings,
    saveSettings,
    getDictionary,
    saveDictionary,
    getStoryProgress,
    saveStoryProgress
  };
})();
