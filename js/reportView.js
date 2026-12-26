/**
 * 2027 부산교회 1교구 출석부 TAB 2: 세션 현황 · 월별 출결표 · 개인별 누적/심방 (v1.0.0)
 */
import {
    CONFIG,
    esc,
    getDayOfWeekKo,
    getDeptLabel,
    getDeptTagClass,
    getQuarterFromMonth,
    getZoneName,
    getZoneTagClass,
    matchesDeptFilter,
    matchesKoreanQuery,
    parseSessionId
} from './config.js?v=1.0.0';
import {
    apiGetMonthlyMatrix,
    apiGetPersonalStats
} from './api.js?v=1.0.0';
import {
    getEffectiveZoneInfo,
    state
} from './state.js?v=1.0.0';

const charts = {
    status: null,
    zone: null,
    trend: null
};

let callbacks = {};
let lastPersonalRows = [];
let lastPersonalMeta = { totalSessions: 0, nonJoSessions: 0, joSessions: 0 };
let matrixReqSeq = 0;
let personalReqSeq = 0;

/* ============================================================================
 * Chart.js 테마 팔레트 & 수치 라벨 플러그인
 * ========================================================================== */
function getChartPalette(forceTheme) {
    const theme = forceTheme || (document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
    if (theme === 'dark') {
        return {
            text: '#f6eef2',
            muted: '#a68d9b',
            grid: 'rgba(166, 141, 155, 0.18)',
            surfaceBg: '#1d1218',
            surfaceBorder: '#1d1218'
        };
    }
    return {
        text: '#1c1017',
        muted: '#725b66',
        grid: 'rgba(114, 91, 102, 0.2)',
        surfaceBg: '#ffffff',
        surfaceBorder: '#ffffff'
    };
}

function drawRoundedPill(ctx, cx, cy, text, bgColor, borderColor, textColor) {
    ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
    const metrics = ctx.measureText(text);
    const padX = 5;
    const w = Math.max(24, metrics.width + padX * 2);
    const h = 16;
    const x = cx - w / 2;
    const y = cy - h / 2;
    const r = 6;

    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();

    ctx.fillStyle = bgColor;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = borderColor;
    ctx.stroke();

    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy + 0.5);
}

const valueLabelPlugin = {
    id: 'valueLabelPlugin',
    afterDatasetsDraw(chart, _args, pluginOptions) {
        const { ctx } = chart;
        const textColor = pluginOptions?.textColor || '#1c1017';
        const mutedColor = pluginOptions?.mutedColor || '#725b66';
        const surfaceBg = pluginOptions?.surfaceBg || '#ffffff';
        const chartType = chart.config.type;

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        // 1) 도넛 차트
        if (chartType === 'doughnut') {
            const meta = chart.getDatasetMeta(0);
            const data = chart.data.datasets[0]?.data || [];
            ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
            meta.data.forEach((arc, i) => {
                const val = Number(data[i]) || 0;
                if (val <= 0 || (arc.endAngle - arc.startAngle) < 0.22) return;
                const pos = arc.tooltipPosition();
                ctx.fillStyle = '#ffffff';
                ctx.fillText(String(val), pos.x, pos.y);
            });

            if (pluginOptions?.centerTitle && meta.data.length > 0) {
                const { x, y } = meta.data[0];
                ctx.fillStyle = textColor;
                ctx.font = '800 17px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
                ctx.fillText(pluginOptions.centerTitle, x, y - 7);
                if (pluginOptions.centerSub) {
                    ctx.fillStyle = mutedColor;
                    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
                    ctx.fillText(pluginOptions.centerSub, x, y + 12);
                }
            }
            ctx.restore();
            return;
        }

        // 2) 막대 / 누적 막대 + 대표 출석률 라인
        const isStackedBar = Boolean(pluginOptions?.showStackTotal);
        const stackedTotals = {};
        const stackedTopY = {};
        const lineLabels = [];

        chart.data.datasets.forEach((ds, dsIdx) => {
            const meta = chart.getDatasetMeta(dsIdx);
            if (meta.hidden) return;
            const dsType = ds.type || chartType;

            meta.data.forEach((el, i) => {
                const val = Number(ds.data[i]) || 0;
                if (dsType === 'line') {
                    if (val <= 0) return;
                    lineLabels.push({
                        i,
                        x: el.x,
                        y: el.y,
                        text: `${Math.round(val)}%`,
                        color: ds.borderColor || '#7c2248'
                    });
                    return;
                }
                if (val <= 0) return;

                if (isStackedBar && ds.stack === 'att') {
                    stackedTotals[i] = (stackedTotals[i] || 0) + val;
                    stackedTopY[i] = stackedTopY[i] === undefined ? el.y : Math.min(stackedTopY[i], el.y);
                    const barHeight = Math.abs(el.base - el.y);
                    if (barHeight >= 18) {
                        ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
                        ctx.fillStyle = '#ffffff';
                        ctx.fillText(String(val), el.x, (el.y + el.base) / 2);
                    }
                } else {
                    ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
                    ctx.fillStyle = textColor;
                    ctx.fillText(String(val), el.x, el.y - 9);
                }
            });
        });

        const totalLabelY = {};
        if (isStackedBar) {
            const firstBarMeta = chart.getDatasetMeta(0);
            ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
            ctx.fillStyle = textColor;
            Object.entries(stackedTotals).forEach(([idxStr, total]) => {
                const i = Number(idxStr);
                const barEl = firstBarMeta.data[i];
                if (!barEl || total <= 0) return;
                const labelY = stackedTopY[i] - 11;
                totalLabelY[i] = labelY;
                ctx.fillText(`${total}명`, barEl.x, labelY);
            });
        }

        lineLabels.forEach((item) => {
            let cy = item.y - 14;
            if (totalLabelY[item.i] !== undefined && Math.abs(cy - totalLabelY[item.i]) < 18) {
                cy = item.y + 15;
            }
            drawRoundedPill(ctx, item.x, cy, item.text, surfaceBg, item.color, item.color);
        });

        ctx.restore();
    }
};

/* ============================================================================
 * 초기화 · 이벤트 등록
 * ========================================================================== */
