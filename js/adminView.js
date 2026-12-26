/**
 * 2027 부산교회 1교구 출석부 TAB 3: 마스터 전용 성도 명단 · 임원 코드 관리 (v1.0.0)
 */
import {
    CONFIG,
    esc,
    getDeptLabel,
    getDeptTagClass,
    getZoneName,
    getZoneTagClass,
    matchesDeptFilter,
    matchesKoreanQuery,
    sortMembers
} from './config.js?v=1.0.0';
import {
    apiUpsertMember,
    apiUpsertOfficer
} from './api.js?v=1.0.0';
import {
    invalidateLazyCaches,
    isMaster,
    state
} from './state.js?v=1.0.0';

let callbacks = {};

export function initAdminView(handlers) {
    callbacks = handlers || {};

    // 관리 서브 탭 전환 (성도 명단 / 임원 코드)
    document.getElementById('adminSubTabBar')?.addEventListener('click', (e) => {
        if (!isMaster()) return;
        const btn = e.target.closest('.subtab-btn');
        if (!btn) return;
        state.adminSubTab = btn.dataset.subtab || 'members';
        renderAdminView();
    });

    // 성도 명단 필터 · 검색
    document.getElementById('adminZoneFilter')?.addEventListener('click', (e) => {
        if (!isMaster()) return;
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.adminZoneFilter = btn.dataset.zone || '전체';
        renderAdminView();
    });

    document.getElementById('adminDeptFilter')?.addEventListener('change', (e) => {
        if (!isMaster()) return;
        state.adminDeptFilter = e.target.value || '전체';
        renderAdminMembersTable();
    });

    document.getElementById('adminStatusFilter')?.addEventListener('change', (e) => {
        if (!isMaster()) return;
        state.adminStatusFilter = e.target.value || '전체';
        renderAdminMembersTable();
    });

    document.getElementById('adminMemberSearch')?.addEventListener('input', (e) => {
        if (!isMaster()) return;
        state.adminMemberSearch = e.target.value;
        renderAdminMembersTable();
    });

    // 성도 추가/수정 모달
    document.getElementById('btnNewMember')?.addEventListener('click', () => {
        if (!isMaster()) return;
        openMemberModal(null);
    });
    document.getElementById('btnCloseMemberModal')?.addEventListener('click', closeMemberModal);
    document.getElementById('btnCancelMember')?.addEventListener('click', closeMemberModal);
    document.getElementById('memberModal')?.addEventListener('click', (e) => {
        if (e.target.id === 'memberModal') closeMemberModal();
    });

    document.getElementById('adminMembersBody')?.addEventListener('click', async (e) => {
        if (!isMaster()) return;
        const editBtn = e.target.closest('.btn-edit-member');
        if (editBtn) {
            const m = state.members.find((x) => x.member_id === editBtn.dataset.id);
            if (m) openMemberModal(m);
            return;
        }
        const toggleBtn = e.target.closest('.btn-toggle-member');
        if (toggleBtn) {
            const m = state.members.find((x) => x.member_id === toggleBtn.dataset.id);
            if (!m) return;
            await saveMemberPayload({ ...m, active: !m.active });
        }
    });

    document.getElementById('memberForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!isMaster()) return;
        const payload = {
            member_id: (document.getElementById('mfMemberId')?.value || '').trim(),
            parish: CONFIG.PARISH_NAME,
            name: (document.getElementById('mfName')?.value || '').trim(),
            zone_id: document.getElementById('mfZoneId')?.value || '11',
            gender: document.getElementById('mfGender')?.value || 'B',
            dept: document.getElementById('mfDept')?.value || '봉',
            member_status: document.getElementById('mfMemberStatus')?.value || '활동',
            joined_at: document.getElementById('mfJoinedAt')?.value || CONFIG.REGIME_START_DATE,
            sort_order: (document.getElementById('mfSortOrder')?.value || '').trim(),
            active: document.getElementById('mfActive')?.checked ?? true,
            note: (document.getElementById('mfNote')?.value || '').trim()
        };
        const ok = await saveMemberPayload(payload);
        if (ok) closeMemberModal();
    });

    // 임원 · 고유 코드 추가/수정 모달
    document.getElementById('btnNewOfficer')?.addEventListener('click', () => {
        if (!isMaster()) return;
        openEditOfficerModal(null);
    });
    document.getElementById('btnCloseEditOfficerModal')?.addEventListener('click', closeEditOfficerModal);
    document.getElementById('btnCancelEditOfficer')?.addEventListener('click', closeEditOfficerModal);
    document.getElementById('editOfficerModal')?.addEventListener('click', (e) => {
        if (e.target.id === 'editOfficerModal') closeEditOfficerModal();
    });

    document.getElementById('ofRole')?.addEventListener('change', (e) => {
        toggleOfficerZoneField(e.target.value);
    });

    document.getElementById('adminOfficersBody')?.addEventListener('click', async (e) => {
        if (!isMaster()) return;
        const copyBtn = e.target.closest('.btn-copy-code');
        if (copyBtn) {
            const code = copyBtn.dataset.code || '';
            const name = copyBtn.dataset.name || '';
            await copySimpleText(code, `${name} 고유 코드(${code})가 복사되었습니다.`);
            return;
        }
        const editBtn = e.target.closest('.btn-edit-officer');
        if (editBtn) {
            const o = state.officers.find((x) => x.officer_id === editBtn.dataset.id);
            if (o) openEditOfficerModal(o);
            return;
        }
        const toggleBtn = e.target.closest('.btn-toggle-officer');
        if (toggleBtn) {
            const o = state.officers.find((x) => x.officer_id === toggleBtn.dataset.id);
            if (!o) return;
            await saveOfficerPayload({ ...o, active: !o.active });
        }
    });

    document.getElementById('editOfficerForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!isMaster()) return;
        const role = document.getElementById('ofRole')?.value || 'ZONE_OFFICER';
        const payload = {
            officer_id: (document.getElementById('ofOfficerId')?.value || '').trim(),
            name: (document.getElementById('ofName')?.value || '').trim(),
            title: (document.getElementById('ofTitle')?.value || '').trim(),
            role,
            assigned_parish: CONFIG.PARISH_NAME,
            assigned_zone: role === 'VIEWER' ? '' : (document.getElementById('ofAssignedZone')?.value || ''),
            access_code: (document.getElementById('ofAccessCode')?.value || '').trim(),
            active: document.getElementById('ofActive')?.checked ?? true
        };
        const ok = await saveOfficerPayload(payload);
        if (ok) closeEditOfficerModal();
    });
}

