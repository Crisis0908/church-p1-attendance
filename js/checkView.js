/**
 * 2027 부산교회 1교구 출석부 TAB 1: 4부문 모임 · 구역 출석체크 · 간단 메모 모달 (v1.0.0)
 */
import {
    CONFIG,
    DEPT_META,
    esc,
    getDayOfWeekKo,
    getDeptLabel,
    getDeptTagClass,
    getNearestWeekdayForMeeting,
    getZoneTagClass,
    isMemberEligibleForMeeting,
    matchesDeptFilter,
    matchesKoreanQuery,
    parseSessionId,
    shiftDateStr,
    shiftYearMonth,
    sortMembers
} from './config.js?v=1.0.0';
import {
    getDirtyRecords,
    getEffectiveZoneInfo,
    getMyZoneId,
    isMaster,
    isViewer,
    setMemberLog,
    setZoneDateMemo,
    state
} from './state.js?v=1.0.0';

let modalMemberId = null;
let callbacks = {};

export function initCheckView(handlers) {
    callbacks = handlers || {};

    // 1) 모임 4부문 전환 (주일예배 | 수요예배 | 구역모임 | 조모임)
    document.getElementById('meetingTypeGroup')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        const nextMeeting = btn.dataset.meeting;
        if (!nextMeeting || nextMeeting === state.session.meeting_type) return;

        let nextSessionId = '';
        if (nextMeeting === 'SUN' || nextMeeting === 'WED') {
            const base = state.session.session_date || state.session.year_month;
            const resolvedDate = getNearestWeekdayForMeeting(base, nextMeeting);
            nextSessionId = `${resolvedDate}_${nextMeeting}`;
        } else {
            const ym = state.session.year_month || CONFIG.REGIME_START_MONTH;
            nextSessionId = `${ym}_${nextMeeting}`;
        }
        if (callbacks.onSessionChange) callbacks.onSessionChange(nextSessionId);
    });

    // 2) 주일/수요 날짜 선택 및 이전/다음 주(±7일) 이동
    document.getElementById('sessionDate')?.addEventListener('change', (e) => {
        const picked = e.target.value;
        if (!picked || !callbacks.onSessionChange) return;
        const dayKo = getDayOfWeekKo(picked);
        let mt = state.session.meeting_type;
        if (mt !== 'SUN' && mt !== 'WED') mt = 'SUN';
        // 일요일을 고르면 주일예배로, 수요일을 고르면 수요예배로 자동 정렬
        if (dayKo === '일') mt = 'SUN';
        else if (dayKo === '수') mt = 'WED';
        callbacks.onSessionChange(`${picked}_${mt}`);
    });

    document.getElementById('btnPrevSession')?.addEventListener('click', () => {
        const mt = state.session.meeting_type;
        if ((mt !== 'SUN' && mt !== 'WED') || !callbacks.onSessionChange) return;
        const prevDate = shiftDateStr(state.session.session_date, -7);
        callbacks.onSessionChange(`${prevDate}_${mt}`);
    });

    document.getElementById('btnNextSession')?.addEventListener('click', () => {
        const mt = state.session.meeting_type;
        if ((mt !== 'SUN' && mt !== 'WED') || !callbacks.onSessionChange) return;
        const nextDate = shiftDateStr(state.session.session_date, 7);
        callbacks.onSessionChange(`${nextDate}_${mt}`);
    });

    // 3) 구역모임/조모임 월 선택 및 이전/다음 달 이동
    document.getElementById('sessionMonthSelect')?.addEventListener('change', (e) => {
        const ym = e.target.value;
        const mt = state.session.meeting_type;
        if (!ym || (mt !== 'ZONE' && mt !== 'JO') || !callbacks.onSessionChange) return;
        callbacks.onSessionChange(`${ym}_${mt}`);
    });

    document.getElementById('btnPrevMonth')?.addEventListener('click', () => {
        const mt = state.session.meeting_type;
        if ((mt !== 'ZONE' && mt !== 'JO') || !callbacks.onSessionChange) return;
        const prevYm = shiftYearMonth(state.session.year_month, -1);
        callbacks.onSessionChange(`${prevYm}_${mt}`);
    });

    document.getElementById('btnNextMonth')?.addEventListener('click', () => {
        const mt = state.session.meeting_type;
        if ((mt !== 'ZONE' && mt !== 'JO') || !callbacks.onSessionChange) return;
        const nextYm = shiftYearMonth(state.session.year_month, 1);
        callbacks.onSessionChange(`${nextYm}_${mt}`);
    });

    // 4) 마스터 전용 일정 설정 서랍 & 초기화
    document.getElementById('btnToggleSessionPanel')?.addEventListener('click', () => {
        if (!isMaster()) return;
        state.sessionPanelOpen = !state.sessionPanelOpen;
        renderSessionBar();
    });

    document.getElementById('btnResetSession')?.addEventListener('click', () => {
        if (!isMaster()) return;
        if (callbacks.onOpenResetModal) callbacks.onOpenResetModal();
    });

    const sessionTypeEl = document.getElementById('sessionType');
    const countInRateEl = document.getElementById('sessionCountInRate');
    const sessionNoteEl = document.getElementById('sessionNote');

    sessionTypeEl?.addEventListener('change', () => {
        if (!isMaster()) return;
        state.session.session_type = sessionTypeEl.value;
        state.session.count_in_rate = sessionTypeEl.value === '정규';
        if (countInRateEl) countInRateEl.checked = state.session.count_in_rate;
        renderSessionBar();
    });

    countInRateEl?.addEventListener('change', () => {
        if (!isMaster()) return;
        state.session.count_in_rate = countInRateEl.checked;
        renderSessionBar();
    });

    sessionNoteEl?.addEventListener('input', () => {
        if (!isMaster()) return;
        state.session.event_note = sessionNoteEl.value;
        renderSessionBar();
    });

    // 5) 마스터 전용: 1교구 4구역 전환 버튼 & 현황판 타일 클릭
    document.getElementById('masterZoneScopeGroup')?.addEventListener('click', (e) => {
        if (!isMaster()) return;
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.masterZoneScope = btn.dataset.zone || 'ALL';
        renderCheckView();
    });

    document.getElementById('masterZoneProgressGrid')?.addEventListener('click', (e) => {
        if (!isMaster()) return;
        const tile = e.target.closest('.zone-prog-tile');
        if (!tile) return;
        const zid = tile.dataset.zoneId;
        if (!zid) return;
        state.masterZoneScope = state.masterZoneScope === zid ? 'ALL' : zid;
        renderCheckView();
    });

    // 6) 구역모임·조모임 선택 날짜 메모 입력
    document.getElementById('inputMeetingDateMemo')?.addEventListener('input', (e) => {
        if (isViewer()) return;
        const targetZone = getEditableMemoZoneId();
        if (!targetZone) return;
        setZoneDateMemo(targetZone, e.target.value);
        renderDirtyBadge();
    });

    // 7) 실시간 출석 상태 카운터 빠른 필터
    document.getElementById('liveStatsStrip')?.addEventListener('click', (e) => {
        const pill = e.target.closest('.stat-pill');
        if (!pill) return;
        const target = pill.dataset.statusFilter;
        state.filterStatus = state.filterStatus === target ? '전체' : target;
        renderCheckView();
    });

    document.getElementById('btnClearStatusFilter')?.addEventListener('click', () => {
        state.filterStatus = '전체';
        renderCheckView();
    });

    // 8) 부서 필터 · 정렬 · 검색 · 비활동 토글 · 미체크 일괄 결석
    document.getElementById('checkDeptFilter')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.checkDept = btn.dataset.dept || '전체';
        renderCheckView();
    });

    document.getElementById('sortOrderGroup')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.sortMode = btn.dataset.sort || 'order_asc';
        renderCheckView();
    });

    document.getElementById('memberSearchInput')?.addEventListener('input', (e) => {
        state.searchQuery = e.target.value;
        renderMemberCards();
    });

    document.getElementById('showInactiveToggle')?.addEventListener('change', (e) => {
        state.showInactive = e.target.checked;
        renderMemberCards();
    });

    document.getElementById('btnBulkAbsentUnmarked')?.addEventListener('click', () => {
        if (isViewer()) return;
        handleBulkAbsentUnmarked();
    });

    // 9) 성도 카드 원탭 클릭 위임 (출석/지각/결석 3버튼 + 간단 메모 바)
    document.getElementById('memberCardList')?.addEventListener('click', (e) => {
        if (isViewer()) return;
        const card = e.target.closest('.member-card');
        if (!card) return;
        const memberId = card.dataset.memberId;
        if (!memberId) return;

        const stBtn = e.target.closest('.st-btn');
        if (stBtn) {
            const targetStatus = stBtn.dataset.status;
            if (!targetStatus) return;
            setMemberLog(memberId, {
                status_label: targetStatus,
                status_code: CONFIG.STATUS_TO_CODE[targetStatus]
            });
            renderCheckView();
            return;
        }

        const memoBtn = e.target.closest('.memo-bar-btn');
        if (memoBtn) {
            openMemoModal(memberId);
        }
    });

    // 10) 하단 저장 / 최종 마감 버튼
    document.getElementById('btnSaveAttendance')?.addEventListener('click', () => {
        if (isViewer()) return;
        if (callbacks.onSync) callbacks.onSync();
    });

    document.getElementById('btnFinalizeSession')?.addEventListener('click', () => {
        if (!isMaster()) return;
        if (callbacks.onOpenFinalizeModal) callbacks.onOpenFinalizeModal();
    });

    // 11) 간단 메모 모달 이벤트 (빠른 상용구 칩 포함)
    document.getElementById('btnCloseMemoModal')?.addEventListener('click', closeMemoModal);
    document.getElementById('memoModal')?.addEventListener('click', (e) => {
        if (e.target.id === 'memoModal') closeMemoModal();
    });

    document.getElementById('memoQuickChips')?.addEventListener('click', (e) => {
        const chip = e.target.closest('.quick-chip');
        if (!chip) return;
        const text = chip.dataset.memo || '';
        const inputEl = document.getElementById('memoTextInput');
        if (!inputEl) return;
        const cur = inputEl.value.trim();
        if (cur === text) {
            inputEl.value = '';
        } else if (!cur) {
            inputEl.value = text;
        } else if (!cur.includes(text)) {
            inputEl.value = `${cur}, ${text}`;
        }
        syncQuickChipHighlights(inputEl.value);
        inputEl.focus();
    });

    document.getElementById('memoTextInput')?.addEventListener('input', (e) => {
        syncQuickChipHighlights(e.target.value);
    });

    document.getElementById('btnClearMemo')?.addEventListener('click', () => {
        if (!modalMemberId) return;
        setMemberLog(modalMemberId, { memo: '' });
        closeMemoModal();
        renderCheckView();
    });

    document.getElementById('btnApplyMemo')?.addEventListener('click', () => {
        if (!modalMemberId) return;
        const memoVal = (document.getElementById('memoTextInput')?.value || '').trim();
        const cur = state.logsMap[modalMemberId];
        setMemberLog(modalMemberId, { memo: memoVal });
        closeMemoModal();
        renderCheckView();
        if (memoVal && (!cur || !cur.status_label) && callbacks.onToast) {
            callbacks.onToast('메모가 입력되었습니다. 출석 · 지각 · 결석 중 하나를 선택해 저장하세요.');
        }
    });
}

