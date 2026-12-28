(() => {
  const EXAM_STORAGE_KEY = 'odap_last_round_exams_v1';
  const CIRCLED = ['', '①', '②', '③', '④', '⑤'];

  const EXAMS = window.__EXAMS_DATA__ || [];
  let examState = loadExamState();
  let activeMenu = 'concepts';
  let activeExamId = EXAMS[0] ? EXAMS[0].id : null;
  let activePeriod = 'p1';
  let activeOmrFilter = 'all';
  let activeLayout = 'split';
  let timerSeconds = 0;
  let timerInterval = null;

  const $ = (id) => document.getElementById(id);

  function loadExamState() {
    try {
      const raw = localStorage.getItem(EXAM_STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return {};
  }

  function saveExamState() {
    try {
      localStorage.setItem(EXAM_STORAGE_KEY, JSON.stringify(examState));
    } catch (e) {}
  }

  function getExamRecord(examId) {
    if (!examState[examId]) {
      examState[examId] = {
        p1: {}, // { qNum: '1'..'5' }
        p2: {},
        selfGrade: {}, // { 'p1-12': 'ok' | 'no' } for exams without PDF answer keys
        imp: {}, // { 'p1-12': 1|2|3 }
        memo: {}, // { 'p1-12': '...' }
        graded: false,
        instantGrade: false,
      };
    }
    return examState[examId];
  }

  function getExamById(id) {
    return EXAMS.find((e) => e.id === id) || EXAMS[0];
  }

  function isCorrectAnswer(userAns, keyAns) {
    if (!userAns || !keyAns) return null;
    const valid = String(keyAns).split(',').map((s) => s.trim());
    return valid.includes(String(userAns));
  }

  function computeExamStats(exam) {
    const rec = getExamRecord(exam.id);
    let p1Ans = 0, p2Ans = 0, p1Correct = 0, p2Correct = 0, p1Wrong = 0, p2Wrong = 0;

    for (let q = 1; q <= exam.p1Count; q++) {
      const u = rec.p1[q];
      if (u) p1Ans++;
      if (exam.hasAnswers) {
        const k = exam.answers.p1[String(q)];
        if (u && k && (rec.graded || rec.instantGrade)) {
          if (isCorrectAnswer(u, k)) p1Correct++;
          else p1Wrong++;
        }
      } else {
        const sg = rec.selfGrade[`p1-${q}`];
        if (sg === 'ok') p1Correct++;
        else if (sg === 'no') p1Wrong++;
      }
    }

    for (let q = 1; q <= exam.p2Count; q++) {
      const u = rec.p2[q];
      if (u) p2Ans++;
      if (exam.hasAnswers) {
        const k = exam.answers.p2[String(q)];
        if (u && k && (rec.graded || rec.instantGrade)) {
          if (isCorrectAnswer(u, k)) p2Correct++;
          else p2Wrong++;
        }
      } else {
        const sg = rec.selfGrade[`p2-${q}`];
        if (sg === 'ok') p2Correct++;
        else if (sg === 'no') p2Wrong++;
      }
    }

    const totalQ = exam.p1Count + exam.p2Count;
    const totalAns = p1Ans + p2Ans;
    const totalCorrect = p1Correct + p2Correct;
    const totalWrong = p1Wrong + p2Wrong;
    return { totalQ, totalAns, p1Ans, p2Ans, p1Correct, p2Correct, p1Wrong, p2Wrong, totalCorrect, totalWrong };
  }

  function renderExamSidebar() {
    const nav = $('examListNav');
    if (!nav) return;

    let completedCount = 0;
    let totalWrongAll = 0;
    const frag = document.createDocumentFragment();

    for (const exam of EXAMS) {
      const rec = getExamRecord(exam.id);
      const st = computeExamStats(exam);
      if (st.totalAns >= exam.p1Count + exam.p2Count - 5 || rec.graded) completedCount++;
      totalWrongAll += st.totalWrong;

      const btn = document.createElement('button');
      btn.className = 'exam-nav-item' + (exam.id === activeExamId ? ' active' : '');
      btn.dataset.examId = exam.id;

      let badgeHtml = exam.hasAnswers
        ? '<span class="exam-badge auto">자동채점</span>'
        : '<span class="exam-badge">직접체크</span>';

      if (st.totalCorrect + st.totalWrong > 0) {
        const pct = Math.round((st.totalCorrect / (st.totalCorrect + st.totalWrong)) * 100);
        badgeHtml = `<span class="exam-badge graded">${st.totalCorrect}/${st.totalCorrect + st.totalWrong} (${pct}%)</span>`;
      }

      btn.innerHTML = `
        <div class="exam-nav-row">
          <span>🔥 ${exam.shortTitle}</span>
          ${badgeHtml}
        </div>
        <div class="exam-nav-sub">
          <span>${exam.pages}p · 풀이 ${st.totalAns}/${st.totalQ}</span>
          ${st.totalWrong > 0 ? `<span style="color:var(--imp1);font-weight:700;">오답 ${st.totalWrong}</span>` : ''}
        </div>
      `;
      frag.appendChild(btn);
    }

    nav.innerHTML = '';
    nav.appendChild(frag);

    const overall = $('examsOverallStats');
    if (overall) {
      overall.innerHTML = `총 <strong>${EXAMS.length}회분</strong> (원광대 2018~2022)<br/>진행/채점 <strong>${completedCount}회</strong> · 누적 오답 <strong style="color:var(--imp1)">${totalWrongAll}문항</strong>`;
    }
  }

  function loadPdfPage(exam, pageNum) {
    const frame = $('examPdfFrame');
    if (!frame || !exam) return;
    const targetUrl = pageNum ? `${exam.pdf}#page=${pageNum}` : exam.pdf;
    frame.src = targetUrl;
  }

  function renderScoreBanner(exam) {
    const banner = $('omrScoreBanner');
    if (!banner) return;
    const rec = getExamRecord(exam.id);
    const st = computeExamStats(exam);
    const gradedTotal = st.totalCorrect + st.totalWrong;

    if (gradedTotal > 0) {
      const pct = ((st.totalCorrect / gradedTotal) * 100).toFixed(1);
      banner.innerHTML = `
        <div class="omr-score-main">정답 ${st.totalCorrect} / ${gradedTotal} (${pct}%)</div>
        <div class="omr-score-pills">
          <span>1교시 ${st.p1Correct}/${exam.p1Count}</span>
          <span>·</span>
          <span>2교시 ${st.p2Correct}/${exam.p2Count}</span>
          <span>·</span>
          <span style="color:var(--imp1);font-weight:700;">오답 ${st.totalWrong}</span>
        </div>
      `;
    } else {
      banner.innerHTML = `
        <div class="omr-score-main">풀이 ${st.totalAns} / ${st.totalQ}문항</div>
        <div class="omr-score-pills">
          <span>${exam.hasAnswers ? '정답표 자동채점 지원' : 'PDF 정답표 없음 · O/X 직접 체크'}</span>
        </div>
      `;
    }

    $('instantGradeChk').checked = !!rec.instantGrade;
    $('instantGradeChk').disabled = !exam.hasAnswers;
    $('gradeExamBtn').textContent = rec.graded ? '채점 숨기기' : '채점하기';
    $('gradeExamBtn').classList.toggle('hidden', !exam.hasAnswers);
  }

  function renderOmrList(exam) {
    const listEl = $('omrList');
    if (!listEl || !exam) return;
    const rec = getExamRecord(exam.id);
    const count = activePeriod === 'p1' ? exam.p1Count : exam.p2Count;
    const userMap = rec[activePeriod];
    const keyMap = exam.answers[activePeriod] || {};
    const showGrade = exam.hasAnswers && (rec.graded || rec.instantGrade);

    $('periodTabP1').textContent = `1교시 (${exam.p1Count})`;
    $('periodTabP2').textContent = `2교시 (${exam.p2Count})`;
    $('periodTabP1').classList.toggle('active', activePeriod === 'p1');
    $('periodTabP2').classList.toggle('active', activePeriod === 'p2');

    const frag = document.createDocumentFragment();
    let shown = 0;

    for (let q = 1; q <= count; q++) {
      const qKey = `${activePeriod}-${q}`;
      const u = userMap[q] || '';
      const k = keyMap[String(q)] || '';
      const sg = rec.selfGrade[qKey] || '';
      const imp = rec.imp[qKey] || 0;
      const memo = rec.memo[qKey] || '';

      let status = null; // 'ok' | 'no' | null
      if (exam.hasAnswers) {
        if (showGrade && u && k) {
          status = isCorrectAnswer(u, k) ? 'ok' : 'no';
        }
      } else if (sg) {
        status = sg;
      }

      // Filter
      if (activeOmrFilter === 'unanswered' && u) continue;
      if (activeOmrFilter === 'wrong' && status !== 'no') continue;
      if (activeOmrFilter === 'imp' && !imp) continue;

      shown++;
      const row = document.createElement('div');
      row.className = `omr-row${status === 'ok' ? ' is-correct' : status === 'no' ? ' is-wrong' : ''}`;
      row.dataset.q = q;

      const choicesHtml = [1, 2, 3, 4, 5]
        .map((num) => {
          let cls = 'omr-choice-btn';
          const isSel = String(u) === String(num);
          const isKey = showGrade && k && String(k).split(',').includes(String(num));
          if (showGrade && k) {
            if (isKey) cls += ' correct-ans';
            else if (isSel) cls += ' wrong-selected';
          } else if (isSel) {
            cls += ' selected';
          }
          return `<button class="${cls}" data-omr-action="pick" data-q="${q}" data-val="${num}">${CIRCLED[num]}</button>`;
        })
        .join('');

      let statusHtml = '';
      if (exam.hasAnswers) {
        if (showGrade && k) {
          if (status === 'ok') statusHtml = `<span class="omr-status ok">⭕ 정답</span>`;
          else if (status === 'no') statusHtml = `<span class="omr-status no">❌ 답 ${k}</span>`;
          else statusHtml = `<span class="omr-status">답 ${k}</span>`;
        } else {
          statusHtml = `<span class="omr-status"></span>`;
        }
      } else {
        statusHtml = `
          <div class="omr-self-btns" title="직접 채점 (O/X)">
            <button class="omr-self-btn ok${sg === 'ok' ? ' active' : ''}" data-omr-action="self" data-q="${q}" data-val="ok">O</button>
            <button class="omr-self-btn no${sg === 'no' ? ' active' : ''}" data-omr-action="self" data-q="${q}" data-val="no">X</button>
          </div>
        `;
      }

      const impHtml = [1, 2, 3]
        .map((lvl) => `<button class="omr-imp-btn${imp === lvl ? ' active' : ''}" data-omr-action="imp" data-q="${q}" data-lvl="${lvl}">${lvl}</button>`)
        .join('');

      row.innerHTML = `
        <div class="omr-row-main">
          <span class="omr-qnum">${q}번</span>
          <div class="omr-choices">${choicesHtml}</div>
          ${statusHtml}
          <div class="omr-imp-mini" title="문항 중요도 1·2·3">${impHtml}</div>
        </div>
        ${(memo || status === 'no' || imp) ? `<input type="text" class="omr-memo-input" data-q="${q}" value="${memo.replace(/"/g, '&quot;')}" placeholder="오답 이유 / 핵심 개념 한 줄 메모..." />` : ''}
      `;
      frag.appendChild(row);
    }

    listEl.innerHTML = '';
    if (shown === 0) {
      listEl.innerHTML = `<div class="empty-state" style="padding:32px 16px;">해당 조건의 문항이 없습니다.</div>`;
    } else {
      listEl.appendChild(frag);
    }
  }

  function openExam(examId) {
    activeExamId = examId;
    const exam = getExamById(examId);
    if (!exam) return;

    $('examTitleHeading').textContent = exam.title;
    $('openPdfNewTab').href = exam.pdf;
    $('jumpP2Btn').classList.toggle('hidden', !exam.p2Page);
    $('jumpAnsBtn').classList.toggle('hidden', !exam.ansPage);

    loadPdfPage(exam, exam.p1Page);
    renderExamSidebar();
    renderScoreBanner(exam);
    renderOmrList(exam);
  }

  function switchMenu(menu) {
    activeMenu = menu;
    document.querySelectorAll('.menu-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.menu === menu);
    });
    $('conceptsSidebarBody').classList.toggle('hidden', menu !== 'concepts');
    $('examsSidebarBody').classList.toggle('hidden', menu !== 'exams');
    $('conceptsMainArea').classList.toggle('hidden', menu !== 'concepts');
    $('examsMainArea').classList.toggle('hidden', menu !== 'exams');

    if (menu === 'exams' && activeExamId) {
      const frame = $('examPdfFrame');
      if (!frame.getAttribute('src')) {
        openExam(activeExamId);
      } else {
        renderExamSidebar();
      }
    }
  }

  function formatTimer(sec) {
    const h = String(Math.floor(sec / 3600)).padStart(2, '0');
    const m = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${h}:${m}:${s}`;
  }

  function bindExamEvents() {
    // Menu tabs
    document.querySelectorAll('.menu-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchMenu(btn.dataset.menu));
    });

    // Exam list selection
    $('examListNav').addEventListener('click', (e) => {
      const btn = e.target.closest('.exam-nav-item');
      if (!btn) return;
      openExam(btn.dataset.examId);
      $('sidebar').classList.remove('open');
    });

    // Mobile sidebar open in exam view
    $('openSidebarExamBtn').addEventListener('click', () => $('sidebar').classList.add('open'));

    // Theme toggle sync
    $('themeToggleExamBtn').addEventListener('click', () => $('themeToggleBtn').click());

    // PDF quick jumps
    $('jumpP1Btn').addEventListener('click', () => {
      const exam = getExamById(activeExamId);
      activePeriod = 'p1';
      loadPdfPage(exam, exam.p1Page);
      renderOmrList(exam);
    });
    $('jumpP2Btn').addEventListener('click', () => {
      const exam = getExamById(activeExamId);
      activePeriod = 'p2';
      if (exam.p2Page) loadPdfPage(exam, exam.p2Page);
      renderOmrList(exam);
    });
    $('jumpAnsBtn').addEventListener('click', () => {
      const exam = getExamById(activeExamId);
      if (exam.ansPage) loadPdfPage(exam, exam.ansPage);
    });

    // Layout toggle
    document.querySelectorAll('[data-exam-layout]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeLayout = btn.dataset.examLayout;
        document.querySelectorAll('[data-exam-layout]').forEach((b) => b.classList.toggle('active', b === btn));
        const ws = $('examSplitWorkspace');
        ws.classList.remove('layout-split', 'layout-pdf', 'layout-omr');
        ws.classList.add(`layout-${activeLayout}`);
      });
    });

    // Timer
    $('timerToggleBtn').addEventListener('click', () => {
      if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
        $('timerToggleBtn').textContent = '▶ 시작';
      } else {
        timerInterval = setInterval(() => {
          timerSeconds++;
          $('examTimerDisplay').textContent = formatTimer(timerSeconds);
        }, 1000);
        $('timerToggleBtn').textContent = '⏸ 정지';
      }
    });
    $('timerResetBtn').addEventListener('click', () => {
      clearInterval(timerInterval);
      timerInterval = null;
      timerSeconds = 0;
      $('examTimerDisplay').textContent = '00:00:00';
      $('timerToggleBtn').textContent = '▶ 시작';
    });

    // Period tabs
    document.querySelectorAll('.omr-period-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        activePeriod = btn.dataset.period;
        const exam = getExamById(activeExamId);
        renderOmrList(exam);
      });
    });

    // Filter pills
    $('omrFilterBar').addEventListener('click', (e) => {
      const pill = e.target.closest('[data-omr-filter]');
      if (!pill) return;
      activeOmrFilter = pill.dataset.omrFilter;
      $('omrFilterBar').querySelectorAll('[data-omr-filter]').forEach((p) => p.classList.toggle('active', p === pill));
      renderOmrList(getExamById(activeExamId));
    });

    // Instant grade toggle
    $('instantGradeChk').addEventListener('change', (e) => {
      const exam = getExamById(activeExamId);
      const rec = getExamRecord(exam.id);
      rec.instantGrade = e.target.checked;
      saveExamState();
      renderScoreBanner(exam);
      renderOmrList(exam);
      renderExamSidebar();
    });

    // Grade all button
    $('gradeExamBtn').addEventListener('click', () => {
      const exam = getExamById(activeExamId);
      const rec = getExamRecord(exam.id);
      rec.graded = !rec.graded;
      saveExamState();
      renderScoreBanner(exam);
      renderOmrList(exam);
      renderExamSidebar();
    });

    // Reset exam
    $('resetExamBtn').addEventListener('click', () => {
      const exam = getExamById(activeExamId);
      if (!confirm(`"${exam.title}"의 답안과 채점 기록을 초기화할까요?`)) return;
      delete examState[exam.id];
      saveExamState();
      renderScoreBanner(exam);
      renderOmrList(exam);
      renderExamSidebar();
    });

    // OMR interactions
    $('omrList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-omr-action]');
      if (!btn) return;
      const exam = getExamById(activeExamId);
      const rec = getExamRecord(exam.id);
      const action = btn.dataset.omrAction;
      const q = btn.dataset.q;
      const qKey = `${activePeriod}-${q}`;

      if (action === 'pick') {
        const val = btn.dataset.val;
        if (rec[activePeriod][q] === val) delete rec[activePeriod][q];
        else rec[activePeriod][q] = val;
      } else if (action === 'self') {
        const val = btn.dataset.val;
        if (rec.selfGrade[qKey] === val) delete rec.selfGrade[qKey];
        else rec.selfGrade[qKey] = val;
      } else if (action === 'imp') {
        const lvl = Number(btn.dataset.lvl);
        if (rec.imp[qKey] === lvl) delete rec.imp[qKey];
        else rec.imp[qKey] = lvl;
      }

      saveExamState();
      renderScoreBanner(exam);
      renderOmrList(exam);
      renderExamSidebar();
    });

    // OMR memo input
    $('omrList').addEventListener('input', (e) => {
      if (!e.target.classList.contains('omr-memo-input')) return;
      const exam = getExamById(activeExamId);
      const rec = getExamRecord(exam.id);
      const qKey = `${activePeriod}-${e.target.dataset.q}`;
      if (e.target.value.trim()) rec.memo[qKey] = e.target.value;
      else delete rec.memo[qKey];
      saveExamState();
    });
  }

  if (EXAMS.length > 0) {
    bindExamEvents();
    renderExamSidebar();
  }
})();
