window.EpubImporter = (function () {
  // Minimal pure-JS ZIP reader using browser native DecompressionStream('deflate-raw')
  async function unzipEntries(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    const decoder = new TextDecoder('utf-8');

    // Find End of Central Directory (EOCD) signature 0x06054b50
    let eocdOffset = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) throw new Error('File EPUB không hợp lệ (không tìm thấy cấu trúc ZIP).');

    const cdCount = view.getUint16(eocdOffset + 10, true);
    let offset = view.getUint32(eocdOffset + 16, true);
    const files = new Map();

    for (let i = 0; i < cdCount; i++) {
      if (view.getUint32(offset, true) !== 0x02014b50) break;
      const compression = view.getUint16(offset + 10, true);
      const compSize = view.getUint32(offset + 20, true);
      const nameLen = view.getUint16(offset + 28, true);
      const extraLen = view.getUint16(offset + 30, true);
      const commentLen = view.getUint16(offset + 32, true);
      const localHeaderOffset = view.getUint32(offset + 42, true);

      const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
      offset += 46 + nameLen + extraLen + commentLen;

      if (name.endsWith('/')) continue;

      const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
      const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      const rawData = bytes.subarray(dataStart, dataStart + compSize);

      files.set(name, { compression, rawData });
    }
    return files;
  }

  async function readTextEntry(files, path) {
    const entry = files.get(path);
    if (!entry) return null;
    let outBytes;
    if (entry.compression === 0) {
      outBytes = entry.rawData;
    } else if (entry.compression === 8) {
      if (typeof DecompressionStream === 'undefined') {
        throw new Error('Trình duyệt không hỗ trợ DecompressionStream để giải nén EPUB.');
      }
      const ds = new DecompressionStream('deflate-raw');
      const stream = new Blob([entry.rawData]).stream().pipeThrough(ds);
      const buf = await new Response(stream).arrayBuffer();
      outBytes = new Uint8Array(buf);
    } else {
      return null;
    }
    return new TextDecoder('utf-8').decode(outBytes);
  }

  function resolvePath(baseDir, relPath) {
    const cleanRel = decodeURIComponent(relPath.split('#')[0]);
    if (!baseDir) return cleanRel;
    const parts = (baseDir + '/' + cleanRel).split('/');
    const stack = [];
    for (const p of parts) {
      if (!p || p === '.') continue;
      if (p === '..') stack.pop();
      else stack.push(p);
    }
    return stack.join('/');
  }

  function extractTextFromXhtml(html, fallbackTitle) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    doc.querySelectorAll('script, style, nav').forEach((el) => el.remove());

    const heading = doc.querySelector('h1, h2, h3, title');
    const title = (heading ? heading.textContent : '').trim() || fallbackTitle;

    const body = doc.body || doc.documentElement;
    const rawHtml = (body.innerHTML || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6])>/gi, '\n\n');
    const tmp = document.createElement('div');
    tmp.innerHTML = rawHtml;
    const content = (tmp.textContent || '')
      .replace(/\u00a0/g, ' ')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n\n');

    return { title, content };
  }

  async function parseEpubFile(file) {
    const buf = await file.arrayBuffer();
    const files = await unzipEntries(buf);

    const containerXml = await readTextEntry(files, 'META-INF/container.xml');
    if (!containerXml) throw new Error('Không tìm thấy META-INF/container.xml trong file EPUB.');

    const parser = new DOMParser();
    const containerDoc = parser.parseFromString(containerXml, 'application/xml');
    const rootfileEl = containerDoc.querySelector('rootfile');
    const opfPath = rootfileEl ? rootfileEl.getAttribute('full-path') : '';
    if (!opfPath) throw new Error('Không xác định được file OPF trong EPUB.');

    const opfXml = await readTextEntry(files, opfPath);
    if (!opfXml) throw new Error('Không đọc được nội dung OPF.');

    const opfDoc = parser.parseFromString(opfXml, 'application/xml');
    const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';

    const titleEl = opfDoc.querySelector('metadata title, title');
    const creatorEl = opfDoc.querySelector('metadata creator, creator');
    const bookTitle = (titleEl ? titleEl.textContent : '').trim() || file.name.replace(/\.epub$/i, '');
    const bookAuthor = (creatorEl ? creatorEl.textContent : '').trim() || 'Tác giả';

    const manifest = new Map();
    opfDoc.querySelectorAll('manifest item').forEach((item) => {
      manifest.set(item.getAttribute('id'), item.getAttribute('href'));
    });

    const chapters = [];
    const spineItems = Array.from(opfDoc.querySelectorAll('spine itemref'));
    let idx = 1;
    for (const ref of spineItems) {
      const idref = ref.getAttribute('idref');
      const href = manifest.get(idref);
      if (!href) continue;
      const fullPath = resolvePath(opfDir, href);
      const html = await readTextEntry(files, fullPath);
      if (!html) continue;
      const { title, content } = extractTextFromXhtml(html, `Chương ${idx}`);
      if (content && content.length > 30) {
        chapters.push({ title, content });
        idx += 1;
      }
    }

    if (!chapters.length) {
      throw new Error('Không tách được chương nào từ file EPUB này.');
    }

    return {
      title: bookTitle,
      author: bookAuthor,
      chapters
    };
  }

  return { parseEpubFile };
})();