/* ============================================================================
 * 렌더링 파이프라인
 * ========================================================================== */
export function renderCheckView() {
    if (isViewer()) return;

    // 마스터 구역 범위 토글 동기화
    document.querySelectorAll('#masterZoneScopeGroup .seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.zone === state.masterZoneScope);
    });

    // 조모임일 때는 부서 필터 칩에서 비대상 부서(봉사회·청년회·대학부) 숨김
    const isJo = state.session.meeting_type === 'JO';
    if (isJo && !['전체', '어', '은'].includes(state.checkDept)) {
        state.checkDept = '전체';
    }
    document.querySelectorAll('#checkDeptFilter .seg-btn').forEach((b) => {
        const dept = b.dataset.dept;
        const hideForJo = isJo && !['전체', '어', '은'].includes(dept);
        b.classList.toggle('hidden', hideForJo);
        b.classList.toggle('active', dept === state.checkDept);
    });

    document.querySelectorAll('#sortOrderGroup .seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.sort === state.sortMode);
    });

    const saveBtn = document.getElementById('btnSaveAttendance');
    if (saveBtn) {
        if (isMaster() && state.masterZoneScope === 'ALL') {
            saveBtn.textContent = '변경분 저장';
        } else if (isMaster()) {
            saveBtn.textContent = `${state.masterZoneScope}구역 저장`;
        } else {
            saveBtn.textContent = '우리 구역 저장';
        }
    }

    renderSessionBar();
    renderMasterZoneProgress();
    renderProgressBanner();
    renderZoneDateMemoCard();
    renderLiveStats();
    renderMemberCards();
    renderDirtyBadge();
}

