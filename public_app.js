/* Public Civic Portal Application Logic — Matching index UI with Cookie Auth & Zero Client Storage */
(function () {
  'use strict';

  const OFFLINE_PUBLIC_META = {
    villages: ['Block HQ', 'Rampur', 'Sitapur', 'Gopalpur', 'Krishnapur', 'Balipur'],
    departments: ['Water Supply', 'Electricity', 'Roads', 'Sanitation', 'Welfare Schemes'],
    hazard_threshold: 75,
    hazard_escalation_days: 3,
    standard_escalation_days: 7,
    stats: { total_tickets: 66, pending: 10, in_progress: 8, escalated: 8, resolved_tickets: 40, citizens: 50 },
    dept_summary: [
      { total: 14, pending: 6, in_progress: 1, escalated: 0, resolved: 7, avg_rating: 4.4 },
      { total: 15, pending: 1, in_progress: 2, escalated: 3, resolved: 9, avg_rating: 4.4 },
      { total: 13, pending: 1, in_progress: 2, escalated: 2, resolved: 8, avg_rating: 4.7 },
      { total: 11, pending: 1, in_progress: 1, escalated: 2, resolved: 7, avg_rating: 3.9 },
      { total: 13, pending: 1, in_progress: 2, escalated: 1, resolved: 9, avg_rating: 5.0 }
    ],
    village_summary: [
      { total: 0, active: 0 },
      { total: 14, active: 6 },
      { total: 15, active: 6 },
      { total: 14, active: 6 },
      { total: 11, active: 4 },
      { total: 12, active: 4 }
    ],
    escalated_cases: [
      { official_ticket_id: 501, linked_ticket_ids: [1001, 1061, 1062], village: 'Rampur', department: 'Electricity', priority: 87, is_hazard: true, severity: 100, affected_population: 950, recurrence_count: 3, petitioner_count: 3, days_pending: 9, status: 'Escalated', remarks: 'Sent to divisional lineman team for pole isolation.' },
      { official_ticket_id: 508, linked_ticket_ids: [1008], village: 'Rampur', department: 'Roads', priority: 84, is_hazard: true, severity: 100, affected_population: 950, recurrence_count: 2, petitioner_count: 1, days_pending: 10, status: 'Escalated', remarks: 'Barricades placed; PWD structural engineer alerted.' },
      { official_ticket_id: 529, linked_ticket_ids: [1029], village: 'Krishnapur', department: 'Sanitation', priority: 81, is_hazard: true, severity: 100, affected_population: 950, recurrence_count: 2, petitioner_count: 1, days_pending: 7, status: 'Escalated', remarks: 'Sanitation team with lime & earthmover deployed urgently.' },
      { official_ticket_id: 514, linked_ticket_ids: [1014], village: 'Gopalpur', department: 'Sanitation', priority: 61, is_hazard: false, severity: 100, affected_population: 350, recurrence_count: 1, petitioner_count: 1, days_pending: 9, status: 'Escalated', remarks: 'Alternate tractor requisitioned by Block Nodal Officer.' },
      { official_ticket_id: 528, linked_ticket_ids: [1028], village: 'Gopalpur', department: 'Welfare Schemes', priority: 60, is_hazard: false, severity: 100, affected_population: 350, recurrence_count: 1, petitioner_count: 1, days_pending: 8, status: 'Escalated', remarks: 'Revenue-agriculture joint verification team mobilized.' },
      { official_ticket_id: 511, linked_ticket_ids: [1011], village: 'Balipur', department: 'Roads', priority: 60, is_hazard: false, severity: 100, affected_population: 350, recurrence_count: 1, petitioner_count: 1, days_pending: 7, status: 'Escalated', remarks: 'Retaining stone pitching approved; urgent repair active.' }
    ]
  };

  const PUBLIC_ORIGINS = ['http://localhost:8080', 'http://127.0.0.1:8080'];
  const PUBLIC_TABS = new Set(['overview', 'citizen', 'official']);

  let metaState = OFFLINE_PUBLIC_META;
  let currentSession = null;
  let feedbackTargetId = 0;
  let officialState = { active_cases: [], escalated_cases: [], resolved_tickets: [], history: [] };
  let selectedOfficialCaseId = 0;
  let toastTimer = null;
  let activeTab = 'overview';

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg, type) {
    const el = $('toast');
    if (!el) return;
    el.className = '';
    const cls = {
      success: 'toast-success',
      error: 'toast-error',
      warn: 'toast-warn',
      info: 'toast-info'
    }[type || 'success'] || 'toast-success';
    el.textContent = msg;
    el.classList.add(cls, 'toast-show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('toast-show'), 3200);
  }

  function alertHtml(msg, type) {
    return `<div class="alert alert-${escapeHtml(type || 'info')}">${escapeHtml(msg)}</div>`;
  }

  function statusBadge(s) {
    const map = {
      'Pending': 'badge-pending',
      'In Progress': 'badge-progress',
      'Escalated': 'badge-escalated',
      'Resolved': 'badge-resolved'
    };
    return `<span class="badge ${map[s] || 'badge-pending'}">${escapeHtml(s || 'Pending')}</span>`;
  }

  function priPill(p) {
    const val = Math.max(0, Math.min(100, Number(p) || 0));
    const cls = val >= 75 ? 'p10' : val >= 50 ? 'p7' : 'p5';
    return `<span class="priority-pill ${cls}">${val}%</span>`;
  }

  const PRIORITY_EMERGENCY = 75;

  function isHazardPriority(pri) {
    return (Number(pri) || 0) >= PRIORITY_EMERGENCY;
  }

  function severityLabel(sev, isHaz) {
    const s = Number(sev) || (isHaz ? 100 : 50);
    if (s >= 100) return 'Critical (100)';
    if (s >= 75) return 'High (75)';
    if (s >= 50) return 'Moderate (50)';
    return 'Low (25)';
  }

  function hazardBadgeHtml(priOrBool) {
    const isHaz = typeof priOrBool === 'boolean' ? priOrBool : isHazardPriority(priOrBool);
    return isHaz
      ? '<span class="badge hazard-badge-yes" title="Hazard" aria-label="Hazard">&#9888;</span>'
      : '<span class="muted-p" title="No hazard">—</span>';
  }

  function renderEscalatedRows(tbodyEl, countEl, cases, opts) {
    if (!tbodyEl) return;
    const list = (Array.isArray(cases) ? cases : [])
      .filter((c) => c && c.status === 'Escalated')
      .slice()
      .sort((a, b) =>
        (Number(b.priority || 0) - Number(a.priority || 0)) ||
        (Number(b.petitioner_count || 1) - Number(a.petitioner_count || 1)) ||
        (Number(b.days_pending || 0) - Number(a.days_pending || 0)) ||
        (Number(a.official_ticket_id || 0) - Number(b.official_ticket_id || 0))
      );

    if (countEl) {
      countEl.textContent = opts.countText
        ? opts.countText(list.length)
        : `${list.length} Unresolved Case${list.length === 1 ? '' : 's'}`;
    }
    const cols = opts.includeDept ? 12 : 11;
    if (!list.length) {
      tbodyEl.innerHTML = `<tr><td colspan="${cols}" class="tc-center">No unresolved escalated grievances right now.</td></tr>`;
      return;
    }
    tbodyEl.innerHTML = list.map((c) => {
      const otid = c.official_ticket_id || c.citizen_ticket_id;
      const linked = Array.isArray(c.linked_ticket_ids) && c.linked_ticket_ids.length
        ? c.linked_ticket_ids.map((id) => `CT-${id}`).join(', ')
        : (c.citizen_ticket_id ? `CT-${c.citizen_ticket_id}` : `OFF-${otid}`);
      const idCell = opts.citizenMode
        ? `<strong>CT-${c.citizen_ticket_id}</strong><br><span class="pet-chip">OFF-${otid}</span>`
        : `<strong>OFF-${otid}</strong><br><span class="pet-chip">${escapeHtml(linked)}</span>`;
      const pri = Number(c.priority) || 0;
      const isHaz = isHazardPriority(pri);
      const sev = Number(c.severity) || (isHaz ? 100 : 50);
      const pop = Number(c.affected_population) || (isHaz ? 950 : 150);
      const rpts = Number(c.petitioner_count) || 1;
      const rec = Math.max(rpts, Number(c.recurrence_count) || 1);
      const rowAttr = opts.clickable ? ` class="esc-row-click" data-case-id="${otid}"` : '';
      return `<tr${rowAttr}>
        <td>${idCell}</td>
        <td><span class="village-chip">${escapeHtml(c.village || 'Unknown')}</span></td>
        ${opts.includeDept ? `<td><span class="dept-chip">${escapeHtml(c.department || 'Unknown')}</span></td>` : ''}
        <td>${priPill(pri)}</td>
        <td>${hazardBadgeHtml(isHaz)}</td>
        <td>${escapeHtml(severityLabel(sev, isHaz))}</td>
        <td>${pop}</td>
        <td>${rec}x</td>
        <td>${rpts} ${rpts === 1 ? 'rpt' : 'rpts'}</td>
        <td>Day ${Number(c.days_pending) || 0}</td>
        <td>${statusBadge(c.status)}</td>
        <td class="text-rem-sm">${escapeHtml(c.remarks || c.description || '—')}</td>
      </tr>`;
    }).join('');
  }

  function updateCitPriorityPreview() {
    const el = $('grv-score-preview');
    if (!el) return;
    const sev = Number($('grv-severity')?.value || 50);
    const pop = Math.max(0, Number($('grv-affected')?.value || 150));
    const rec = Math.max(1, Number($('grv-recurrence')?.value || 1));
    const imp = Math.min(100, pop / 10);
    const rsc = Math.min(100, rec * 25);
    const score = Math.min(100, Math.max(0, Math.round(0.40 * sev + 0.30 * imp + 0.15 * rsc)));
    const hazTag = isHazardPriority(score) ? '⚠ Hazard (3-Day SLA)' : 'Standard (7-Day SLA)';
    el.textContent = `Weighted Priority Score: ${score}% [${hazTag}] (Sev ${sev}·40% + Imp ${Math.round(imp)}·30% + Rec ${Math.round(rsc)}·15% + Wait 0·15%)`;
  }

  function starsHtml(r) {
    const num = Number(r) || 0;
    if (!num) return '<span class="muted-p">—</span>';
    return `<span class="stars">${'★'.repeat(num)}${'☆'.repeat(5 - num)}</span>`;
  }

  function kpi(label, val, col) {
    return `<div class="kpi"><div class="kpi-label">${escapeHtml(label)}</div>` +
      `<div class="kpi-value ${escapeHtml(col)}">${escapeHtml(val)}</div></div>`;
  }

  function parseNumericId(raw) {
    const s = String(raw == null ? '' : raw).trim().replace(/^#/, '').toUpperCase();
    const cleaned = s.replace(/^CT-?/, '').replace(/^OFF-?/, '');
    const n = parseInt(cleaned, 10);
    return Number.isNaN(n) ? 0 : n;
  }

  function getTabTargetHash() {
    if (activeTab && activeTab !== 'overview' && PUBLIC_TABS.has(activeTab)) {
      return `#${activeTab}`;
    }
    const rawHash = (window.location.hash || '').replace('#', '').toLowerCase();
    return rawHash && rawHash !== 'overview' && PUBLIC_TABS.has(rawHash) ? `#${rawHash}` : '';
  }

  async function findLivePublicOrigin(timeoutMs = 800) {
    for (const origin of PUBLIC_ORIGINS) {
      let timer = null;
      try {
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        if (ctrl) {
          timer = setTimeout(() => ctrl.abort(), timeoutMs);
        }
        const resp = await fetch(`${origin}/api/meta`, {
          method: 'GET',
          cache: 'no-store',
          signal: ctrl ? ctrl.signal : undefined
        });
        if (timer) clearTimeout(timer);
        if (resp.ok) return origin;
      } catch (_e) {
        if (timer) clearTimeout(timer);
      }
    }
    return '';
  }

  function redirectToPublicOrigin(origin) {
    window.location.replace(`${origin}/${getTabTargetHash()}`);
  }

  /* ── Autonomous In-Memory Fallback (when server is offline / file:// mode) ── */
  const OFFLINE_VILLAGES = ['Block HQ', 'Rampur', 'Sitapur', 'Gopalpur', 'Krishnapur', 'Balipur'];
  const OFFLINE_DEPTS = ['Water Supply', 'Electricity', 'Roads', 'Sanitation', 'Welfare Schemes'];
  const offlineDb = {
    nextCitId: 51,
    nextCtId: 1067,
    nextOffCaseId: 561,
    session: null,
    citizens: [
      { id: 1, name: 'Ramesh Kumar', aadhaar: '1234-5678-9101', phone: '9876543210', active: true },
      { id: 2, name: 'Sunita Devi', aadhaar: '2345-6789-1012', phone: '9823456780', active: true },
      { id: 3, name: 'Mohan Singh', aadhaar: '3456-7891-0123', phone: '9712345670', active: true },
      { id: 38, name: 'Vimla Srivastava', aadhaar: '3506-5114-6798', phone: '9807361018', active: false }
    ],
    officials: [
      { id: 101, name: 'Suresh Verma', username: 'sverma', password: 'pass101', dept: 1, active: true },
      { id: 102, name: 'Anita Pandey', username: 'apandey', password: 'pass102', dept: 0, active: true },
      { id: 103, name: 'Rajan Tiwari', username: 'rtiwari', password: 'pass103', dept: 2, active: true },
      { id: 104, name: 'Meena Kulkarni', username: 'mkulkarni', password: 'pass104', dept: 3, active: true },
      { id: 105, name: 'Vinod Yadav', username: 'vyadav', password: 'pass105', dept: 4, active: true }
    ],
    grievances: [
      { ct: 1001, off: 501, cid: 1, vid: 1, did: 1, pri: 87, sev: 100, pop: 950, rec: 3, days: 9, status: 'Escalated', desc: 'High-tension live wire fallen across school road.', remarks: 'Sent to divisional lineman.', ts: '2026-11-21 09:10:00', res_ts: '', rating: 0, fb: '' },
      { ct: 1002, off: 502, cid: 2, vid: 2, did: 0, pri: 48, sev: 50, pop: 300, rec: 1, days: 5, status: 'Pending', desc: 'Community handpump broken.', remarks: '', ts: '2026-11-24 10:15:00', res_ts: '', rating: 0, fb: '' },
      { ct: 1017, off: 517, cid: 2, vid: 2, did: 2, pri: 28, sev: 25, pop: 150, rec: 1, days: 0, status: 'Resolved', desc: 'School auto-rickshaws getting stuck on approach lane.', remarks: 'Culvert slab laid.', ts: '2026-11-14 11:05:00', res_ts: '2026-11-17 16:40:00', rating: 5, fb: 'Prompt work!' }
    ]
  };

  function offlineCitView(g) {
    const rpts = offlineDb.grievances.filter((x) => x.off === g.off).length;
    return {
      citizen_ticket_id: g.ct,
      official_ticket_id: g.off,
      village: OFFLINE_VILLAGES[g.vid] || 'Unknown',
      department: OFFLINE_DEPTS[g.did] || 'Unknown',
      priority: g.pri,
      is_hazard: isHazardPriority(g.pri),
      severity: g.sev,
      affected_population: g.pop,
      recurrence_count: g.rec,
      days_pending: g.days,
      status: g.status,
      description: g.desc,
      remarks: g.remarks,
      submitted_at: g.ts,
      resolved_at: g.res_ts,
      rating: g.rating,
      feedback: g.fb,
      petitioner_count: rpts
    };
  }

  function offlineApiRequest(url, options) {
    const method = ((options && options.method) || 'GET').toUpperCase();
    const body = (options && options.body && typeof options.body === 'object') ? options.body : {};
    const nowStr = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const mkErr = (msg, st) => { const e = new Error(msg); e.status = st; return e; };

    if (url === '/api/session') {
      return offlineDb.session ? { authenticated: true, user: offlineDb.session } : { authenticated: false };
    }
    if (url === '/api/auth/logout' && method === 'POST') {
      offlineDb.session = null;
      return { ok: true };
    }
    if (url === '/api/auth/citizen/register' && method === 'POST') {
      const name = String(body.name || '').trim();
      const aadhaar = String(body.aadhaar || '').trim();
      const phone = String(body.phone || '').trim();
      if (name.length < 2 || aadhaar.length < 8 || phone.length < 8) throw mkErr('Provide a valid Name, Aadhaar, and Phone Number.', 400);
      if (offlineDb.citizens.some((c) => c.aadhaar === aadhaar)) throw mkErr('Aadhaar is already registered. Please sign in.', 409);
      const nc = { id: offlineDb.nextCitId++, name, aadhaar, phone, active: true };
      offlineDb.citizens.push(nc);
      offlineDb.session = { role: 'citizen', citizen_id: nc.id, name: nc.name, active: true, phone_masked: `XXXXXX${phone.slice(-4)}` };
      return { ok: true, citizen: offlineDb.session };
    }
    if (url === '/api/auth/citizen/login' && method === 'POST') {
      const ident = String(body.identifier || '').trim().replace(/^#/, '').replace(/^CTZ-?/i, '');
      const phone = String(body.phone || '').trim();
      const c = offlineDb.citizens.find((x) => (String(x.id) === ident || x.aadhaar === ident) && x.phone === phone);
      if (!c) throw mkErr('Invalid Citizen credentials.', 401);
      offlineDb.session = { role: 'citizen', citizen_id: c.id, name: c.name, active: c.active !== false, phone_masked: `XXXXXX${c.phone.slice(-4)}` };
      return { ok: true, citizen: offlineDb.session };
    }
    if (url === '/api/auth/official/login' && method === 'POST') {
      const u = String(body.username || '').trim();
      const p = String(body.password || '');
      const o = offlineDb.officials.find((x) => x.active && x.username === u && x.password === p);
      if (!o) throw mkErr('Invalid Official credentials.', 401);
      offlineDb.session = { role: 'official', official_id: o.id, name: o.name, dept_assigned: o.dept, department: OFFLINE_DEPTS[o.dept] || 'All Departments' };
      return { ok: true, official: offlineDb.session };
    }
    if (url === '/api/citizen/toggle-status' && method === 'POST') {
      if (!offlineDb.session || offlineDb.session.role !== 'citizen') throw mkErr('Sign in required.', 401);
      const c = offlineDb.citizens.find((x) => x.id === offlineDb.session.citizen_id);
      c.active = typeof body.active === 'boolean' ? body.active : !c.active;
      offlineDb.session.active = c.active;
      return { ok: true, citizen: offlineDb.session };
    }
    if (url === '/api/citizen/grievances') {
      if (!offlineDb.session || offlineDb.session.role !== 'citizen') throw mkErr('Sign in required.', 401);
      return { tickets: offlineDb.grievances.filter((g) => g.cid === offlineDb.session.citizen_id).map(offlineCitView) };
    }
    if (url.startsWith('/api/citizen/track')) {
      if (!offlineDb.session || offlineDb.session.role !== 'citizen') throw mkErr('Sign in required.', 401);
      const raw = decodeURIComponent((url.split('id=')[1] || '')).replace(/^CT-/i, '').trim();
      const tid = parseInt(raw, 10);
      const g = offlineDb.grievances.find((x) => x.ct === tid);
      if (!g) throw mkErr(`Citizen Ticket CT-${tid} not found.`, 404);
      if (g.cid !== offlineDb.session.citizen_id) throw mkErr('Forbidden: you can only inspect your own tickets.', 403);
      return { ticket: offlineCitView(g) };
    }
    if (url === '/api/citizen/submit' && method === 'POST') {
      if (!offlineDb.session || offlineDb.session.role !== 'citizen') throw mkErr('Sign in required.', 401);
      if (offlineDb.session.active === false) throw mkErr('Your citizen profile is currently deactivated.', 403);
      const vid = Number(body.village_id), did = Number(body.dept_id);
      const desc = String(body.description || '').trim();
      if (desc.length < 5) throw mkErr('Please enter a clearer issue description (min 5 chars).', 400);
      const dup = offlineDb.grievances.find((g) => g.cid === offlineDb.session.citizen_id && g.vid === vid && g.did === did && g.status !== 'Resolved');
      if (dup) throw mkErr(`Duplicate rejected: CT-${dup.ct} (OFF-${dup.off}) is already open.`, 409);
      const active = offlineDb.grievances.find((g) => g.vid === vid && g.did === did && g.status !== 'Resolved');
      const sev = Number(body.severity || 50), pop = Number(body.affected_population || 150), rec = Number(body.recurrence_count || 1);
      const pri = Math.min(100, Math.round(0.4 * sev + 0.3 * Math.min(100, pop / 10) + 0.15 * Math.min(100, rec * 25)));
      const recObj = { ct: offlineDb.nextCtId++, off: active ? active.off : offlineDb.nextOffCaseId++, cid: offlineDb.session.citizen_id, vid, did, pri, sev, pop, rec, days: 0, status: active ? active.status : 'Pending', desc, remarks: active ? active.remarks : '', ts: nowStr, res_ts: '', rating: 0, fb: '' };
      offlineDb.grievances.push(recObj);
      return { ok: true, linked_existing: Boolean(active), ticket: offlineCitView(recObj) };
    }
    if (url === '/api/citizen/reopen' && method === 'POST') {
      if (!offlineDb.session || offlineDb.session.role !== 'citizen') throw mkErr('Sign in required.', 401);
      if (offlineDb.session.active === false) throw mkErr('Your citizen profile is currently deactivated.', 403);
      const tid = parseInt(String(body.ticket_id || '').replace(/^CT-/i, ''), 10);
      const g = offlineDb.grievances.find((x) => x.ct === tid && x.cid === offlineDb.session.citizen_id);
      if (!g) throw mkErr(`Citizen Ticket CT-${tid} not found.`, 404);
      if (g.status !== 'Resolved') throw mkErr(`Ticket CT-${tid} is not Resolved.`, 400);
      g.status = 'Pending'; g.days = 0; g.rec += 1; g.rating = 0; g.fb = ''; g.res_ts = '';
      return { ok: true, ticket: offlineCitView(g) };
    }
    if (url === '/api/citizen/feedback' && method === 'POST') {
      if (!offlineDb.session || offlineDb.session.role !== 'citizen') throw mkErr('Sign in required.', 401);
      if (offlineDb.session.active === false) throw mkErr('Your citizen profile is currently deactivated.', 403);
      const tid = parseInt(String(body.ticket_id || '').replace(/^CT-/i, ''), 10);
      const g = offlineDb.grievances.find((x) => x.ct === tid && x.cid === offlineDb.session.citizen_id);
      if (!g || g.status !== 'Resolved') throw mkErr('Resolved ticket not found.', 400);
      g.rating = Number(body.rating || 5); g.fb = String(body.feedback || '');
      return { ok: true, ticket: offlineCitView(g) };
    }
    if (url === '/api/official/cases') {
      if (!offlineDb.session || offlineDb.session.role !== 'official') throw mkErr('Sign in required.', 401);
      const dept = offlineDb.session.dept_assigned;
      const rows = offlineDb.grievances.filter((g) => dept === -1 || g.did === dept);
      const active = rows.filter((g) => g.status !== 'Resolved').map((g) => ({
        official_ticket_id: g.off, village: OFFLINE_VILLAGES[g.vid], department: OFFLINE_DEPTS[g.did],
        priority: g.pri, is_hazard: isHazardPriority(g.pri), severity: g.sev, affected_population: g.pop,
        recurrence_count: g.rec, days_pending: g.days, status: g.status, remarks: g.remarks,
        petitioner_count: 1, linked_tickets: [{ citizen_ticket_id: g.ct, citizen_name: `Citizen #${g.cid}`, citizen_phone: 'Offline', description: g.desc, submitted_at: g.ts }]
      }));
      return { active_cases: active, escalated_cases: active.filter((c) => c.status === 'Escalated'), resolved_cases: rows.filter((g) => g.status === 'Resolved').map(offlineCitView), history: [] };
    }
    if (url === '/api/official/update' && method === 'POST') {
      if (!offlineDb.session || offlineDb.session.role !== 'official') throw mkErr('Sign in required.', 401);
      const otid = parseInt(String(body.official_ticket_id || '').replace(/^OFF-/i, ''), 10);
      const group = offlineDb.grievances.filter((g) => g.off === otid && g.status !== 'Resolved');
      if (!group.length) throw mkErr(`Active Case OFF-${otid} not found.`, 404);
      group.forEach((g) => { g.status = body.status || 'In Progress'; if (body.remarks) g.remarks = body.remarks; if (g.status === 'Resolved') g.res_ts = nowStr; });
      return { ok: true, official_ticket_id: otid, synced_citizen_tickets: group.length };
    }
    throw mkErr('Offline endpoint unavailable.', 404);
  }

  async function apiRequest(url, options) {
    if (window.location.protocol === 'file:') {
      const liveOrigin = await findLivePublicOrigin(1200);
      if (liveOrigin) {
        redirectToPublicOrigin(liveOrigin);
        await new Promise((resolve) => setTimeout(resolve, 4000));
        return {};
      }
      return offlineApiRequest(url, options);
    }
    const cfg = Object.assign({ credentials: 'same-origin' }, options || {});
    if (cfg.body && typeof cfg.body === 'object') {
      cfg.headers = Object.assign({ 'Content-Type': 'application/json' }, cfg.headers || {});
      cfg.body = JSON.stringify(cfg.body);
    }
    let resp;
    try {
      resp = await fetch(url, cfg);
    } catch (_netErr) {
      return offlineApiRequest(url, options);
    }
    let data = {};
    try {
      data = await resp.json();
    } catch (_e) {
      data = {};
    }
    if (resp.status === 401 && !url.startsWith('/api/auth/')) {
      handleSessionExpired();
    }
    if (!resp.ok) {
      const err = new Error(data.error || `Request failed (${resp.status})`);
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function handleSessionExpired() {
    currentSession = null;
    updatePortalAuthViews();
    toast('Session expired after inactivity. Please sign in again.', 'warn');
  }

  /* ── Portal Tab Navigation ── */
  async function switchTab(id) {
    activeTab = PUBLIC_TABS.has(id) ? id : 'overview';
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      const nextHash = activeTab === 'overview' ? window.location.pathname : `#${activeTab}`;
      if (window.history && typeof window.history.replaceState === 'function') {
        window.history.replaceState(null, '', nextHash);
      }
    }
    document.querySelectorAll('.tab-btn').forEach((t) => {
      t.classList.toggle('active', t.getAttribute('data-tab') === id);
    });
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    const target = $('panel-' + id);
    if (target) target.classList.add('active');

    if (id === 'overview') {
      await renderOverview();
    } else if (id === 'citizen' && currentSession && currentSession.role === 'citizen') {
      await renderMyGrievances();
    } else if (id === 'official' && currentSession && currentSession.role === 'official') {
      await renderOfficialDash();
    }
  }

  function updatePortalAuthViews() {
    const isCit = currentSession && currentSession.role === 'citizen';
    const isOff = currentSession && currentSession.role === 'official';

    $('cit-auth').classList.toggle('is-hidden', Boolean(isCit));
    $('cit-dash').classList.toggle('is-hidden', !isCit);
    $('off-auth').classList.toggle('is-hidden', Boolean(isOff));
    $('off-dash').classList.toggle('is-hidden', !isOff);

    if (isCit) {
      const isActive = currentSession.active !== false;
      $('cit-welcome').textContent = `Welcome, ${currentSession.name}!`;
      $('cit-info').textContent = `Citizen ID: #${currentSession.citizen_id}  ·  Phone: ${currentSession.phone_masked || 'Verified'}`;
      $('cit-profile-status').innerHTML = isActive
        ? '<span class="profile-status-active">✓ Active</span>'
        : '<span class="profile-status-deactivated">Deactivated</span>';
      const tbtn = $('btn-cit-toggle-status');
      tbtn.textContent = isActive ? 'Deactivate' : 'Activate';
      tbtn.className = isActive ? 'btn btn-ghost btn-sm' : 'btn btn-success btn-sm';
      const pAlert = $('cit-profile-alert');
      if (isActive) {
        pAlert.classList.add('is-hidden');
        pAlert.innerHTML = '';
      } else {
        pAlert.classList.remove('is-hidden');
        pAlert.innerHTML = alertHtml('Your citizen profile is currently Deactivated. Click Activate above to reactivate your account before submitting, reopening, or rating grievances.', 'warn');
      }
      $('btn-cit-submit').disabled = !isActive;
      $('btn-cit-reopen').disabled = !isActive;
      $('btn-fb-submit').disabled = !isActive;
    } else if (isOff) {
      $('off-welcome').textContent = `Officer ${currentSession.name} (#${currentSession.official_id})`;
      $('off-dept-info').textContent = `Assigned Department: ${currentSession.department}`;
    }
  }

  /* ── SECTION 1: OVERVIEW ── */
  async function fetchOverviewMeta() {
    if (window.location.protocol !== 'file:') {
      return await apiRequest('/api/meta', { method: 'GET' });
    }
    for (const origin of PUBLIC_ORIGINS) {
      try {
        const resp = await fetch(`${origin}/api/meta`, { cache: 'no-store' });
        if (resp.ok) return await resp.json();
      } catch (_e) { /* offline preview */ }
    }
    return OFFLINE_PUBLIC_META;
  }

  async function renderOverview() {
    let data = OFFLINE_PUBLIC_META;
    try {
      const fetched = await fetchOverviewMeta();
      if (fetched && fetched.stats && fetched.stats.total_tickets !== undefined &&
          Array.isArray(fetched.dept_summary) && Array.isArray(fetched.village_summary)) {
        data = fetched;
      }
    } catch (_e) {
      data = OFFLINE_PUBLIC_META;
    }
    metaState = data;
    const stats = data.stats || {};

    $('kpi-row').innerHTML = [
      kpi('Total Tickets', stats.total_tickets ?? 0, 'blue'),
      kpi('Pending',       stats.pending ?? 0,       'yellow'),
      kpi('In Progress',   stats.in_progress ?? 0,   'purple'),
      kpi('Escalated 🚨',  stats.escalated ?? 0,     'red'),
      kpi('Resolved ✅',   stats.resolved_tickets ?? 0, 'green'),
      kpi('Citizens',      stats.citizens ?? 0,      'blue')
    ].join('');

    const ds = data.dept_summary || [];
    $('dept-tbody').innerHTML = (data.departments || []).map((dep, i) => {
      const row = ds[i] || { total: 0, pending: 0, in_progress: 0, escalated: 0, resolved: 0, avg_rating: 0 };
      const avg = row.avg_rating > 0 ? `${Number(row.avg_rating).toFixed(1)}/5` : '—';
      const escCell = row.escalated > 0 ? `<span class="text-red">${row.escalated}</span>` : '0';
      return `<tr>
        <td><span class="dept-chip">${escapeHtml(dep)}</span></td>
        <td>${row.total}</td><td>${row.pending}</td><td>${row.in_progress}</td>
        <td>${escCell}</td>
        <td>${row.resolved}</td><td>${escapeHtml(avg)}</td>
      </tr>`;
    }).join('');

    const vs = data.village_summary || [];
    $('village-tbody').innerHTML = (data.villages || []).map((v, i) => {
      const row = vs[i] || { total: 0, active: 0 };
      const actCell = row.active > 0 ? `<span class="text-orange">${row.active}</span>` : '0';
      return `<tr>
        <td><span class="village-chip">${escapeHtml(v)}</span></td>
        <td>${row.total}</td>
        <td>${actCell}</td>
      </tr>`;
    }).join('');

    populateSelects();
  }

  function populateSelects() {
    const vSel = $('grv-village');
    if (vSel && vSel.options.length === 0 && Array.isArray(metaState.villages)) {
      metaState.villages.forEach((v, i) => {
        if (i === 0) return;
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = v;
        vSel.appendChild(opt);
      });
    }
    const dSel = $('grv-dept');
    if (dSel && dSel.options.length === 0 && Array.isArray(metaState.departments)) {
      metaState.departments.forEach((d, i) => {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = d;
        dSel.appendChild(opt);
      });
    }
  }

  /* ── SECTION 2: CITIZEN PORTAL ── */
  function showCitAuthMode() {
    $('cit-auth-mode').classList.remove('is-hidden');
    $('cit-login-form').classList.add('is-hidden');
    $('cit-register-form').classList.add('is-hidden');
  }

  function showCitLogin() {
    $('cit-auth-mode').classList.add('is-hidden');
    $('cit-login-form').classList.remove('is-hidden');
    $('cit-register-form').classList.add('is-hidden');
    $('cit-login-alert').innerHTML = '';
  }

  function showCitRegister() {
    $('cit-auth-mode').classList.add('is-hidden');
    $('cit-register-form').classList.remove('is-hidden');
    $('cit-login-form').classList.add('is-hidden');
    $('cit-reg-alert').innerHTML = '';
  }

  async function citizenRegister() {
    $('cit-reg-alert').innerHTML = '';
    try {
      const res = await apiRequest('/api/auth/citizen/register', {
        method: 'POST',
        body: {
          name: $('reg-name').value.trim(),
          aadhaar: $('reg-aadhaar').value.trim(),
          phone: $('reg-phone').value.trim()
        }
      });
      currentSession = { role: 'citizen', ...res.citizen };
      updatePortalAuthViews();
      await renderMyGrievances();
      await renderOverview();
      toast(`Registered! Citizen ID: #${res.citizen.citizen_id}`);
    } catch (err) {
      $('cit-reg-alert').innerHTML = alertHtml(err.message, 'danger');
      toast(err.message, 'error');
    }
  }

  async function citizenLogin() {
    $('cit-login-alert').innerHTML = '';
    try {
      const res = await apiRequest('/api/auth/citizen/login', {
        method: 'POST',
        body: {
          identifier: $('cit-aadhaar').value.trim(),
          phone: $('cit-phone').value.trim()
        }
      });
      currentSession = { role: 'citizen', ...res.citizen };
      updatePortalAuthViews();
      await renderMyGrievances();
      toast(
        res.citizen.active === false
          ? `Welcome, ${res.citizen.name}. Your profile is Deactivated — click Activate to resume actions.`
          : `Welcome, ${res.citizen.name}!`,
        res.citizen.active === false ? 'warn' : 'success'
      );
    } catch (err) {
      $('cit-login-alert').innerHTML = alertHtml(err.message, 'danger');
      toast(err.message, 'error');
    }
  }

  function requireActiveCitizenSession() {
    if (!currentSession || currentSession.role !== 'citizen') return false;
    if (currentSession.active !== false) return true;
    toast('Your citizen profile is deactivated. Click Activate first.', 'error');
    return false;
  }

  async function citizenToggleSelfStatus() {
    if (!currentSession || currentSession.role !== 'citizen') return;
    try {
      const res = await apiRequest('/api/citizen/toggle-status', {
        method: 'POST',
        body: {}
      });
      currentSession = { ...currentSession, ...res.citizen };
      updatePortalAuthViews();
      await renderMyGrievances();
      toast(
        res.citizen.active
          ? `Citizen #${res.citizen.citizen_id} profile activated!`
          : `Citizen #${res.citizen.citizen_id} profile deactivated.`,
        res.citizen.active ? 'success' : 'warn'
      );
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function citizenLogout() {
    await apiRequest('/api/auth/logout', { method: 'POST', body: {} });
    currentSession = null;
    updatePortalAuthViews();
    showCitAuthMode();
    $('submit-receipt').innerHTML = '';
    $('submit-alert').innerHTML = '';
    $('track-result').innerHTML = '';
    $('reopen-result').innerHTML = '';
    $('cit-profile-alert').innerHTML = '';
    $('feedback-panel').classList.add('is-hidden');
    toast('Logged out safely.', 'info');
  }

  async function citizenSubmit() {
    if (!requireActiveCitizenSession()) return;
    $('submit-alert').innerHTML = '';
    $('submit-receipt').innerHTML = '';
    try {
      const sev = Number($('grv-severity').value || 50);
      const pop = Math.max(1, parseInt($('grv-affected').value || '150', 10) || 150);
      const rec = Math.max(1, parseInt($('grv-recurrence').value || '1', 10) || 1);
      const imp = Math.min(100, pop / 10);
      const rsc = Math.min(100, rec * 25);
      const estScore = Math.min(100, Math.max(0, Math.round(0.40 * sev + 0.30 * imp + 0.15 * rsc)));
      const res = await apiRequest('/api/citizen/submit', {
        method: 'POST',
        body: {
          village_id: Number($('grv-village').value),
          dept_id: Number($('grv-dept').value),
          severity: sev,
          affected_population: pop,
          recurrence_count: rec,
          is_hazard: isHazardPriority(estScore),
          description: $('grv-desc').value.trim()
        }
      });
      const t = res.ticket;
      const tHaz = isHazardPriority(t.priority);
      const receiptTitle = res.linked_existing
        ? '🔗 Attached to Active Field Investigation'
        : '✅ Grievance Registered — Dual Receipt';
      $('submit-receipt').innerHTML = `
        <div class="receipt">
          <div class="receipt-head">${receiptTitle}</div>
          <div class="receipt-grid">
            <span class="r-label">Citizen Ticket</span><span class="r-val">CT-${t.citizen_ticket_id}</span>
            <span class="r-label">Official Case</span><span class="r-val">OFF-${t.official_ticket_id} (${t.petitioner_count} ${t.petitioner_count === 1 ? 'citizen' : 'citizens'})</span>
            <span class="r-label">Category</span><span class="r-val">${escapeHtml(t.department)}</span>
            <span class="r-label">Village</span><span class="r-val">${escapeHtml(t.village)}</span>
            <span class="r-label">Priority &amp; Hazard</span><span class="r-val">${t.priority}% · ${tHaz ? '&#9888; Hazard (3-Day SLA)' : 'Standard (7-Day SLA)'}</span>
            <span class="r-label">Status</span><span class="r-val">${escapeHtml(t.status)}</span>
            <span class="r-label">Submitted At</span><span class="r-val">${escapeHtml(t.submitted_at)}</span>
          </div>
        </div>`;
      $('grv-desc').value = '';
      $('grv-severity').value = '50';
      $('grv-affected').value = '150';
      $('grv-recurrence').value = '1';
      updateCitPriorityPreview();
      await renderMyGrievances();
      await renderOverview();
      toast(`Ticket CT-${t.citizen_ticket_id} (Case OFF-${t.official_ticket_id}) submitted!`);
    } catch (err) {
      $('submit-alert').innerHTML = alertHtml(err.message, 'danger');
    }
  }

  async function citizenTrack() {
    const raw = $('track-id').value.trim();
    const el = $('track-result');
    el.innerHTML = '';
    try {
      const res = await apiRequest(`/api/citizen/track?id=${encodeURIComponent(raw)}`, { method: 'GET' });
      const g = res.ticket;
      el.innerHTML = `
        <div class="alert alert-info">
          <strong>CT-${g.citizen_ticket_id}</strong> · <strong>OFF-${g.official_ticket_id}</strong> (${g.petitioner_count} co-petitioner(s))<br>
          ${escapeHtml(g.department)} · ${escapeHtml(g.village)}<br>
          Priority Score: ${g.priority}% · Hazard: ${isHazardPriority(g.priority) ? '&#9888; YES' : 'No'} · Days: ${g.days_pending}<br>
          ${statusBadge(g.status)}<br>
          <small class="muted-p">${escapeHtml(g.description)}</small>
          ${g.remarks ? `<br><small>Remarks: ${escapeHtml(g.remarks)}</small>` : ''}
        </div>`;
    } catch (err) {
      el.innerHTML = alertHtml(err.message, 'danger');
    }
  }

  async function renderMyGrievances() {
    if (!currentSession || currentSession.role !== 'citizen') return;
    const data = await apiRequest('/api/citizen/grievances', { method: 'GET' });
    const list = data.tickets || [];
    $('my-grievances-tbody').innerHTML = list.length
      ? list.map((g) => {
          const petTxt = `${g.petitioner_count} ${g.petitioner_count === 1 ? 'rpt' : 'rpts'}`;
          const fbCell = g.status === 'Resolved' && g.rating === 0
            ? `<button type="button" class="btn btn-warn btn-sm" data-rate-tid="${g.citizen_ticket_id}">⭐ Rate</button>`
            : g.rating > 0 ? starsHtml(g.rating) : '—';
          return `<tr>
            <td><strong>CT-${g.citizen_ticket_id}</strong><br><span class="pet-chip">OFF-${g.official_ticket_id} · ${escapeHtml(petTxt)}</span></td>
            <td><span class="village-chip">${escapeHtml(g.village)}</span></td>
            <td><span class="dept-chip">${escapeHtml(g.department)}</span></td>
            <td>${priPill(g.priority)}</td>
            <td>${g.days_pending}</td>
            <td>${statusBadge(g.status)}</td>
            <td>${fbCell}</td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="7" class="tc-center">No grievances on record</td></tr>';

    const myEsc = list
      .filter((g) => g.status === 'Escalated')
      .map((g) => ({
        ...g,
        linked_ticket_ids: [g.citizen_ticket_id],
      }));
    renderEscalatedRows(
      $('cit-escalated-tbody'),
      $('cit-esc-count'),
      myEsc,
      {
        includeDept: true,
        citizenMode: true,
        countText: (n) => `${n} Active Escalated`
      }
    );
  }

  async function citizenReopen() {
    if (!requireActiveCitizenSession()) return;
    const raw = $('reopen-id').value.trim();
    const el = $('reopen-result');
    el.innerHTML = '';
    try {
      const res = await apiRequest('/api/citizen/reopen', {
        method: 'POST',
        body: { ticket_id: raw }
      });
      const g = res.ticket;
      el.innerHTML = alertHtml(`CT-${g.citizen_ticket_id} reopened (Case OFF-${g.official_ticket_id}) — status reset to ${g.status}.`, 'success');
      await renderMyGrievances();
      await renderOverview();
      toast(`CT-${g.citizen_ticket_id} reopened!`);
    } catch (err) {
      el.innerHTML = alertHtml(err.message, 'danger');
    }
  }

  function showFeedbackPanel(tid) {
    if (!requireActiveCitizenSession()) return;
    feedbackTargetId = tid;
    $('fb-tid').textContent = String(tid);
    $('fb-comment').value = '';
    $('feedback-panel').classList.remove('is-hidden');
    $('feedback-panel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async function submitFeedback() {
    if (!requireActiveCitizenSession() || !feedbackTargetId) return;
    try {
      await apiRequest('/api/citizen/feedback', {
        method: 'POST',
        body: {
          ticket_id: feedbackTargetId,
          rating: Number($('fb-rating').value),
          feedback: $('fb-comment').value.trim()
        }
      });
      $('feedback-panel').classList.add('is-hidden');
      await renderMyGrievances();
      toast(`Feedback recorded for CT-${feedbackTargetId}!`);
      feedbackTargetId = 0;
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /* ── SECTION 3: FIELD OFFICER PORTAL ── */
  async function officialLogin() {
    $('off-lock-alert').innerHTML = '';
    try {
      const res = await apiRequest('/api/auth/official/login', {
        method: 'POST',
        body: {
          username: $('off-uname').value.trim(),
          password: $('off-pass').value
        }
      });
      $('off-pass').value = '';
      currentSession = { role: 'official', ...res.official };
      updatePortalAuthViews();
      await renderOfficialDash();
      toast(`Welcome, ${res.official.name}!`);
    } catch (err) {
      $('off-lock-alert').innerHTML = alertHtml(err.message, 'danger');
    }
  }

  async function officialLogout() {
    await apiRequest('/api/auth/logout', { method: 'POST', body: {} });
    currentSession = null;
    selectedOfficialCaseId = 0;
    updatePortalAuthViews();
    $('off-uname').value = '';
    $('off-pass').value = '';
    $('off-detail-result').innerHTML = '';
    $('off-upd-result').innerHTML = '';
    $('off-esc-result').innerHTML = '';
    $('off-res-result').innerHTML = '';
    toast('Logged out.', 'info');
  }

  function selectOfficialCase(otid) {
    selectedOfficialCaseId = otid;
    $('off-view-id').value = `OFF-${otid}`;
    $('off-upd-id').value = `OFF-${otid}`;
    $('off-esc-id').value = `OFF-${otid}`;
    $('off-res-id').value = `OFF-${otid}`;
    renderOfficialPriorityQueue();
    officialViewDetails();
  }

  function renderOfficialPriorityQueue() {
    const active = officialState.active_cases || [];
    $('off-pq-display').innerHTML = active.length
      ? active.map((c, i) => {
          const escCls = c.status === 'Escalated' ? ' pq-escalated' : '';
          const selCls = selectedOfficialCaseId === c.official_ticket_id ? ' pq-selected' : '';
          const cids = (c.linked_tickets || []).map((lt) => `CT-${lt.citizen_ticket_id}`).join(', ');
          const hazTxt = isHazardPriority(c.priority) ? ' · <span class="text-danger-inline">&#9888; Hazard</span>' : '';
          const remTxt = c.remarks ? ` · <em>${escapeHtml(c.remarks.slice(0, 40))}…</em>` : '';
          return `
            <div class="pq-item${escCls}${selCls}" data-case-id="${c.official_ticket_id}" title="Click to inspect & select OFF-${c.official_ticket_id}">
              <div class="pq-rank">#${i + 1}</div>
              <div class="pq-info">
                <div class="pq-ticket">OFF-${c.official_ticket_id} — ${escapeHtml(c.department)} (${c.petitioner_count} ${c.petitioner_count === 1 ? 'Citizen' : 'Citizens'})</div>
                <div class="pq-sub">
                  ${escapeHtml(c.village)} · Day ${c.days_pending} · ${escapeHtml(cids)}${hazTxt}${remTxt}
                </div>
              </div>
              ${priPill(c.priority)} ${statusBadge(c.status)}
            </div>`;
        }).join('')
      : '<p class="muted-p">No active consolidated cases in your department.</p>';
  }

  function officialViewDetails() {
    const num = parseNumericId($('off-view-id').value);
    const el = $('off-detail-result');
    if (!num) {
      el.innerHTML = alertHtml('Enter an Official Case ID (OFF-502) or Citizen Ticket ID (CT-1002).', 'warn');
      return;
    }

    const activeMatch = (officialState.active_cases || []).find(
      (c) => c.official_ticket_id === num || (c.linked_tickets || []).some((lt) => lt.citizen_ticket_id === num)
    );
    if (activeMatch) {
      const citLines = (activeMatch.linked_tickets || []).map(
        (lt) => `<div><strong>CT-${lt.citizen_ticket_id}</strong> · ${escapeHtml(lt.citizen_name)} (${escapeHtml(lt.citizen_phone)}) — <em>${escapeHtml(lt.description)}</em></div>`
      ).join('');
      const haz = isHazardPriority(activeMatch.priority);
      el.innerHTML = `<div class="alert alert-info detail-box">
        <strong>OFF-${activeMatch.official_ticket_id}</strong> ${statusBadge(activeMatch.status)} · <strong>${activeMatch.petitioner_count} Citizens Reported</strong><br>
        Village: ${escapeHtml(activeMatch.village)} · Dept: ${escapeHtml(activeMatch.department)}<br>
        Priority: ${activeMatch.priority}% · Max Days: ${activeMatch.days_pending} · Hazard: ${haz ? '&#9888; YES' : 'No'}
        ${activeMatch.remarks ? `<br>Remarks: ${escapeHtml(activeMatch.remarks)}` : ''}
        <div class="linked-pet-list">${citLines}</div>
      </div>`;
      return;
    }

    const resList = (officialState.resolved_tickets || []).filter(
      (r) => r.official_ticket_id === num || r.citizen_ticket_id === num
    );
    if (resList.length) {
      const r0 = resList[0];
      const citLines = resList.map(
        (lt) => `<div><strong>CT-${lt.citizen_ticket_id}</strong> · ${escapeHtml(lt.citizen_name)} (${escapeHtml(lt.citizen_phone)}) — <em>${escapeHtml(lt.description)}</em> ${lt.rating ? `· ${starsHtml(lt.rating)}` : ''}</div>`
      ).join('');
      el.innerHTML = `<div class="alert alert-info detail-box">
        <strong>OFF-${r0.official_ticket_id}</strong> ${statusBadge('Resolved')}<br>
        Village: ${escapeHtml(r0.village)} · Dept: ${escapeHtml(r0.department)} · Resolved At: ${escapeHtml(r0.resolved_at || '—')}
        ${r0.remarks ? `<br>Remarks: ${escapeHtml(r0.remarks)}` : ''}
        <div class="linked-pet-list">${citLines}</div>
      </div>`;
      return;
    }

    el.innerHTML = alertHtml('Case or Ticket not found in your department.', 'danger');
  }

  async function renderOfficialDash() {
    if (!currentSession || currentSession.role !== 'official') return;
    officialState = await apiRequest('/api/official/cases', { method: 'GET' });
    renderOfficialPriorityQueue();
    renderEscalatedRows(
      $('off-escalated-tbody'),
      $('off-esc-count'),
      officialState.escalated_cases || [],
      {
        includeDept: false,
        clickable: true,
        countText: (n) => `${n} Unresolved Escalated`
      }
    );

    const resolved = officialState.resolved_tickets || [];
    $('off-archive-tbody').innerHTML = resolved.length
      ? resolved.map((g) => `<tr>
          <td><strong>CT-${g.citizen_ticket_id}</strong><br><span class="pet-chip">OFF-${g.official_ticket_id}</span></td>
          <td>${escapeHtml(g.village)}</td>
          <td>${escapeHtml(g.department)}</td>
          <td class="text-rem-sm">${escapeHtml(g.resolved_at || '—')}</td>
          <td>${starsHtml(g.rating)}</td>
          <td class="text-rem-sm">${escapeHtml(g.remarks || '—')}</td>
        </tr>`).join('')
      : '<tr><td colspan="6" class="tc-center">No resolved tickets yet</td></tr>';

    const hist = officialState.history || [];
    $('off-history-display').innerHTML = hist.length
      ? hist.slice(0, 20).map((h, i) => {
          const ref = h.ticket_id >= 1001 ? `CT-${h.ticket_id}` : `OFF-${h.ticket_id}`;
          return `
            <div class="stack-item">
              <div class="stack-num">${i + 1}</div>
              <div>
                <span class="text-accent-bold">${escapeHtml(ref)}</span>
                <span class="text-meta-sm"> [${escapeHtml(h.actor)}] ${escapeHtml(h.timestamp)}</span><br>
                <span class="text-orange">${escapeHtml(h.action)}</span>
              </div>
            </div>`;
        }).join('')
      : '<p class="muted-p">No history entries</p>';
  }

  async function officialUpdateStatus() {
    const el = $('off-upd-result');
    el.innerHTML = '';
    try {
      const res = await apiRequest('/api/official/update', {
        method: 'POST',
        body: {
          official_ticket_id: $('off-upd-id').value.trim(),
          status: $('off-upd-status').value,
          remarks: $('off-upd-remarks').value.trim()
        }
      });
      el.innerHTML = alertHtml(`✅ Case OFF-${res.official_ticket_id} updated → ${res.status} (${res.synced_citizen_tickets} linked receipt(s) synced)`, 'success');
      $('off-upd-remarks').value = '';
      await renderOfficialDash();
      await renderOverview();
      toast(`Status updated to ${res.status}`);
    } catch (err) {
      el.innerHTML = alertHtml(err.message, 'danger');
    }
  }

  async function officialEscalate() {
    const el = $('off-esc-result');
    el.innerHTML = '';
    try {
      const res = await apiRequest('/api/official/update', {
        method: 'POST',
        body: {
          official_ticket_id: $('off-esc-id').value.trim(),
          status: 'Escalated',
          remarks: ''
        }
      });
      const hLabel = res.is_hazard ? '&#9888; Hazard' : 'Standard';
      el.innerHTML = alertHtml(`🚨 Case OFF-${res.official_ticket_id} escalated (Priority ${res.priority}% · ${hLabel} · ${res.synced_citizen_tickets} receipt(s) synced)`, 'warn');
      await renderOfficialDash();
      await renderOverview();
      toast(`Case OFF-${res.official_ticket_id} escalated`, 'warn');
    } catch (err) {
      el.innerHTML = alertHtml(err.message, 'danger');
    }
  }

  async function officialResolve() {
    const el = $('off-res-result');
    el.innerHTML = '';
    try {
      const res = await apiRequest('/api/official/update', {
        method: 'POST',
        body: {
          official_ticket_id: $('off-res-id').value.trim(),
          status: 'Resolved',
          remarks: $('off-res-remarks').value.trim()
        }
      });
      el.innerHTML = alertHtml(`✅ Case OFF-${res.official_ticket_id} marked Resolved (${res.synced_citizen_tickets} receipt(s) synced) and removed from unresolved escalated lists.`, 'success');
      $('off-res-remarks').value = '';
      await renderOfficialDash();
      await renderOverview();
      toast(`Case OFF-${res.official_ticket_id} resolved!`);
    } catch (err) {
      el.innerHTML = alertHtml(err.message, 'danger');
    }
  }

  /* ── BOOTSTRAP & CSP-SAFE EVENT BINDING ── */
  function bindEvents() {
    document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
    });
    $('hero-btn-citizen').addEventListener('click', () => switchTab('citizen'));
    $('hero-btn-official').addEventListener('click', () => switchTab('official'));

    $('btn-show-cit-login').addEventListener('click', showCitLogin);
    $('btn-show-cit-register').addEventListener('click', showCitRegister);
    $('btn-cit-login').addEventListener('click', citizenLogin);
    $('btn-cit-login-back').addEventListener('click', showCitAuthMode);
    $('btn-cit-register').addEventListener('click', citizenRegister);
    $('btn-cit-reg-back').addEventListener('click', showCitAuthMode);
    $('btn-cit-toggle-status').addEventListener('click', citizenToggleSelfStatus);
    $('btn-cit-logout').addEventListener('click', citizenLogout);
    $('cit-phone').addEventListener('keydown', (e) => { if (e.key === 'Enter') citizenLogin(); });
    $('reg-phone').addEventListener('keydown', (e) => { if (e.key === 'Enter') citizenRegister(); });

    $('btn-cit-submit').addEventListener('click', citizenSubmit);
    $('grv-severity').addEventListener('change', updateCitPriorityPreview);
    $('grv-affected').addEventListener('input', updateCitPriorityPreview);
    $('grv-recurrence').addEventListener('input', updateCitPriorityPreview);
    updateCitPriorityPreview();
    $('btn-cit-track').addEventListener('click', citizenTrack);
    $('track-id').addEventListener('keydown', (e) => { if (e.key === 'Enter') citizenTrack(); });
    $('btn-cit-reopen').addEventListener('click', citizenReopen);
    $('reopen-id').addEventListener('keydown', (e) => { if (e.key === 'Enter') citizenReopen(); });

    $('my-grievances-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-rate-tid]');
      if (btn) showFeedbackPanel(Number(btn.dataset.rateTid));
    });
    $('btn-fb-submit').addEventListener('click', submitFeedback);
    $('btn-fb-cancel').addEventListener('click', () => $('feedback-panel').classList.add('is-hidden'));

    $('off-login-btn').addEventListener('click', officialLogin);
    $('off-pass').addEventListener('keydown', (e) => { if (e.key === 'Enter') officialLogin(); });
    $('btn-off-logout').addEventListener('click', officialLogout);
    $('off-pq-display').addEventListener('click', (e) => {
      const item = e.target.closest('.pq-item[data-case-id]');
      if (item) selectOfficialCase(Number(item.dataset.caseId));
    });
    $('off-escalated-tbody').addEventListener('click', (e) => {
      const row = e.target.closest('tr[data-case-id]');
      if (row) selectOfficialCase(Number(row.dataset.caseId));
    });
    $('btn-off-view').addEventListener('click', officialViewDetails);
    $('off-view-id').addEventListener('keydown', (e) => { if (e.key === 'Enter') officialViewDetails(); });
    $('btn-off-escalate').addEventListener('click', officialEscalate);
    $('off-esc-id').addEventListener('keydown', (e) => { if (e.key === 'Enter') officialEscalate(); });
    $('btn-off-update').addEventListener('click', officialUpdateStatus);
    $('btn-off-resolve').addEventListener('click', officialResolve);
  }

  async function init() {
    const rawHash = (window.location.hash || '').replace('#', '').toLowerCase();
    const initialTab = PUBLIC_TABS.has(rawHash) ? rawHash : 'overview';
    activeTab = initialTab;

    if (window.location.protocol === 'file:') {
      const liveOrigin = await findLivePublicOrigin(800);
      if (liveOrigin) {
        redirectToPublicOrigin(liveOrigin);
        return;
      }
    }

    bindEvents();
    await renderOverview();
    if (window.location.protocol === 'file:') {
      updatePortalAuthViews();
      if (initialTab !== 'overview') {
        await switchTab(initialTab);
      }
      return;
    }
    try {
      const sess = await apiRequest('/api/session', { method: 'GET' });
      if (sess.authenticated && sess.user) {
        currentSession = sess.user;
        updatePortalAuthViews();
        if (currentSession.role === 'citizen') {
          await renderMyGrievances();
        } else if (currentSession.role === 'official') {
          await renderOfficialDash();
        }
      } else {
        updatePortalAuthViews();
      }
    } catch (_e) {
      updatePortalAuthViews();
    }
    if (initialTab !== 'overview') {
      await switchTab(initialTab);
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
