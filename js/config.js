/**
 * 2027 부산교회 1교구 출석부 공통 설정 · 날짜/세션/정렬 유틸리티 (v1.0.0)
 * - 대학부(fa_...) · 중고등부(ym_2027_...)와 localStorage/sessionStorage 키 완전 격리 (ch1_2027_)
 */

export const CONFIG = {
    // ★ 1단계에서 배포한 1교구 Apps Script 원본 /exec 주소를 아래 따옴표 안에 입력하세요.
    DEFAULT_GAS_URL: 'https://script.google.com/macros/s/AKfycbxRVp5g_3kly5e4PxbC-a_LxCGVaKc3lQXtgDl8ZGBWn26-1rtPWuGBhK7Svycc97Zr/exec',
    EXPECTED_SERVICE: 'church-p1-attendance-api',
    PARISH_NAME: '1교구',
    REGIME_START_DATE: '2027-01-03',
    REGIME_START_MONTH: '2027-01',
    STORAGE_KEYS: {
        GAS_URL: 'ch1_2027_gas_url',
        ACCESS_CODE_SESSION: 'ch1_2027_code_session',
        ACCESS_CODE_LOCAL: 'ch1_2027_code_local',
        REMEMBER_CODE: 'ch1_2027_remember_code',
        THEME: 'ch1_2027_theme',
        DRAFT_PREFIX: 'ch1_2027_draft_'
    },
    ZONES: [
        { zone_id: '11', parish: '1교구', name: '11구역', order: 1 },
        { zone_id: '12', parish: '1교구', name: '12구역', order: 2 },
        { zone_id: '13', parish: '1교구', name: '13구역', order: 3 },
        { zone_id: '14', parish: '1교구', name: '14구역', order: 4 }
    ],
    MEETING_LABELS: {
        SUN: '주일예배',
        WED: '수요예배',
        ZONE: '구역모임',
        JO: '조모임'
    },
    STATUS_TO_CODE: {
        '출석': 2,
        '지각': 1,
        '결석': 0
    },
    CODE_TO_STATUS: {
        2: '출석',
        1: '지각',
        0: '결석'
    }
};

export const ZONE_MAP = {};
CONFIG.ZONES.forEach((z) => {
    ZONE_MAP[z.zone_id] = z;
});

export const DEPT_META = {
    '봉': { code: '봉', label: '봉사회', short: '봉사회', tagClass: 'tag-dept-bong', order: 1 },
    '어': { code: '어', label: '어머니회', short: '어머니회', tagClass: 'tag-dept-eo', order: 2 },
    '은': { code: '은', label: '은장회', short: '은장회', tagClass: 'tag-dept-eun', order: 3 },
    '청': { code: '청', label: '청년회(일반)', short: '청년회', tagClass: 'tag-dept-cheong', order: 4 },
    '대': { code: '대', label: '대학부', short: '대학부', tagClass: 'tag-dept-dae', order: 5 }
};

export function esc(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function getZoneInfo(zoneId) {
    return ZONE_MAP[String(zoneId || '').trim()] || null;
}

export function getZoneName(zoneId) {
    const info = getZoneInfo(zoneId);
    return info ? info.name : (zoneId ? `${zoneId}구역` : '');
}

export function getZoneTagClass(zoneId) {
    const z = String(zoneId || '').trim();
    if (z === '11') return 'tag-z11';
    if (z === '12') return 'tag-z12';
    if (z === '13') return 'tag-z13';
    if (z === '14') return 'tag-z14';
    return 'tag-zone';
}

export function getDeptLabel(dept, useShort = true) {
    const meta = DEPT_META[String(dept || '').trim()];
    if (!meta) return String(dept || '');
    return useShort ? meta.short : meta.label;
}

export function getDeptTagClass(dept) {
    const meta = DEPT_META[String(dept || '').trim()];
    return meta ? meta.tagClass : '';
}

export function matchesDeptFilter(memberDept, filterVal) {
    if (!filterVal || filterVal === '전체') return true;
    if (filterVal === '청년계') return memberDept === '청' || memberDept === '대';
    return memberDept === filterVal;
}

export function isMemberEligibleForMeeting(member, meetingType) {
    if (!member) return false;
    if (meetingType === 'JO') {
        return member.dept === '어' || (member.dept === '은' && String(member.gender || '').toUpperCase() === 'S');
    }
    return true;
}

/* ============================================================================
 * 테마 전환 (라이트 기본 / 다크 모드)
 * ========================================================================== */
function applyTheme(theme) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    const btn = document.getElementById('btnToggleTheme');
    if (btn) btn.textContent = next === 'dark' ? '라이트 모드' : '다크 모드';
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', next === 'dark' ? '#3a1025' : '#5b1e3b');
    return next;
}