function renderSessionBar() {
    const mt = state.session.meeting_type || 'SUN';
    const isMonthly = mt === 'ZONE' || mt === 'JO';

    document.querySelectorAll('#meetingTypeGroup .seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.meeting === mt);
    });

    document.getElementById('datePickerCluster')?.classList.toggle('hidden', isMonthly);
    document.getElementById('monthPickerCluster')?.classList.toggle('hidden', !isMonthly);

    if (!isMonthly) {
        const dateEl = document.getElementById('sessionDate');
        const dayBadgeEl = document.getElementById('sessionDayBadge');
        if (dateEl) dateEl.value = state.session.session_date || CONFIG.REGIME_START_DATE;
        if (dayBadgeEl) {
            const dayKo = getDayOfWeekKo(state.session.session_date);
            dayBadgeEl.textContent = dayKo ? `${dayKo}요일` : '';
        }
    } else {
        renderSessionMonthDropdown();
    }

    const typeEl = document.getElementById('sessionType');
    const rateEl = document.getElementById('sessionCountInRate');
    const noteEl = document.getElementById('sessionNote');
    if (typeEl) typeEl.value = state.session.session_type || '정규';
    if (rateEl) rateEl.checked = Boolean(state.session.count_in_rate);
    if (noteEl) noteEl.value = state.session.event_note || '';

    const drawer = document.getElementById('sessionDetailDrawer');
    const toggleBtn = document.getElementById('btnToggleSessionPanel');
    if (drawer) drawer.classList.toggle('hidden', !isMaster() || !state.sessionPanelOpen);
    if (toggleBtn) {
        toggleBtn.setAttribute('aria-expanded', String(state.sessionPanelOpen));
        toggleBtn.textContent = state.sessionPanelOpen ? '일정 설정 ▴' : '일정 설정 ▾';
    }

    const metaEl = document.getElementById('sessionSummaryMeta');
    if (!metaEl) return;
    const sType = state.session.session_type || '정규';
    const pills = [];
    pills.push(`<span class="tag ${sType === '정규' ? 'tag-ok' : 'tag-sub'}">${esc(sType)}</span>`);
    pills.push(`<span class="tag">${state.session.count_in_rate ? '출석률 반영' : '분모 제외'}</span>`);
    if (state.session.event_note) {
        pills.push(`<span class="tag tag-dept-bong">${esc(state.session.event_note)}</span>`);
    }
    metaEl.innerHTML = pills.join('');
}

