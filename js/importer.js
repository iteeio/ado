window.LinkImporter = (function () {
  const PROXIES = {
    allorigins: (url) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
    corsproxy: (url) => `https://corsproxy.io/?${encodeURIComponent(url)}`,
    direct: (url) => url
  };

  async function fetchHtml(url, proxyKey = 'allorigins', signal) {
    const builder = PROXIES[proxyKey] || PROXIES.allorigins;
    const target = builder(url);
    const res = await fetch(target, { signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} khi tải ${url}`);
    }
    return await res.text();
  }

  function cleanNode(root) {
    const clone = root.cloneNode(true);
    const removeSelectors = [
      'script', 'style', 'noscript', 'iframe', 'svg', 'form', 'button',
      'nav', 'header', 'footer', 'aside', '.ads', '.ad', '[class*="ads"]',
      '[id*="ads"]', '[class*="banner"]', '[class*="comment"]', '[class*="share"]'
    ];
    removeSelectors.forEach((sel) => {
      clone.querySelectorAll(sel).forEach((el) => el.remove());
    });
    return clone;
  }

  function htmlToParagraphs(el) {
    // Replace <br> and block tags with newlines for clean paragraph separation
    const html = el.innerHTML
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6])>/gi, '\n\n');
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    const text = (tmp.textContent || '')
      .replace(/\u00a0/g, ' ')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    return text.join('\n\n');
  }

  function findBestContentNode(doc) {
    const prioritySelectors = [
      '#chapter-c',
      '.chapter-c',
      '.chapter-content',
      '#chapter-content',
      '.reading-content',
      '.truyen',
      '#vungdoc',
      '.box-chap',
      'article'
    ];

    for (const sel of prioritySelectors) {
      const found = doc.querySelector(sel);
      if (found && (found.textContent || '').trim().length > 200) {
        return found;
      }
    }

    // Fallback: score divs/sections by text length
    let bestEl = doc.body;
    let bestScore = 0;
    doc.querySelectorAll('div, section, main').forEach((el) => {
      const textLen = (el.textContent || '').trim().length;
      const pCount = el.querySelectorAll('p, br').length;
      const linkLen = Array.from(el.querySelectorAll('a'))
        .reduce((sum, a) => sum + (a.textContent || '').trim().length, 0);
      if (textLen < 200) return;
      const linkRatio = linkLen / Math.max(1, textLen);
      if (linkRatio > 0.35) return;
      const score = textLen + pCount * 40;
      if (score > bestScore && textLen < 250000) {
        bestScore = score;
        bestEl = el;
      }
    });
    return bestEl;
  }

  function findNextChapterUrl(doc, baseUrl) {
    const directSelectors = [
      'a#next_chap',
      'a.next_chap',
      'a.next-chap',
      'a[rel="next"]',
      'a.btn-next'
    ];
    for (const sel of directSelectors) {
      const a = doc.querySelector(sel);
      if (a && a.getAttribute('href') && !a.classList.contains('disabled')) {
        try {
          const resolved = new URL(a.getAttribute('href'), baseUrl).href;
          if (resolved !== baseUrl && resolved.startsWith('http')) return resolved;
        } catch {}
      }
    }

    const nextTextRegex = /(chương\s*(tiếp|sau)|tập\s*(tiếp|sau)|next\s*chapter|tiếp\s*theo)/i;
    const links = Array.from(doc.querySelectorAll('a[href]'));
    for (const a of links) {
      const txt = (a.textContent || '').trim();
      const href = a.getAttribute('href') || '';
      if (!href || href.startsWith('#') || href.startsWith('javascript:')) continue;
      if (nextTextRegex.test(txt)) {
        try {
          const resolved = new URL(href, baseUrl).href;
          if (resolved !== baseUrl && resolved.startsWith('http')) return resolved;
        } catch {}
      }
    }
    return null;
  }

  function extractChapterFromHtml(html, baseUrl, fallbackIndex = 1) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');

    const titleEl = doc.querySelector('.chapter-title, h1, h2');
    const rawTitle = (titleEl ? titleEl.textContent : doc.title || '').trim();
    const title = rawTitle || `Chương ${fallbackIndex}`;

    const contentNode = findBestContentNode(doc);
    const cleaned = cleanNode(contentNode);
    const content = htmlToParagraphs(cleaned);
    const nextUrl = findNextChapterUrl(doc, baseUrl);

    return { title, content, nextUrl };
  }

  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const t = setTimeout(resolve, ms);
      if (signal) {
        signal.addEventListener('abort', () => {
          clearTimeout(t);
          reject(new DOMException('Aborted', 'AbortError'));
        }, { once: true });
      }
    });
  }

  async function crawlFromLinks({ urls, maxChapters = 20, proxyKey = 'allorigins', delayMs = 300, onProgress, signal }) {
    const chapters = [];
    const visited = new Set();
    let stoppedReason = '';
    let lastUrl = '';

    // Case 1: User pasted multiple URLs (1 per line)
    if (urls.length > 1) {
      for (let i = 0; i < urls.length; i++) {
        if (signal && signal.aborted) {
          stoppedReason = 'Người dùng đã dừng.';
          break;
        }
        const url = urls[i];
        lastUrl = url;
        try {
          if (i > 0 && delayMs > 0) await sleep(delayMs, signal);
          if (onProgress) onProgress(`Đang tải ${i + 1}/${urls.length} (đã xong ${chapters.length} chương)...`);
          const html = await fetchHtml(url, proxyKey, signal);
          const extracted = extractChapterFromHtml(html, url, i + 1);
          if (extracted.content) {
            chapters.push({ title: extracted.title, content: extracted.content });
          }
        } catch (err) {
          stoppedReason = err.name === 'AbortError'
            ? 'Người dùng đã dừng.'
            : `Dừng tại link ${i + 1} do lỗi: ${err.message}`;
          break;
        }
      }
      return { chapters, stoppedReason, lastUrl };
    }

    // Case 2: Single starting URL -> follow "Next chapter" up to maxChapters
    let currentUrl = urls[0];
    const limit = Math.max(1, Math.min(2000, Number(maxChapters) || 1));

    for (let i = 0; i < limit && currentUrl; i++) {
      if (signal && signal.aborted) {
        stoppedReason = 'Người dùng đã dừng.';
        break;
      }
      if (visited.has(currentUrl)) break;
      visited.add(currentUrl);
      lastUrl = currentUrl;

      try {
        if (i > 0 && delayMs > 0) await sleep(delayMs, signal);
        if (onProgress) onProgress(`Đang tải chương ${i + 1}/${limit} (đã xong ${chapters.length} chương)...`);
        const html = await fetchHtml(currentUrl, proxyKey, signal);
        const extracted = extractChapterFromHtml(html, currentUrl, i + 1);
        if (extracted.content) {
          chapters.push({ title: extracted.title, content: extracted.content });
        }
        currentUrl = extracted.nextUrl;
        lastUrl = currentUrl || lastUrl;
      } catch (err) {
        stoppedReason = err.name === 'AbortError'
          ? 'Người dùng đã dừng.'
          : `Dừng ở chương ${i + 1} do lỗi: ${err.message}`;
        break;
      }
    }

    return { chapters, stoppedReason, lastUrl };
  }

  function formatChaptersToTxt(chapters) {
    return chapters
      .map((ch, idx) => {
        const heading = /^\s*(?:chương|hồi|chapter|phần)\s+\d+/i.test(ch.title)
          ? ch.title
          : `Chương ${idx + 1}: ${ch.title}`;
        return `${heading}\n\n${ch.content}`;
      })
      .join('\n\n\n');
  }

  function downloadAsTxt(filename, chapters) {
    const text = formatChaptersToTxt(chapters);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = (filename || 'truyen').replace(/[\\/:*?"<>|]/g, '_').trim();
    a.download = `${safeName}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return {
    crawlFromLinks,
    formatChaptersToTxt,
    downloadAsTxt
  };
})();