export function initReportView(handlers) {
    callbacks = handlers || {};

    // 서브 탭 전환 (세션 현황 / 월별 출결표 / 개인별 누적·심방)
    document.getElementById('reportSubTabBar')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.subtab-btn');
        if (!btn) return;
        state.reportSubTab = btn.dataset.subtab || 'session';
        renderReportView();
    });

    // --- 서브 탭 1: 세션 현황 컨트롤 ---
    document.getElementById('reportMeetingTypeFilter')?.addEventListener('change', (e) => {
        state.reportMeetingFilter = e.target.value || 'ALL';
        renderSessionDropdown();
        renderTrendChart();
    });

    document.getElementById('reportSessionSelect')?.addEventListener('change', (e) => {
        if (e.target.value && callbacks.onSessionChange) {
            callbacks.onSessionChange(e.target.value);
        }
    });

    document.getElementById('trendRangeSelect')?.addEventListener('change', (e) => {
        state.trendRange = Number(e.target.value) || 0;
        renderTrendChart();
    });

    const pngLightEl = document.getElementById('pngForceLightToggle');
    if (pngLightEl) {
        pngLightEl.checked = state.pngForceLight;
        pngLightEl.addEventListener('change', () => {
            state.pngForceLight = pngLightEl.checked;
        });
    }

    document.getElementById('btnCopySummaryReport')?.addEventListener('click', () => {
        copyText(state.report?.report_text_summary, '1교구 구역 요약 보고서가 복사되었습니다.');
    });

    document.getElementById('btnCopyDetailReport')?.addEventListener('click', () => {
        copyText(state.report?.report_text_detail, '1교구 전체 상세 보고서가 복사되었습니다.');
    });

    document.getElementById('btnDownloadPng')?.addEventListener('click', downloadReportPng);

    document.getElementById('reportPreviewModeGroup')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.reportPreviewMode = btn.dataset.mode === 'detail' ? 'detail' : 'summary';
        renderPreviewBox();
    });

    // --- 서브 탭 2: 월별 출결표 컨트롤 ---
    document.getElementById('matrixMonthSelect')?.addEventListener('change', (e) => {
        state.matrixMonth = e.target.value || CONFIG.REGIME_START_MONTH;
        loadMonthlyMatrix(true);
    });

    document.getElementById('matrixZoneSelect')?.addEventListener('change', (e) => {
        state.matrixZone = e.target.value || 'ALL';
        loadMonthlyMatrix(true);
    });

    document.getElementById('btnReloadMatrix')?.addEventListener('click', () => {
        loadMonthlyMatrix(true);
    });

    document.getElementById('btnExportMatrixCsv')?.addEventListener('click', exportMonthlyMatrixCsv);

    // --- 서브 탭 3: 개인별 누적 · 심방 컨트롤 ---
    document.getElementById('personalPeriodUnitGroup')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.personalPeriodUnit = btn.dataset.unit || 'year';
        state.personalPeriodValue = getDefaultPeriodValue(state.personalPeriodUnit);
        renderPersonalPeriodControls();
        loadPersonalStats(true);
    });

    document.getElementById('personalPeriodValueSelect')?.addEventListener('change', (e) => {
        state.personalPeriodValue = e.target.value;
        loadPersonalStats(true);
    });

    document.getElementById('personalMeetingTypeSelect')?.addEventListener('change', (e) => {
        state.personalMeetingType = e.target.value || 'ALL';
        if (state.personalMeetingType === 'JO' && !['전체', '어', '은'].includes(state.personalDept)) {
            state.personalDept = '전체';
        }
        loadPersonalStats(true);
    });

    document.getElementById('personalZoneSelect')?.addEventListener('change', (e) => {
        state.personalZone = e.target.value || 'ALL';
        loadPersonalStats(true);
    });

    document.getElementById('personalSortSelect')?.addEventListener('change', (e) => {
        state.personalSort = e.target.value || 'rate_desc';
        renderPersonalStatsList();
    });

    document.getElementById('btnReloadPersonal')?.addEventListener('click', () => {
        loadPersonalStats(true);
    });

    document.getElementById('personalDeptFilter')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.personalDept = btn.dataset.dept || '전체';
        renderPersonalStatsList();
    });

    document.getElementById('personalSearchInput')?.addEventListener('input', (e) => {
        state.personalSearch = e.target.value;
        renderPersonalStatsList();
    });

    document.getElementById('personalConsecOnlyToggle')?.addEventListener('change', (e) => {
        state.personalConsecOnly = e.target.checked;
        renderPersonalStatsList();
    });

    document.getElementById('personalShowInactiveToggle')?.addEventListener('change', (e) => {
        state.personalShowInactive = e.target.checked;
        loadPersonalStats(true);
    });

    document.getElementById('btnCopyPersonalStats')?.addEventListener('click', copyPersonalStatsText);
    document.getElementById('btnExportPersonalCsv')?.addEventListener('click', exportPersonalStatsCsv);
}

/* ============================================================================
 * 메인 렌더 진입점
 * ========================================================================== */
export function renderReportView(opts = {}) {
    const activeSub = state.reportSubTab || 'session';
    document.querySelectorAll('#reportSubTabBar .subtab-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.subtab === activeSub);
    });

    document.getElementById('reportPanelSession')?.classList.toggle('hidden', activeSub !== 'session');
    document.getElementById('reportPanelMonthly')?.classList.toggle('hidden', activeSub !== 'monthly');
    document.getElementById('reportPanelPersonal')?.classList.toggle('hidden', activeSub !== 'personal');

    renderSessionPanel(opts);

    if (activeSub === 'monthly') {
        renderMatrixControls();
        loadMonthlyMatrix(false);
    } else if (activeSub === 'personal') {
        renderPersonalPeriodControls();
        syncPersonalFilterControls();
        loadPersonalStats(false);
    }
}

/* ============================================================================
 * A. 서브 탭 1: 세션 현황 · 4구역 현황판 · 부서 집계표 · 3종 차트
 * ========================================================================== */
function renderSessionPanel(opts = {}) {
    const mtFilterEl = document.getElementById('reportMeetingTypeFilter');
    if (mtFilterEl) mtFilterEl.value = state.reportMeetingFilter || 'ALL';

    renderSessionDropdown();

    const r = state.report;
    if (!r) return;

    const setTxt = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    };

    setTxt('reportTitle', `${r.label} 1교구 출석 보고서`);
    setTxt(
        'reportSubtitle',
        `${r.session_type}${r.event_note ? ` · ${r.event_note}` : ''} · 대상 활동 성도 ${r.active_total}명${r.finalized_at ? ` · 마감 ${r.finalized_at.slice(0, 16)}` : ' · 진행 중(미마감)'}`
    );

    const pct = (Number(r.attendance_rate || 0) * 100).toFixed(1);
    setTxt('kpiRecognized', `${r.recognized_cnt}/${r.active_total}명 (${pct}%)`);
    setTxt('kpiPresentLate', `정시 ${r.present_cnt} · 지각 ${r.late_cnt}`);
    setTxt('kpiAbsent', `${r.absent_cnt}명`);
    setTxt('kpiZoneDone', `${r.completed_zones_cnt}/${(r.zone_summary || []).length || 4}구역 완료`);

    renderZoneBoard(r);
    renderDeptSummaryTable(r);
    renderNameCards(r);
    renderPreviewBox();

    if (state.reportSubTab === 'session' || opts.forceTheme) {
        renderAllCharts(r, opts);
    }
}

function renderSessionDropdown() {
    const select = document.getElementById('reportSessionSelect');
    if (!select) return;

    const filterMt = state.reportMeetingFilter || 'ALL';
    const sumMap = {};
    (state.sessionSummaries || []).forEach((s) => { sumMap[s.session_id] = s; });
    const sesMap = {};
    (state.sessions || []).forEach((s) => { sesMap[s.session_id] = s; });

    const idSet = new Set([state.sessionId]);
    Object.keys(sumMap).forEach((id) => idSet.add(id));
    Object.keys(sesMap).forEach((id) => idSet.add(id));

    const list = Array.from(idSet)
        .filter((sid) => {
            if (sid === state.sessionId) return true;
            if (filterMt === 'ALL') return true;
            const mt = sesMap[sid]?.meeting_type || sumMap[sid]?.meeting_type || parseSessionId(sid).meeting_type;
            return mt === filterMt;
        })
        .sort()
        .reverse();

    select.innerHTML = list.map((sid) => {
        const sum = sumMap[sid];
        const ses = sesMap[sid];
        const lbl = ses?.label || sum?.label || parseSessionId(sid).label;
        let suffix = '(미마감)';
        if (sum && sum.finalized_at) {
            suffix = `(${sum.session_type} · ${sum.recognized_cnt}/${sum.active_total}명)`;
        } else if (sum) {
            suffix = `(입력중 · ${sum.recognized_cnt}명)`;
        } else if (ses && ses.session_type !== '정규') {
            suffix = `(${ses.session_type}${ses.event_note ? ' ' + ses.event_note : ''})`;
        }
        return `<option value="${esc(sid)}" ${sid === state.sessionId ? 'selected' : ''}>${esc(`${lbl} ${suffix}`)}</option>`;
    }).join('');
}

