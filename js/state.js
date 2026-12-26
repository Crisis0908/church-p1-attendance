/**
 * 2027 부산교회 1교구 출석부 전역 상태 · 로컬 임시저장 관리 (v1.0.0)
 */
import {
    CONFIG,
    getDefaultSessionIdKst,
    getDefaultYearMonthKst,
    getZoneInfo,
    nowKstStr,
    parseSessionId
} from './config.js?v=1.0.0';

const initialSessionId = getDefaultSessionIdKst();
const initialParsed = parseSessionId(initialSessionId);

export const state = {
    apiVersion: '',
    authUser: null, // { officer_id, name, title, role, assigned_parish, assigned_zone, assigned_zone_name }
    zones: [...CONFIG.ZONES],

    sessionId: initialSessionId,
    session: {
        session_id: initialParsed.session_id,
        year_month: initialParsed.year_month,
        meeting_type: initialParsed.meeting_type,
        session_date: initialParsed.session_date,
        label: initialParsed.label,
        session_type: '정규',
        count_in_rate: true,
        event_note: '',
        finalized_at: ''
    },

    members: [],
    officers: [],       // MASTER_ADMIN 전용 (access_code 포함)
    officersPublic: [], // 구역 임원·열람 전용 (access_code 제외)
    sessions: [],
    sessionSummaries: [],
    zoneProgress: null,
    report: null,

    logsMap: {},                 // member_id -> log
    dirtyIds: new Set(),         // 출석·메모 변경 member_id 집합
    zoneDateMemos: {},           // zone_id -> '1/17(일) 오후'
    dirtyZoneMemoIds: new Set(), // 날짜 메모 변경 zone_id 집합

    // 화면 탭 & 필터 상태
    activeTab: 'check',

    // Tab 1: 출석체크
    masterZoneScope: 'ALL', // 'ALL' | '11' | '12' | '13' | '14'
    checkDept: '전체',      // '전체' | '봉' | '어' | '은' | '청년계' | '대'
    filterStatus: '전체',   // '전체' | '출석' | '지각' | '결석' | '미체크'
    sortMode: 'order_asc',  // 'order_asc' | 'dept_asc' | 'name_asc'
    searchQuery: '',
    showInactive: false,
    sessionPanelOpen: false,

    // Tab 2: 현황 · 리포트
    reportSubTab: 'session',       // 'session' | 'monthly' | 'personal'
    reportMeetingFilter: 'ALL',    // 'ALL' | 'SUN' | 'WED' | 'ZONE' | 'JO'
    reportPreviewMode: 'summary',  // 'summary' | 'detail'
    trendRange: 8,
    pngForceLight: true,

    // Tab 2-2: 월별 출결표 (지연 로딩)
    matrixMonth: getDefaultYearMonthKst(),
    matrixZone: 'ALL',
    matrixData: null,
    matrixLoadedKey: '',

    // Tab 2-3: 개인별 누적 · 심방 (지연 로딩)
    personalPeriodUnit: 'year',    // 'year' | 'quarter' | 'month'
    personalPeriodValue: '2027',
    personalMeetingType: 'ALL',
    personalZone: 'ALL',
    personalDept: '전체',
    personalSort: 'rate_desc',
    personalSearch: '',
    personalConsecOnly: false,
    personalShowInactive: false,
    personalData: null,
    personalLoadedKey: '',

    // Tab 3: 마스터 관리
    adminSubTab: 'members',        // 'members' | 'officers'
    adminZoneFilter: '전체',
    adminDeptFilter: '전체',
    adminStatusFilter: '전체',
    adminMemberSearch: ''
};

/* ============================================================================
 * 권한 · 구역 헬퍼
 * ========================================================================== */
export function isMaster() {
    return state.authUser?.role === 'MASTER_ADMIN';
}

export function isViewer() {
    return state.authUser?.role === 'VIEWER';
}

export function isZoneOfficer() {
    return state.authUser?.role === 'ZONE_OFFICER';
}

export function getMyZoneId() {
    return String(state.authUser?.assigned_zone || '').trim();
}

