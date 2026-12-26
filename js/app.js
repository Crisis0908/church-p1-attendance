/**
 * 2027 부산교회 1교구 출석부 메인 진입점 · 권한 라우팅 · 마감/초기화 제어 (v1.0.0)
 */
import { esc, initTheme, toggleTheme } from './config.js?v=1.0.0';
import {
    apiBootstrap,
    apiFinalizeSession,
    apiPing,
    apiResetSession,
    apiSaveAttendance,
    apiSaveSession,
    clearAccessCode,
    getAccessCode,
    getGasUrl,
    getRememberCode,
    setAccessCode,
    setGasUrl
} from './api.js?v=1.0.0';
import {
    applyBootstrapData,
    getDirtyRecords,
    getDirtyZoneDateMemos,
    getMyZoneId,
    hasUnsavedChanges,
    invalidateLazyCaches,
    isMaster,
    isViewer,
    markSynced,
    state
} from './state.js?v=1.0.0';
import {
    getAllEligibleStats,
    getLiveZoneProgress,
    initCheckView,
    renderCheckView
} from './checkView.js?v=1.0.0';
import { initReportView, renderReportView } from './reportView.js?v=1.0.0';
import { initAdminView, renderAdminView } from './adminView.js?v=1.0.0';

let toastTimer = null;
let isConnected = false;
let isAuthSubmitting = false;

/* ============================================================================
 * 공통 UI 헬퍼 (토스트 · 로딩 · 헤더 배지 · 권한별 화면 가시성)
 * ========================================================================== */
function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3400);
}

function setLoading(isLoading, text = '구글 시트 동기화 중...') {
    const el = document.getElementById('loadingOverlay');
    const txt = document.getElementById('loadingText');
    if (txt) txt.textContent = text;
    if (el) el.classList.toggle('hidden', !isLoading);
}

function updateHeaderRoleBadge(connected) {
    isConnected = connected;
    const el = document.getElementById('headerRoleBadge');
    if (!el) return;

    if (!connected || !state.authUser) {
        el.textContent = '미연결';
        el.className = 'badge badge-muted';
        return;
    }

    const u = state.authUser;
    if (u.role === 'MASTER_ADMIN') {
        el.textContent = `마스터 · ${u.name}`;
        el.className = 'badge badge-master';
    } else if (u.role === 'VIEWER') {
        el.textContent = `열람 전용 · ${u.name}`;
        el.className = 'badge badge-viewer';
    } else {
        el.textContent = `${u.assigned_zone_name || `${u.assigned_zone}구역`} · ${u.name}`;
        el.className = 'badge badge-ok';
    }
}

function applyRoleVisibility() {
    const master = isMaster();
    const viewer = isViewer();

    // 메인 3개 탭 노출 제어
    document.getElementById('tabBtnCheck')?.classList.toggle('hidden', viewer);
    document.getElementById('tabBtnReport')?.classList.remove('hidden');
    document.getElementById('tabBtnAdmin')?.classList.toggle('hidden', !master);

    // 마스터 전용 개별 컨트롤 제어
    document.getElementById('btnResetSession')?.classList.toggle('hidden', !master);
    document.getElementById('btnToggleSessionPanel')?.classList.toggle('hidden', !master);
    document.getElementById('btnFinalizeSession')?.classList.toggle('hidden', !master);
    document.getElementById('masterZoneProgressCard')?.classList.toggle('hidden', !master);

    // 허용되지 않은 탭에 머물러 있으면 안전한 기본 탭으로 이동
    if (viewer && state.activeTab !== 'report') {
        switchTab('report', true);
    } else if (!master && state.activeTab === 'admin') {
        switchTab('check', true);
    }
}

function switchTab(tabName, skipRender = false) {
    if (isViewer() && tabName !== 'report') tabName = 'report';
    if (!isMaster() && tabName === 'admin') tabName = 'check';

    state.activeTab = tabName;
    document.querySelectorAll('.tab-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
        panel.classList.toggle('active', panel.id === `tab-${tabName}`);
    });

    if (skipRender) return;
    if (tabName === 'check') renderCheckView();
    if (tabName === 'report') renderReportView();
    if (tabName === 'admin') renderAdminView();
}

function renderAll() {
    applyRoleVisibility();
    if (!isViewer()) renderCheckView();
    renderReportView();
    if (isMaster()) renderAdminView();
}

/* ============================================================================
 * 서버 데이터 로드 (인증 오류와 화면 렌더링 오류 완전 격리)
 * ========================================================================== */