function renderSessionMonthDropdown() {
    const sel = document.getElementById('sessionMonthSelect');
    if (!sel) return;
    const curYm = state.session.year_month || CONFIG.REGIME_START_MONTH;
    const years = new Set(['2027', curYm.slice(0, 4)]);
    (state.sessions || []).forEach((s) => {
        if (s.year_month && s.year_month >= CONFIG.REGIME_START_MONTH) {
            years.add(s.year_month.slice(0, 4));
        }
    });
    const sortedYears = Array.from(years).sort();
    const options = [];
    sortedYears.forEach((y) => {
        for (let m = 1; m <= 12; m++) {
            const ym = `${y}-${String(m).padStart(2, '0')}`;
            options.push(
                `<option value="${esc(ym)}" ${ym === curYm ? 'selected' : ''}>${y}년 ${m}월</option>`
            );
        }
    });
    sel.innerHTML = options.join('');
}

/* ============================================================================
 * 실시간 4개 구역 현황 집계 (로컬 미저장 수정 즉시 반영)
 * ========================================================================== */
export function getLiveZoneProgress() {
    const mt = state.session.meeting_type || 'SUN';
    const statsMap = {};
    (state.zones || []).forEach((z) => {
        statsMap[z.zone_id] = {
            ...z,
            active_total: 0,
            checked_cnt: 0,
            present_cnt: 0,
            late_cnt: 0,
            recognized_cnt: 0,
            absent_cnt: 0,
            meeting_date_memo: state.zoneDateMemos[z.zone_id] || '',
            status: 'pending'
        };
    });

    state.members.forEach((m) => {
        if (!m.active || m.member_status !== '활동') return;
        if (!isMemberEligibleForMeeting(m, mt)) return;
        const box = statsMap[m.zone_id];
        if (!box) return;
        box.active_total++;

        const log = state.logsMap[m.member_id];
        if (!log || !log.status_label) return;
        box.checked_cnt++;
        if (log.status_label === '출석') {
            box.present_cnt++;
            box.recognized_cnt++;
        } else if (log.status_label === '지각') {
            box.late_cnt++;
            box.recognized_cnt++;
        } else if (log.status_label === '결석') {
            box.absent_cnt++;
        }
    });

    const list = (state.zones || []).map((z) => {
        const box = statsMap[z.zone_id];
        box.attendance_rate = box.active_total > 0 ? box.recognized_cnt / box.active_total : 0;
        if (box.active_total > 0 && box.checked_cnt >= box.active_total) {
            box.status = 'complete';
        } else if (box.checked_cnt > 0) {
            box.status = 'partial';
        } else {
            box.status = 'pending';
        }
        return box;
    });

    const completed = list.filter((x) => x.status === 'complete');
    const pending = list.filter((x) => x.checked_cnt === 0);
    const incomplete = list.filter((x) => x.checked_cnt < x.active_total);

    return {
        total_zones: list.length,
        completed_zones_cnt: completed.length,
        pending_zone_names: pending.map((x) => x.name),
        incomplete_zone_names: incomplete.map((x) => `${x.name}(${x.checked_cnt}/${x.active_total})`),
        zones: list
    };
}

