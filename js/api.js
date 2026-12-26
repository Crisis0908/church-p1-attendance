/**
 * 2027 부산교회 1교구 출석부 API 통신 · 고유 코드 저장소 모듈 (v1.0.0)
 */
import { CONFIG } from './config.js?v=1.0.0';

const { STORAGE_KEYS, EXPECTED_SERVICE } = CONFIG;

export function getGasUrl() {
    return (localStorage.getItem(STORAGE_KEYS.GAS_URL) || CONFIG.DEFAULT_GAS_URL || '').trim();
}

export function setGasUrl(url) {
    const clean = String(url || '').trim();
    if (!clean) {
        localStorage.removeItem(STORAGE_KEYS.GAS_URL);
        return;
    }
    localStorage.setItem(STORAGE_KEYS.GAS_URL, clean);
}

export function getRememberCode() {
    const saved = localStorage.getItem(STORAGE_KEYS.REMEMBER_CODE);
    return saved === null ? true : saved === 'true';
}

export function getAccessCode() {
    return (
        sessionStorage.getItem(STORAGE_KEYS.ACCESS_CODE_SESSION) ||
        localStorage.getItem(STORAGE_KEYS.ACCESS_CODE_LOCAL) ||
        ''
    ).trim();
}

export function setAccessCode(code, remember = getRememberCode()) {
    const clean = String(code || '').trim();
    if (!clean) {
        clearAccessCode();
        return;
    }
    sessionStorage.setItem(STORAGE_KEYS.ACCESS_CODE_SESSION, clean);
    localStorage.setItem(STORAGE_KEYS.REMEMBER_CODE, remember ? 'true' : 'false');
    if (remember) {
        localStorage.setItem(STORAGE_KEYS.ACCESS_CODE_LOCAL, clean);
    } else {
        localStorage.removeItem(STORAGE_KEYS.ACCESS_CODE_LOCAL);
    }
}

export function clearAccessCode() {
    sessionStorage.removeItem(STORAGE_KEYS.ACCESS_CODE_SESSION);
    localStorage.removeItem(STORAGE_KEYS.ACCESS_CODE_LOCAL);
}

function assertUrl(urlOverride) {
    const url = String(urlOverride || getGasUrl()).trim();
    if (!url) {
        throw new Error('Apps Script 웹 앱 URL(/exec)이 설정되지 않았습니다. [고급 서버 설정]을 확인해 주세요.');
    }
    if (url.includes('script.googleusercontent.com/macros/echo')) {
        throw new Error('임시 echo 주소가 아닌 배포 관리의 원본 /exec 주소를 입력해 주세요.');
    }
    return url;
}

function assertExpectedService(data) {
    if (data && data.service && data.service !== EXPECTED_SERVICE) {
        throw new Error('다른 출석부(대학부·중고등부 등) 서버 주소가 연결되어 있습니다. 1교구 전용 /exec 주소를 확인해 주세요.');
    }
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function requestGet(params, urlOverride) {
    const baseUrl = assertUrl(urlOverride);
    const qs = new URLSearchParams(params).toString();
    const sep = baseUrl.includes('?') ? '&' : '?';

    const res = await fetch(`${baseUrl}${sep}${qs}`, {
        method: 'GET',
        redirect: 'follow'
    });

    if (!res.ok) {
        throw new Error(`서버 응답 오류 (HTTP ${res.status})`);
    }

    let data;
    try {
        data = await res.json();
    } catch {
        throw new Error('서버 응답이 올바른 JSON이 아닙니다. 웹 앱 배포 권한(모든 사용자)을 확인해 주세요.');
    }

    if (!data.ok) {
        throw new Error(data.error || '요청 처리에 실패했습니다.');
    }

    assertExpectedService(data);
    return data;
}

async function requestPost(payload, maxRetries = 3) {
    const baseUrl = assertUrl();

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        const res = await fetch(baseUrl, {
            method: 'POST',
            redirect: 'follow',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ ...payload, code: getAccessCode() })
        });

        if (!res.ok) {
            throw new Error(`서버 응답 오류 (HTTP ${res.status})`);
        }

        let data;
        try {
            data = await res.json();
        } catch {
            throw new Error('저장 응답 파싱에 실패했습니다. 웹 앱 배포 상태를 확인해 주세요.');
        }

        if (data.ok) {
            return data;
        }

        const msg = String(data.error || '저장에 실패했습니다.');
        const isLockConflict = msg.includes('저장 중입니다') || msg.includes('잠시 후');
        if (isLockConflict && attempt < maxRetries) {
            await sleep(1200 + attempt * 1000);
            continue;
        }
        throw new Error(msg);
    }
}

/* ============================================================================
 * 엔드포인트 래퍼 (gas/Code.gs v1.0 1:1 매핑)
 * ========================================================================== */
export function apiPing(urlOverride) {
    return requestGet({ action: 'ping' }, urlOverride);
}

export function apiBootstrap(sessionId) {
    const params = { action: 'bootstrap', code: getAccessCode() };
    if (sessionId) params.session_id = sessionId;
    return requestGet(params);
}

export function apiGetMonthlyMatrix(yearMonth, zoneId = 'ALL') {
    return requestGet({
        action: 'getMonthlyMatrix',
        code: getAccessCode(),
        year_month: yearMonth,
        zone_id: zoneId
    });
}

export function apiGetPersonalStats({
    period_unit = 'year',
    period_value = '2027',
    meeting_type = 'ALL',
    zone_id = 'ALL',
    include_inactive = false
}) {
    return requestGet({
        action: 'getPersonalStats',
        code: getAccessCode(),
        period_unit,
        period_value,
        meeting_type,
        zone_id,
        include_inactive: include_inactive ? 'TRUE' : 'FALSE'
    });
}

export function apiSaveAttendance({
    session_id,
    session_meta,
    records,
    zone_id,
    meeting_date_memo,
    zone_date_memos
}) {
    const body = {
        action: 'saveAttendance',
        session_id,
        records
    };
    if (session_meta !== undefined) body.session_meta = session_meta;
    if (zone_id !== undefined) body.zone_id = zone_id;
    if (meeting_date_memo !== undefined) body.meeting_date_memo = meeting_date_memo;
    if (zone_date_memos !== undefined) body.zone_date_memos = zone_date_memos;
    return requestPost(body);
}

export function apiSaveSession(session) {
    return requestPost({ action: 'saveSession', session });
}

export function apiFinalizeSession({ session_id, auto_mark_absent, session_meta }) {
    return requestPost({
        action: 'finalizeSession',
        session_id,
        auto_mark_absent,
        session_meta
    });
}

export function apiResetSession(session_id) {
    return requestPost({ action: 'resetSession', session_id });
}

export function apiUpsertMember(member) {
    return requestPost({ action: 'upsertMember', member });
}

export function apiUpsertOfficer(officer) {
    return requestPost({ action: 'upsertOfficer', officer });
}