function renderZoneBoard(r) {
    const container = document.getElementById('reportZoneBoard');
    if (!container) return;
    const zones = Array.isArray(r.zone_summary) ? r.zone_summary : [];
    if (zones.length === 0) {
        container.innerHTML = '<div class="muted">구역 현황 데이터가 없습니다.</div>';
        return;
    }

    container.innerHTML = zones.map((z) => {
        const pct = (Number(z.attendance_rate || 0) * 100).toFixed(1);
        const statusText = z.status === 'complete' ? '완료' : (z.status === 'partial' ? '진행중' : '미입력');
        return `
      <div class="board-zone-card">
        <div class="board-zone-head ${getZoneTagClass(z.zone_id)}">
          <span>${esc(z.name)}</span>
          <span>${statusText} (${z.checked_cnt}/${z.active_total})</span>
        </div>
        <div class="board-zone-body">
          <div class="board-stat-item">
            <span>대표출석</span>
            <strong>${z.recognized_cnt}/${z.active_total}</strong>
          </div>
          <div class="board-stat-item">
            <span>출석률</span>
            <strong>${pct}%</strong>
          </div>
          <div class="board-stat-item">
            <span>정시·지각</span>
            <strong>${z.present_cnt}·${z.late_cnt}</strong>
          </div>
        </div>
        ${z.meeting_date_memo ? `<div class="board-zone-memo">모임일: ${esc(z.meeting_date_memo)}</div>` : ''}
      </div>
    `;
    }).join('');
}

function renderDeptSummaryTable(r) {
    const wrap = document.getElementById('reportDeptTableWrap');
    if (!wrap) return;
    const ds = r.dept_summary || {};
    const isJo = r.meeting_type === 'JO';

    const makeRow = (label, item, rowClass = '') => {
        const s = item || { total: 0, present: 0, late: 0, recognized: 0, absent: 0 };
        const rate = s.total > 0 ? `${((s.recognized / s.total) * 100).toFixed(1)}%` : '0.0%';
        return `
      <tr class="${rowClass}">
        <td>${esc(label)}</td>
        <td>${s.total}명</td>
        <td>${s.present}</td>
        <td>${s.late}</td>
        <td><strong>${s.recognized}명</strong></td>
        <td>${s.absent}</td>
        <td><strong>${rate}</strong></td>
      </tr>
    `;
    };

    let bodyRows = '';
    if (isJo) {
        bodyRows = [
            makeRow('어머니회', ds['어머니회']),
            makeRow('은장회 (자매)', ds['은장회_자매']),
            makeRow('1교구 조모임 합계', {
                total: r.active_total,
                present: r.present_cnt,
                late: r.late_cnt,
                recognized: r.recognized_cnt,
                absent: r.absent_cnt
            }, 'row-dept-total')
        ].join('');
    } else {
        bodyRows = [
            makeRow('봉사회 (B)', ds['봉사회']),
            makeRow('어머니회 (S)', ds['어머니회']),
            makeRow('은장회 (계)', ds['은장회'], 'row-dept-group'),
            makeRow('└ 은장회 형제(B)', ds['은장회_형제'], 'row-dept-sub'),
            makeRow('└ 은장회 자매(S)', ds['은장회_자매'], 'row-dept-sub'),
            makeRow('청년회 전체 (일반청년 + 대학부)', ds['청년회_전체'], 'row-dept-group'),
            makeRow('└ 청년회 일반 (B ' + (ds['청년회_형제']?.recognized || 0) + ' · S ' + (ds['청년회_자매']?.recognized || 0) + ')', ds['청년회_일반'], 'row-dept-sub'),
            makeRow('└ 대학부 / 대학선교부 (B ' + (ds['대학부_형제']?.recognized || 0) + ' · S ' + (ds['대학부_자매']?.recognized || 0) + ')', ds['대학부'], 'row-dept-sub'),
            makeRow('1교구 전체 합계', {
                total: r.active_total,
                present: r.present_cnt,
                late: r.late_cnt,
                recognized: r.recognized_cnt,
                absent: r.absent_cnt
            }, 'row-dept-total')
        ].join('');
    }

    wrap.innerHTML = `
    <table class="data-table dept-summary-table">
      <thead>
        <tr>
          <th>부서 구분</th>
          <th>대상 총원</th>
          <th>출석(2)</th>
          <th>지각(1)</th>
          <th>대표 출석(2+1)</th>
          <th>결석(0)</th>
          <th>대표 출석률</th>
        </tr>
      </thead>
      <tbody>${bodyRows}</tbody>
    </table>
  `;
}

function renderNameCards(r) {
    const container = document.getElementById('reportNameCards');
    if (!container) return;

    const zones = Array.isArray(r.zone_summary) ? r.zone_summary : (state.zones || []);
    const attMap = r.zone_attended_names || {};
    const absMap = r.zone_absent_names || {};
    const memos = Array.isArray(r.memo_entries) ? r.memo_entries : [];

    const attendedRows = zones.map((z) => {
        const names = attMap[z.zone_id] || [];
        return `
      <div class="memo-list-row">
        <span class="tag ${getZoneTagClass(z.zone_id)}">${esc(z.name)}</span>
        <strong>(${names.length}명)</strong> ${names.length ? esc(names.join(', ')) : '<span class="muted">없음</span>'}
      </div>
    `;
    }).join('');

    const absentRows = zones.map((z) => {
        const names = absMap[z.zone_id] || [];
        return `
      <div class="memo-list-row">
        <span class="tag ${getZoneTagClass(z.zone_id)}">${esc(z.name)}</span>
        <strong>(${names.length}명)</strong> ${names.length ? esc(names.join(', ')) : '<span class="muted">결석자 없음</span>'}
      </div>
    `;
    }).join('');

    const memoHtml = memos.length
        ? memos.map((item) => `
        <div class="memo-list-row">
          <span class="tag ${getZoneTagClass(item.zone_id)}">${esc(item.zone_id)}구역</span>
          <strong>${esc(item.name)}</strong> [${esc(item.status_label)}]: ${esc(item.memo)}
        </div>
      `).join('')
        : '<span class="muted">기록된 특이사항 메모가 없습니다.</span>';

    container.innerHTML = `
    <div class="name-card">
      <h4>구역별 출석 · 지각 명단 (${r.recognized_cnt}명)</h4>
      ${attendedRows}
    </div>
    <div class="name-card">
      <h4>구역별 결석 명단 (${r.absent_cnt}명)</h4>
      ${absentRows}
    </div>
    <div class="name-card full">
      <h4>특이사항 간단 메모 기록 (${memos.length}건)</h4>
      ${memoHtml}
    </div>
  `;
}

function renderPreviewBox() {
    const mode = state.reportPreviewMode || 'summary';
    document.querySelectorAll('#reportPreviewModeGroup .seg-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.mode === mode);
    });
    const el = document.getElementById('reportTextPreview');
    if (!el || !state.report) return;
    el.textContent = mode === 'detail'
        ? (state.report.report_text_detail || '')
        : (state.report.report_text_summary || '');
}