function renderMasterZoneProgress() {
    const card = document.getElementById('masterZoneProgressCard');
    if (!card) return;
    if (!isMaster()) {
        card.classList.add('hidden');
        return;
    }
    card.classList.remove('hidden');

    const progress = getLiveZoneProgress();
    const badge = document.getElementById('zoneProgressSummaryBadge');
    if (badge) {
        badge.textContent = `${progress.completed_zones_cnt}/${progress.total_zones}구역 완료`;
        badge.className = `badge ${progress.completed_zones_cnt === progress.total_zones ? 'badge-ok' : 'badge-warn'}`;
    }

    const grid = document.getElementById('masterZoneProgressGrid');
    if (!grid) return;

    grid.innerHTML = progress.zones.map((z) => {
        const statusCls = z.status === 'complete' ? 'is-complete' : (z.status === 'partial' ? 'is-partial' : 'is-pending');
        const isSelected = state.masterZoneScope === z.zone_id;
        const statusLabel = z.status === 'complete' ? '완료' : (z.status === 'partial' ? '진행중' : '미입력');
        const pct = (z.attendance_rate * 100).toFixed(0);
        return `
      <button type="button" class="zone-prog-tile ${statusCls} ${isSelected ? 'is-selected' : ''}" data-zone-id="${esc(z.zone_id)}">
        <div class="zone-prog-head">
          <span class="zone-prog-name">${esc(z.name)}</span>
          <span class="zone-prog-count">${z.checked_cnt}/${z.active_total}</span>
        </div>
        <div class="zone-prog-sub">
          <span>${statusLabel}</span>
          <span>출석 ${z.recognized_cnt}명 (${pct}%)</span>
        </div>
      </button>
    `;
    }).join('');
}

/* ============================================================================
 * 현재 범위 성도 추출 · 통계 · 진행률 · 날짜 메모
 * ========================================================================== */
function getEditableMemoZoneId() {
    if (!isMaster()) return getMyZoneId();
    return state.masterZoneScope !== 'ALL' ? state.masterZoneScope : '';
}

function getScopeMembers(includeInactive = false) {
    const mt = state.session.meeting_type || 'SUN';
    const myZone = getMyZoneId();

    return state.members.filter((m) => {
        if (!isMemberEligibleForMeeting(m, mt)) return false;

        if (!isMaster()) {
            if (m.zone_id !== myZone) return false;
        } else if (state.masterZoneScope !== 'ALL') {
            if (m.zone_id !== state.masterZoneScope) return false;
        }

        if (includeInactive) return true;
        const log = state.logsMap[m.member_id];
        return (m.active && m.member_status === '활동') || Boolean(log && log.status_label);
    });
}

function computeEligibleStatsFor(memberList) {
    const mt = state.session.meeting_type || 'SUN';
    const regulars = memberList.filter(
        (m) => m.active && m.member_status === '활동' && isMemberEligibleForMeeting(m, mt)
    );
    const stats = {
        total: regulars.length,
        checked: 0,
        present: 0,
        late: 0,
        recognized: 0,
        absent: 0,
        unmarked: 0
    };

    regulars.forEach((m) => {
        const log = state.logsMap[m.member_id];
        if (!log || !log.status_label) {
            stats.unmarked++;
            return;
        }
        stats.checked++;
        if (log.status_label === '출석') {
            stats.present++;
            stats.recognized++;
        } else if (log.status_label === '지각') {
            stats.late++;
            stats.recognized++;
        } else if (log.status_label === '결석') {
            stats.absent++;
        }
    });
    return stats;
}