async function loadSessionData(targetSessionId, opts = {}) {
    let data;
    try {
        setLoading(true, '1교구 출석부 불러오는 중...');
        data = await apiBootstrap(targetSessionId);
    } catch (err) {
        const errMsg = String(err?.message || '연결에 실패했습니다.');
        if (errMsg.includes('코드') || errMsg.includes('일치하지')) {
            clearAccessCode();
        }
        updateHeaderRoleBadge(false);
        showToast(errMsg);
        if (!opts.skipOpenModalOnFail) {
            openAuthModal();
        }
        setLoading(false);
        return false;
    }

    // 1) 서버 인증 통과 즉시 검증된 코드 저장 및 인증 창 자동 닫기
    if (opts.codeToCommit) {
        setAccessCode(opts.codeToCommit.code, opts.codeToCommit.remember);
    }
    closeAuthModal();

    // 2) 화면 렌더링은 별도 try/catch로 분리
    try {
        const prevRole = state.authUser?.role || '';
        const restored = applyBootstrapData(data);
        updateHeaderRoleBadge(true);

        if (opts.isFreshLogin || prevRole !== state.authUser?.role) {
            state.activeTab = isViewer() ? 'report' : 'check';
            switchTab(state.activeTab, true);
        }

        renderAll();
        if (restored > 0) {
            showToast(`미저장 로컬 기록 ${restored}명을 복원했습니다. 저장 버튼을 눌러 시트에 반영해 주세요.`);
        }
    } catch (renderErr) {
        console.error('renderAll error:', renderErr);
        showToast(`화면 표시 중 오류가 발생했습니다: ${renderErr.message}`);
    } finally {
        setLoading(false);
    }
    return true;
}

/* ============================================================================
 * 출석 · 날짜 메모 저장 / 최종 마감 / 세션 초기화
 * ========================================================================== */
async function syncAttendance() {
    if (isViewer()) return;

    const records = getDirtyRecords();
    const dirtyMemos = getDirtyZoneDateMemos();
    const memoZoneIds = Object.keys(dirtyMemos);
    const hasMemoChange = memoZoneIds.length > 0;

    const sessionMeta = {
        session_type: state.session.session_type,
        count_in_rate: state.session.count_in_rate,
        event_note: state.session.event_note
    };

    if (records.length === 0 && !hasMemoChange && !isMaster()) {
        showToast('변경된 출석 기록이나 날짜 메모가 없습니다.');
        return;
    }

    try {
        setLoading(true, '구글 시트에 저장 중...');
        if (records.length > 0 || hasMemoChange) {
            const payload = {
                session_id: state.sessionId,
                session_meta: isMaster() ? sessionMeta : undefined,
                records
            };
            if (hasMemoChange) {
                if (isMaster()) {
                    payload.zone_date_memos = dirtyMemos;
                } else {
                    const myZone = getMyZoneId();
                    payload.zone_id = myZone;
                    payload.meeting_date_memo = dirtyMemos[myZone] ?? '';
                }
            }
            await apiSaveAttendance(payload);
            markSynced();
        } else if (isMaster()) {
            await apiSaveSession({ ...state.session, ...sessionMeta, session_id: state.sessionId });
            invalidateLazyCaches();
        }

        const fresh = await apiBootstrap(state.sessionId);
        applyBootstrapData(fresh);
        renderAll();

        if (records.length > 0 && hasMemoChange) {
            showToast(`출석 ${records.length}명과 모임 날짜 메모가 저장되었습니다.`);
        } else if (records.length > 0) {
            showToast(`${records.length}명 출석 기록이 구글 시트에 저장되었습니다.`);
        } else if (hasMemoChange) {
            showToast('모임 날짜 메모가 저장되었습니다.');
        } else {
            showToast('세션 일정 설정이 저장되었습니다.');
        }
    } catch (err) {
        showToast(err.message);
    } finally {
        setLoading(false);
    }
}