/* ============================================================================
 * Chart.js 3종 렌더링
 * ========================================================================== */
function renderAllCharts(r, opts = {}) {
    if (!r || typeof window.Chart === 'undefined') return;
    renderStatusDonut(r, opts);
    renderZoneBar(r, opts);
    renderTrendChart(opts);
}

function destroyChart(key) {
    if (charts[key]) {
        charts[key].destroy();
        charts[key] = null;
    }
}

function renderStatusDonut(r, opts = {}) {
    destroyChart('status');
    const ctx = document.getElementById('chartStatusDonut');
    if (!ctx) return;
    const pal = getChartPalette(opts.forceTheme);

    charts.status = new window.Chart(ctx, {
        type: 'doughnut',
        plugins: [valueLabelPlugin],
        data: {
            labels: ['출석(2)', '지각(1)', '결석(0)'],
            datasets: [{
                data: [r.present_cnt, r.late_cnt, r.absent_cnt],
                backgroundColor: ['#059669', '#d97706', '#64748b'],
                borderWidth: 2,
                borderColor: pal.surfaceBorder
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '58%',
            animation: opts.noAnim ? false : { duration: 220 },
            plugins: {
                legend: { position: 'bottom', labels: { color: pal.text, padding: 14 } },
                valueLabelPlugin: {
                    textColor: pal.text,
                    mutedColor: pal.muted,
                    surfaceBg: pal.surfaceBg,
                    centerTitle: `${r.recognized_cnt}명`,
                    centerSub: `대표 출석 (${(Number(r.attendance_rate || 0) * 100).toFixed(1)}%)`
                }
            }
        }
    });
}

function renderZoneBar(r, opts = {}) {
    destroyChart('zone');
    const ctx = document.getElementById('chartZoneBar');
    if (!ctx) return;
    const pal = getChartPalette(opts.forceTheme);
    const zones = Array.isArray(r.zone_summary) ? r.zone_summary : [];

    const labels = zones.map((z) => z.name);
    const totals = zones.map((z) => z.active_total || 0);
    const recognized = zones.map((z) => z.recognized_cnt || 0);
    const present = zones.map((z) => z.present_cnt || 0);

    const maxVal = Math.max(...totals, ...recognized, 1);
    const suggestedMax = Math.ceil(maxVal * 1.2) + 2;

    charts.zone = new window.Chart(ctx, {
        type: 'bar',
        plugins: [valueLabelPlugin],
        data: {
            labels,
            datasets: [
                { label: '대상 총원', data: totals, backgroundColor: '#94a3b8', borderRadius: 4 },
                { label: '대표 출석(2+1)', data: recognized, backgroundColor: '#7c2248', borderRadius: 4 },
                { label: '정시 출석(2)', data: present, backgroundColor: '#059669', borderRadius: 4 }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: opts.noAnim ? false : { duration: 220 },
            layout: { padding: { top: 20 } },
            scales: {
                x: { ticks: { color: pal.text }, grid: { display: false } },
                y: {
                    beginAtZero: true,
                    suggestedMax,
                    ticks: { precision: 0, color: pal.muted },
                    grid: { color: pal.grid }
                }
            },
            plugins: {
                legend: { position: 'bottom', labels: { color: pal.text, padding: 12 } },
                valueLabelPlugin: { textColor: pal.text, surfaceBg: pal.surfaceBg }
            }
        }
    });
}

function renderTrendChart(opts = {}) {
    destroyChart('trend');
    const ctx = document.getElementById('chartSessionTrend');
    if (!ctx) return;
    const pal = getChartPalette(opts.forceTheme);

    const filterMt = state.reportMeetingFilter || 'ALL';
    let list = (state.sessionSummaries || []).filter((s) => {
        if (filterMt !== 'ALL' && s.meeting_type !== filterMt) return false;
        return true;
    });

    if (state.trendRange > 0 && list.length > state.trendRange) {
        list = list.slice(-state.trendRange);
    }

    const labels = list.map((s) => {
        if (s.meeting_type === 'ZONE' || s.meeting_type === 'JO') {
            const m = parseInt(s.year_month.slice(5, 7), 10);
            return `${m}월 ${CONFIG.MEETING_LABELS[s.meeting_type]}`;
        }
        const md = s.session_id.slice(5, 10);
        const shortMt = s.meeting_type === 'SUN' ? '주일' : '수요';
        return `${md}(${shortMt})${s.count_in_rate ? '' : `·${s.session_type}`}`;
    });

    const getZoneRec = (s, zid) => {
        const found = (s.zone_summary || []).find((z) => String(z.zone_id) === zid);
        return found ? (Number(found.recognized_cnt) || 0) : 0;
    };

    const z11Data = list.map((s) => getZoneRec(s, '11'));
    const z12Data = list.map((s) => getZoneRec(s, '12'));
    const z13Data = list.map((s) => getZoneRec(s, '13'));
    const z14Data = list.map((s) => getZoneRec(s, '14'));
    const rateData = list.map((s) => Number(((Number(s.attendance_rate) || 0) * 100).toFixed(1)));

    const maxPeople = Math.max(...list.map((s) => s.recognized_cnt || 0), 10);
    const suggestedMaxPeople = Math.ceil(maxPeople * 1.28) + 4;

    charts.trend = new window.Chart(ctx, {
        type: 'bar',
        plugins: [valueLabelPlugin],
        data: {
            labels,
            datasets: [
                { label: '11구역', data: z11Data, backgroundColor: '#be185d', stack: 'att', yAxisID: 'y', order: 2, maxBarThickness: 44, borderRadius: 3 },
                { label: '12구역', data: z12Data, backgroundColor: '#d97706', stack: 'att', yAxisID: 'y', order: 2, maxBarThickness: 44, borderRadius: 3 },
                { label: '13구역', data: z13Data, backgroundColor: '#0284c7', stack: 'att', yAxisID: 'y', order: 2, maxBarThickness: 44, borderRadius: 3 },
                { label: '14구역', data: z14Data, backgroundColor: '#059669', stack: 'att', yAxisID: 'y', order: 2, maxBarThickness: 44, borderRadius: 3 },
                {
                    type: 'line',
                    label: '대표 출석률(%)',
                    data: rateData,
                    borderColor: '#7c2248',
                    backgroundColor: '#f5c95c',
                    borderWidth: 2.4,
                    tension: 0.25,
                    pointRadius: 4,
                    yAxisID: 'y1',
                    order: 1
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: opts.noAnim ? false : { duration: 220 },
            layout: { padding: { top: 26, bottom: 4 } },
            scales: {
                x: { stacked: true, ticks: { color: pal.text }, grid: { display: false } },
                y: {
                    stacked: true,
                    position: 'left',
                    beginAtZero: true,
                    suggestedMax: suggestedMaxPeople,
                    ticks: { precision: 0, color: pal.muted },
                    grid: { color: pal.grid }
                },
                y1: {
                    position: 'right',
                    min: 0,
                    max: 100,
                    ticks: {
                        color: pal.muted,
                        callback: (v) => `${v}%`
                    },
                    grid: { drawOnChartArea: false }
                }
            },
            plugins: {
                legend: { position: 'bottom', labels: { color: pal.text, padding: 12 } },
                valueLabelPlugin: {
                    textColor: pal.text,
                    surfaceBg: pal.surfaceBg,
                    showStackTotal: true
                }
            }
        }
    });
}

/* ============================================================================
 * B. 서브 탭 2: 월별 구역 출결표 (엑셀형 — 지연 로딩 + 고정 열 + CSV 저장)
 * ========================================================================== */
function renderMatrixControls() {
    const monthSel = document.getElementById('matrixMonthSelect');
    if (monthSel) {
        const years = getAvailableYears();
        const ascYears = [...years].sort();
        const opts = [];
        ascYears.forEach((y) => {
            for (let m = 1; m <= 12; m++) {
                const ym = `${y}-${String(m).padStart(2, '0')}`;
                opts.push(`<option value="${esc(ym)}" ${ym === state.matrixMonth ? 'selected' : ''}>${y}년 ${m}월</option>`);
            }
        });
        monthSel.innerHTML = opts.join('');
    }
    const zoneSel = document.getElementById('matrixZoneSelect');
    if (zoneSel) zoneSel.value = state.matrixZone || 'ALL';
}

async function loadMonthlyMatrix(force = false) {
    const ym = state.matrixMonth || CONFIG.REGIME_START_MONTH;
    const zid = state.matrixZone || 'ALL';
    const key = `${ym}_${zid}`;

    if (!force && state.matrixLoadedKey === key && state.matrixData) {
        renderMonthlyMatrixTable();
        return;
    }

    const wrap = document.getElementById('monthlyMatrixWrap');
    const badge = document.getElementById('matrixInfoBadge');
    if (wrap) wrap.innerHTML = '<div class="muted" style="padding:14px;">월별 출결표를 구글 시트에서 불러오는 중입니다...</div>';
    if (badge) badge.textContent = '로딩 중...';

    const reqId = ++matrixReqSeq;
    try {
        const res = await apiGetMonthlyMatrix(ym, zid);
        if (reqId !== matrixReqSeq) return;
        state.matrixData = res;
        state.matrixLoadedKey = key;
        renderMonthlyMatrixTable();
    } catch (err) {
        if (reqId !== matrixReqSeq) return;
        if (wrap) wrap.innerHTML = `<div class="muted" style="padding:14px;">출결표 로드 실패: ${esc(err.message)}</div>`;
        if (badge) badge.textContent = '오류';
        if (callbacks.onToast) callbacks.onToast(err.message);
    }
}

function getMatrixShortColHeader(sess) {
    if (sess.meeting_type === 'ZONE') return { top: '구역', sub: '모임' };
    if (sess.meeting_type === 'JO') return { top: '조', sub: '모임' };
    const dayNum = parseInt(String(sess.session_date || '').slice(8, 10), 10);
    const dow = getDayOfWeekKo(sess.session_date);
    return { top: `${dayNum}일`, sub: dow || (sess.meeting_type === 'SUN' ? '일' : '수') };
}

function renderMonthlyMatrixTable() {
    const wrap = document.getElementById('monthlyMatrixWrap');
    const titleEl = document.getElementById('matrixTableTitle');
    const badgeEl = document.getElementById('matrixInfoBadge');
    const data = state.matrixData;
    if (!wrap || !data) return;

    const [y, m] = String(data.year_month || '2027-01').split('-');
    const zoneLabel = data.zone_id === 'ALL' ? '1교구 전체 (11~14구역)' : `${data.zone_id}구역`;
    if (titleEl) titleEl.textContent = `${y}년 ${parseInt(m, 10)}월 ${zoneLabel} 출결표`;

    const sessions = data.sessions || [];
    const members = (data.members || []).filter((mem) => mem.active);
    if (badgeEl) badgeEl.textContent = `${members.length}명 · ${sessions.length}개 모임`;

    if (members.length === 0) {
        wrap.innerHTML = '<div class="muted" style="padding:14px;">표시할 성도 명단이 없습니다.</div>';
        return;
    }

    // 로그 빠른 조회 맵: `${sid}_${mid}` -> { code, memo }
    const logMap = {};
    (data.logs_compact || []).forEach(([sid, mid, code, memo]) => {
        logMap[`${sid}_${mid}`] = { code: Number(code), memo: String(memo || '') };
    });

    // 세션별 하단 집계 버킷 (기존 2026 엑셀 하단 수식 동일)
    const colStats = sessions.map(() => ({
        present: 0,
        recognized: 0,
        bong: 0,
        eo: 0,
        eunB: 0,
        eunS: 0,
        cheongB: 0,
        cheongS: 0,
        daeB: 0,
        daeS: 0
    }));

    const showZoneCol = data.zone_id === 'ALL';

    const headerCols = sessions.map((s) => {
        const h = getMatrixShortColHeader(s);
        const memoKey = data.zone_id !== 'ALL' ? `${s.session_id}_${data.zone_id}` : '';
        const dMemo = memoKey ? (data.zone_date_memos?.[memoKey] || '') : '';
        const titleAttr = [s.label, s.session_type !== '정규' ? s.session_type : '', s.event_note, dMemo ? `모임일: ${dMemo}` : '']
            .filter(Boolean).join(' · ');
        return `<th title="${esc(titleAttr)}">${esc(h.top)}<span class="mx-col-sub">${esc(h.sub)}</span></th>`;
    }).join('');

    const bodyRows = members.map((mem, idx) => {
        const isJoTarget = mem.dept === '어' || (mem.dept === '은' && mem.gender === 'S');
        const cells = sessions.map((s, cIdx) => {
            if (s.meeting_type === 'JO' && !isJoTarget) {
                return '<td><span class="mx-val-na">-</span></td>';
            }
            const rec = logMap[`${s.session_id}_${mem.member_id}`];
            if (!rec) {
                return '<td><span class="mx-val-na">·</span></td>';
            }

            if (rec.code === 2) {
                colStats[cIdx].present++;
                colStats[cIdx].recognized++;
            } else if (rec.code === 1) {
                colStats[cIdx].recognized++;
            }

            // 부서·성별 집계는 대표 출석(2+1) 기준
            if (rec.code === 2 || rec.code === 1) {
                if (mem.dept === '봉') colStats[cIdx].bong++;
                else if (mem.dept === '어') colStats[cIdx].eo++;
                else if (mem.dept === '은') (mem.gender === 'S' ? colStats[cIdx].eunS++ : colStats[cIdx].eunB++);
                else if (mem.dept === '청') (mem.gender === 'S' ? colStats[cIdx].cheongS++ : colStats[cIdx].cheongB++);
                else if (mem.dept === '대') (mem.gender === 'S' ? colStats[cIdx].daeS++ : colStats[cIdx].daeB++);
            }

            const cls = rec.code === 2 ? 'mx-val-2' : (rec.code === 1 ? 'mx-val-1' : 'mx-val-0');
            const memoDot = rec.memo ? `<span class="mx-memo-dot" title="${esc(rec.memo)}"></span>` : '';
            return `<td title="${esc(rec.memo || '')}"><span class="mx-badge ${cls}">${rec.code}</span>${memoDot}</td>`;
        }).join('');

        return `
      <tr>
        <td class="sticky-col-name">${idx + 1}. ${esc(mem.name)}</td>
        ${showZoneCol ? `<td>${esc(mem.zone_id)}</td>` : ''}
        <td>${esc(mem.gender)}</td>
        <td><span class="tag ${getDeptTagClass(mem.dept)}">${esc(mem.dept)}</span></td>
        ${cells}
      </tr>
    `;
    }).join('');

    const metaSpan = showZoneCol ? 3 : 2;
    const buildSumRow = (label, getter, rowCls = 'mx-summary-row') => `
    <tr class="${rowCls}">
      <td class="sticky-col-name">${esc(label)}</td>
      <td colspan="${metaSpan}">합계</td>
      ${colStats.map((st) => `<td>${getter(st)}</td>`).join('')}
    </tr>
  `;

    const footerRows = [
        buildSumRow('인정인원 (출석+지각)', (st) => st.recognized, 'mx-summary-recognized'),
        buildSumRow('정시 출석인원 (2)', (st) => st.present),
        buildSumRow('봉사회 (2+1)', (st) => st.bong),
        buildSumRow('어머니회 (2+1)', (st) => st.eo),
        buildSumRow('은장회 (B/S)', (st) => `${st.eunB}/${st.eunS}`),
        buildSumRow('청년회 일반 (B/S)', (st) => `${st.cheongB}/${st.cheongS}`),
        buildSumRow('대학부 (B/S)', (st) => `${st.daeB}/${st.daeS}`)
    ].join('');

    wrap.innerHTML = `
    <table class="matrix-table">
      <thead>
        <tr>
          <th class="sticky-col-name">이름</th>
          ${showZoneCol ? '<th>구역</th>' : ''}
          <th>B/S</th>
          <th>부서</th>
          ${headerCols}
        </tr>
      </thead>
      <tbody>
        ${bodyRows}
        ${footerRows}
      </tbody>
    </table>
  `;
}

function exportMonthlyMatrixCsv() {
    const data = state.matrixData;
    if (!data || !data.members || data.members.length === 0) {
        if (callbacks.onToast) callbacks.onToast('내보낼 월별 출결표 데이터가 없습니다.');
        return;
    }

    const sessions = data.sessions || [];
    const members = data.members.filter((m) => m.active);
    const logMap = {};
    (data.logs_compact || []).forEach(([sid, mid, code]) => {
        logMap[`${sid}_${mid}`] = Number(code);
    });

    const headers = ['번호', '구역', '이름', 'B/S', '부서'];
    sessions.forEach((s) => {
        const h = getMatrixShortColHeader(s);
        headers.push(`${h.top}(${h.sub})`);
    });

    const csvRows = [headers.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')];
    const colPresent = sessions.map(() => 0);
    const colRecognized = sessions.map(() => 0);

    members.forEach((m, idx) => {
        const isJoTarget = m.dept === '어' || (m.dept === '은' && m.gender === 'S');
        const row = [idx + 1, `${m.zone_id}구역`, m.name, m.gender, m.dept];
        sessions.forEach((s, cIdx) => {
            if (s.meeting_type === 'JO' && !isJoTarget) {
                row.push('');
                return;
            }
            const code = logMap[`${s.session_id}_${m.member_id}`];
            if (code === undefined) {
                row.push('');
            } else {
                row.push(code);
                if (code === 2) {
                    colPresent[cIdx]++;
                    colRecognized[cIdx]++;
                } else if (code === 1) {
                    colRecognized[cIdx]++;
                }
            }
        });
        csvRows.push(row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','));
    });

    csvRows.push(['', '', '출석인원(2)', '', '', ...colPresent].map((v) => `"${v}"`).join(','));
    csvRows.push(['', '', '인정인원(2+1)', '', '', ...colRecognized].map((v) => `"${v}"`).join(','));

    const blob = new Blob(['\uFEFF' + csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const zoneSlug = data.zone_id === 'ALL' ? '1교구전체' : `${data.zone_id}구역`;
    link.download = `1교구_월별출결표_${data.year_month}_${zoneSlug}.csv`;
    link.href = URL.createObjectURL(blob);
    link.click();
    URL.revokeObjectURL(link.href);

    if (callbacks.onToast) callbacks.onToast('월별 출결표 CSV 파일이 저장되었습니다.');
}

/* ============================================================================
 * C. 서브 탭 3: 개인별 누적 · 주일 연속결석 심방 (지연 로딩)
 * ========================================================================== */
function getAvailableYears() {
    const years = new Set(['2027']);
    (state.sessions || []).forEach((s) => {
        if (s.year_month && s.year_month >= CONFIG.REGIME_START_MONTH) {
            years.add(s.year_month.slice(0, 4));
        }
    });
    return Array.from(years).sort().reverse();
}

function getPeriodOptionsForUnit(unit) {
    const years = getAvailableYears();
    if (unit === 'year') {
        return years.map((y) => ({
            value: y,
            label: y === '2027' ? '2027년 전체' : `${y}년 전체`
        }));
    }
    if (unit === 'quarter') {
        const out = [];
        years.forEach((y) => {
            out.push({ value: `${y}-Q1`, label: `${y}년 1분기 (1~3월)` });
            out.push({ value: `${y}-Q2`, label: `${y}년 2분기 (4~6월)` });
            out.push({ value: `${y}-Q3`, label: `${y}년 3분기 (7~9월)` });
            out.push({ value: `${y}-Q4`, label: `${y}년 4분기 (10~12월)` });
        });
        return out;
    }
    const out = [];
    const ascYears = [...years].sort();
    ascYears.forEach((y) => {
        for (let m = 1; m <= 12; m++) {
            const mm = String(m).padStart(2, '0');
            out.push({ value: `${y}-${mm}`, label: `${y}년 ${m}월` });
        }
    });
    return out;
}

function getDefaultPeriodValue(unit) {
    const options = getPeriodOptionsForUnit(unit);
    const validSet = new Set(options.map((o) => o.value));
    const ym = state.session.year_month || CONFIG.REGIME_START_MONTH;
    const candidate = unit === 'year' ? ym.slice(0, 4) : (unit === 'quarter' ? getQuarterFromMonth(ym) : ym);
    if (validSet.has(candidate)) return candidate;
    if (unit === 'year') return '2027';
    if (unit === 'quarter') return '2027-Q1';
    return CONFIG.REGIME_START_MONTH;
}

function renderPersonalPeriodControls() {
    const unit = ['year', 'quarter', 'month'].includes(state.personalPeriodUnit)
        ? state.personalPeriodUnit
        : 'year';
    state.personalPeriodUnit = unit;

    document.querySelectorAll('#personalPeriodUnitGroup .seg-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.unit === unit);
    });

    const options = getPeriodOptionsForUnit(unit);
    const validSet = new Set(options.map((o) => o.value));
    if (!validSet.has(state.personalPeriodValue)) {
        state.personalPeriodValue = getDefaultPeriodValue(unit);
    }

    const select = document.getElementById('personalPeriodValueSelect');
    if (select) {
        select.innerHTML = options
            .map((o) => `<option value="${esc(o.value)}" ${o.value === state.personalPeriodValue ? 'selected' : ''}>${esc(o.label)}</option>`)
            .join('');
    }
}

function syncPersonalFilterControls() {
    const mtSel = document.getElementById('personalMeetingTypeSelect');
    const zSel = document.getElementById('personalZoneSelect');
    const sortSel = document.getElementById('personalSortSelect');
    const consecChk = document.getElementById('personalConsecOnlyToggle');
    const inactChk = document.getElementById('personalShowInactiveToggle');

    if (mtSel) mtSel.value = state.personalMeetingType || 'ALL';
    if (zSel) zSel.value = state.personalZone || 'ALL';
    if (sortSel) sortSel.value = state.personalSort || 'rate_desc';
    if (consecChk) consecChk.checked = Boolean(state.personalConsecOnly);
    if (inactChk) inactChk.checked = Boolean(state.personalShowInactive);
}

async function loadPersonalStats(force = false) {
    const params = {
        period_unit: state.personalPeriodUnit || 'year',
        period_value: state.personalPeriodValue || '2027',
        meeting_type: state.personalMeetingType || 'ALL',
        zone_id: state.personalZone || 'ALL',
        include_inactive: Boolean(state.personalShowInactive)
    };
    const key = JSON.stringify(params);

    if (!force && state.personalLoadedKey === key && state.personalData) {
        renderPersonalStatsList();
        return;
    }

    const listEl = document.getElementById('personalStatsList');
    if (listEl) listEl.innerHTML = '<div class="muted" style="padding:12px;">개인별 누적 통계를 집계하는 중입니다...</div>';

    const reqId = ++personalReqSeq;
    try {
        const res = await apiGetPersonalStats(params);
        if (reqId !== personalReqSeq) return;
        state.personalData = res;
        state.personalLoadedKey = key;
        renderPersonalStatsList();
    } catch (err) {
        if (reqId !== personalReqSeq) return;
        if (listEl) listEl.innerHTML = `<div class="muted" style="padding:12px;">집계 로드 실패: ${esc(err.message)}</div>`;
        if (callbacks.onToast) callbacks.onToast(err.message);
    }
}

function sortPersonalRows(rows, sortKey) {
    const copied = [...rows];
    return copied.sort((a, b) => {
        if (sortKey === 'name_asc') {
            return a.name.localeCompare(b.name, 'ko');
        }
        if (sortKey === 'zone_asc') {
            if (a.zone_id !== b.zone_id) return String(a.zone_id).localeCompare(String(b.zone_id));
            return a.name.localeCompare(b.name, 'ko');
        }
        if (sortKey === 'consec_desc') {
            if (b.consecutive_sun_absent !== a.consecutive_sun_absent) {
                return b.consecutive_sun_absent - a.consecutive_sun_absent;
            }
            if (a.attendance_rate !== b.attendance_rate) return a.attendance_rate - b.attendance_rate;
        } else if (sortKey === 'present_desc') {
            if (b.present_cnt !== a.present_cnt) return b.present_cnt - a.present_cnt;
            if (b.recognized_cnt !== a.recognized_cnt) return b.recognized_cnt - a.recognized_cnt;
        } else if (sortKey === 'recognized_desc') {
            if (b.recognized_cnt !== a.recognized_cnt) return b.recognized_cnt - a.recognized_cnt;
            if (b.present_cnt !== a.present_cnt) return b.present_cnt - a.present_cnt;
        } else {
            // 기본: 대표 출석률 높은 순
            if (Math.abs(b.attendance_rate - a.attendance_rate) > 1e-9) {
                return b.attendance_rate - a.attendance_rate;
            }
            if (b.recognized_cnt !== a.recognized_cnt) return b.recognized_cnt - a.recognized_cnt;
            if (b.present_cnt !== a.present_cnt) return b.present_cnt - a.present_cnt;
        }
        return a.name.localeCompare(b.name, 'ko');
    });
}

function renderPersonalStatsList() {
    const data = state.personalData;
    const listEl = document.getElementById('personalStatsList');
    if (!data || !listEl) return;

    const isJo = state.personalMeetingType === 'JO';
    document.querySelectorAll('#personalDeptFilter .seg-btn').forEach((b) => {
        const dept = b.dataset.dept;
        const hideForJo = isJo && !['전체', '어', '은'].includes(dept);
        b.classList.toggle('hidden', hideForJo);
        b.classList.toggle('active', dept === state.personalDept);
    });

    lastPersonalMeta = {
        totalSessions: data.total_sessions || 0,
        nonJoSessions: data.non_jo_sessions || 0,
        joSessions: data.jo_sessions || 0
    };

    const badgeEl = document.getElementById('personalSessionCountBadge');
    if (badgeEl) badgeEl.textContent = `기준 ${lastPersonalMeta.totalSessions}회`;

    const infoEl = document.getElementById('personalSessionInfo');
    if (infoEl) {
        const mtLabel = state.personalMeetingType === 'ALL'
            ? `전체 모임 (일반 ${lastPersonalMeta.nonJoSessions}회 · 조모임 ${lastPersonalMeta.joSessions}회)`
            : (CONFIG.MEETING_LABELS[state.personalMeetingType] || state.personalMeetingType);
        infoEl.textContent = `${getCurrentPeriodLabel()} · ${mtLabel} · 대표 출석률 = (출석+지각) ÷ 개인별 대상 횟수`;
    }

    const allRows = Array.isArray(data.rows) ? data.rows : [];
    const filtered = allRows.filter((m) => {
        if (!matchesDeptFilter(m.dept, state.personalDept)) return false;
        if (!matchesKoreanQuery(m.name, state.personalSearch)) return false;
        if (state.personalConsecOnly && (m.consecutive_sun_absent || 0) < 3) return false;
        return true;
    });

    // 하이라이트 3카드 (평균 출석률 · 100% 개근 · 주일 3주↑ 연속 결석 심방 관심)
    const activePool = allRows.filter((m) => m.active && m.member_status === '활동');
    const avgRate = activePool.length > 0
        ? activePool.reduce((acc, m) => acc + (m.attendance_rate || 0), 0) / activePool.length
        : 0;
    const perfectList = activePool
        .filter((m) => m.eligible_sessions > 0 && m.recognized_cnt >= m.eligible_sessions)
        .map((m) => m.name)
        .sort((a, b) => a.localeCompare(b, 'ko'));
    const careList = activePool
        .filter((m) => (m.consecutive_sun_absent || 0) >= 3)
        .sort((a, b) => b.consecutive_sun_absent - a.consecutive_sun_absent)
        .map((m) => `${m.name}(${m.zone_id}구역·${m.consecutive_sun_absent}주)`);

    const hlEl = document.getElementById('personalHighlightCards');
    if (hlEl) {
        hlEl.innerHTML = `
      <div class="award-card card-avg">
        <div class="award-card-head">
          <span class="award-title">선택 범위 평균 대표 출석률</span>
          <span class="award-score score-avg">${(avgRate * 100).toFixed(1)}%</span>
        </div>
        <div class="award-names">활동 대상 ${activePool.length}명 기준 · 정규 모임 ${lastPersonalMeta.totalSessions}회</div>
      </div>
      <div class="award-card card-top">
        <div class="award-card-head">
          <span class="award-title">100% 출석 성도 (결석 0회)</span>
          <span class="award-score score-top">${perfectList.length}명</span>
        </div>
        <div class="award-names">${perfectList.length ? esc(perfectList.slice(0, 12).join(', ') + (perfectList.length > 12 ? ` 외 ${perfectList.length - 12}명` : '')) : '<span class="muted">해당 성도 없음</span>'}</div>
      </div>
      <div class="award-card card-care">
        <div class="award-card-head">
          <span class="award-title">주일 3주↑ 연속 결석 (심방 관심)</span>
          <span class="award-score score-care">${careList.length}명</span>
        </div>
        <div class="award-names">${careList.length ? esc(careList.slice(0, 8).join(', ') + (careList.length > 8 ? ` 외 ${careList.length - 8}명` : '')) : '<span class="muted">해당 성도 없음</span>'}</div>
      </div>
    `;
    }

    const sorted = sortPersonalRows(filtered, state.personalSort || 'rate_desc');
    lastPersonalRows = sorted;

    if (sorted.length === 0) {
        listEl.innerHTML = '<div class="muted" style="padding:12px;">조건에 맞는 성도가 없습니다.</div>';
        return;
    }

    const headerHtml = `
    <div class="pstat-header">
      <span>순위</span>
      <span class="pstat-col-name">이름 · 구역 · 부서</span>
      <span>대상</span>
      <span>출석(2)</span>
      <span>지각(1)</span>
      <span>대표합</span>
      <span>결석(0)</span>
      <span style="text-align:right;">출석률</span>
    </div>
  `;

    const rowsHtml = sorted.map((m, idx) => {
        const rank = idx + 1;
        const rateStr = `${((m.attendance_rate || 0) * 100).toFixed(1)}%`;
        const needsCare = (m.consecutive_sun_absent || 0) >= 3;
        return `
      <div class="pstat-row ${m.active ? '' : 'is-inactive'} ${needsCare ? 'needs-care' : ''}">
        <div class="pstat-top-mobile">
          <span class="pstat-rank ${rank <= 3 ? 'rank-top' : ''}">${rank}</span>
          <div class="pstat-identity">
            <strong>${esc(m.name)}</strong>
            <span class="tag ${getZoneTagClass(m.zone_id)}">${esc(getZoneName(m.zone_id))}</span>
            <span class="tag ${getDeptTagClass(m.dept)}">${esc(getDeptLabel(m.dept, true))}</span>
            <span class="tag ${m.gender === 'S' ? 'tag-sis' : 'tag-bro'}">${esc(m.gender)}</span>
            ${m.member_status !== '활동' ? `<span class="tag tag-sub">${esc(m.member_status)}</span>` : ''}
          </div>
          <div class="pstat-rate-wrap">
            <span class="pstat-rate">${rateStr}</span>
            ${needsCare ? `<span class="pstat-consec-warn">주일 ${m.consecutive_sun_absent}주 연속결석</span>` : ''}
          </div>
        </div>
        <div class="pstat-metrics">
          <div class="pstat-metric c-eligible"><span class="pstat-metric-label">대상</span>${m.eligible_sessions}</div>
          <div class="pstat-metric c-present"><span class="pstat-metric-label">출석</span>${m.present_cnt}</div>
          <div class="pstat-metric c-late"><span class="pstat-metric-label">지각</span>${m.late_cnt}</div>
          <div class="pstat-metric c-recognized"><span class="pstat-metric-label">대표합</span>${m.recognized_cnt}</div>
          <div class="pstat-metric c-absent"><span class="pstat-metric-label">결석</span>${m.absent_cnt}</div>
        </div>
      </div>
    `;
    }).join('');

    listEl.innerHTML = headerHtml + rowsHtml;
}

function getCurrentPeriodLabel() {
    const options = getPeriodOptionsForUnit(state.personalPeriodUnit || 'year');
    const found = options.find((o) => o.value === state.personalPeriodValue);
    return found ? found.label : String(state.personalPeriodValue || '2027');
}

function copyPersonalStatsText() {
    if (!lastPersonalRows.length) {
        if (callbacks.onToast) callbacks.onToast('복사할 개인별 집계 데이터가 없습니다.');
        return;
    }
    const periodLabel = getCurrentPeriodLabel();
    const mtLabel = state.personalMeetingType === 'ALL' ? '전체 모임' : (CONFIG.MEETING_LABELS[state.personalMeetingType] || '');
    const lines = [
        `[2027 1교구 개인별 누적 출석 집계 | ${periodLabel} · ${mtLabel}]`,
        `기준: 정규 모임 ${lastPersonalMeta.totalSessions}회 (대표 출석률 = (출석+지각) ÷ 개인별 대상 횟수)`,
        ''
    ];
    lastPersonalRows.forEach((m, i) => {
        const rate = `${((m.attendance_rate || 0) * 100).toFixed(1)}%`;
        const care = (m.consecutive_sun_absent || 0) >= 3 ? ` [주일 ${m.consecutive_sun_absent}주 연속결석]` : '';
        lines.push(
            `${i + 1}. ${m.name}(${m.zone_id}구역/${m.dept}/${m.gender}) - 대표출석 ${m.recognized_cnt}/${m.eligible_sessions}회(정시 ${m.present_cnt}·지각 ${m.late_cnt}) / 결석 ${m.absent_cnt}회 / ${rate}${care}`
        );
    });
    copyText(lines.join('\n'), '개인별 누적 집계 텍스트가 복사되었습니다.');
}

function exportPersonalStatsCsv() {
    if (!lastPersonalRows.length) {
        if (callbacks.onToast) callbacks.onToast('내보낼 데이터가 없습니다.');
        return;
    }
    const headers = [
        '순위', 'ID', '교구', '구역', '이름', 'B/S', '부서', '상태',
        '대상횟수', '출석(2)', '지각(1)', '대표출석합(2+1)', '결석(0)',
        '대표출석률(%)', '주일연속결석'
    ];
    const csvRows = [headers.join(',')];
    lastPersonalRows.forEach((m, i) => {
        const cols = [
            i + 1,
            m.member_id,
            m.parish || CONFIG.PARISH_NAME,
            `${m.zone_id}구역`,
            m.name,
            m.gender,
            getDeptLabel(m.dept, false),
            m.member_status,
            m.eligible_sessions,
            m.present_cnt,
            m.late_cnt,
            m.recognized_cnt,
            m.absent_cnt,
            ((m.attendance_rate || 0) * 100).toFixed(1),
            m.consecutive_sun_absent || 0
        ].map((v) => `"${String(v).replace(/"/g, '""')}"`);
        csvRows.push(cols.join(','));
    });

    const blob = new Blob(['\uFEFF' + csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const slug = `${state.personalPeriodUnit}_${state.personalPeriodValue}_${state.personalMeetingType}`;
    link.download = `1교구_개인별누적집계_${slug}.csv`;
    link.href = URL.createObjectURL(blob);
    link.click();
    URL.revokeObjectURL(link.href);

    if (callbacks.onToast) callbacks.onToast('개인별 누적 집계 CSV 파일이 저장되었습니다.');
}

/* ============================================================================
 * D. 공통 유틸 (클립보드 복사 · PNG 캡처 저장)
 * ========================================================================== */
async function copyText(text, successMsg) {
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

async function downloadReportPng() {
    if (typeof window.html2canvas === 'undefined') {
        if (callbacks.onToast) callbacks.onToast('이미지 캡처 라이브러리를 불러오지 못했습니다.');
        return;
    }
    const el = document.getElementById('reportCaptureArea');
    const prevTheme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const needTempLight = state.pngForceLight && prevTheme === 'dark';

    try {
        if (needTempLight) {
            document.documentElement.setAttribute('data-theme', 'light');
            renderAllCharts(state.report, { forceTheme: 'light', noAnim: true });
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }
        const bgColor = (needTempLight || prevTheme === 'light') ? '#ffffff' : '#1d1218';
        const canvas = await window.html2canvas(el, {
            scale: 2,
            backgroundColor: bgColor,
            useCORS: true
        });
        const link = document.createElement('a');
        link.download = `${state.sessionId}_1교구_출석보고서.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();
        if (callbacks.onToast) callbacks.onToast('보고서 PNG 이미지가 저장되었습니다.');
    } finally {
        if (needTempLight) {
            document.documentElement.setAttribute('data-theme', prevTheme);
            renderAllCharts(state.report, { forceTheme: prevTheme, noAnim: true });
        }
    }
}