export function getScopedEligibleStats() {
    return computeEligibleStatsFor(getScopeMembers(true));
}

export function getAllEligibleStats() {
    return computeEligibleStatsFor(state.members);
}

function renderProgressBanner() {
    const stats = getScopedEligibleStats();
    const zoneTag = document.getElementById('checkZoneTag');
    const titleEl = document.getElementById('checkScopeTitle');
    const textEl = document.getElementById('checkProgressText');
    const fillEl = document.getElementById('checkProgressFill');

    const pct = stats.total > 0 ? Math.round((stats.checked / stats.total) * 100) : 0;
    const attPct = stats.total > 0 ? ((stats.recognized / stats.total) * 100).toFixed(1) : '0.0';
    if (textEl) textEl.textContent = `${stats.checked}/${stats.total}명 체크 (${pct}%) · 대표출석 ${attPct}%`;
    if (fillEl) fillEl.style.width = `${pct}%`;

    const meetingLabel = CONFIG.MEETING_LABELS[state.session.meeting_type] || '';
    if (!isMaster()) {
        const zInfo = getEffectiveZoneInfo(getMyZoneId());
        if (zoneTag) {
            zoneTag.textContent = zInfo ? zInfo.name : '담당 구역';
            zoneTag.className = `tag ${getZoneTagClass(getMyZoneId())}`;
        }
        if (titleEl) {
            titleEl.textContent = `${state.session.label || meetingLabel}`;
        }
        return;
    }

    if (state.masterZoneScope !== 'ALL') {
        const zInfo = getEffectiveZoneInfo(state.masterZoneScope);
        if (zoneTag) {
            zoneTag.textContent = zInfo ? zInfo.name : `${state.masterZoneScope}구역`;
            zoneTag.className = `tag ${getZoneTagClass(state.masterZoneScope)}`;
        }
        if (titleEl) {
            titleEl.textContent = `${state.session.label} · ${zInfo ? zInfo.name : ''}`;
        }
    } else {
        if (zoneTag) {
            zoneTag.textContent = '1교구 전체';
            zoneTag.className = 'tag tag-zone';
        }
        if (titleEl) {
            titleEl.textContent = `${state.session.label} · 11~14구역 전체`;
        }
    }
}

function renderZoneDateMemoCard() {
    const card = document.getElementById('zoneDateMemoCard');
    if (!card) return;
    const mt = state.session.meeting_type;
    const isMonthly = mt === 'ZONE' || mt === 'JO';
    card.classList.toggle('hidden', !isMonthly);
    if (!isMonthly) return;

    const labelEl = document.getElementById('zoneDateMemoLabel');
    const inputEl = document.getElementById('inputMeetingDateMemo');
    const hintEl = document.getElementById('zoneDateMemoHint');
    const mtLabel = CONFIG.MEETING_LABELS[mt] || '모임';
    const editableZone = getEditableMemoZoneId();

    if (editableZone) {
        if (labelEl) labelEl.textContent = `${editableZone}구역 ${mtLabel} 날짜 메모 (선택)`;
        if (inputEl) {
            inputEl.disabled = false;
            if (document.activeElement !== inputEl) {
                inputEl.value = state.zoneDateMemos[editableZone] || '';
            }
            inputEl.placeholder = '예: 1/17(일) 오후, 1/15(목) 오전 등 (비워 두어도 저장 가능)';
        }
        if (hintEl) hintEl.textContent = '구역별로 모임 날짜가 다를 때 참고용으로 남기는 선택 항목입니다.';
    } else {
        if (labelEl) labelEl.textContent = `구역별 ${mtLabel} 날짜 메모 현황`;
        if (inputEl) {
            inputEl.disabled = true;
            inputEl.value = '';
            inputEl.placeholder = '위에서 특정 구역(11~14구역)을 선택하면 해당 구역의 날짜 메모를 입력할 수 있습니다.';
        }
        if (hintEl) {
            const summaryParts = (state.zones || []).map((z) => {
                const val = state.zoneDateMemos[z.zone_id] || '미입력';
                return `${z.name}: ${val}`;
            });
            hintEl.textContent = summaryParts.join(' · ');
        }
    }
}