/* ============================================================================
 * 마스터 관리 탭 렌더링
 * ========================================================================== */
export function renderAdminView() {
    if (!isMaster()) return;

    const setTxt = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    };
    setTxt('adminMemberCountBadge', state.members.length);
    setTxt('adminOfficerCountBadge', state.officers.length);

    document.querySelectorAll('#adminSubTabBar .subtab-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.subtab === state.adminSubTab);
    });

    document.getElementById('adminPanelMembers')?.classList.toggle('hidden', state.adminSubTab !== 'members');
    document.getElementById('adminPanelOfficers')?.classList.toggle('hidden', state.adminSubTab !== 'officers');

    document.querySelectorAll('#adminZoneFilter .seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.zone === state.adminZoneFilter);
    });

    const deptSel = document.getElementById('adminDeptFilter');
    const statusSel = document.getElementById('adminStatusFilter');
    if (deptSel) deptSel.value = state.adminDeptFilter || '전체';
    if (statusSel) statusSel.value = state.adminStatusFilter || '전체';

    renderAdminMembersTable();
    renderAdminOfficersTable();
}

function renderAdminMembersTable() {
    const tbody = document.getElementById('adminMembersBody');
    if (!tbody) return;

    const filtered = state.members.filter((m) => {
        if (state.adminZoneFilter !== '전체' && m.zone_id !== state.adminZoneFilter) return false;
        if (!matchesDeptFilter(m.dept, state.adminDeptFilter)) return false;
        if (state.adminStatusFilter === '활동' && (!m.active || m.member_status !== '활동')) return false;
        if (state.adminStatusFilter === '비활동' && (m.active && m.member_status === '활동')) return false;
        if (!matchesKoreanQuery(m.name, state.adminMemberSearch)) return false;
        return true;
    });

    if (filtered.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="muted">표시할 성도 명단이 없습니다.</td></tr>';
        return;
    }

    const sorted = sortMembers(filtered, 'order_asc');
    tbody.innerHTML = sorted.map((m) => `
    <tr class="${m.active ? '' : 'row-inactive'}">
      <td data-label="ID">${esc(m.member_id)}</td>
      <td data-label="이름">
        <strong>${esc(m.name)}</strong>
        ${m.note ? `<span class="muted">(${esc(m.note)})</span>` : ''}
      </td>
      <td data-label="구역"><span class="tag ${getZoneTagClass(m.zone_id)}">${esc(getZoneName(m.zone_id))}</span></td>
      <td data-label="B/S"><span class="tag ${m.gender === 'S' ? 'tag-sis' : 'tag-bro'}">${esc(m.gender)}</span></td>
      <td data-label="부서"><span class="tag ${getDeptTagClass(m.dept)}">${esc(getDeptLabel(m.dept, false))}</span></td>
      <td data-label="상태"><span class="tag ${m.member_status === '활동' ? 'tag-ok' : 'tag-sub'}">${esc(m.member_status)}</span></td>
      <td data-label="활성"><span class="tag ${m.active ? 'tag-ok' : ''}">${m.active ? '활성' : '숨김'}</span></td>
      <td data-label="관리">
        <div class="action-cell">
          <button type="button" class="btn btn-outline btn-sm btn-edit-member" data-id="${esc(m.member_id)}">수정</button>
          <button type="button" class="btn btn-outline btn-sm btn-toggle-member" data-id="${esc(m.member_id)}">${m.active ? '숨김' : '복원'}</button>
        </div>
      </td>
    </tr>
  `).join('');
}