function openFinalizeModal() {
    if (!isMaster()) return;
    const stats = getAllEligibleStats();
    const progress = getLiveZoneProgress();
    const isBreak = state.session.session_type === '휴회';

    const summaryEl = document.getElementById('finalizeSummaryText');
    if (summaryEl) {
        const pct = stats.total > 0 ? ((stats.recognized / stats.total) * 100).toFixed(1) : '0.0';
        summaryEl.innerHTML = `
      <strong>${esc(state.session.label)} · ${esc(state.session.session_type)}</strong><br />
      대표 출석 ${stats.recognized}/${stats.total}명 (${pct}%) · 정시 ${stats.present} · 지각 ${stats.late} · 결석 ${stats.absent}
    `;
    }

    const zoneBox = document.getElementById('finalizeZoneProgressBox');
    if (zoneBox) {
        const items = progress.zones.map((z) => {
            const icon = z.status === 'complete' ? '완료' : (z.status === 'partial' ? '일부' : '미입력');
            return `${esc(z.name)}(${z.checked_cnt}/${z.active_total}·${icon})`;
        });
        zoneBox.innerHTML = `
      <strong>4개 구역 입력 현황 (${progress.completed_zones_cnt}/${progress.total_zones}구역 완료)</strong><br />
      <span class="muted">${items.join(' · ')}</span>
    `;
    }

    // 미입력 구역 존재 시 빨간 경고 배너 & 이중 확인 잠금
    const hasIncomplete = !isBreak && progress.incomplete_zone_names.length > 0;
    const warnBanner = document.getElementById('finalizeWarningBanner');
    const warnText = document.getElementById('finalizeWarningText');
    const warnChk = document.getElementById('finalizePendingConfirmChk');
    const confirmBtn = document.getElementById('btnConfirmFinalize');

    if (warnBanner) warnBanner.classList.toggle('hidden', !hasIncomplete);
    if (warnText && hasIncomplete) {
        const pendingPart = progress.pending_zone_names.length
            ? `미입력 구역: ${progress.pending_zone_names.join(', ')}`
            : `미완료 구역: ${progress.incomplete_zone_names.join(', ')}`;
        warnText.textContent = `${pendingPart} — 그대로 마감하면 미체크 성도가 결석(0) 처리됩니다.`;
    }
    if (warnChk) warnChk.checked = false;
    if (confirmBtn) confirmBtn.disabled = hasIncomplete;

    const unmarkedInfo = document.getElementById('finalizeUnmarkedInfo');
    if (unmarkedInfo) {
        unmarkedInfo.textContent = stats.unmarked > 0
            ? `전체 대상 성도 ${stats.total}명 중 미체크 성도가 ${stats.unmarked}명 있습니다.`
            : `전체 대상 성도 ${stats.total}명 전원 체크가 완료되었습니다.`;
    }

    const autoCheck = document.getElementById('finalizeAutoMarkAbsent');
    if (autoCheck) {
        autoCheck.checked = !isBreak;
        autoCheck.disabled = isBreak;
    }

    const modal = document.getElementById('finalizeModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    }
}

function closeFinalizeModal() {
    const modal = document.getElementById('finalizeModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
}

async function finalizeCurrentSession() {
    if (!isMaster()) return;
    const autoMark = document.getElementById('finalizeAutoMarkAbsent')?.checked ?? true;
    closeFinalizeModal();

    const sessionMeta = {
        session_type: state.session.session_type,
        count_in_rate: state.session.count_in_rate,
        event_note: state.session.event_note
    };

    try {
        setLoading(true, '세션 최종 마감 및 1교구 보고서 집계 중...');
        const dirtyRecords = getDirtyRecords();
        const dirtyMemos = getDirtyZoneDateMemos();
        const hasMemoChange = Object.keys(dirtyMemos).length > 0;

        if (dirtyRecords.length > 0 || hasMemoChange) {
            await apiSaveAttendance({
                session_id: state.sessionId,
                session_meta: sessionMeta,
                records: dirtyRecords,
                zone_date_memos: hasMemoChange ? dirtyMemos : undefined
            });
            markSynced();
        }

        const res = await apiFinalizeSession({
            session_id: state.sessionId,
            auto_mark_absent: autoMark,
            session_meta: sessionMeta
        });
        invalidateLazyCaches();

        const fresh = await apiBootstrap(state.sessionId);
        applyBootstrapData(fresh);
        state.reportSubTab = 'session';
        renderAll();
        switchTab('report');
        showToast(`최종 마감 완료 (미체크 자동 결석 ${res.auto_marked_count}명 · 요약 시트 반영됨)`);
    } catch (err) {
        showToast(err.message);
    } finally {
        setLoading(false);
    }
}

function openResetModal() {
    if (!isMaster()) return;
    const logCount = Object.values(state.logsMap).filter((l) => l && l.status_label).length;
    const hasSummary = state.sessionSummaries.some((s) => s.session_id === state.sessionId);
    const dirtyCount = getDirtyRecords().length;

    const summaryBox = document.getElementById('resetSummaryBox');
    if (summaryBox) {
        summaryBox.innerHTML = `
      <strong>대상 세션: ${esc(state.session.label)} (${esc(state.session.session_type || '정규')})</strong><br />
      현재 기록: 출석 체크 ${logCount}명 · 세션 요약 ${hasSummary ? '1건' : '없음'}${dirtyCount > 0 ? ` · 미저장 ${dirtyCount}명` : ''}
    `;
    }

    const labelEl = document.getElementById('resetConfirmLabel');
    if (labelEl) labelEl.textContent = `${state.session.label} 기록만 삭제하는 것을 확인했습니다.`;

    const chk = document.getElementById('resetConfirmCheckbox');
    if (chk) chk.checked = false;
    const confirmBtn = document.getElementById('btnConfirmReset');
    if (confirmBtn) confirmBtn.disabled = true;

    const modal = document.getElementById('resetModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    }
}

function closeResetModal() {
    const modal = document.getElementById('resetModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
}

async function executeResetSession() {
    if (!isMaster()) return;
    const targetSessionId = state.sessionId;
    const targetLabel = state.session.label;
    closeResetModal();

    try {
        setLoading(true, `${targetLabel} 기록 초기화 중...`);
        const res = await apiResetSession(targetSessionId);
        markSynced();
        state.filterStatus = '전체';
        const fresh = await apiBootstrap(targetSessionId);
        applyBootstrapData(fresh);
        renderAll();
        showToast(`${targetLabel} 초기화 완료 (로그 ${res.deleted_logs}건 · 요약 ${res.deleted_session_summaries}건 삭제)`);
    } catch (err) {
        showToast(err.message);
    } finally {
        setLoading(false);
    }
}

/* ============================================================================
 * 초간단 임원 코드 로그인 모달
 * ========================================================================== */
function openAuthModal() {
    const urlInput = document.getElementById('inputGasUrl');
    const codeInput = document.getElementById('inputAccessCode');
    const rememberChk = document.getElementById('chkRememberCode');
    const advDetails = document.getElementById('advancedServerDetails');

    const curUrl = getGasUrl();
    if (urlInput) urlInput.value = curUrl;
    if (codeInput) codeInput.value = getAccessCode();
    if (rememberChk) rememberChk.checked = getRememberCode();
    // URL이 아직 미설정이면 고급 설정 자동 펼침
    if (advDetails) advDetails.open = !curUrl;

    const modal = document.getElementById('authModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
        if (curUrl) codeInput?.focus();
    }
}

function closeAuthModal() {
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
    }
    const modal = document.getElementById('authModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
}

/* ============================================================================
 * 앱 초기화 & 이벤트 바인딩
 * ========================================================================== */
function initApp() {
    initTheme();

    // 미저장 변경분 이탈 경고
    window.addEventListener('beforeunload', (e) => {
        if (!isViewer() && hasUnsavedChanges()) {
            e.preventDefault();
            e.returnValue = '';
        }
    });

    document.getElementById('btnToggleTheme')?.addEventListener('click', () => {
        const next = toggleTheme();
        if (state.report) renderReportView();
        showToast(next === 'dark' ? '다크 모드로 전환되었습니다.' : '라이트 모드로 전환되었습니다.');
    });

    document.querySelector('.tab-bar')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.tab-btn');
        if (btn) switchTab(btn.dataset.tab);
    });

    document.getElementById('btnOpenAuth')?.addEventListener('click', openAuthModal);
    document.getElementById('btnRefresh')?.addEventListener('click', () => {
        invalidateLazyCaches();
        loadSessionData(state.sessionId);
    });

    // 인증 모달 이벤트
    document.getElementById('btnCloseAuthModal')?.addEventListener('click', () => {
        if (isConnected) closeAuthModal();
        else showToast('먼저 고유 코드로 접속해 주세요.');
    });
    document.getElementById('authModal')?.addEventListener('click', (e) => {
        if (e.target.id === 'authModal' && isConnected) closeAuthModal();
    });

    document.getElementById('btnToggleCodeVis')?.addEventListener('click', () => {
        const input = document.getElementById('inputAccessCode');
        const btn = document.getElementById('btnToggleCodeVis');
        if (!input || !btn) return;
        const nextType = input.type === 'password' ? 'text' : 'password';
        input.type = nextType;
        btn.textContent = nextType === 'text' ? '숨김' : '보기';
    });

    document.getElementById('btnClearSavedCode')?.addEventListener('click', () => {
        clearAccessCode();
        const codeInput = document.getElementById('inputAccessCode');
        if (codeInput) codeInput.value = '';
        updateHeaderRoleBadge(false);
        showToast('이 기기에 저장된 고유 코드가 삭제되었습니다.');
    });

    document.getElementById('btnTestPing')?.addEventListener('click', async () => {
        const url = (document.getElementById('inputGasUrl')?.value || '').trim();
        try {
            setLoading(true, '서버 연결 확인 중...');
            const res = await apiPing(url);
            showToast(`1교구 서버 연결 성공 (v${res.version} · ${res.server_time})`);
        } catch (err) {
            showToast(err.message);
        } finally {
            setLoading(false);
        }
    });

    document.getElementById('authForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (isAuthSubmitting) return;
        isAuthSubmitting = true;
        const submitBtn = document.getElementById('btnAuthSubmit');
        if (submitBtn) submitBtn.disabled = true;

        try {
            const urlVal = (document.getElementById('inputGasUrl')?.value || '').trim();
            const codeVal = (document.getElementById('inputAccessCode')?.value || '').trim();
            const rememberVal = document.getElementById('chkRememberCode')?.checked ?? true;

            if (urlVal) setGasUrl(urlVal);
            // 세션 메모리에만 임시 반영해 서버 검증
            setAccessCode(codeVal, false);

            const ok = await loadSessionData(state.sessionId, {
                skipOpenModalOnFail: true,
                isFreshLogin: true,
                codeToCommit: { code: codeVal, remember: rememberVal }
            });

            if (ok) {
                const u = state.authUser;
                const roleTxt = u?.role === 'MASTER_ADMIN'
                    ? '마스터 관리자'
                    : (u?.role === 'VIEWER' ? '열람 전용' : `${u?.assigned_zone_name || ''} 임원`);
                showToast(
                    rememberVal
                        ? `${roleTxt}(${u?.name || ''}) 접속 완료 · 이 기기에 코드 유지됨`
                        : `${roleTxt}(${u?.name || ''}) 접속 완료 · 현재 세션만 유지`
                );
            } else {
                const codeInput = document.getElementById('inputAccessCode');
                if (codeInput) {
                    codeInput.value = '';
                    codeInput.focus();
                }
            }
        } finally {
            isAuthSubmitting = false;
            if (submitBtn) submitBtn.disabled = false;
        }
    });

    // 최종 마감 모달 이벤트
    document.getElementById('btnCloseFinalizeModal')?.addEventListener('click', closeFinalizeModal);
    document.getElementById('btnCancelFinalize')?.addEventListener('click', closeFinalizeModal);
    document.getElementById('finalizePendingConfirmChk')?.addEventListener('change', (e) => {
        const btn = document.getElementById('btnConfirmFinalize');
        if (btn) btn.disabled = !e.target.checked;
    });
    document.getElementById('btnConfirmFinalize')?.addEventListener('click', finalizeCurrentSession);
    document.getElementById('finalizeModal')?.addEventListener('click', (e) => {
        if (e.target.id === 'finalizeModal') closeFinalizeModal();
    });

    // 세션 초기화 모달 이벤트
    document.getElementById('btnCloseResetModal')?.addEventListener('click', closeResetModal);
    document.getElementById('btnCancelReset')?.addEventListener('click', closeResetModal);
    document.getElementById('resetConfirmCheckbox')?.addEventListener('change', (e) => {
        const btn = document.getElementById('btnConfirmReset');
        if (btn) btn.disabled = !e.target.checked;
    });
    document.getElementById('btnConfirmReset')?.addEventListener('click', executeResetSession);
    document.getElementById('resetModal')?.addEventListener('click', (e) => {
        if (e.target.id === 'resetModal') closeResetModal();
    });

    // 3개 뷰 초기화
    initCheckView({
        onSessionChange: (sid) => loadSessionData(sid),
        onSync: syncAttendance,
        onOpenFinalizeModal: openFinalizeModal,
        onOpenResetModal: openResetModal,
        onToast: showToast
    });

    initReportView({
        onSessionChange: (sid) => loadSessionData(sid),
        onToast: showToast
    });

    initAdminView({
        onDataChanged: renderAll,
        setLoading,
        onToast: showToast
    });

    // 최초 실행: URL과 저장된 코드가 있으면 자동 로그인, 없으면 인증 모달 오픈
    if (getGasUrl() && getAccessCode()) {
        loadSessionData(state.sessionId, { isFreshLogin: true });
    } else {
        openAuthModal();
    }
}

document.addEventListener('DOMContentLoaded', initApp);