function renderLiveStats() {
    const stats = getScopedEligibleStats();
    const setTxt = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    };
    setTxt('cntPresent', stats.present);
    setTxt('cntLate', stats.late);
    setTxt('cntAbsent', stats.absent);
    setTxt('cntUnmarked', stats.unmarked);

    document.querySelectorAll('#liveStatsStrip .stat-pill').forEach((pill) => {
        pill.classList.toggle('active-filter', pill.dataset.statusFilter === state.filterStatus);
    });

    const bar = document.getElementById('activeFilterBar');
    if (!bar) return;
    if (state.filterStatus !== '전체') {
        const labelMap = {
            '출석': '정시 출석(2) 성도만 보는 중',
            '지각': '지각(1) 성도만 보는 중',
            '결석': '결석(0) 성도만 보는 중',
            '미체크': '아직 체크하지 않은 성도만 보는 중'
        };
        setTxt('activeFilterLabel', labelMap[state.filterStatus] || '');
        bar.classList.remove('hidden');
    } else {
        bar.classList.add('hidden');
    }
}

/* ============================================================================
 * 성도 출석 카드 렌더링 (출석/지각/결석 3버튼 + 간단 메모)
 * ========================================================================== */
function renderCardHtml(m) {
    const log = state.logsMap[m.member_id] || {};
    const st = log.status_label || '';
    const isDirty = state.dirtyIds.has(m.member_id);
    const memoText = String(log.memo || '').trim();
    const genderTagCls = m.gender === 'S' ? 'tag-sis' : 'tag-bro';

    const statuses = ['출석', '지각', '결석'];
    const statusBtnsHtml = statuses.map((s) => `
    <button type="button" class="st-btn ${st === s ? `active-${s}` : ''}" data-status="${s}">${s}</button>
  `).join('');

    return `
    <article class="member-card ${st ? `status-${st}` : ''} ${isDirty ? 'is-dirty' : ''}" data-member-id="${esc(m.member_id)}">
      <div class="member-head">
        <div class="member-meta">
          <span class="member-name">${esc(m.name)}</span>
          <span class="tag ${genderTagCls}">${esc(m.gender)}</span>
          <span class="tag ${getDeptTagClass(m.dept)}">${esc(getDeptLabel(m.dept, true))}</span>
          ${isMaster() && state.masterZoneScope === 'ALL' ? `<span class="tag ${getZoneTagClass(m.zone_id)}">${esc(m.zone_id)}구역</span>` : ''}
          ${m.member_status !== '활동' ? `<span class="tag tag-sub">${esc(m.member_status)}</span>` : ''}
          ${!m.active ? '<span class="tag">비활성</span>' : ''}
        </div>
      </div>

      <div class="status-btn-row">${statusBtnsHtml}</div>

      <button type="button" class="memo-bar-btn ${memoText ? 'has-memo' : ''}">
        <span class="memo-bar-left">
          ${memoText
            ? `<span class="memo-dot"></span><span>${esc(memoText)}</span>`
            : '<span>+ 간단 메모 입력 (선택)</span>'}
        </span>
        <span class="memo-bar-edit">${memoText ? '수정' : '메모'}</span>
      </button>
    </article>
  `;
}

function getFilteredCheckMembers() {
    const baseList = getScopeMembers(state.showInactive);
    return baseList.filter((m) => {
        const log = state.logsMap[m.member_id] || {};
        if (!matchesDeptFilter(m.dept, state.checkDept)) return false;
        if (!matchesKoreanQuery(m.name, state.searchQuery)) return false;

        if (state.filterStatus !== '전체') {
            if (state.filterStatus === '미체크' && log.status_label) return false;
            if (['출석', '지각', '결석'].includes(state.filterStatus) && log.status_label !== state.filterStatus) {
                return false;
            }
        }
        return true;
    });
}