function getRoleBadgeHtml(role) {
    if (role === 'MASTER_ADMIN') return '<span class="badge badge-master">마스터</span>';
    if (role === 'VIEWER') return '<span class="badge badge-viewer">열람전용</span>';
    return '<span class="badge badge-ok">구역임원</span>';
}

function renderAdminOfficersTable() {
    const tbody = document.getElementById('adminOfficersBody');
    if (!tbody) return;

    if (state.officers.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" class="muted">등록된 계정이 없습니다.</td></tr>';
        return;
    }

    tbody.innerHTML = state.officers.map((o) => {
        const zoneBadge = o.assigned_zone
            ? `<span class="tag ${getZoneTagClass(o.assigned_zone)}">${esc(getZoneName(o.assigned_zone))}</span>`
            : (o.role === 'MASTER_ADMIN' ? '<span class="tag tag-zone">1교구 전체</span>' : '<span class="muted">전체 열람</span>');

        return `
      <tr class="${o.active ? '' : 'row-inactive'}">
        <td data-label="ID">${esc(o.officer_id)}</td>
        <td data-label="이름 · 직책"><strong>${esc(o.name)}</strong> ${o.title ? `<span class="muted">(${esc(o.title)})</span>` : ''}</td>
        <td data-label="권한">${getRoleBadgeHtml(o.role)}</td>
        <td data-label="담당 구역">${zoneBadge}</td>
        <td data-label="고유 코드"><span class="code-chip">${esc(o.access_code || '')}</span></td>
        <td data-label="활성"><span class="tag ${o.active ? 'tag-ok' : ''}">${o.active ? '활성' : '비활성'}</span></td>
        <td data-label="관리">
          <div class="action-cell">
            <button type="button" class="btn btn-outline btn-sm btn-copy-code" data-code="${esc(o.access_code || '')}" data-name="${esc(o.name)}">복사</button>
            <button type="button" class="btn btn-outline btn-sm btn-edit-officer" data-id="${esc(o.officer_id)}">수정</button>
            <button type="button" class="btn btn-outline btn-sm btn-toggle-officer" data-id="${esc(o.officer_id)}">${o.active ? '비활성' : '복원'}</button>
          </div>
        </td>
      </tr>
    `;
    }).join('');
}

/* ============================================================================
 * 모달 열기 / 닫기
 * ========================================================================== */