export function initTheme() {
    const saved = localStorage.getItem(CONFIG.STORAGE_KEYS.THEME) || 'light';
    return applyTheme(saved);
}

export function toggleTheme() {
    const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const next = cur === 'dark' ? 'light' : 'dark';
    localStorage.setItem(CONFIG.STORAGE_KEYS.THEME, next);
    return applyTheme(next);
}

/* ============================================================================
 * KST 날짜 · 세션 ID · 월 이동 유틸리티
 * ========================================================================== */
function getKstParts(dateObj = new Date()) {
    const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Seoul',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
    });
    const parts = {};
    fmt.formatToParts(dateObj).forEach((p) => {
        if (p.type !== 'literal') parts[p.type] = p.value;
    });
    if (parts.hour === '24') parts.hour = '00';
    return parts;
}

export function todayKstStr() {
    const p = getKstParts();
    return `${p.year}-${p.month}-${p.day}`;
}

export function nowKstStr() {
    const p = getKstParts();
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

export function getDayOfWeekKo(dateStr) {
    const parts = String(dateStr || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return '';
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    return ['일', '월', '화', '수', '목', '금', '토'][dt.getDay()] || '';
}

export function getQuarterFromMonth(yearMonth) {
    const parts = String(yearMonth || '').split('-');
    if (parts.length < 2) return '';
    const m = parseInt(parts[1], 10);
    if (isNaN(m)) return '';
    return `${parts[0]}-Q${Math.ceil(m / 3)}`;
}

export function shiftDateStr(dateStr, deltaDays) {
    const parts = String(dateStr || CONFIG.REGIME_START_DATE).split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return CONFIG.REGIME_START_DATE;
    const dt = new Date(parts[0], parts[1] - 1, parts[2] + deltaDays);
    const yy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
}

export function shiftYearMonth(yearMonth, deltaMonths) {
    const parts = String(yearMonth || CONFIG.REGIME_START_MONTH).split('-').map(Number);
    if (parts.length < 2 || parts.some(isNaN)) return CONFIG.REGIME_START_MONTH;
    const dt = new Date(parts[0], parts[1] - 1 + deltaMonths, 1);
    const yy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    return `${yy}-${mm}`;
}

export function normalizeSessionId(raw) {
    const s = String(raw || '').trim().toUpperCase();
    if (/^\d{4}-\d{2}-\d{2}_(SUN|WED)$/.test(s)) return s;
    if (/^\d{4}-\d{2}_(ZONE|JO)$/.test(s)) return s;
    return '';
}

export function parseSessionId(sessionId) {
    const s = normalizeSessionId(sessionId) || getDefaultSessionIdKst();
    const dateMatch = s.match(/^(\d{4}-\d{2}-\d{2})_(SUN|WED)$/);
    if (dateMatch) {
        const dt = dateMatch[1];
        const mt = dateMatch[2];
        const dayKo = getDayOfWeekKo(dt);
        return {
            session_id: s,
            year_month: dt.slice(0, 7),
            meeting_type: mt,
            session_date: dt,
            label: `${dt.replace(/-/g, '.')} (${dayKo}) ${CONFIG.MEETING_LABELS[mt]}`
        };
    }
    const monMatch = s.match(/^(\d{4})-(\d{2})_(ZONE|JO)$/);
    const yy = monMatch[1];
    const mm = parseInt(monMatch[2], 10);
    const mt = monMatch[3];
    return {
        session_id: s,
        year_month: `${yy}-${monMatch[2]}`,
        meeting_type: mt,
        session_date: '',
        label: `${yy}년 ${mm}월 ${CONFIG.MEETING_LABELS[mt]}`
    };
}

// 기본 세션 자동 선택: 2027-01-03 이전은 첫 주일, 이후 수·목은 수요예배 / 금~화는 주일예배
export function getDefaultSessionIdKst() {
    const today = todayKstStr();
    if (today < CONFIG.REGIME_START_DATE) return `${CONFIG.REGIME_START_DATE}_SUN`;
    const [y, m, d] = today.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const dow = dt.getDay(); // 0=일, 1=월, 2=화, 3=수, 4=목, 5=금, 6=토
    if (dow === 3 || dow === 4) {
        if (dow === 4) dt.setDate(dt.getDate() - 1);
        return `${formatDateObj(dt)}_WED`;
    }
    if (dow === 1) dt.setDate(dt.getDate() - 1);
    else if (dow === 2) dt.setDate(dt.getDate() - 2);
    else if (dow === 5) dt.setDate(dt.getDate() + 2);
    else if (dow === 6) dt.setDate(dt.getDate() + 1);
    return `${formatDateObj(dt)}_SUN`;
}

export function getDefaultYearMonthKst() {
    const today = todayKstStr();
    if (today < CONFIG.REGIME_START_DATE) return CONFIG.REGIME_START_MONTH;
    return today.slice(0, 7);
}

// 현재 기준 날짜/월에서 주일(SUN) 또는 수요(WED)로 전환할 때 같은 주 날짜 계산
export function getNearestWeekdayForMeeting(baseDateOrMonth, targetMeeting) {
    const targetDow = targetMeeting === 'WED' ? 3 : 0;
    let baseDate = '';

    if (/^\d{4}-\d{2}-\d{2}$/.test(String(baseDateOrMonth || ''))) {
        baseDate = String(baseDateOrMonth);
    } else if (/^\d{4}-\d{2}$/.test(String(baseDateOrMonth || ''))) {
        const today = todayKstStr();
        if (today.startsWith(baseDateOrMonth) && today >= CONFIG.REGIME_START_DATE) {
            baseDate = today;
        } else {
            // 해당 월의 첫 번째 해당 요일 탐색
            const [y, m] = baseDateOrMonth.split('-').map(Number);
            for (let d = 1; d <= 7; d++) {
                const cand = new Date(y, m - 1, d);
                if (cand.getDay() === targetDow) {
                    const ds = formatDateObj(cand);
                    if (ds >= CONFIG.REGIME_START_DATE) return ds;
                }
            }
            baseDate = `${baseDateOrMonth}-01`;
        }
    } else {
        const def = parseSessionId(getDefaultSessionIdKst());
        baseDate = def.session_date || CONFIG.REGIME_START_DATE;
    }

    const [y, m, d] = baseDate.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const diff = targetDow - dt.getDay();
    dt.setDate(dt.getDate() + diff);
    let resolved = formatDateObj(dt);
    if (resolved < CONFIG.REGIME_START_DATE) {
        resolved = targetMeeting === 'WED' ? '2027-01-06' : CONFIG.REGIME_START_DATE;
    }
    return resolved;
}

function formatDateObj(dt) {
    const yy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
}

/* ============================================================================
 * 한국어 초성 검색 · 성도 명단 정렬
 * ========================================================================== */
const CHOSEONG_LIST = [
    'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ',
    'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'
];

function extractChoseong(str) {
    let out = '';
    for (const ch of String(str || '')) {
        const code = ch.charCodeAt(0);
        if (code >= 0xac00 && code <= 0xd7a3) {
            out += CHOSEONG_LIST[Math.floor((code - 0xac00) / 588)];
        } else {
            out += ch;
        }
    }
    return out;
}

export function matchesKoreanQuery(target, query) {
    const q = String(query || '').trim().toLowerCase().replace(/\s+/g, '');
    if (!q) return true;
    const src = String(target || '').toLowerCase().replace(/\s+/g, '');
    if (src.includes(q)) return true;
    return extractChoseong(src).includes(q);
}

export function sortMembers(list, mode = 'order_asc') {
    const copied = [...(list || [])];
    return copied.sort((a, b) => {
        if (mode === 'name_asc') {
            const cmp = String(a.name || '').localeCompare(String(b.name || ''), 'ko');
            if (cmp !== 0) return cmp;
            return (Number(a.sort_order) || 9999) - (Number(b.sort_order) || 9999);
        }
        if (mode === 'dept_asc') {
            const da = DEPT_META[a.dept]?.order ?? 99;
            const db = DEPT_META[b.dept]?.order ?? 99;
            if (da !== db) return da - db;
            const oa = Number(a.sort_order) || 9999;
            const ob = Number(b.sort_order) || 9999;
            if (oa !== ob) return oa - ob;
            return String(a.name || '').localeCompare(String(b.name || ''), 'ko');
        }
        // 기본순: 구역·등록 순서(sort_order)
        const oa = Number(a.sort_order) || 9999;
        const ob = Number(b.sort_order) || 9999;
        if (oa !== ob) return oa - ob;
        return String(a.name || '').localeCompare(String(b.name || ''), 'ko');
    });
}