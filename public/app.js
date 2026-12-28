(() => {
  const STORAGE_KEY = 'odap_concept_book_v1';
  const PAGE_SIZE = 30;
  const COLOR_LABELS = {
    yellow: '노랑',
    pink: '분홍',
    green: '연두',
    blue: '하늘',
  };

  let BOOKS = {
    odap: { title: '전과목 오답 개념서', icon: '📘', data: null },
    lastround: { title: '라스트한바꾸 개념서', icon: '🔥', data: null },
  };
  let activeBookKey = 'odap';
  let DATA = { subjects: [], concepts: [], questions: {} };
  let state = loadState();

  // UI runtime state
  let activeSubject = 'ALL';
  let activeImpFilter = 'all';
  let activeSourceFilter = 'all';
  let onlyHighlighted = false;
  let searchQuery = '';
  let sortMode = 'default';
  let renderedCount = PAGE_SIZE;
  let allQuestionsExpanded = false;
  let allAnswersVisible = false;
  let lockedHlColor = null; // null = popover on drag, 'yellow'|'pink'|'green'|'blue' = instant highlight on drag
  let focusedConceptId = null;

  // Popover pending state
  let pendingSelection = null; // { zoneKey, zoneEl, start, end }
  let editingHighlight = null; // { zoneKey, zoneEl, hlId }

  // DOM refs
  const $ = (id) => document.getElementById(id);
  const sidebar = $('sidebar');
  const subjectNav = $('subjectNav');
  const sourceFilter = $('sourceFilter');
  const cardsContainer = $('cardsContainer');
  const paginationBar = $('paginationBar');
  const loadMoreBtn = $('loadMoreBtn');
  const searchInput = $('searchInput');
  const clearSearchBtn = $('clearSearchBtn');
  const hlPopover = $('hlPopover');
  const hlPopDivider = $('hlPopDivider');
  const hlPopEraseBtn = $('hlPopEraseBtn');
  const hlModeHint = $('hlModeHint');
  const imageModal = $('imageModal');
  const modalImg = $('modalImg');
  const toastEl = $('toast');

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          importance: parsed.importance || {},
          solved: parsed.solved || {},
          highlights: parsed.highlights || {},
          memos: parsed.memos || {},
          dark: !!parsed.dark,
        };
      }
    } catch (e) {
      console.warn('Failed to load state:', e);
    }
    return { importance: {}, solved: {}, highlights: {}, memos: {}, dark: false };
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn('Failed to save state:', e);
    }
  }

  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2000);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatInlineMarkdown(text) {
    let html = escapeHtml(text);
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
    return html;
  }

  // ===== Highlight Engine (offset-based, HTML-safe) =====
  function getTextNodes(root) {
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    let n;
    while ((n = walker.nextNode())) {
      if (n.nodeValue.length > 0) nodes.push(n);
    }
    return nodes;
  }

  function getSelectionOffsetsInZone(zoneEl, range) {
    const nodes = getTextNodes(zoneEl);
    let offset = 0;
    let start = -1;
    let end = -1;

    for (const node of nodes) {
      const len = node.nodeValue.length;
      if (node === range.startContainer) {
        start = offset + range.startOffset;
      }
      if (node === range.endContainer) {
        end = offset + range.endOffset;
      }
      offset += len;
    }

    // Handle element-level container selections fallback
    if (start === -1 || end === -1) {
      const preRange = document.createRange();
      preRange.selectNodeContents(zoneEl);
      preRange.setEnd(range.startContainer, range.startOffset);
      start = preRange.toString().length;
      const selLen = range.toString().length;
      end = start + selLen;
    }

    if (start > end) [start, end] = [end, start];
    return { start, end };
  }

  function unwrapHighlights(zoneEl) {
    const marks = zoneEl.querySelectorAll('mark.user-hl');
    marks.forEach((mark) => {
      const parent = mark.parentNode;
      while (mark.firstChild) {
        parent.insertBefore(mark.firstChild, mark);
      }
      parent.removeChild(mark);
    });
    zoneEl.normalize();
  }

  function applyHighlightsToZone(zoneEl, zoneKey) {
    unwrapHighlights(zoneEl);
    const list = state.highlights[zoneKey];
    if (!list || list.length === 0) return;

    // Sort by start ascending
    const sorted = [...list].sort((a, b) => a.start - b.start);

    // Apply each highlight by walking fresh text nodes
    for (const hl of sorted) {
      if (hl.end <= hl.start) continue;
      const nodes = getTextNodes(zoneEl);
      let pos = 0;
      const targets = [];

      for (const node of nodes) {
        const len = node.nodeValue.length;
        const nStart = pos;
        const nEnd = pos + len;
        pos = nEnd;

        if (nEnd <= hl.start) continue;
        if (nStart >= hl.end) break;

        const sliceStart = Math.max(0, hl.start - nStart);
        const sliceEnd = Math.min(len, hl.end - nStart);
        if (sliceEnd > sliceStart) {
          targets.push({ node, sliceStart, sliceEnd });
        }
      }

      for (const { node, sliceStart, sliceEnd } of targets) {
        let targetNode = node;
        if (sliceEnd < targetNode.nodeValue.length) {
          targetNode.splitText(sliceEnd);
        }
        if (sliceStart > 0) {
          targetNode = targetNode.splitText(sliceStart);
        }
        const mark = document.createElement('mark');
        mark.className = 'user-hl';
        mark.dataset.hlId = hl.id;
        mark.dataset.hlColor = hl.color;
        targetNode.parentNode.insertBefore(mark, targetNode);
        mark.appendChild(targetNode);
      }
    }
  }

  function addHighlight(zoneKey, zoneEl, start, end, color) {
    if (end <= start) return;
    const existing = state.highlights[zoneKey] || [];
    // Remove or trim overlapping ranges so highlights stay clean
    const next = [];
    for (const h of existing) {
      if (h.end <= start || h.start >= end) {
        next.push(h);
      } else {
        if (h.start < start) {
          next.push({ ...h, id: h.id + '_l', end: start });
        }
        if (h.end > end) {
          next.push({ ...h, id: h.id + '_r', start: end });
        }
      }
    }
    const newHl = {
      id: 'hl_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      start,
      end,
      color,
    };
    next.push(newHl);
    state.highlights[zoneKey] = next;
    saveState();
    applyHighlightsToZone(zoneEl, zoneKey);
  }

  function updateHighlightColor(zoneKey, zoneEl, hlId, newColor) {
    const list = state.highlights[zoneKey];
    if (!list) return;
    const item = list.find((h) => h.id === hlId);
    if (item) {
      item.color = newColor;
      saveState();
      applyHighlightsToZone(zoneEl, zoneKey);
    }
  }

  function removeHighlight(zoneKey, zoneEl, hlId) {
    const list = state.highlights[zoneKey];
    if (!list) return;
    state.highlights[zoneKey] = list.filter((h) => h.id !== hlId);
    if (state.highlights[zoneKey].length === 0) {
      delete state.highlights[zoneKey];
    }
    saveState();
    applyHighlightsToZone(zoneEl, zoneKey);
  }

  function conceptHasHighlight(concept) {
    if ((state.highlights[`c-${concept.id}-body`] || []).length > 0) return true;
    for (const qid of concept.questionIds) {
      if ((state.highlights[`q-${qid}-front`] || []).length > 0) return true;
      if ((state.highlights[`q-${qid}-back`] || []).length > 0) return true;
    }
    return false;
  }

  // ===== Popover positioning =====
  function showPopoverAt(x, y, isEditMode) {
    hlPopDivider.classList.toggle('hidden', !isEditMode);
    hlPopEraseBtn.classList.toggle('hidden', !isEditMode);
    const clampedX = Math.max(110, Math.min(window.innerWidth - 110, x));
    const clampedY = Math.max(58, y);
    hlPopover.style.left = `${clampedX}px`;
    hlPopover.style.top = `${clampedY}px`;
    hlPopover.classList.remove('hidden');
  }

  function hidePopover() {
    hlPopover.classList.add('hidden');
    pendingSelection = null;
    editingHighlight = null;
  }

  // ===== Filtering & Sorting =====
  function getFilteredConcepts() {
    const q = searchQuery.trim().toLowerCase();
    let list = DATA.concepts.filter((c) => {
      if (activeSubject !== 'ALL' && c.subject !== activeSubject) return false;

      const imp = state.importance[c.id] || 0;
      if (activeImpFilter !== 'all' && String(imp) !== activeImpFilter) return false;

      if (onlyHighlighted && !conceptHasHighlight(c)) return false;

      if (activeSourceFilter !== 'all') {
        const hasSource = c.questionIds.some((qid) => {
          const item = DATA.questions[qid];
          return item && item.source === activeSourceFilter;
        });
        if (!hasSource) return false;
      }

      if (q) {
        const memoText = (state.memos[c.id] || '').toLowerCase();
        const inConcept =
          c.title.toLowerCase().includes(q) ||
          c.category.toLowerCase().includes(q) ||
          c.summary.toLowerCase().includes(q) ||
          c.mnemonics.toLowerCase().includes(q) ||
          memoText.includes(q) ||
          c.keyPoints.some((kp) => kp.toLowerCase().includes(q));
        if (inConcept) return true;

        const inQuestions = c.questionIds.some((qid) => {
          const item = DATA.questions[qid];
          if (!item) return false;
          return (
            item.frontText.toLowerCase().includes(q) ||
            item.backText.toLowerCase().includes(q) ||
            item.source.toLowerCase().includes(q)
          );
        });
        if (!inQuestions) return false;
      }

      return true;
    });

    if (sortMode === 'imp-asc') {
      list = [...list].sort((a, b) => {
        const ia = state.importance[a.id] || 99;
        const ib = state.importance[b.id] || 99;
        return ia - ib || a.order - b.order;
      });
    } else if (sortMode === 'q-desc') {
      list = [...list].sort((a, b) => b.questionIds.length - a.questionIds.length || a.order - b.order);
    }

    return list;
  }

  function updateImpCounts() {
    const scoped = DATA.concepts.filter((c) => activeSubject === 'ALL' || c.subject === activeSubject);
    const counts = { all: scoped.length, 1: 0, 2: 0, 3: 0, 0: 0 };
    for (const c of scoped) {
      const imp = state.importance[c.id] || 0;
      counts[imp] = (counts[imp] || 0) + 1;
    }
    $('cntAll').textContent = counts.all;
    $('cntImp1').textContent = counts[1];
    $('cntImp2').textContent = counts[2];
    $('cntImp3').textContent = counts[3];
    $('cntImp0').textContent = counts[0];
  }

  function renderSidebar() {
    const totalConcepts = DATA.concepts.length;
    const totalQuestions = Object.keys(DATA.questions).length;
    $('totalStatsSub').textContent = `개념 ${totalConcepts}개 · 오답 ${totalQuestions}문항`;

    // Build subject nav
    const frag = document.createDocumentFragment();

    const allBtn = document.createElement('button');
    allBtn.className = 'subject-btn' + (activeSubject === 'ALL' ? ' active' : '');
    allBtn.dataset.subject = 'ALL';
    allBtn.innerHTML = `<span>전과목 전체</span><span class="subject-meta">${totalConcepts}개념 · ${totalQuestions}Q</span>`;
    frag.appendChild(allBtn);

    for (const s of DATA.subjects) {
      const btn = document.createElement('button');
      btn.className = 'subject-btn' + (activeSubject === s.name ? ' active' : '');
      btn.dataset.subject = s.name;
      btn.innerHTML = `<span>${escapeHtml(s.name)}</span><span class="subject-meta">${s.conceptCount}개념 · ${s.questionCount}Q</span>`;
      frag.appendChild(btn);
    }

    subjectNav.innerHTML = '';
    subjectNav.appendChild(frag);
    updateImpCounts();
  }

  function renderConceptCard(c) {
    const imp = state.importance[c.id] || 0;
    const row = document.createElement('div');
    row.className = 'card-memo-row';

    const card = document.createElement('article');
    card.className = `concept-card${imp ? ' imp-' + imp : ''}${focusedConceptId === c.id ? ' active-focus' : ''}`;
    card.dataset.conceptId = c.id;

    const solvedCount = c.questionIds.filter((qid) => state.solved[qid]).length;
    const isExpanded = allQuestionsExpanded || c.questionIds.length <= 3;

    const keyPointsHtml = c.keyPoints
      .map((kp) => `<li>${formatInlineMarkdown(kp)}</li>`)
      .join('');

    const mnemonicHtml = c.mnemonics && c.mnemonics.trim()
      ? `<div class="concept-mnemonic">💡 <strong>암기팁:</strong> ${formatInlineMarkdown(c.mnemonics)}</div>`
      : '';

    const questionsHtml = c.questionIds
      .map((qid) => {
        const q = DATA.questions[qid];
        if (!q) return '';
        const isSolved = !!state.solved[qid];
        const numLabel = q.displayNum ? escapeHtml(q.displayNum) : `Q${qid}`;
        const pdfBtn = q.pdfLink
          ? `<a class="q-source" href="${escapeHtml(q.pdfLink)}" target="_blank" rel="noopener" style="text-decoration:none;color:var(--accent);font-weight:700;" title="원본 모의고사 PDF 해당 페이지 열기">📄 원본 p.${q.pdfPage}</a>`
          : '';
        return `
          <div class="question-item${isSolved ? ' solved' : ''}" data-qid="${qid}">
            <div class="q-meta">
              <div class="q-meta-left">
                <span class="q-num">${numLabel}</span>
                <span class="q-source">${escapeHtml(q.source)}</span>
                ${q.tags ? `<span class="q-source">#${escapeHtml(q.tags)}</span>` : ''}
                ${pdfBtn}
              </div>
              <button class="q-solve-btn${isSolved ? ' solved' : ''}" data-action="toggle-solve" data-qid="${qid}">
                ${isSolved ? '✓ 해결함' : '○ 오답 체크'}
              </button>
            </div>
            <div class="q-front" data-hl-zone="q-${qid}-front">${q.frontHtml}</div>
            <div class="q-actions">
              <button class="q-answer-toggle" data-action="toggle-answer" data-qid="${qid}">
                ${allAnswersVisible ? '정답·해설 숨기기 ▲' : '정답·해설 보기 ▼'}
              </button>
            </div>
            <div class="q-back${allAnswersVisible ? '' : ' hidden'}" data-hl-zone="q-${qid}-back">${q.backHtml}</div>
          </div>
        `;
      })
      .join('');

    card.innerHTML = `
      <div class="concept-header">
        <div class="concept-badges">
          <span class="badge badge-subject">${escapeHtml(c.subject)}</span>
          <span class="badge badge-cat">${escapeHtml(c.category)}</span>
          <span class="badge badge-qcount">문제 ${c.questionIds.length}개 (${solvedCount}/${c.questionIds.length} 해결)</span>
        </div>
        <div class="imp-controls" title="중요도 체크 (클릭 또는 카드 선택 후 키보드 1·2·3)">
          <span class="imp-label">중요도</span>
          <button class="imp-btn${imp === 1 ? ' active' : ''}" data-action="set-imp" data-level="1" title="1: 최상 (필수 암기)">1</button>
          <button class="imp-btn${imp === 2 ? ' active' : ''}" data-action="set-imp" data-level="2" title="2: 중요 (자주 틀림)">2</button>
          <button class="imp-btn${imp === 3 ? ' active' : ''}" data-action="set-imp" data-level="3" title="3: 확인 (보통)">3</button>
        </div>
      </div>

      <div class="concept-body" data-hl-zone="c-${c.id}-body">
        <h3 class="concept-title">${formatInlineMarkdown(c.title)}</h3>
        <div class="concept-summary">${formatInlineMarkdown(c.summary)}</div>
        <ul class="concept-points">${keyPointsHtml}</ul>
        ${mnemonicHtml}
      </div>

      <div class="questions-section">
        <button class="questions-toggle-bar" data-action="toggle-questions">
          <span>📝 이 개념으로 푸는 연결 오답 (${c.questionIds.length}문항)</span>
          <span class="q-toggle-arrow">${isExpanded ? '접기 ▲' : '펼치기 ▼'}</span>
        </button>
        <div class="questions-list${isExpanded ? '' : ' hidden'}">
          ${questionsHtml}
        </div>
      </div>
    `;

    // Apply persisted highlights to all zones inside this card
    card.querySelectorAll('[data-hl-zone]').forEach((zoneEl) => {
      const zKey = zoneEl.dataset.hlZone;
      if (state.highlights[zKey] && state.highlights[zKey].length > 0) {
        applyHighlightsToZone(zoneEl, zKey);
      }
    });

    const memoText = state.memos[c.id] || '';
    const memoPanel = document.createElement('aside');
    memoPanel.className = 'card-memo-panel';
    memoPanel.innerHTML = `
      <div class="card-memo-header">
        <span>✏️ 메모</span>
        <span class="card-memo-status" data-memo-status="${c.id}">${memoText ? '저장됨' : ''}</span>
      </div>
      <textarea class="card-memo-textarea" data-memo-id="${c.id}" placeholder="이 개념·문제에 대한 암기 팁, 헷갈리는 포인트, 나만의 정리를 자유롭게 적어두세요...">${escapeHtml(memoText)}</textarea>
    `;

    row.appendChild(card);
    row.appendChild(memoPanel);
    return row;
  }

  function renderCards(resetPage = true) {
    if (resetPage) renderedCount = PAGE_SIZE;
    const filtered = getFilteredConcepts();
    const totalQ = filtered.reduce((acc, c) => acc + c.questionIds.length, 0);

    const bookTitle = BOOKS[activeBookKey] ? BOOKS[activeBookKey].title : '전과목 개념서';
    $('currentSubjectTitle').textContent = activeSubject === 'ALL' ? bookTitle : `${activeSubject} (${activeBookKey === 'lastround' ? '라스트한바꾸' : '오답'})`;
    $('currentFilterSummary').textContent =
      `표시 중: 개념 카드 ${filtered.length}개 · 연결 문항 ${totalQ}개 (글자 드래그 후 1·2·3·4: 4색 형광펜 / 일반 상태에서 1·2·3: 카드 중요도)`;

    cardsContainer.innerHTML = '';
    if (filtered.length === 0) {
      cardsContainer.innerHTML = `<div class="empty-state">조건에 맞는 개념 카드가 없습니다. 필터나 검색어를 조정해 보세요.</div>`;
      paginationBar.classList.add('hidden');
      return;
    }

    const slice = filtered.slice(0, renderedCount);
    const frag = document.createDocumentFragment();
    for (const c of slice) {
      frag.appendChild(renderConceptCard(c));
    }
    cardsContainer.appendChild(frag);

    if (filtered.length > renderedCount) {
      paginationBar.classList.remove('hidden');
      loadMoreBtn.textContent = `더 보기 (${renderedCount} / ${filtered.length}개 표시 중)`;
    } else {
      paginationBar.classList.add('hidden');
    }
  }

  function setCardImportance(conceptId, level) {
    const current = state.importance[conceptId] || 0;
    const next = current === level ? 0 : level;
    if (next === 0) {
      delete state.importance[conceptId];
    } else {
      state.importance[conceptId] = next;
    }
    saveState();
    updateImpCounts();

    const card = cardsContainer.querySelector(`.concept-card[data-concept-id="${conceptId}"]`);
    if (card) {
      card.classList.remove('imp-1', 'imp-2', 'imp-3');
      if (next) card.classList.add(`imp-${next}`);
      card.querySelectorAll('.imp-btn').forEach((btn) => {
        btn.classList.toggle('active', Number(btn.dataset.level) === next);
      });
    }
    showToast(next ? `중요도 ${next} 체크됨` : '중요도 체크 해제됨');
  }

  function populateSourceFilter() {
    sourceFilter.innerHTML = '<option value="all">모든 출처</option>';
    const sources = new Set();
    Object.values(DATA.questions).forEach((q) => {
      if (q.source) sources.add(q.source);
    });
    [...sources].sort().forEach((src) => {
      const opt = document.createElement('option');
      opt.value = src;
      opt.textContent = src;
      sourceFilter.appendChild(opt);
    });
  }

  function switchBook(bookKey) {
    if (!BOOKS[bookKey] || !BOOKS[bookKey].data) {
      showToast('데이터를 불러오는 중입니다...');
      return;
    }
    activeBookKey = bookKey;
    DATA = BOOKS[bookKey].data;
    activeSubject = 'ALL';
    activeImpFilter = 'all';
    activeSourceFilter = 'all';
    focusedConceptId = null;

    document.querySelectorAll('.menu-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.book === bookKey);
    });
    const brandIcon = document.querySelector('.brand-icon');
    const brandTitle = document.querySelector('.brand h1');
    if (brandIcon) brandIcon.textContent = BOOKS[bookKey].icon;
    if (brandTitle) brandTitle.textContent = BOOKS[bookKey].title;

    $('impFilterGroup').querySelectorAll('.imp-pill').forEach((p) => {
      p.classList.toggle('active', p.dataset.imp === 'all');
    });

    populateSourceFilter();
    renderSidebar();
    renderCards(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    sidebar.classList.remove('open');
  }

  // ===== Event Listeners =====
  function bindEvents() {
    // Book menu switcher
    document.querySelectorAll('.menu-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchBook(btn.dataset.book));
    });

    // Subject navigation
    subjectNav.addEventListener('click', (e) => {
      const btn = e.target.closest('.subject-btn');
      if (!btn) return;
      activeSubject = btn.dataset.subject;
      renderSidebar();
      renderCards(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      sidebar.classList.remove('open');
    });

    // Importance filter
    $('impFilterGroup').addEventListener('click', (e) => {
      const pill = e.target.closest('.imp-pill');
      if (!pill) return;
      activeImpFilter = pill.dataset.imp;
      $('impFilterGroup').querySelectorAll('.imp-pill').forEach((p) => {
        p.classList.toggle('active', p === pill);
      });
      renderCards(true);
    });

    // Only highlighted checkbox
    $('onlyHighlightedChk').addEventListener('change', (e) => {
      onlyHighlighted = e.target.checked;
      renderCards(true);
    });

    // Source filter
    sourceFilter.addEventListener('change', (e) => {
      activeSourceFilter = e.target.value;
      renderCards(true);
    });

    // Sort
    $('sortSelect').addEventListener('change', (e) => {
      sortMode = e.target.value;
      renderCards(true);
    });

    // Search
    let searchTimer = null;
    searchInput.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      clearSearchBtn.classList.toggle('hidden', !searchQuery);
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => renderCards(true), 160);
    });

    clearSearchBtn.addEventListener('click', () => {
      searchInput.value = '';
      searchQuery = '';
      clearSearchBtn.classList.add('hidden');
      renderCards(true);
    });

    // Load more
    loadMoreBtn.addEventListener('click', () => {
      renderedCount += PAGE_SIZE;
      renderCards(false);
    });

    // Topbar highlighter color lock toggle
    document.querySelectorAll('.hl-swatch').forEach((btn) => {
      btn.addEventListener('click', () => {
        const col = btn.dataset.color;
        if (lockedHlColor === col) {
          lockedHlColor = null;
          btn.classList.remove('active');
          hlModeHint.textContent = '드래그+1~4';
          hlModeHint.classList.remove('locked');
          showToast('형광펜 연속 칠하기 해제 (드래그 시 팝업)');
        } else {
          lockedHlColor = col;
          document.querySelectorAll('.hl-swatch').forEach((b) => b.classList.toggle('active', b === btn));
          hlModeHint.textContent = `${COLOR_LABELS[col]} 연속 칠하기 ON`;
          hlModeHint.classList.add('locked');
          showToast(`${COLOR_LABELS[col]} 형광펜 고정됨 — 글자를 드래그하면 바로 칠해집니다`);
        }
      });
    });

    // Global expand/collapse questions
    $('toggleAllQuestionsBtn').addEventListener('click', (e) => {
      allQuestionsExpanded = !allQuestionsExpanded;
      e.target.textContent = allQuestionsExpanded ? '문제 접기' : '문제 펼치기';
      renderCards(false);
    });

    // Global show/hide answers
    $('toggleAllAnswersBtn').addEventListener('click', (e) => {
      allAnswersVisible = !allAnswersVisible;
      e.target.textContent = allAnswersVisible ? '정답 표시 중' : '정답 숨김';
      renderCards(false);
    });

    // Dark mode
    $('themeToggleBtn').addEventListener('click', () => {
      state.dark = !state.dark;
      document.body.classList.toggle('dark', state.dark);
      const icon = state.dark ? '☀️' : '🌙';
      $('themeToggleBtn').textContent = icon;
      if ($('themeToggleExamBtn')) $('themeToggleExamBtn').textContent = icon;
      saveState();
    });

    // Mobile sidebar
    $('openSidebarBtn').addEventListener('click', () => sidebar.classList.add('open'));
    $('closeSidebarBtn').addEventListener('click', () => sidebar.classList.remove('open'));

    // Card memo auto-save
    cardsContainer.addEventListener('input', (e) => {
      if (!e.target.classList.contains('card-memo-textarea')) return;
      const cid = e.target.dataset.memoId;
      const val = e.target.value;
      if (val.trim()) {
        state.memos[cid] = val;
      } else {
        delete state.memos[cid];
      }
      saveState();
      const statusEl = cardsContainer.querySelector(`[data-memo-status="${cid}"]`);
      if (statusEl) statusEl.textContent = val.trim() ? '저장됨' : '';
    });

    // Card interactions (delegated)
    cardsContainer.addEventListener('click', (e) => {
      // Focus card for keyboard 1/2/3
      const card = e.target.closest('.concept-card');
      if (card) {
        const cid = card.dataset.conceptId;
        if (focusedConceptId !== cid) {
          cardsContainer.querySelectorAll('.concept-card.active-focus').forEach((el) => el.classList.remove('active-focus'));
          focusedConceptId = cid;
          card.classList.add('active-focus');
        }
      }

      // Click existing highlight -> edit/erase popover
      const mark = e.target.closest('mark.user-hl');
      if (mark && window.getSelection().isCollapsed) {
        e.stopPropagation();
        const zoneEl = mark.parentElement && mark.parentElement.closest('[data-hl-zone]');
        if (!zoneEl) return;
        const rect = mark.getBoundingClientRect();
        editingHighlight = {
          zoneKey: zoneEl.dataset.hlZone,
          zoneEl,
          hlId: mark.dataset.hlId,
        };
        pendingSelection = null;
        showPopoverAt(rect.left + rect.width / 2, rect.top, true);
        return;
      }

      // Image zoom
      if (e.target.tagName === 'IMG' && (e.target.closest('.q-front') || e.target.closest('.q-back'))) {
        modalImg.src = e.target.src;
        imageModal.classList.remove('hidden');
        return;
      }

      const actionBtn = e.target.closest('[data-action]');
      if (!actionBtn) return;
      const action = actionBtn.dataset.action;

      if (action === 'set-imp') {
        setCardImportance(card.dataset.conceptId, Number(actionBtn.dataset.level));
      } else if (action === 'toggle-questions') {
        const list = card.querySelector('.questions-list');
        const arrow = actionBtn.querySelector('.q-toggle-arrow');
        const hidden = list.classList.toggle('hidden');
        arrow.textContent = hidden ? '펼치기 ▼' : '접기 ▲';
      } else if (action === 'toggle-answer') {
        const qItem = actionBtn.closest('.question-item');
        const back = qItem.querySelector('.q-back');
        const hidden = back.classList.toggle('hidden');
        actionBtn.textContent = hidden ? '정답·해설 보기 ▼' : '정답·해설 숨기기 ▲';
      } else if (action === 'toggle-solve') {
        const qid = actionBtn.dataset.qid;
        if (state.solved[qid]) {
          delete state.solved[qid];
        } else {
          state.solved[qid] = true;
        }
        saveState();
        const solved = !!state.solved[qid];
        actionBtn.classList.toggle('solved', solved);
        actionBtn.textContent = solved ? '✓ 해결함' : '○ 오답 체크';
        actionBtn.closest('.question-item').classList.toggle('solved', solved);
      }
    });

    // Hide popover immediately when starting a new click/drag outside it, or when text selection is cleared
    document.addEventListener('mousedown', (e) => {
      if (e.target.closest('#hlPopover')) return;
      if (!e.target.closest('mark.user-hl')) {
        hidePopover();
      }
    });

    document.addEventListener('selectionchange', () => {
      if (!pendingSelection) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.toString().length === 0) {
        hidePopover();
      }
    });

    // Drag-to-highlight detection
    document.addEventListener('mouseup', (e) => {
      if (e.target.closest('#hlPopover')) return;

      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        if (!e.target.closest('mark.user-hl')) hidePopover();
        return;
      }

      const range = sel.getRangeAt(0);
      const startNode = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
      const endNode = range.endContainer.nodeType === 3 ? range.endContainer.parentElement : range.endContainer;
      const startZone = startNode && startNode.closest('[data-hl-zone]');
      const endZone = endNode && endNode.closest('[data-hl-zone]');

      if (!startZone || startZone !== endZone) {
        hidePopover();
        return;
      }

      const { start, end } = getSelectionOffsetsInZone(startZone, range);
      if (end <= start) {
        hidePopover();
        return;
      }

      const zoneKey = startZone.dataset.hlZone;
      if (lockedHlColor) {
        addHighlight(zoneKey, startZone, start, end, lockedHlColor);
        sel.removeAllRanges();
        hidePopover();
        return;
      }

      const rect = range.getBoundingClientRect();
      pendingSelection = { zoneKey, zoneEl: startZone, start, end };
      editingHighlight = null;
      showPopoverAt(rect.left + rect.width / 2, rect.top, false);
    });

    // Popover clicks
    hlPopover.addEventListener('mousedown', (e) => {
      e.preventDefault(); // Keep selection until click completes
    });

    hlPopover.addEventListener('click', (e) => {
      const colorBtn = e.target.closest('.hl-pop-btn');
      if (colorBtn) {
        const color = colorBtn.dataset.color;
        if (pendingSelection) {
          addHighlight(
            pendingSelection.zoneKey,
            pendingSelection.zoneEl,
            pendingSelection.start,
            pendingSelection.end,
            color
          );
          window.getSelection().removeAllRanges();
        } else if (editingHighlight) {
          updateHighlightColor(
            editingHighlight.zoneKey,
            editingHighlight.zoneEl,
            editingHighlight.hlId,
            color
          );
        }
        hidePopover();
        return;
      }

      if (e.target === hlPopEraseBtn && editingHighlight) {
        removeHighlight(editingHighlight.zoneKey, editingHighlight.zoneEl, editingHighlight.hlId);
        hidePopover();
        showToast('형광펜이 지워졌습니다');
      }
    });

    // Keyboard shortcuts: 1, 2, 3, 0 for importance on focused card; Esc to dismiss
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        hidePopover();
        imageModal.classList.add('hidden');
        if (lockedHlColor) {
          lockedHlColor = null;
          document.querySelectorAll('.hl-swatch').forEach((b) => b.classList.remove('active'));
          hlModeHint.textContent = '드래그+1~4';
          hlModeHint.classList.remove('locked');
        }
        return;
      }

      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const HL_KEY_MAP = { '1': 'yellow', '2': 'pink', '3': 'green', '4': 'blue' };

      // 1) If text is currently dragged/selected or an existing highlight popover is open -> 1/2/3/4 highlights!
      const sel = window.getSelection();
      const hasLiveSelection = sel && !sel.isCollapsed && sel.rangeCount > 0;
      if (pendingSelection || editingHighlight || hasLiveSelection) {
        if (HL_KEY_MAP[e.key]) {
          e.preventDefault();
          const color = HL_KEY_MAP[e.key];
          if (pendingSelection) {
            addHighlight(
              pendingSelection.zoneKey,
              pendingSelection.zoneEl,
              pendingSelection.start,
              pendingSelection.end,
              color
            );
            sel.removeAllRanges();
            hidePopover();
            return;
          }
          if (editingHighlight) {
            updateHighlightColor(
              editingHighlight.zoneKey,
              editingHighlight.zoneEl,
              editingHighlight.hlId,
              color
            );
            hidePopover();
            return;
          }
          if (hasLiveSelection) {
            const range = sel.getRangeAt(0);
            const sNode = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
            const eNode = range.endContainer.nodeType === 3 ? range.endContainer.parentElement : range.endContainer;
            const sZone = sNode && sNode.closest('[data-hl-zone]');
            const eZone = eNode && eNode.closest('[data-hl-zone]');
            if (sZone && sZone === eZone) {
              const { start, end } = getSelectionOffsetsInZone(sZone, range);
              if (end > start) {
                addHighlight(sZone.dataset.hlZone, sZone, start, end, color);
                sel.removeAllRanges();
                hidePopover();
                return;
              }
            }
          }
          return;
        }
        if (editingHighlight && (e.key === '0' || e.key === 'Backspace' || e.key === 'Delete')) {
          e.preventDefault();
          removeHighlight(editingHighlight.zoneKey, editingHighlight.zoneEl, editingHighlight.hlId);
          hidePopover();
          showToast('형광펜이 지워졌습니다');
          return;
        }
        return; // Don't change card importance while text is selected
      }

      // 2) No text selected -> 1/2/3 sets card importance, 0 clears
      if (['1', '2', '3', '0'].includes(e.key)) {
        // Use focused card, or fallback to first visible card near top of viewport
        let targetId = focusedConceptId;
        if (!targetId) {
          const cards = cardsContainer.querySelectorAll('.concept-card');
          for (const card of cards) {
            const r = card.getBoundingClientRect();
            if (r.bottom > 100) {
              targetId = card.dataset.conceptId;
              focusedConceptId = targetId;
              card.classList.add('active-focus');
              break;
            }
          }
        }
        if (targetId) {
          if (e.key === '0') {
            delete state.importance[targetId];
            saveState();
            updateImpCounts();
            const card = cardsContainer.querySelector(`.concept-card[data-concept-id="${targetId}"]`);
            if (card) {
              card.classList.remove('imp-1', 'imp-2', 'imp-3');
              card.querySelectorAll('.imp-btn').forEach((b) => b.classList.remove('active'));
            }
            showToast('중요도 체크 해제됨');
          } else {
            setCardImportance(targetId, Number(e.key));
          }
        }
      }
    });

    // Close lightbox
    imageModal.addEventListener('click', () => imageModal.classList.add('hidden'));

    // Backup Export / Import
    $('exportBackupBtn').addEventListener('click', () => {
      let examsBackup = {};
      try { examsBackup = JSON.parse(localStorage.getItem('odap_last_round_exams_v1') || '{}'); } catch (e) {}
      const payload = { ...state, lastRoundExams: examsBackup };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `odap-concept-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('백업 파일이 다운로드되었습니다');
    });

    $('importBackupBtn').addEventListener('click', () => $('importFileInput').click());
    $('importFileInput').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const imported = JSON.parse(reader.result);
          state = {
            importance: imported.importance || {},
            solved: imported.solved || {},
            highlights: imported.highlights || {},
            memos: imported.memos || {},
            dark: !!imported.dark,
          };
          saveState();
          if (imported.lastRoundExams) {
            localStorage.setItem('odap_last_round_exams_v1', JSON.stringify(imported.lastRoundExams));
          }
          document.body.classList.toggle('dark', state.dark);
          renderSidebar();
          renderCards(false);
          showToast('백업을 성공적으로 불러왔습니다');
        } catch (err) {
          alert('올바른 백업 JSON 파일이 아닙니다.');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });
  }

  async function init() {
    if (state.dark) {
      document.body.classList.add('dark');
      $('themeToggleBtn').textContent = '☀️';
      if ($('themeToggleExamBtn')) $('themeToggleExamBtn').textContent = '☀️';
    }
    bindEvents();

    try {
      if (window.__STUDY_DATA__) {
        BOOKS.odap.data = window.__STUDY_DATA__;
      } else {
        const res = await fetch('study_data.json');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        BOOKS.odap.data = await res.json();
      }

      if (window.__LAST_ROUND_DATA__) {
        BOOKS.lastround.data = window.__LAST_ROUND_DATA__;
      } else {
        try {
          const res2 = await fetch('last_round_data.json');
          if (res2.ok) BOOKS.lastround.data = await res2.json();
        } catch (e) {}
      }

      DATA = BOOKS.odap.data;
      populateSourceFilter();
      renderSidebar();
      renderCards(true);
    } catch (err) {
      cardsContainer.innerHTML = `<div class="empty-state">데이터를 불러오지 못했습니다: ${escapeHtml(err.message)}</div>`;
    }
  }

  init();
})();