function openMemberModal(member) {
    const titleEl = document.getElementById('memberModalTitle');
    if (titleEl) {
        titleEl.textContent = member ? `성도 정보 수정 (${member.member_id})` : '신규 성도 추가';
    }
    const setVal = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.value = v;
    };
    const defaultZone = member
        ? member.zone_id
        : (state.adminZoneFilter !== '전체' ? state.adminZoneFilter : '11');

    setVal('mfMemberId', member ? member.member_id : '');
    setVal('mfName', member ? member.name : '');
    setVal('mfZoneId', defaultZone);
    setVal('mfGender', member ? member.gender : 'B');
    setVal('mfDept', member ? member.dept : '봉');
    setVal('mfMemberStatus', member ? member.member_status : '활동');
    setVal('mfJoinedAt', member ? (member.joined_at || CONFIG.REGIME_START_DATE) : CONFIG.REGIME_START_DATE);
    setVal('mfSortOrder', member ? member.sort_order : '');
    setVal('mfNote', member ? (member.note || '') : '');

    const activeEl = document.getElementById('mfActive');
    if (activeEl) activeEl.checked = member ? Boolean(member.active) : true;

    const modal = document.getElementById('memberModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    }
}

function closeMemberModal() {
    const modal = document.getElementById('memberModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
}

function toggleOfficerZoneField(role) {
    const wrap = document.getElementById('ofZoneFieldWrap');
    const sel = document.getElementById('ofAssignedZone');
    const isViewerRole = role === 'VIEWER';
    if (wrap) wrap.classList.toggle('hidden', isViewerRole);
    if (sel) {
        sel.required = role === 'ZONE_OFFICER';
        if (isViewerRole) sel.value = '';
    }
}

function openEditOfficerModal(officer) {
    const titleEl = document.getElementById('editOfficerModalTitle');
    if (titleEl) {
        titleEl.textContent = officer ? `임원 · 코드 수정 (${officer.officer_id})` : '새 임원 · 코드 추가';
    }
    const setVal = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.value = v;
    };
    const role = officer ? officer.role : 'ZONE_OFFICER';
    setVal('ofOfficerId', officer ? officer.officer_id : '');
    setVal('ofName', officer ? officer.name : '');
    setVal('ofTitle', officer ? (officer.title || '') : '');
    setVal('ofRole', role);
    setVal('ofAssignedZone', officer ? (officer.assigned_zone || '') : '11');
    setVal('ofAccessCode', officer ? (officer.access_code || '') : '');

    const activeEl = document.getElementById('ofActive');
    if (activeEl) activeEl.checked = officer ? Boolean(officer.active) : true;
    toggleOfficerZoneField(role);

    const modal = document.getElementById('editOfficerModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    }
}

function closeEditOfficerModal() {
    const modal = document.getElementById('editOfficerModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
}

/* ============================================================================
 * 서버 저장 핸들러
 * ========================================================================== */
async function saveMemberPayload(payload) {
    try {
        if (callbacks.setLoading) callbacks.setLoading(true, '성도 명단 저장 중...');
        const res = await apiUpsertMember(payload);
        state.members = res.members || state.members;
        invalidateLazyCaches();
        if (callbacks.onDataChanged) callbacks.onDataChanged();
        if (callbacks.onToast) callbacks.onToast(`${res.member.name} 성도 명단이 저장되었습니다.`);
        return true;
    } catch (err) {
        if (callbacks.onToast) callbacks.onToast(err.message);
        return false;
    } finally {
        if (callbacks.setLoading) callbacks.setLoading(false);
    }
}

async function saveOfficerPayload(payload) {
    try {
        if (callbacks.setLoading) callbacks.setLoading(true, '임원 · 코드 저장 중...');
        const res = await apiUpsertOfficer(payload);
        state.officers = res.officers || state.officers;
        if (callbacks.onDataChanged) callbacks.onDataChanged();
        if (callbacks.onToast) callbacks.onToast(`${res.officer.name} 계정이 저장되었습니다.`);
        return true;
    } catch (err) {
        if (callbacks.onToast) callbacks.onToast(err.message);
        return false;
    } finally {
        if (callbacks.setLoading) callbacks.setLoading(false);
    }
}

async function copySimpleText(text, successMsg) {
    if (!text) return;
    try {
        await navigator.clipboard.writeText(text);
        if (callbacks.onToast) callbacks.onToast(successMsg);
    } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        if (callbacks.onToast) callbacks.onToast(successMsg);
    }
}