export function getEffectiveZoneInfo(zoneId) {
    const zid = String(zoneId || '').trim();
    return (state.zones || []).find((z) => z.zone_id === zid) || getZoneInfo(zid);
}

/* ============================================================================
 * 계정 · 세션별 격리 로컬 임시저장 (Draft)
 * ========================================================================== */
function draftKey(sessionId) {
    const oid = state.authUser?.officer_id || 'anon';
    return `${CONFIG.STORAGE_KEYS.DRAFT_PREFIX}${oid}_${sessionId}`;
}

export function saveLocalDraft() {
    if (!state.sessionId || !state.authUser || isViewer()) return;

    const dirtyRecords = {};
    state.dirtyIds.forEach((id) => {
        if (state.logsMap[id]) dirtyRecords[id] = state.logsMap[id];
    });

    const dirtyMemos = {};
    state.dirtyZoneMemoIds.forEach((zid) => {
        dirtyMemos[zid] = state.zoneDateMemos[zid] || '';
    });

    if (Object.keys(dirtyRecords).length === 0 && Object.keys(dirtyMemos).length === 0) {
        localStorage.removeItem(draftKey(state.sessionId));
        return;
    }

    localStorage.setItem(draftKey(state.sessionId), JSON.stringify({
        saved_at: nowKstStr(),
        records: dirtyRecords,
        zone_date_memos: dirtyMemos
    }));
}