function renderMemberCards() {
    const container = document.getElementById('memberCardList');
    if (!container) return;

    const filtered = getFilteredCheckMembers();
    if (filtered.length === 0) {
        container.innerHTML = '<div class="card muted">조건에 맞는 성도가 없습니다. 상단 필터나 검색어를 확인해 주세요.</div>';
        return;
    }

    // 마스터 전체 보기일 때는 11~14구역별 섹션으로 구분
    const groupByZone = isMaster() && state.masterZoneScope === 'ALL';
    if (groupByZone) {
        const blocks = [];
        (state.zones || []).forEach((z) => {
            const inZone = sortMembers(filtered.filter((m) => m.zone_id === z.zone_id), state.sortMode);
            if (inZone.length === 0) return;
            blocks.push(`
        <div>
          <h3 class="group-section-title">
            <span class="tag ${getZoneTagClass(z.zone_id)}">${esc(z.name)}</span>
            <span>${inZone.length}명</span>
          </h3>
          <div class="member-grid">${inZone.map(renderCardHtml).join('')}</div>
        </div>
      `);
        });
        container.innerHTML = blocks.join('');
        return;
    }

    // 단일 구역 + 전체 부서 + 가나다순이 아닐 때는 부서별 구분선 표시 (30명 명단 스캔 최적화)
    const groupByDept = state.checkDept === '전체' && state.sortMode !== 'name_asc';
    if (groupByDept) {
        const deptOrder = ['봉', '어', '은', '청', '대'];
        const blocks = [];
        deptOrder.forEach((dCode) => {
            const inDept = sortMembers(filtered.filter((m) => m.dept === dCode), state.sortMode);
            if (inDept.length === 0) return;
            const meta = DEPT_META[dCode];
            blocks.push(`
        <div>
          <h3 class="group-section-title">
            <span class="tag ${meta.tagClass}">${esc(meta.label)}</span>
            <span>${inDept.length}명</span>
          </h3>
          <div class="member-grid">${inDept.map(renderCardHtml).join('')}</div>
        </div>
      `);
        });
        container.innerHTML = blocks.join('');
        return;
    }

    const sorted = sortMembers(filtered, state.sortMode);
    container.innerHTML = `<div class="member-grid">${sorted.map(renderCardHtml).join('')}</div>`;
}

function handleBulkAbsentUnmarked() {
    const candidates = getFilteredCheckMembers().filter((m) => {
        const log = state.logsMap[m.member_id];
        return m.active && m.member_status === '활동' && (!log || !log.status_label);
    });

    if (candidates.length === 0) {
        if (callbacks.onToast) callbacks.onToast('현재 화면에 미체크 활동 성도가 없습니다.');
        return;
    }

    const ok = window.confirm(
        `현재 화면의 미체크 활동 성도 ${candidates.length}명을 일괄 [결석] 처리할까요?\n(처리 후에도 개별 버튼으로 언제든 수정할 수 있으며, 하단 저장 버튼을 눌러야 시트에 반영됩니다.)`
    );
    if (!ok) return;

    candidates.forEach((m) => {
        setMemberLog(m.member_id, {
            status_label: '결석',
            status_code: 0
        });
    });

    renderCheckView();
    if (callbacks.onToast) {
        callbacks.onToast(`${candidates.length}명을 일괄 결석 처리했습니다. 저장 버튼을 눌러 시트에 반영해 주세요.`);
    }
}

function renderDirtyBadge() {
    const badge = document.getElementById('dirtyBadge');
    if (!badge) return;
    const dirtyRecCnt = getDirtyRecords().length;
    const dirtyMemoCnt = state.dirtyZoneMemoIds.size;

    if (dirtyRecCnt > 0 || dirtyMemoCnt > 0) {
        const parts = [];
        if (dirtyRecCnt > 0) parts.push(`출석 ${dirtyRecCnt}명`);
        if (dirtyMemoCnt > 0) parts.push('날짜메모');
        badge.textContent = `미저장 (${parts.join(' · ')})`;
        badge.className = 'badge badge-warn';
    } else if (state.session.finalized_at) {
        badge.textContent = `최종 마감됨 (${state.session.finalized_at.slice(11, 16)})`;
        badge.className = 'badge badge-ok';
    } else {
        badge.textContent = '동기화됨';
        badge.className = 'badge badge-muted';
    }
}

/* ============================================================================
 * 간단 메모 모달
 * ========================================================================== */
function syncQuickChipHighlights(val) {
    const clean = String(val || '').trim();
    document.querySelectorAll('#memoQuickChips .quick-chip').forEach((chip) => {
        const word = chip.dataset.memo || '';
        chip.classList.toggle('selected', Boolean(word && clean.includes(word)));
    });
}

function openMemoModal(memberId) {
    modalMemberId = memberId;
    const member = state.members.find((m) => m.member_id === memberId);
    const log = state.logsMap[memberId] || {};

    const titleEl = document.getElementById('memoModalTitle');
    const inputEl = document.getElementById('memoTextInput');
    if (titleEl) {
        titleEl.textContent = `${member ? member.name : ''} 간단 메모`;
    }
    if (inputEl) {
        inputEl.value = log.memo || '';
        syncQuickChipHighlights(inputEl.value);
    }

    const modal = document.getElementById('memoModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
        inputEl?.focus();
    }
}

function closeMemoModal() {
    modalMemberId = null;
    const modal = document.getElementById('memoModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
}