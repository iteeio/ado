(function () {
  const state = {
    stories: [],
    currentView: 'library',
    viewHistory: ['library'],
    lastBackPressAt: 0,
    libraryTab: 'all',
    activeStory: null,
    activeChapterIndex: 0,
    activeParagraphs: [],
    sleepLeftMin: 0,
    pendingNextUrl: '',
    pendingProxyKey: 'allorigins',
    isLoadingMore: false
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);
  const views = ['library', 'detail', 'reader', 'import', 'cultivation', 'dictionary', 'guide', 'settings'];

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2400);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function switchView(name, pushHistory = true) {
    if (pushHistory && name !== state.currentView) {
      state.viewHistory.push(name);
      try { history.pushState({ view: name }, ''); } catch {}
    }
    state.currentView = name;
    views.forEach((v) => {
      const sec = $('view-' + v);
      if (sec) sec.classList.toggle('hidden', v !== name);
    });
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === name);
    });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // Handle mobile Back gesture / hardware Back button:
  // 1st back -> go to previous view; at Home -> double-back within 2s to exit
  function initBackNavigation() {
    try {
      history.replaceState({ view: 'library', root: true }, '');
      history.pushState({ view: 'library', guard: true }, '');
    } catch {}

    window.addEventListener('popstate', () => {
      if (document.body.classList.contains('locked')) return;

      // Close open modals first if any
      const installModal = $('pwaInstallModal');
      const updateModal = $('pwaUpdateModal');
      if (installModal && !installModal.classList.contains('hidden')) {
        installModal.classList.add('hidden');
        try { history.pushState({ view: state.currentView, guard: true }, ''); } catch {}
        return;
      }
      if (updateModal && !updateModal.classList.contains('hidden')) {
        updateModal.classList.add('hidden');
        try { history.pushState({ view: state.currentView, guard: true }, ''); } catch {}
        return;
      }

      // If in Reader -> 1st back goes to Detail (Mục lục) without pushing extra guard,
      // so the next back from Detail exits the app directly.
      if (state.currentView === 'reader') {
        if (state.activeStory) {
          const id = state.activeStory.id;
          openStoryDetail(id);
          // Replace current history entry instead of adding another guard
          try { history.replaceState({ view: 'detail', exitOnNextBack: true }, ''); } catch {}
        } else {
          switchView('library', false);
        }
        return;
      }

      // If in Detail (Mục lục) -> next back exits the app
      if (state.currentView === 'detail') {
        history.back();
        return;
      }

      // If in any other tab -> go back to Library
      if (state.currentView !== 'library') {
        renderLibrary();
        switchView('library', false);
        try { history.pushState({ view: 'library', guard: true }, ''); } catch {}
        return;
      }

      // Already at Home (library): require 2 consecutive backs within 2 seconds to exit
      const now = Date.now();
      if (now - state.lastBackPressAt < 2000) {
        // Allow native exit on 2nd back
        history.back();
      } else {
        state.lastBackPressAt = now;
        showToast('Vuốt quay về thêm 1 lần nữa để thoát ứng dụng');
        try { history.pushState({ view: 'library', guard: true }, ''); } catch {}
      }
    });
  }

  // Apply saved settings to DOM
  function applySettings() {
    const s = window.AppStorage.getSettings();
    document.documentElement.setAttribute('data-theme', s.theme);
    document.documentElement.style.setProperty(
      '--reader-font',
      s.font === 'sans' ? 'var(--font-sans)' : 'var(--font-serif)'
    );
    document.documentElement.style.setProperty('--reader-size', `${s.fontSize}px`);

    $('themeSelect').value = s.theme;
    $('readerThemeSelect').value = s.theme;
    $('fontSelect').value = s.font;
    $('rateRange').value = s.rate;
    $('rateValue').textContent = `${Number(s.rate).toFixed(1)}x`;
    $('playerRate').value = String(Number(s.rate).toFixed(1));
    $('autoNextChapter').checked = !!s.autoNext;
    $('expressiveMode').checked = s.expressiveMode !== false;
    $('keepScreenOn').checked = !!s.keepScreenOn;
    $('ambientSelect').value = s.ambient;
    $('ambientVolume').value = s.ambientVolume;
    $('ambientVolValue').textContent = `${Math.round(s.ambientVolume * 100)}%`;
    $('customAudioWrap').classList.toggle('hidden', s.ambient !== 'custom');

    $('ttsProviderSelect').value = s.ttsProvider || 'browser';
    $('googleCloudApiKey').value = s.googleCloudApiKey || '';
    $('googleCloudVoice').value = s.googleCloudVoice || 'vi-VN-Neural2-A';
    $('azureApiKey').value = s.azureApiKey || '';
    $('azureRegion').value = s.azureRegion || 'eastasia';
    $('azureVoice').value = s.azureVoice || 'vi-VN-HoaiMyNeural';
    $('openaiApiKey').value = s.openaiApiKey || '';
    $('openaiVoice').value = s.openaiVoice || 'alloy';
    $('fptApiKey').value = s.fptApiKey || '';
    $('fptVoice').value = s.fptVoice || 'banmai';
    $('browserVoiceWrap').classList.toggle('hidden', s.ttsProvider !== 'browser');
    $('googleCloudConfigWrap').classList.toggle('hidden', s.ttsProvider !== 'google_cloud');
    $('azureConfigWrap').classList.toggle('hidden', s.ttsProvider !== 'azure');
    $('openaiConfigWrap').classList.toggle('hidden', s.ttsProvider !== 'openai');
    $('fptConfigWrap').classList.toggle('hidden', s.ttsProvider !== 'fpt');

    window.AmbientPlayer.setMode(s.ambient);
    window.AmbientPlayer.setVolume(s.ambientVolume);
  }

  // Load all stories (sample + IndexedDB)
  async function loadStories() {
    const userStories = await window.AppStorage.getUserStories();
    state.stories = [...userStories.reverse(), ...window.SAMPLE_STORIES];
    renderCategoryFilter();
    renderLibrary();
  }

  function renderCategoryFilter() {
    const sel = $('categoryFilter');
    const prev = sel.value || 'all';
    const cats = Array.from(new Set(state.stories.map((s) => s.category || 'Khác')));
    sel.innerHTML = '<option value="all">Tất cả thể loại</option>' +
      cats.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    sel.value = cats.includes(prev) ? prev : 'all';
  }

  function renderContinueBanner(allProg) {
    const banner = $('continueBanner');
    if (!banner) return;
    const entries = state.stories
      .filter((s) => allProg[s.id])
      .sort((a, b) => (allProg[b.id]?.updatedAt || 0) - (allProg[a.id]?.updatedAt || 0));

    if (!entries.length) {
      banner.classList.add('hidden');
      return;
    }

    const latest = entries[0];
    const prog = allProg[latest.id];
    const chapIdx = Math.min(prog.chapterIndex || 0, latest.chapters.length - 1);
    const chapTitle = latest.chapters[chapIdx]?.title || `Chương ${chapIdx + 1}`;
    const pct = Math.round(((chapIdx + 1) / Math.max(1, latest.chapters.length)) * 100);

    banner.classList.remove('hidden');
    banner.innerHTML = `
      <div style="min-width:0;flex:1;">
        <div class="continue-label">Đang đọc gần đây (${pct}%)</div>
        <div class="continue-title">${escapeHtml(latest.title)}</div>
        <div class="continue-meta">${escapeHtml(chapTitle)} • Chương ${chapIdx + 1}/${latest.chapters.length}</div>
      </div>
      <div class="continue-actions">
        <button class="btn btn-sm" id="btnContinueRead" type="button">Đọc tiếp</button>
        <button class="btn btn-sm btn-primary" id="btnContinueListen" type="button">Nghe tiếp</button>
      </div>
    `;
    $('btnContinueRead').onclick = () => openReader(latest.id, chapIdx, false);
    $('btnContinueListen').onclick = () => openReader(latest.id, chapIdx, true);
  }

  function renderLibrary() {
    const q = $('searchInput').value.trim().toLowerCase();
    const cat = $('categoryFilter').value;
    const grid = $('storyGrid');
    const favs = window.AppStorage.getFavorites();
    const allProg = window.AppStorage.getAllProgress();

    const summaryEl = $('librarySummary');
    if (summaryEl) {
      const readingCount = state.stories.filter((s) => allProg[s.id]).length;
      summaryEl.textContent = `${state.stories.length} bộ truyện trên kệ • ${readingCount} đang đọc • ${favs.length} yêu thích`;
    }

    renderContinueBanner(allProg);

    let filtered = state.stories.filter((s) => {
      if (state.libraryTab === 'favorites' && !favs.includes(s.id)) return false;
      if (state.libraryTab === 'recent' && !allProg[s.id]) return false;
      const matchCat = cat === 'all' || (s.category || 'Khác') === cat;
      const matchQ = !q ||
        s.title.toLowerCase().includes(q) ||
        (s.author || '').toLowerCase().includes(q);
      return matchCat && matchQ;
    });

    if (state.libraryTab === 'recent') {
      filtered = [...filtered].sort((a, b) => (allProg[b.id]?.updatedAt || 0) - (allProg[a.id]?.updatedAt || 0));
    }

    if (!filtered.length) {
      grid.innerHTML = '<div class="empty-state">Không tìm thấy truyện phù hợp.</div>';
      return;
    }

    grid.innerHTML = filtered.map((s) => {
      const prog = allProg[s.id];
      const isFav = favs.includes(s.id);
      const pct = prog ? Math.round(((prog.chapterIndex + 1) / Math.max(1, s.chapters.length)) * 100) : 0;
      const progText = prog ? `Ch. ${prog.chapterIndex + 1}/${s.chapters.length}` : `${s.chapters.length} chương`;
      return `
        <article class="story-card">
          <div class="book-cover" data-open-story="${escapeHtml(s.id)}" title="Xem mục lục">
            <div class="book-cover-cat">${escapeHtml(s.category || 'Truyện')}</div>
            <div class="book-cover-title">${escapeHtml(s.title)}</div>
            <div class="book-cover-chap">${s.chapters.length} ch.</div>
          </div>
          <div class="story-body">
            <div class="story-card-top">
              <h2 class="story-title" data-open-story="${escapeHtml(s.id)}">${escapeHtml(s.title)}</h2>
              <button class="fav-btn ${isFav ? 'active' : ''}" data-toggle-fav="${escapeHtml(s.id)}" type="button" title="Yêu thích">
                ${isFav ? 'Đã thích' : 'Thích'}
              </button>
            </div>
            <div class="story-meta">
              <span class="badge">${escapeHtml(s.category || 'Khác')}</span>
              <span>${escapeHtml(s.author || 'Chưa rõ')}</span>
            </div>
            <p class="story-desc">${escapeHtml(s.description || 'Không có mô tả.')}</p>
            ${prog ? `<div class="story-progress-bar"><div class="story-progress-fill" style="width:${pct}%"></div></div>` : ''}
            <div class="story-actions">
              <span class="progress-hint">${escapeHtml(progText)}</span>
              <div class="story-btn-group">
                <button class="btn btn-sm" data-read-story="${escapeHtml(s.id)}" type="button">Đọc</button>
                <button class="btn btn-sm btn-primary" data-listen-story="${escapeHtml(s.id)}" type="button">Nghe</button>
              </div>
            </div>
          </div>
        </article>
      `;
    }).join('');
  }

  function openStoryDetail(storyId) {
    const story = state.stories.find((s) => s.id === storyId);
    if (!story) return;
    state.activeStory = story;

    const prog = window.AppStorage.getStoryProgress(story.id);
    const currentChap = prog ? prog.chapterIndex : 0;

    $('storyDetailBox').innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
        <div>
          <h1 class="page-title">${escapeHtml(story.title)}</h1>
          <div class="story-meta" style="margin-top:6px;">
            <span>Tác giả: ${escapeHtml(story.author || 'Chưa rõ')}</span>
            <span>•</span>
            <span>${escapeHtml(story.category || 'Khác')}</span>
            <span>•</span>
            <span>${story.chapters.length} chương</span>
          </div>
        </div>
        <button class="btn btn-primary" id="btnDetailStartRead" type="button">
          ${prog ? `Đọc tiếp Chương ${currentChap + 1}` : 'Bắt đầu đọc'}
        </button>
      </div>
      <p style="margin-top:14px;color:var(--text-muted);font-size:14px;">${escapeHtml(story.description || '')}</p>
    `;

    $('btnDetailStartRead').onclick = () => openReader(story.id, currentChap);

    const extraBtns = [];
    if (!story.isSample && story.nextChapterUrl) {
      extraBtns.push(`<input type="number" id="loadMoreCount" class="input btn-sm" min="1" max="500" value="20" style="width:74px;display:inline-block;" title="Số chương tải thêm">`);
      extraBtns.push(`<button class="btn btn-sm btn-primary" id="btnLoadMoreDetail" type="button">Tải tiếp chương</button>`);
    }
    if (!story.isSample) {
      extraBtns.push(`<button class="btn btn-sm btn-danger" id="btnDeleteStory" type="button">Xóa truyện này</button>`);
    }
    $('detailExtraActions').innerHTML = `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">${extraBtns.join('')}</div>`;

    const loadMoreBtn = $('btnLoadMoreDetail');
    if (loadMoreBtn) {
      loadMoreBtn.onclick = () => {
        const count = Number($('loadMoreCount').value) || 20;
        loadMoreChaptersForStory(story, count, false);
      };
    }

    const delBtn = $('btnDeleteStory');
    if (delBtn) {
      delBtn.onclick = async () => {
        if (!confirm(`Xóa truyện "${story.title}" khỏi thư viện offline?`)) return;
        await window.AppStorage.deleteUserStory(story.id);
        showToast('Đã xóa truyện');
        await loadStories();
        switchView('library');
      };
    }

    $('chapterList').innerHTML = story.chapters.map((ch, idx) => `
      <div class="chapter-item ${prog && prog.chapterIndex === idx ? 'current' : ''}" data-chapter-idx="${idx}">
        <span>${escapeHtml(ch.title)}</span>
        <span style="font-size:12px;color:var(--text-muted);">Chương ${idx + 1}</span>
      </div>
    `).join('');

    renderStoryBookmarks(story.id);
    switchView('detail');
  }

  function renderStoryBookmarks(storyId) {
    const list = window.AppStorage.getBookmarks(storyId);
    const sec = $('bookmarkSection');
    const wrap = $('bookmarkList');
    if (!list.length) {
      sec.classList.add('hidden');
      return;
    }
    sec.classList.remove('hidden');
    wrap.innerHTML = list.map((bm) => `
      <div class="bookmark-item">
        <div class="bookmark-text" data-bm-chap="${bm.chapterIndex}" data-bm-para="${bm.paragraphIndex || 0}">
          <strong>${escapeHtml(bm.chapterTitle || `Chương ${bm.chapterIndex + 1}`)}</strong>
          <div style="color:var(--text-muted);margin-top:2px;">${escapeHtml((bm.snippet || '').slice(0, 100))}</div>
        </div>
        <button class="btn btn-sm btn-danger" data-del-bm="${escapeHtml(bm.id)}" type="button">Xóa</button>
      </div>
    `).join('');
  }

  function splitParagraphs(text) {
    return String(text || '')
      .split(/\r?\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
  }

  function openReader(storyId, chapterIndex, autoPlay = false) {
    const story = state.stories.find((s) => s.id === storyId);
    if (!story) return;
    const idx = Math.max(0, Math.min(chapterIndex, story.chapters.length - 1));

    state.activeStory = story;
    state.activeChapterIndex = idx;
    const chapter = story.chapters[idx];
    state.activeParagraphs = splitParagraphs(chapter.content);

    window.AppStorage.saveStoryProgress(story.id, idx, 0);

    $('readerStoryName').textContent = story.title;
    $('readerChapterTitle').textContent = chapter.title;
    $('readerContent').innerHTML = state.activeParagraphs
      .map((p, i) => `<p data-p-idx="${i}">${escapeHtml(p)}</p>`)
      .join('');

    $('btnPrevChapter').disabled = idx <= 0;
    const isLast = idx >= story.chapters.length - 1;
    if (isLast && story.nextChapterUrl) {
      $('btnNextChapter').disabled = false;
      $('btnNextChapter').textContent = 'Tải tiếp chương mới';
    } else {
      $('btnNextChapter').disabled = isLast;
      $('btnNextChapter').textContent = 'Chương tiếp theo';
    }

    switchView('reader');

    if (autoPlay) {
      startReadingTTS(0);
    }
  }

  async function loadMoreChaptersForStory(story, count = 20, openNextAfter = false) {
    if (!story || !story.nextChapterUrl || state.isLoadingMore) return;
    state.isLoadingMore = true;
    const prevLen = story.chapters.length;
    const btnDetail = $('btnLoadMoreDetail');
    const btnReaderNext = $('btnNextChapter');
    if (btnDetail) { btnDetail.disabled = true; btnDetail.textContent = 'Đang tải...'; }
    if (openNextAfter && btnReaderNext) { btnReaderNext.disabled = true; btnReaderNext.textContent = 'Đang tải chương mới...'; }

    try {
      const { chapters, stoppedReason, nextUrl } = await window.LinkImporter.crawlFromLinks({
        urls: [story.nextChapterUrl],
        maxChapters: count,
        proxyKey: story.proxyKey || 'allorigins',
        delayMs: 300,
        onProgress: (msg) => {
          if (btnDetail) btnDetail.textContent = msg;
          if (openNextAfter && btnReaderNext) btnReaderNext.textContent = msg;
        }
      });

      if (!chapters.length) {
        showToast(stoppedReason || 'Không tải thêm được chương mới.');
        return;
      }

      story.chapters.push(...chapters);
      story.nextChapterUrl = nextUrl || '';
      await window.AppStorage.saveUserStory(story);
      await loadStories();
      const updated = state.stories.find((s) => s.id === story.id) || story;
      showToast(`Đã tải thêm ${chapters.length} chương mới (Tổng: ${updated.chapters.length})`);

      if (openNextAfter) {
        openReader(updated.id, prevLen, false);
      } else if (state.currentView === 'detail') {
        openStoryDetail(updated.id);
      }
    } catch (err) {
      showToast(`Lỗi tải tiếp: ${err.message}`);
    } finally {
      state.isLoadingMore = false;
      if (btnDetail) { btnDetail.disabled = false; btnDetail.textContent = 'Tải tiếp chương'; }
      if (openNextAfter && btnReaderNext) {
        const isLast = state.activeChapterIndex >= (state.activeStory ? state.activeStory.chapters.length - 1 : 0);
        btnReaderNext.disabled = isLast && !(state.activeStory && state.activeStory.nextChapterUrl);
        btnReaderNext.textContent = isLast && state.activeStory && state.activeStory.nextChapterUrl ? 'Tải tiếp chương mới' : 'Chương tiếp theo';
      }
    }
  }

  function startReadingTTS(startIdx = 0) {
    if (!state.activeStory || !state.activeParagraphs.length) return;
    const chapter = state.activeStory.chapters[state.activeChapterIndex];
    $('playerBar').classList.remove('hidden');
    document.body.classList.add('player-active');
    $('playerTitle').textContent = `${chapter.title}`;
    window.TTSEngine.start(state.activeParagraphs, startIdx, {
      storyTitle: state.activeStory.title,
      chapterTitle: chapter.title
    });
  }

  function highlightParagraph(idx) {
    const nodes = $('readerContent').querySelectorAll('p');
    nodes.forEach((n, i) => {
      n.classList.toggle('speaking', i === idx);
      if (i === idx && state.currentView === 'reader') {
        n.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  }

  // Parse imported .txt into chapters
  function parseChaptersFromText(rawText) {
    const lines = rawText.split(/\r?\n/);
    const chapterRegex = /^\s*(?:chương|hồi|chapter|phần)\s+\d+.*$/i;
    const chapters = [];
    let currentTitle = 'Chương 1';
    let buffer = [];

    for (const line of lines) {
      if (chapterRegex.test(line.trim())) {
        if (buffer.join('\n').trim()) {
          chapters.push({ title: currentTitle, content: buffer.join('\n').trim() });
        }
        currentTitle = line.trim();
        buffer = [];
      } else {
        buffer.push(line);
      }
    }
    if (buffer.join('\n').trim()) {
      chapters.push({ title: currentTitle, content: buffer.join('\n').trim() });
    }
    return chapters.length ? chapters : [{ title: 'Chương 1', content: rawText.trim() }];
  }

  // Cultivation view & live listening time tracker
  function updateHomeRealmBadge() {
    if (!window.CultivationSystem) return;
    const stats = window.CultivationSystem.getStats();
    const info = window.CultivationSystem.calculateStatus(stats.totalSeconds);
    const btn = $('btnHomeRealm');
    if (btn) btn.textContent = info.label;
  }

  function renderCultivation() {
    if (!window.CultivationSystem) return;
    const cs = window.CultivationSystem;
    const stats = cs.getStats();
    const info = cs.calculateStatus(stats.totalSeconds);
    const todaySec = stats.dailyLog[cs.todayStr()] || 0;
    const activeDays = Object.keys(stats.dailyLog).filter((d) => stats.dailyLog[d] > 0).length;

    $('cultivationSummary').innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
        <div>
          <div class="continue-label">Cảnh giới hiện tại</div>
          <h2 class="page-title" style="margin-top:2px;">${escapeHtml(info.label)}</h2>
          <p class="story-meta" style="margin-top:6px;">
            <span>Tổng thời gian nghe: <strong>${escapeHtml(cs.formatDuration(stats.totalSeconds))}</strong> (${info.totalHours.toFixed(2)} giờ)</span>
          </p>
          <p class="story-meta" style="margin-top:4px;">
            <span>Hôm nay: <strong>${escapeHtml(cs.formatDuration(todaySec))}</strong></span>
            <span>•</span>
            <span>Số ngày tu luyện: <strong>${activeDays} ngày</strong></span>
          </p>
        </div>
        <span class="badge" style="font-size:13px;padding:4px 10px;">${info.realmPercent.toFixed(1)}% đại cảnh giới</span>
      </div>

      <div class="story-progress-bar" style="height:8px;margin-top:14px;">
        <div class="story-progress-fill" style="width:${info.realmPercent.toFixed(1)}%"></div>
      </div>

      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-top:10px;font-size:13px;color:var(--text-muted);">
        <span>Lên tầng tiếp theo: còn <strong>${escapeHtml(cs.formatHours(info.hoursToNextStage))}</strong></span>
        <span>Đột phá <strong>${escapeHtml(info.nextRealmName)}</strong>: còn <strong>${escapeHtml(cs.formatHours(info.hoursToBreakthrough))}</strong></span>
      </div>
    `;

    let acc = 0;
    $('realmRoadmap').innerHTML = cs.REALMS.map((r, i) => {
      const startH = acc;
      acc += r.hours;
      const perStage = (r.hours / 9).toFixed(1);
      let statusText = 'Chưa đạt';
      let badgeStyle = '';
      if (info.totalHours >= acc) {
        statusText = 'Đã viên mãn';
        badgeStyle = 'background:var(--accent-soft);color:var(--accent);border-color:var(--accent);';
      } else if (i === info.realmIndex) {
        statusText = `Đang tu (Tầng ${info.stage}/9)`;
        badgeStyle = 'background:var(--accent);color:var(--gold);border-color:var(--gold-dim);';
      }
      return `
        <div class="dict-row">
          <div>
            <strong>${i + 1}. ${escapeHtml(r.name)}</strong>
            <span class="dict-arrow">•</span>
            <span>${r.hours.toLocaleString('vi-VN')} giờ (9 tầng, ~${perStage}h/tầng)</span>
          </div>
          <span class="badge" style="${badgeStyle}">${statusText}</span>
        </div>
      `;
    }).join('');
  }

  // Track real listening time every 5 seconds while TTS is actively playing
  setInterval(() => {
    if (!window.TTSEngine || !window.CultivationSystem) return;
    const st = window.TTSEngine.getState();
    if (st.isPlaying && !st.isPaused) {
      window.CultivationSystem.addListenSeconds(5);
      updateHomeRealmBadge();
      if (state.currentView === 'cultivation') renderCultivation();
    }
  }, 5000);

  // Dictionary view
  function renderDictionary() {
    const list = window.AppStorage.getDictionary();
    const el = $('dictList');
    if (!list.length) {
      el.innerHTML = '<div class="empty-state">Chưa có quy tắc nào.</div>';
      return;
    }
    el.innerHTML = list.map((item, idx) => `
      <div class="dict-row">
        <div>
          <strong>${escapeHtml(item.from)}</strong>
          <span class="dict-arrow">&rarr;</span>
          <span>${escapeHtml(item.to)}</span>
        </div>
        <button class="btn btn-sm btn-danger" data-del-dict="${idx}" type="button">Xóa</button>
      </div>
    `).join('');
  }

  // Populate Web Speech voices & auto-detect Android / iOS device voice
  function initVoices() {
    const platform = window.TTSEngine.detectPlatform();
    document.documentElement.setAttribute('data-os', platform);
    const platformLabel = platform === 'ios' ? 'iOS (iPhone/iPad)' : platform === 'android' ? 'Android' : 'Máy tính';

    window.TTSEngine.loadVoices((voices) => {
      const sel = $('voiceSelect');
      const hint = $('deviceVoiceHint');
      const best = window.TTSEngine.pickBestDeviceVoice(voices, platform);

      if (!voices.length) {
        sel.innerHTML = '<option value="">Tự động theo máy (Mặc định)</option>';
        if (hint) hint.textContent = `Thiết bị: ${platformLabel} — Sử dụng dữ liệu giọng nói mặc định của hệ thống.`;
        return;
      }

      const sorted = [...voices].sort((a, b) => {
        const aVi = (a.lang || '').toLowerCase().startsWith('vi') ? 0 : 1;
        const bVi = (b.lang || '').toLowerCase().startsWith('vi') ? 0 : 1;
        if (aVi !== bVi) return aVi - bVi;
        return (b.localService ? 1 : 0) - (a.localService ? 1 : 0);
      });

      const autoLabel = best
        ? `Tự động chọn theo máy (${best.name} - ${best.lang})`
        : 'Tự động chọn giọng tiếng Việt trên máy';

      sel.innerHTML = `<option value="">${escapeHtml(autoLabel)}</option>` + sorted
        .map((v) => {
          const tag = v.localService ? ' [Trên máy]' : '';
          return `<option value="${escapeHtml(v.voiceURI)}">${escapeHtml(v.name)} (${escapeHtml(v.lang)})${tag}</option>`;
        })
        .join('');

      const s = window.AppStorage.getSettings();
      if (s.voiceURI && sorted.some((v) => v.voiceURI === s.voiceURI)) {
        sel.value = s.voiceURI;
      } else {
        sel.value = '';
      }

      if (hint) {
        const active = window.TTSEngine.getSelectedVoice();
        hint.textContent = active
          ? `Thiết bị: ${platformLabel} — Đang dùng giọng: ${active.name} (${active.lang})${active.localService ? ' • Dữ liệu trên máy' : ''}.`
          : `Thiết bị: ${platformLabel}.`;
      }
    });
  }

  // Event bindings
  function bindEvents() {
    $('btnHome').onclick = () => switchView('library');
    $('btnGoImport').onclick = () => switchView('import');
    if ($('btnHomeRealm')) $('btnHomeRealm').onclick = () => { renderCultivation(); switchView('cultivation'); };
    if ($('btnOpenGuideFromCult')) $('btnOpenGuideFromCult').onclick = () => switchView('guide');
    $('btnBackLibrary').onclick = () => {
      renderLibrary();
      switchView('library');
    };
    $('btnBackDetail').onclick = () => {
      if (state.activeStory) openStoryDetail(state.activeStory.id);
      else switchView('library');
    };

    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.onclick = () => {
        const v = btn.dataset.view;
        if (v === 'library') { updateHomeRealmBadge(); renderLibrary(); }
        if (v === 'cultivation') renderCultivation();
        if (v === 'dictionary') renderDictionary();
        switchView(v);
      };
    });

    $('searchInput').oninput = renderLibrary;
    $('categoryFilter').onchange = renderLibrary;

    $('libraryTabs').onclick = (e) => {
      const btn = e.target.closest('[data-lib-tab]');
      if (!btn) return;
      state.libraryTab = btn.dataset.libTab;
      $('libraryTabs').querySelectorAll('.pill-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderLibrary();
    };

    $('storyGrid').onclick = (e) => {
      const favBtn = e.target.closest('[data-toggle-fav]');
      if (favBtn) {
        const added = window.AppStorage.toggleFavorite(favBtn.dataset.toggleFav);
        showToast(added ? 'Đã thêm vào Yêu thích' : 'Đã bỏ Yêu thích');
        renderLibrary();
        return;
      }
      const openEl = e.target.closest('[data-open-story]');
      if (openEl) {
        openStoryDetail(openEl.dataset.openStory);
        return;
      }
      const readEl = e.target.closest('[data-read-story]');
      if (readEl) {
        const id = readEl.dataset.readStory;
        const prog = window.AppStorage.getStoryProgress(id);
        openReader(id, prog ? prog.chapterIndex : 0, false);
        return;
      }
      const listenEl = e.target.closest('[data-listen-story]');
      if (listenEl) {
        const id = listenEl.dataset.listenStory;
        const prog = window.AppStorage.getStoryProgress(id);
        openReader(id, prog ? prog.chapterIndex : 0, true);
      }
    };

    $('bookmarkList').onclick = (e) => {
      const delBtn = e.target.closest('[data-del-bm]');
      if (delBtn && state.activeStory) {
        window.AppStorage.deleteBookmark(delBtn.dataset.delBm);
        renderStoryBookmarks(state.activeStory.id);
        return;
      }
      const openBm = e.target.closest('[data-bm-chap]');
      if (openBm && state.activeStory) {
        openReader(state.activeStory.id, Number(openBm.dataset.bmChap));
      }
    };

    $('btnAddBookmark').onclick = () => {
      if (!state.activeStory) return;
      const ch = state.activeStory.chapters[state.activeChapterIndex];
      const ttsSt = window.TTSEngine.getState();
      const pIdx = ttsSt.isPlaying ? ttsSt.currentIndex : 0;
      const snippet = state.activeParagraphs[pIdx] || ch.title;
      window.AppStorage.addBookmark({
        storyId: state.activeStory.id,
        chapterIndex: state.activeChapterIndex,
        paragraphIndex: pIdx,
        chapterTitle: ch.title,
        snippet
      });
      showToast(`Đã lưu dấu: ${ch.title}`);
    };

    $('chapterList').onclick = (e) => {
      const item = e.target.closest('[data-chapter-idx]');
      if (item && state.activeStory) {
        openReader(state.activeStory.id, Number(item.dataset.chapterIdx));
      }
    };

    // Click any paragraph to start TTS from there
    $('readerContent').onclick = (e) => {
      const p = e.target.closest('p[data-p-idx]');
      if (p) startReadingTTS(Number(p.dataset.pIdx));
    };

    $('btnReadListen').onclick = () => startReadingTTS(0);
    $('btnPrevChapter').onclick = () => {
      if (state.activeStory && state.activeChapterIndex > 0) {
        window.TTSEngine.stop(false);
        openReader(state.activeStory.id, state.activeChapterIndex - 1);
      }
    };
    $('btnNextChapter').onclick = () => {
      if (!state.activeStory) return;
      if (state.activeChapterIndex + 1 < state.activeStory.chapters.length) {
        window.TTSEngine.stop(false);
        openReader(state.activeStory.id, state.activeChapterIndex + 1);
      } else if (state.activeStory.nextChapterUrl) {
        window.TTSEngine.stop(false);
        loadMoreChaptersForStory(state.activeStory, 20, true);
      }
    };

    // Font size & theme in reader
    $('btnFontDec').onclick = () => {
      const s = window.AppStorage.getSettings();
      window.AppStorage.saveSettings({ fontSize: Math.max(14, s.fontSize - 2) });
      applySettings();
    };
    $('btnFontInc').onclick = () => {
      const s = window.AppStorage.getSettings();
      window.AppStorage.saveSettings({ fontSize: Math.min(30, s.fontSize + 2) });
      applySettings();
    };
    $('readerThemeSelect').onchange = (e) => {
      window.AppStorage.saveSettings({ theme: e.target.value });
      applySettings();
    };

    // Import from URL (LinkImporter)
    let fetchAbortCtrl = null;
    $('btnFetchLinks').onclick = async () => {
      const raw = $('linkUrls').value.trim();
      const urls = raw.split(/\r?\n/).map((u) => u.trim()).filter((u) => /^https?:\/\//i.test(u));
      if (!urls.length) {
        showToast('Vui lòng nhập ít nhất 1 link bắt đầu bằng http:// hoặc https://');
        return;
      }

      const maxChapters = Number($('linkMaxChapters').value) || 5;
      const proxyKey = $('linkProxy').value;

      fetchAbortCtrl = new AbortController();
      $('btnFetchLinks').disabled = true;
      $('btnCancelFetch').classList.remove('hidden');
      $('fetchStatus').textContent = 'Đang kết nối...';

      try {
        const { chapters, stoppedReason, nextUrl } = await window.LinkImporter.crawlFromLinks({
          urls,
          maxChapters,
          proxyKey,
          delayMs: 300,
          signal: fetchAbortCtrl.signal,
          onProgress: (msg) => { $('fetchStatus').textContent = msg; }
        });

        if (!chapters.length) {
          $('fetchStatus').textContent = stoppedReason || 'Không tách được nội dung chương (trang có thể chặn proxy hoặc cấu trúc khác).';
          return;
        }

        state.pendingNextUrl = nextUrl || '';
        state.pendingProxyKey = proxyKey;

        const formatted = window.LinkImporter.formatChaptersToTxt(chapters);
        $('impContent').value = formatted;
        if (!$('impTitle').value.trim()) {
          $('impTitle').value = chapters[0].title.replace(/^chương\s*\d+[:\-\s]*/i, '').trim() || 'Truyện từ Link';
        }
        const suffix = stoppedReason ? ` (${stoppedReason})` : '';
        $('fetchStatus').textContent = `Đã giữ lại ${chapters.length} chương${suffix}. Bạn có thể bấm "Lưu vào thư viện" hoặc "Tải xuống file .txt".`;
        showToast(`Đã lấy ${chapters.length} chương`);
      } catch (err) {
        $('fetchStatus').textContent = `Lỗi tải trang: ${err.message}. Hãy thử đổi cổng CORS Proxy khác.`;
      } finally {
        $('btnFetchLinks').disabled = false;
        $('btnCancelFetch').classList.add('hidden');
        fetchAbortCtrl = null;
      }
    };

    $('btnCancelFetch').onclick = () => {
      if (fetchAbortCtrl) fetchAbortCtrl.abort();
    };

    $('btnExportTxt').onclick = () => {
      const content = $('impContent').value.trim();
      if (!content) {
        showToast('Chưa có nội dung để xuất file .txt');
        return;
      }
      const title = $('impTitle').value.trim() || 'truyen';
      const chapters = parseChaptersFromText(content);
      window.LinkImporter.downloadAsTxt(title, chapters);
      showToast(`Đã xuất file ${title}.txt (${chapters.length} chương)`);
    };

    // Import form (.txt and .epub)
    $('impFile').onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (/\.epub$/i.test(file.name)) {
        try {
          showToast('Đang giải nén file EPUB...');
          const parsed = await window.EpubImporter.parseEpubFile(file);
          if (!$('impTitle').value.trim()) $('impTitle').value = parsed.title;
          if (!$('impAuthor').value.trim()) $('impAuthor').value = parsed.author;
          $('impContent').value = window.LinkImporter.formatChaptersToTxt(parsed.chapters);
          showToast(`Đã nạp EPUB "${parsed.title}" (${parsed.chapters.length} chương)`);
        } catch (err) {
          showToast(`Lỗi đọc EPUB: ${err.message}`);
        }
        return;
      }
      if (!$('impTitle').value.trim()) {
        $('impTitle').value = file.name.replace(/\.txt$/i, '');
      }
      const reader = new FileReader();
      reader.onload = () => {
        $('impContent').value = reader.result || '';
        showToast('Đã nạp nội dung từ file .txt');
      };
      reader.readAsText(file, 'utf-8');
    };

    $('importForm').onsubmit = async (e) => {
      e.preventDefault();
      const title = $('impTitle').value.trim();
      const content = $('impContent').value.trim();
      if (!title || !content) return;

      const chapters = parseChaptersFromText(content);
      const newStory = {
        id: 'user-' + Date.now(),
        title,
        author: $('impAuthor').value.trim() || 'Tác giả',
        category: $('impCategory').value.trim() || 'Tự thêm',
        description: $('impDesc').value.trim() || `Truyện nhập từ người dùng (${chapters.length} chương).`,
        isSample: false,
        nextChapterUrl: state.pendingNextUrl || '',
        proxyKey: state.pendingProxyKey || 'allorigins',
        chapters
      };

      state.pendingNextUrl = '';
      await window.AppStorage.saveUserStory(newStory);
      e.target.reset();
      $('impCategory').value = 'Tự thêm';
      showToast(`Đã lưu "${title}" (${chapters.length} chương)`);
      await loadStories();
      openStoryDetail(newStory.id);
    };

    // Dictionary form
    $('dictForm').onsubmit = (e) => {
      e.preventDefault();
      const from = $('dictFrom').value.trim();
      const to = $('dictTo').value.trim();
      if (!from) return;
      const list = window.AppStorage.getDictionary();
      list.unshift({ from, to });
      window.AppStorage.saveDictionary(list);
      e.target.reset();
      renderDictionary();
      showToast('Đã thêm quy tắc từ điển');
    };

    $('dictList').onclick = (e) => {
      const btn = e.target.closest('[data-del-dict]');
      if (!btn) return;
      const list = window.AppStorage.getDictionary();
      list.splice(Number(btn.dataset.delDict), 1);
      window.AppStorage.saveDictionary(list);
      renderDictionary();
    };

    // Settings
    $('ttsProviderSelect').onchange = (e) => {
      window.AppStorage.saveSettings({ ttsProvider: e.target.value });
      applySettings();
    };
    $('googleCloudApiKey').onchange = (e) => window.AppStorage.saveSettings({ googleCloudApiKey: e.target.value.trim() });
    $('googleCloudVoice').onchange = (e) => window.AppStorage.saveSettings({ googleCloudVoice: e.target.value });
    $('azureApiKey').onchange = (e) => window.AppStorage.saveSettings({ azureApiKey: e.target.value.trim() });
    $('azureRegion').onchange = (e) => window.AppStorage.saveSettings({ azureRegion: e.target.value.trim() || 'eastasia' });
    $('azureVoice').onchange = (e) => window.AppStorage.saveSettings({ azureVoice: e.target.value });
    $('openaiApiKey').onchange = (e) => window.AppStorage.saveSettings({ openaiApiKey: e.target.value.trim() });
    $('openaiVoice').onchange = (e) => window.AppStorage.saveSettings({ openaiVoice: e.target.value });
    $('fptApiKey').onchange = (e) => window.AppStorage.saveSettings({ fptApiKey: e.target.value.trim() });
    $('fptVoice').onchange = (e) => window.AppStorage.saveSettings({ fptVoice: e.target.value });
    $('voiceSelect').onchange = (e) => {
      window.AppStorage.saveSettings({ voiceURI: e.target.value });
      const active = window.TTSEngine.getSelectedVoice();
      const platform = window.TTSEngine.detectPlatform();
      const platformLabel = platform === 'ios' ? 'iOS (iPhone/iPad)' : platform === 'android' ? 'Android' : 'Máy tính';
      const hint = $('deviceVoiceHint');
      if (hint && active) {
        hint.textContent = `Thiết bị: ${platformLabel} — Đang dùng giọng: ${active.name} (${active.lang})${active.localService ? ' • Dữ liệu trên máy' : ''}.`;
      }
    };

    // Backup & Restore JSON
    $('btnExportBackup').onclick = async () => {
      const data = await window.AppStorage.exportBackup();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `audiotruyen-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Đã xuất file sao lưu JSON');
    };

    $('importBackupFile').onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        await window.AppStorage.importBackup(data);
        applySettings();
        await loadStories();
        renderDictionary();
        showToast('Đã khôi phục dữ liệu thành công');
      } catch (err) {
        showToast(`Lỗi khôi phục: ${err.message}`);
      }
      e.target.value = '';
    };

    // Keyboard shortcuts (desktop)
    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (state.currentView !== 'reader') return;
      if (e.code === 'Space') {
        e.preventDefault();
        const st = window.TTSEngine.getState();
        if (st.total > 0) window.TTSEngine.toggle();
        else startReadingTTS(0);
      } else if (e.code === 'ArrowLeft') {
        $('btnPrevChapter').click();
      } else if (e.code === 'ArrowRight') {
        $('btnNextChapter').click();
      }
    });
    $('rateRange').oninput = (e) => {
      window.AppStorage.saveSettings({ rate: Number(e.target.value) });
      applySettings();
    };
    $('autoNextChapter').onchange = (e) => window.AppStorage.saveSettings({ autoNext: e.target.checked });
    $('expressiveMode').onchange = (e) => window.AppStorage.saveSettings({ expressiveMode: e.target.checked });
    $('keepScreenOn').onchange = (e) => window.AppStorage.saveSettings({ keepScreenOn: e.target.checked });
    $('themeSelect').onchange = (e) => {
      window.AppStorage.saveSettings({ theme: e.target.value });
      applySettings();
    };
    $('fontSelect').onchange = (e) => {
      window.AppStorage.saveSettings({ font: e.target.value });
      applySettings();
    };
    $('ambientSelect').onchange = (e) => {
      window.AppStorage.saveSettings({ ambient: e.target.value });
      applySettings();
    };
    $('ambientVolume').oninput = (e) => {
      window.AppStorage.saveSettings({ ambientVolume: Number(e.target.value) });
      applySettings();
    };
    $('customAudioFile').onchange = (e) => {
      const file = e.target.files[0];
      if (file) {
        window.AmbientPlayer.setCustomFile(file);
        showToast('Đã nạp nhạc nền tùy chọn');
      }
    };

    // Bottom Player controls
    $('btnPlayerToggle').onclick = () => window.TTSEngine.toggle();
    $('btnPlayerPrev').onclick = () => window.TTSEngine.prev();
    $('btnPlayerNext').onclick = () => window.TTSEngine.next();
    if ($('btnPlayerPrevChap')) {
      $('btnPlayerPrevChap').onclick = () => {
        if (state.activeStory && state.activeChapterIndex > 0) {
          window.TTSEngine.stop(false);
          openReader(state.activeStory.id, state.activeChapterIndex - 1, true);
        }
      };
    }
    if ($('btnPlayerNextChap')) {
      $('btnPlayerNextChap').onclick = () => {
        if (state.activeStory && state.activeChapterIndex + 1 < state.activeStory.chapters.length) {
          window.TTSEngine.stop(false);
          openReader(state.activeStory.id, state.activeChapterIndex + 1, true);
        }
      };
    }
    $('btnPlayerStop').onclick = () => {
      window.TTSEngine.stop(true);
      $('playerBar').classList.add('hidden');
      document.body.classList.remove('player-active');
      $('sleepTimer').value = '0';
    };
    $('playerRate').onchange = (e) => {
      window.AppStorage.saveSettings({ rate: Number(e.target.value) });
      applySettings();
      const st = window.TTSEngine.getState();
      if (st.isPlaying && !st.isPaused) window.TTSEngine.resume();
    };
    $('sleepTimer').onchange = (e) => {
      const mins = Number(e.target.value);
      window.TTSEngine.setSleepTimer(mins);
      showToast(mins > 0 ? `Đã hẹn giờ tắt sau ${mins} phút` : 'Đã tắt hẹn giờ');
    };

    // TTS callbacks
    window.TTSEngine.setCallbacks({
      onParagraphChange: (idx) => {
        highlightParagraph(idx);
        if (state.activeStory) {
          window.AppStorage.saveStoryProgress(state.activeStory.id, state.activeChapterIndex, idx);
        }
      },
      onStateChange: ({ isPlaying, isPaused, currentIndex, total }) => {
        const playingNow = isPlaying && !isPaused;
        const iconPlay = $('iconPlay');
        const iconPause = $('iconPause');
        if (iconPlay && iconPause) {
          iconPlay.classList.toggle('hidden', playingNow);
          iconPause.classList.toggle('hidden', !playingNow);
        }
        const pct = total > 0 ? Math.min(100, Math.round(((currentIndex + 1) / total) * 100)) : 0;
        const fill = $('playerProgressFill');
        if (fill) fill.style.width = `${pct}%`;
        if ($('playerProgLeft')) $('playerProgLeft').textContent = `Đoạn ${Math.min(currentIndex + 1, total)}`;
        if ($('playerProgRight')) $('playerProgRight').textContent = `${total} đoạn`;

        const timerInfo = state.sleepLeftMin > 0 ? ` • Tắt sau ${state.sleepLeftMin}p` : '';
        const author = state.activeStory ? state.activeStory.author : '';
        if (playingNow) {
          $('playerStatus').textContent = `${author ? `Tác giả: ${author} • ` : ''}Đang phát${timerInfo}`;
        } else if (isPaused) {
          $('playerStatus').textContent = `${author ? `Tác giả: ${author} • ` : ''}Đang tạm dừng`;
        } else {
          $('playerStatus').textContent = 'Đã dừng';
        }
      },
      onChapterEnd: () => {
        const s = window.AppStorage.getSettings();
        if (s.autoNext && state.activeStory && state.activeChapterIndex + 1 < state.activeStory.chapters.length) {
          openReader(state.activeStory.id, state.activeChapterIndex + 1, true);
        }
      },
      onSleepTick: (leftMin) => {
        state.sleepLeftMin = leftMin;
      },
      onError: (msg) => {
        showToast(msg);
      }
    });
  }

  // Mobile PWA Install Popup (10 seconds after unlock on Android / iOS)
  let deferredInstallPrompt = null;
  let pwaTimerStarted = false;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
  });

  function scheduleMobileInstallPopup() {
    if (pwaTimerStarted) return;
    const platform = window.TTSEngine.detectPlatform();
    if (platform !== 'android' && platform !== 'ios') return;

    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    if (isStandalone) return;
    if (localStorage.getItem('audiotruyen_pwa_dismissed') === '1') return;

    pwaTimerStarted = true;
    setTimeout(() => {
      if (document.body.classList.contains('locked')) return;
      const modal = $('pwaInstallModal');
      const desc = $('pwaModalDesc');
      const btnNow = $('btnPwaInstallNow');
      if (!modal || !desc) return;

      if (platform === 'ios') {
        desc.textContent = 'Trên iPhone/iPad: Bấm nút Chia sẻ (Share) ở thanh dưới Safari, sau đó chọn "Thêm vào màn hình chính" để nghe truyện toàn màn hình như ứng dụng thật.';
        if (btnNow) btnNow.classList.add('hidden');
      } else {
        if (deferredInstallPrompt) {
          desc.textContent = 'Cài đặt AudioTruyen về màn hình chính Android để mở nhanh, đọc và nghe truyện toàn màn hình mượt mà hơn.';
          if (btnNow) btnNow.classList.remove('hidden');
        } else {
          desc.textContent = 'Trên Android: Bấm biểu tượng Menu (⋮) ở góc trên trình duyệt, sau đó chọn "Cài đặt ứng dụng" hoặc "Thêm vào màn hình chính".';
          if (btnNow) btnNow.classList.add('hidden');
        }
      }
      modal.classList.remove('hidden');
    }, 10000);
  }

  $('btnPwaInstallNow').onclick = async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    try { await deferredInstallPrompt.userChoice; } catch {}
    deferredInstallPrompt = null;
    $('pwaInstallModal').classList.add('hidden');
  };
  $('btnPwaLater').onclick = () => $('pwaInstallModal').classList.add('hidden');
  $('btnPwaDismiss').onclick = () => {
    localStorage.setItem('audiotruyen_pwa_dismissed', '1');
    $('pwaInstallModal').classList.add('hidden');
  };

  window.addEventListener('audiotruyen:unlocked', scheduleMobileInstallPopup);
  if (!document.body.classList.contains('locked')) {
    scheduleMobileInstallPopup();
  }

  // Register Service Worker & show update popup when a new version is available
  let waitingSw = null;
  function showUpdateModal(worker) {
    waitingSw = worker;
    const modal = $('pwaUpdateModal');
    if (modal) modal.classList.remove('hidden');
  }

  if ($('btnPwaUpdateNow')) {
    $('btnPwaUpdateNow').onclick = () => {
      if (waitingSw) {
        waitingSw.postMessage({ type: 'SKIP_WAITING' });
      } else {
        window.location.reload();
      }
    };
  }
  if ($('btnPwaUpdateLater')) {
    $('btnPwaUpdateLater').onclick = () => $('pwaUpdateModal').classList.add('hidden');
  }

  if ('serviceWorker' in navigator) {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) {
          showUpdateModal(reg.waiting);
        }
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              showUpdateModal(newWorker);
            }
          });
        });

        // Re-check for updates whenever user returns to the app
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            reg.update().catch(() => {});
          }
        });
      }).catch(() => {});
    });
  }

  // Init
  applySettings();
  initVoices();
  bindEvents();
  initBackNavigation();
  updateHomeRealmBadge();
  renderCultivation();
  loadStories();
})();