export function loadLocalDraft(sessionId) {
    try {
        const raw = localStorage.getItem(draftKey(sessionId));
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

export function clearLocalDraft(sessionId) {
    if (!sessionId) return;
    localStorage.removeItem(draftKey(sessionId));
}

/* ============================================================================
 * Bootstrap 반영 · 로그/메모 수정 · Dirty 추출
 * ========================================================================== */
export function applyBootstrapData(data) {
    state.apiVersion = data.api_version || '';
    state.authUser = data.auth_user || null;
    state.zones = Array.isArray(data.zones) && data.zones.length ? data.zones : [...CONFIG.ZONES];

    const sid = data.session_id || data.session?.session_id || state.sessionId;
    const parsed = parseSessionId(sid);
    state.sessionId = parsed.session_id;
    state.session = data.session || {
        session_id: parsed.session_id,
        year_month: parsed.year_month,
        meeting_type: parsed.meeting_type,
        session_date: parsed.session_date,
        label: parsed.label,
        session_type: '정규',
        count_in_rate: true,
        event_note: '',
        finalized_at: ''
    };

    state.members = data.members || [];
    state.officers = Array.isArray(data.officers) ? data.officers : [];
    state.officersPublic = Array.isArray(data.officers_public) ? data.officers_public : [];
    state.sessions = data.sessions || [];
    state.sessionSummaries = data.session_summaries || [];
    state.zoneProgress = data.zone_progress || null;
    state.report = data.report || null;

    state.logsMap = {};
    (data.logs || []).forEach((log) => {
        state.logsMap[log.member_id] = { ...log };
    });

    state.zoneDateMemos = { ...(data.zone_date_memos || {}) };
    state.dirtyIds.clear();
    state.dirtyZoneMemoIds.clear();

    // 조모임 진입 시 비대상 부서 필터 자동 초기화
    if (state.session.meeting_type === 'JO' && !['전체', '어', '은'].includes(state.checkDept)) {
        state.checkDept = '전체';
    }

    // 구역 임원은 월별 출결표 기본 구역을 본인 구역으로 초기화(최초 1회)
    if (isZoneOfficer() && state.matrixLoadedKey === '' && getMyZoneId()) {
        state.matrixZone = getMyZoneId();
    }

    let restoredCount = 0;
    if (!isViewer()) {
        const draft = loadLocalDraft(state.sessionId);
        if (draft) {
            const myZone = getMyZoneId();
            const memberMap = {};
            state.members.forEach((m) => { memberMap[m.member_id] = m; });

            if (draft.records) {
                Object.entries(draft.records).forEach(([memberId, rec]) => {
                    const m = memberMap[memberId];
                    if (!m) return;
                    if (!isMaster() && m.zone_id !== myZone) return;
                    state.logsMap[memberId] = { ...rec };
                    state.dirtyIds.add(memberId);
                    restoredCount++;
                });
            }

            if (draft.zone_date_memos) {
                Object.entries(draft.zone_date_memos).forEach(([zid, memoVal]) => {
                    if (!isMaster() && zid !== myZone) return;
                    state.zoneDateMemos[zid] = String(memoVal || '');
                    state.dirtyZoneMemoIds.add(zid);
                });
            }
        }
    }

    return restoredCount;
}

export function setMemberLog(memberId, patch) {
    const checkedBy = state.authUser?.name || '임원';
    const member = state.members.find((m) => m.member_id === memberId);
    const prev = state.logsMap[memberId] || {
        log_key: `${state.sessionId}_${memberId}`,
        session_id: state.sessionId,
        year_month: state.session.year_month,
        meeting_type: state.session.meeting_type,
        member_id: memberId,
        parish_snap: member ? member.parish : CONFIG.PARISH_NAME,
        zone_snap: member ? member.zone_id : '',
        dept_snap: member ? member.dept : '',
        gender_snap: member ? member.gender : '',
        status_code: null,
        status_label: '',
        memo: '',
        checked_at: '',
        checked_by: checkedBy
    };

    const next = {
        ...prev,
        ...patch,
        session_id: state.sessionId,
        year_month: state.session.year_month,
        meeting_type: state.session.meeting_type,
        member_id: memberId,
        zone_snap: member ? member.zone_id : prev.zone_snap,
        dept_snap: member ? member.dept : prev.dept_snap,
        gender_snap: member ? member.gender : prev.gender_snap,
        checked_at: nowKstStr(),
        checked_by: checkedBy
    };

    if (next.status_label && CONFIG.STATUS_TO_CODE[next.status_label] !== undefined) {
        next.status_code = CONFIG.STATUS_TO_CODE[next.status_label];
    } else if (next.status_code !== null && CONFIG.CODE_TO_STATUS[next.status_code]) {
        next.status_label = CONFIG.CODE_TO_STATUS[next.status_code];
    }

    state.logsMap[memberId] = next;
    state.dirtyIds.add(memberId);
    saveLocalDraft();
    return next;
}

export function setZoneDateMemo(zoneId, memoText) {
    const zid = String(zoneId || '').trim();
    if (!zid) return;
    if (!isMaster() && zid !== getMyZoneId()) return;
    state.zoneDateMemos[zid] = String(memoText || '');
    state.dirtyZoneMemoIds.add(zid);
    saveLocalDraft();
}

export function getDirtyRecords() {
    const validStatuses = new Set(['출석', '지각', '결석']);
    const myZone = getMyZoneId();
    const memberMap = {};
    state.members.forEach((m) => { memberMap[m.member_id] = m; });

    const out = [];
    state.dirtyIds.forEach((memberId) => {
        const rec = state.logsMap[memberId];
        const m = memberMap[memberId];
        if (!rec || !m || !validStatuses.has(rec.status_label)) return;
        if (!isMaster() && m.zone_id !== myZone) return;

        out.push({
            member_id: rec.member_id,
            status_code: CONFIG.STATUS_TO_CODE[rec.status_label],
            status_label: rec.status_label,
            memo: String(rec.memo || '').trim(),
            checked_at: rec.checked_at || nowKstStr()
        });
    });
    return out;
}

export function getDirtyZoneDateMemos() {
    const myZone = getMyZoneId();
    const out = {};
    state.dirtyZoneMemoIds.forEach((zid) => {
        if (!isMaster() && zid !== myZone) return;
        out[zid] = String(state.zoneDateMemos[zid] || '').trim();
    });
    return out;
}

export function hasUnsavedChanges() {
    return getDirtyRecords().length > 0 || state.dirtyZoneMemoIds.size > 0;
}

export function markSynced() {
    state.dirtyIds.clear();
    state.dirtyZoneMemoIds.clear();
    clearLocalDraft(state.sessionId);
    invalidateLazyCaches();
}

export function invalidateLazyCaches() {
    state.matrixLoadedKey = '';
    state.personalLoadedKey = '';
}