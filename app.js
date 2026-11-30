'use strict';
/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   CONSTANTS (mirror rural_grievance.c)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
const VILLAGES    = ["Block HQ","Rampur","Sitapur","Gopalpur","Krishnapur","Balipur"];
const DEPARTMENTS = ["Water Supply","Electricity","Roads","Sanitation","Welfare Schemes"];
const PRIORITY_EMERGENCY          = 75; /* 75%-100% = Hazard / Critical Priority */
const PRIORITY_NORMAL             = 35;
const HAZARD_ESCALATION_THRESHOLD = 3;  /* Hazardous (>=75%) escalates at 3 days */
const ESCALATION_THRESHOLD        = 7;  /* Standard (<75%) escalates at 7 days */

function isHazardPriority(pri) {
  return (parseInt(pri, 10) || 0) >= PRIORITY_EMERGENCY;
}

function getEscalationThreshold(pri) {
  return isHazardPriority(pri) ? HAZARD_ESCALATION_THRESHOLD : ESCALATION_THRESHOLD;
}

function severityLabel(sev, isHaz) {
  const s = normalizeSeverity(sev, isHaz);
  if (s >= 100) return 'Critical (100)';
  if (s >= 75)  return 'High (75)';
  if (s >= 50)  return 'Moderate (50)';
  return 'Low (25)';
}

function hazardBadgeHtml(priOrBool) {
  const isHaz = typeof priOrBool === 'boolean' ? priOrBool : isHazardPriority(priOrBool);
  return isHaz
    ? '<span class="badge hazard-badge-yes" title="Hazard" aria-label="Hazard">&#9888;</span>'
    : '<span style="color:var(--muted)" title="No hazard">—</span>';
}

function normalizeSeverity(sev, isHazard) {
  const n = parseInt(sev, 10);
  if (n === 25 || n === 50 || n === 75 || n === 100) return n;
  return isHazard ? 100 : 50;
}

function computePriorityScore(severity, affectedPop, recurrenceCnt, elapsedDays) {
  const sev  = normalizeSeverity(severity, false);
  const imp  = Math.min(100, Math.max(0, (parseInt(affectedPop, 10) || 0) / 10));
  const rec  = Math.min(100, Math.max(1, parseInt(recurrenceCnt, 10) || 1) * 25);
  const wait = Math.min(100, Math.max(0, parseInt(elapsedDays, 10) || 0) * 5);
  return Math.min(100, Math.max(0, Math.round(0.40 * sev + 0.30 * imp + 0.15 * rec + 0.15 * wait)));
}

function recomputeOfficialCasePriority(G, otid) {
  const active = G.filter(x => (x.official_ticket_id || x.ticket_id) === otid && x.status !== 'Resolved');
  if (!active.length) return 0;
  const maxSev  = Math.max(...active.map(x => normalizeSeverity(x.severity, x.is_hazard)));
  const maxPop  = Math.max(...active.map(x => parseInt(x.affected_population, 10) || (x.is_hazard ? 950 : 150)));
  const maxRec  = Math.max(active.length, ...active.map(x => parseInt(x.recurrence_count, 10) || 1));
  const maxDays = Math.max(...active.map(x => parseInt(x.days_pending, 10) || 0));
  const score   = computePriorityScore(maxSev, maxPop, maxRec, maxDays);
  const isHaz   = isHazardPriority(score);
  active.forEach(x => {
    x.priority  = score;
    x.is_hazard = isHaz;
  });
  return score;
}

function getUnresolvedEscalatedCases(G, filterFn) {
  const map = {};
  G.forEach(g => {
    if (g.status !== 'Escalated') return;
    if (filterFn && !filterFn(g)) return;
    const otid = g.official_ticket_id || g.ticket_id;
    const pri  = parseInt(g.priority, 10) || 0;
    const sev  = normalizeSeverity(g.severity, isHazardPriority(pri));
    const pop  = parseInt(g.affected_population, 10) || (isHazardPriority(pri) ? 950 : 150);
    const rec  = parseInt(g.recurrence_count, 10) || 1;
    const days = parseInt(g.days_pending, 10) || 0;
    if (!map[otid]) {
      map[otid] = {
        official_ticket_id: otid,
        linked_ticket_ids: [g.ticket_id],
        citizen_ids: [g.citizen_id],
        village: g.village,
        department: g.department,
        priority: pri,
        is_hazard: isHazardPriority(pri),
        severity: sev,
        affected_population: pop,
        recurrence_count: rec,
        days_pending: days,
        status: 'Escalated',
        remarks: g.remarks || g.description || '',
      };
    } else {
      const c = map[otid];
      if (!c.linked_ticket_ids.includes(g.ticket_id)) c.linked_ticket_ids.push(g.ticket_id);
      if (!c.citizen_ids.includes(g.citizen_id)) c.citizen_ids.push(g.citizen_id);
      c.priority            = Math.max(c.priority, pri);
      c.is_hazard           = isHazardPriority(c.priority);
      c.severity            = Math.max(c.severity, sev);
      c.affected_population = Math.max(c.affected_population, pop);
      c.recurrence_count    = Math.max(c.recurrence_count, rec, c.linked_ticket_ids.length);
      c.days_pending        = Math.max(c.days_pending, days);
      if (g.remarks) c.remarks = g.remarks;
    }
  });
  return Object.values(map).map(c => {
    c.petitioner_count = c.linked_ticket_ids.length;
    c.recurrence_count = Math.max(c.recurrence_count, c.petitioner_count);
    c.is_hazard        = isHazardPriority(c.priority);
    return c;
  }).sort((a, b) =>
    (b.priority - a.priority) ||
    (b.petitioner_count - a.petitioner_count) ||
    (b.days_pending - a.days_pending) ||
    (a.official_ticket_id - b.official_ticket_id)
  );
}

function updateCitPriorityPreview() {
  const el = document.getElementById('grv-score-preview');
  if (!el) return;
  const sev = parseInt(document.getElementById('grv-severity')?.value || '50', 10);
  const pop = parseInt(document.getElementById('grv-affected')?.value || '150', 10);
  const rec = parseInt(document.getElementById('grv-recurrence')?.value || '1', 10);
  const score = computePriorityScore(sev, pop, rec, 0);
  const hazTag = isHazardPriority(score) ? '⚠ Hazard (3-Day SLA)' : 'Standard (7-Day SLA)';
  el.textContent = `Weighted Priority Score: ${score}% [${hazTag}] (Sev ${sev}*40% + Imp ${Math.min(100, Math.round(pop/10))}*30% + Rec ${Math.min(100, rec*25)}*15% + Wait 0*15%)`;
}

const ADMIN_USER         = 'admin';
const ADMIN_PASS_HASH    = 1848599382; /* 32-bit DJB2 hash (mirrors rural_grievance.c) */
const MAX_LOGIN_ATTEMPTS = 3;

/** Compute 32-bit unsigned DJB2 string hash matching hash_password() in C. */
function hashPassword(str) {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = (Math.imul(hash, 33) + str.charCodeAt(i)) >>> 0;
  }
  return hash;
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   LOCALSTORAGE HELPERS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
const LS = {
  get: (k, d=[]) => { try{ return JSON.parse(localStorage.getItem(k)) ?? d; }catch(e){ return d; } },
  set: (k, v)    => localStorage.setItem(k, JSON.stringify(v))
};

/* Accessors */
const getCitizens    = () => LS.get('gms_citizens',    []);
const getGrievances  = () => LS.get('gms_grievances',  []);
const getOfficials   = () => LS.get('gms_officials',   []);
const getHistory     = () => LS.get('gms_history',     []);
const saveCitizens   = d  => LS.set('gms_citizens',    d);
const saveGrievances = d  => LS.set('gms_grievances',  d);
const saveOfficials  = d  => LS.set('gms_officials',   d);
const saveHistory    = d  => LS.set('gms_history',     d);

let nextTicketId       = LS.get('gms_next_ticket',        1067);
let nextOfficialCaseId = LS.get('gms_next_official_case',  561);
let nextCitizenId      = LS.get('gms_next_citizen',         51);
let nextOfficialId     = LS.get('gms_next_official',       126);
const persistIds       = () => {
  LS.set('gms_next_ticket',        nextTicketId);
  LS.set('gms_next_official_case', nextOfficialCaseId);
  LS.set('gms_next_citizen',       nextCitizenId);
  LS.set('gms_next_official',      nextOfficialId);
};

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   DEFAULT DATABASE INITIALIZER
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function buildBaselineDataset() {
  const ts = nowTs();

  const citizens = [
    {id: 1, name:"Ramesh Kumar", aadhaar:"1234-5678-9101", phone:"9876543210", active:true},
    {id: 2, name:"Sunita Devi", aadhaar:"2345-6789-1012", phone:"9823456780", active:true},
    {id: 3, name:"Mohan Singh", aadhaar:"3456-7891-0123", phone:"9712345670", active:true},
    {id: 4, name:"Priya Sharma", aadhaar:"4567-8910-1234", phone:"9634567890", active:true},
    {id: 5, name:"Lakshmi Bai", aadhaar:"5678-9101-2345", phone:"9545678901", active:true},
    {id: 6, name:"Vikram Singh", aadhaar:"9988-7766-5544", phone:"9123456789", active:true},
    {id: 7, name:"Arjun Yadav", aadhaar:"6789-1012-3456", phone:"9811223344", active:true},
    {id: 8, name:"Kamla Verma", aadhaar:"7890-1234-5678", phone:"9845012345", active:true},
    {id: 9, name:"Harish Chandra", aadhaar:"8901-2345-6789", phone:"9755112233", active:true},
    {id:10, name:"Geeta Kumari", aadhaar:"9012-3456-7890", phone:"9665443322", active:true},
    {id:11, name:"Mahesh Prasad", aadhaar:"1122-3344-5566", phone:"9911887766", active:true},
    {id:12, name:"Rekha Dubey", aadhaar:"2233-4455-6677", phone:"9822998877", active:true},
    {id:13, name:"Dinesh Chauhan", aadhaar:"3344-5566-7788", phone:"9733009988", active:true},
    {id:14, name:"Sarita Patel", aadhaar:"4455-6677-8899", phone:"9644110099", active:true},
    {id:15, name:"Bhagwan Das", aadhaar:"5566-7788-9900", phone:"9555221100", active:false},
    {id:16, name:"Santosh Tiwari", aadhaar:"2692-3948-5236", phone:"9803099376", active:true},
    {id:17, name:"Meera Rathore", aadhaar:"2729-4001-5307", phone:"9803293087", active:true},
    {id:18, name:"Kailash Maurya", aadhaar:"2766-4054-5378", phone:"9803486798", active:true},
    {id:19, name:"Savita Nishad", aadhaar:"2803-4107-5449", phone:"9803680509", active:true},
    {id:20, name:"Raghavendra Pal", aadhaar:"2840-4160-5520", phone:"9803874220", active:true},
    {id:21, name:"Nirmala Devi", aadhaar:"2877-4213-5591", phone:"9804067931", active:true},
    {id:22, name:"Prakash Vishwakarma", aadhaar:"2914-4266-5662", phone:"9804261642", active:true},
    {id:23, name:"Anita Rawat", aadhaar:"2951-4319-5733", phone:"9804455353", active:true},
    {id:24, name:"Umesh Kashyap", aadhaar:"2988-4372-5804", phone:"9804649064", active:true},
    {id:25, name:"Babita Gautam", aadhaar:"3025-4425-5875", phone:"9804842775", active:true},
    {id:26, name:"Shyam Sunder", aadhaar:"3062-4478-5946", phone:"9805036486", active:true},
    {id:27, name:"Kiran Lata", aadhaar:"3099-4531-6017", phone:"9805230197", active:true},
    {id:28, name:"Brijesh Lodhi", aadhaar:"3136-4584-6088", phone:"9805423908", active:true},
    {id:29, name:"Girdhari Lal", aadhaar:"3173-4637-6159", phone:"9805617619", active:false},
    {id:30, name:"Poonam Shukla", aadhaar:"3210-4690-6230", phone:"9805811330", active:true},
    {id:31, name:"Narendra Kushwaha", aadhaar:"3247-4743-6301", phone:"9806005041", active:true},
    {id:32, name:"Shashi Kala", aadhaar:"3284-4796-6372", phone:"9806198752", active:true},
    {id:33, name:"Omprakash Sahu", aadhaar:"3321-4849-6443", phone:"9806392463", active:true},
    {id:34, name:"Phoolwati Devi", aadhaar:"3358-4902-6514", phone:"9806586174", active:true},
    {id:35, name:"Devendra Rajput", aadhaar:"3395-4955-6585", phone:"9806779885", active:true},
    {id:36, name:"Radha Krishnan", aadhaar:"3432-5008-6656", phone:"9806973596", active:true},
    {id:37, name:"Munna Lal", aadhaar:"3469-5061-6727", phone:"9807167307", active:true},
    {id:38, name:"Vimla Srivastava", aadhaar:"3506-5114-6798", phone:"9807361018", active:false},
    {id:39, name:"Jitendra Pandey", aadhaar:"3543-5167-6869", phone:"9807554729", active:true},
    {id:40, name:"Kavita Solanki", aadhaar:"3580-5220-6940", phone:"9807748440", active:true},
    {id:41, name:"Gopal Ji Tiwari", aadhaar:"3617-5273-7011", phone:"9807942151", active:true},
    {id:42, name:"Usha Bharti", aadhaar:"3654-5326-7082", phone:"9808135862", active:true},
    {id:43, name:"Rakesh Ahirwar", aadhaar:"3691-5379-7153", phone:"9808329573", active:true},
    {id:44, name:"Pushpa Tomar", aadhaar:"3728-5432-7224", phone:"9808523284", active:true},
    {id:45, name:"Subhash Baghel", aadhaar:"3765-5485-7295", phone:"9808716995", active:true},
    {id:46, name:"Malti Sen", aadhaar:"3802-5538-7366", phone:"9808910706", active:true},
    {id:47, name:"Harprasad Korwa", aadhaar:"3839-5591-7437", phone:"9809104417", active:false},
    {id:48, name:"Suman Lata Joshi", aadhaar:"3876-5644-7508", phone:"9809298128", active:true},
    {id:49, name:"Trilok Chand", aadhaar:"3913-5697-7579", phone:"9809491839", active:true},
    {id:50, name:"Kunti Devi", aadhaar:"3950-5750-7650", phone:"9809685550", active:true}
  ];
  const officials = [
    {id:101, name:"Suresh Verma", username:"sverma", password:"pass101", dept: 1, active:true},
    {id:102, name:"Anita Pandey", username:"apandey", password:"pass102", dept: 0, active:true},
    {id:103, name:"Rajan Tiwari", username:"rtiwari", password:"pass103", dept: 2, active:true},
    {id:104, name:"Meena Kulkarni", username:"mkulkarni", password:"pass104", dept: 3, active:true},
    {id:105, name:"Vinod Yadav", username:"vyadav", password:"pass105", dept: 4, active:true},
    {id:106, name:"Deepak Patel", username:"dpatel", password:"pass106", dept: 0, active:true},
    {id:107, name:"Rajeshwar Singh", username:"rsingh", password:"pass107", dept:-1, active:true},
    {id:108, name:"Kavita Mishra", username:"kmishra", password:"pass108", dept: 2, active:false},
    {id:109, name:"Alok Tripathi", username:"atripathi", password:"pass109", dept: 1, active:true},
    {id:110, name:"Vandana Joshi", username:"vjoshi", password:"pass110", dept: 3, active:true},
    {id:111, name:"Rameshwar Gupta", username:"rgupta", password:"pass111", dept: 4, active:true},
    {id:112, name:"Neha Chaudhary", username:"nchaudhary", password:"pass112", dept: 0, active:true},
    {id:113, name:"Pradeep Thakur", username:"pthakur", password:"pass113", dept: 2, active:true},
    {id:114, name:"Seema Bhargava", username:"sbhargava", password:"pass114", dept: 1, active:true},
    {id:115, name:"Manoj Saxena", username:"msaxena", password:"pass115", dept: 3, active:true},
    {id:116, name:"Kalyani Deshmukh", username:"kdeshmukh", password:"pass116", dept: 4, active:true},
    {id:117, name:"Harinder Gill", username:"hgill", password:"pass117", dept: 2, active:true},
    {id:118, name:"Sunil Banjara", username:"sbanjara", password:"pass118", dept: 0, active:true},
    {id:119, name:"Pooja Rathore", username:"prathore", password:"pass119", dept: 1, active:true},
    {id:120, name:"Nitin Chaturvedi", username:"nchaturvedi", password:"pass120", dept: 3, active:true},
    {id:121, name:"Rekha Sengar", username:"rsengar", password:"pass121", dept: 4, active:true},
    {id:122, name:"Tarun Bhasin", username:"tbhasin", password:"pass122", dept: 2, active:true},
    {id:123, name:"Dr. Asha Nair", username:"anair", password:"pass123", dept:-1, active:true},
    {id:124, name:"Yogeshwar Koli", username:"ykoli", password:"pass124", dept: 0, active:false},
    {id:125, name:"Bharti Menon", username:"bmenon", password:"pass125", dept: 4, active:true}
  ];

  const seeds = [
    {cid: 1, vid:1, did:1, haz:true, pri:10, days: 9, aoid:101, status:"Escalated", sub_at:"2026-11-19 09:15:12", res_at:"", rating:0, desc:"High-tension live wire fallen across school road. Severe electrocution risk.", remarks:"Sent to divisional lineman team for pole isolation.", feedback:""},
    {cid: 2, vid:2, did:0, haz:false, pri: 5, days: 6, aoid:102, status:"Pending", sub_at:"2026-11-20 10:30:00", res_at:"", rating:0, desc:"Community handpump broken near Ward 3. 300 families without drinking water.", remarks:"Spare cylinder indented from block store.", feedback:""},
    {cid: 3, vid:3, did:2, haz:true, pri:10, days: 2, aoid:103, status:"In Progress", sub_at:"2026-11-24 11:20:45", res_at:"", rating:0, desc:"Large pothole filled with stagnant water blocking ambulance route to PHC.", remarks:"Road crew dispatched with bitumen mix. ETA 2 days.", feedback:""},
    {cid: 4, vid:4, did:4, haz:false, pri: 5, days: 2, aoid:105, status:"Pending", sub_at:"2026-11-26 14:05:18", res_at:"", rating:0, desc:"MNREGA October wages not credited for 45 registered labourers.", remarks:"Muster roll audit queued at Block Welfare Desk.", feedback:""},
    {cid: 5, vid:5, did:3, haz:false, pri: 5, days: 5, aoid:104, status:"Pending", sub_at:"2026-11-23 08:50:10", res_at:"", rating:0, desc:"Open storm drain overflowing beside Government Primary School.", remarks:"Sanitation squad scheduled for silt clearance.", feedback:""},
    {cid: 1, vid:1, did:1, haz:false, pri: 5, days: 0, aoid:101, status:"Resolved", sub_at:"2026-11-18 16:10:00", res_at:"2026-11-20 17:15:12", rating:4, desc:"All street lights on main bazaar road non-functional for 5 nights.", remarks:"Relay switch and fuse replaced; full stretch restored.", feedback:"Fixed quickly, good work!"},
    {cid: 7, vid:4, did:0, haz:true, pri:10, days: 1, aoid:106, status:"Pending", sub_at:"2026-11-27 09:40:22", res_at:"", rating:0, desc:"Tap water appears brown and contaminated near Harijan Basti.", remarks:"Water sample collected for orthotolidine lab check.", feedback:""},
    {cid: 6, vid:1, did:2, haz:true, pri:10, days:10, aoid:103, status:"Escalated", sub_at:"2026-11-18 07:45:00", res_at:"", rating:0, desc:"Culvert bridge slab cracked near grain mandi; tractors cannot cross safely.", remarks:"Barricades placed; PWD structural engineer alerted.", feedback:""},
    {cid: 8, vid:2, did:3, haz:true, pri:10, days: 2, aoid:104, status:"In Progress", sub_at:"2026-11-25 12:15:30", res_at:"", rating:0, desc:"Choked sewer chamber overflowing behind sub-health centre.", remarks:"Suction tanker and disinfectant spray crew active on site.", feedback:""},
    {cid: 9, vid:3, did:1, haz:false, pri: 5, days: 6, aoid:101, status:"In Progress", sub_at:"2026-11-22 15:40:00", res_at:"", rating:0, desc:"Severe voltage fluctuation damaging agricultural irrigation tube-well motors.", remarks:"Load balancer tap inspection underway at 63kVA unit.", feedback:""},
    {cid:10, vid:5, did:2, haz:false, pri:10, days: 7, aoid:103, status:"Escalated", sub_at:"2026-11-21 10:12:05", res_at:"", rating:0, desc:"Link road shoulder washed out near bus stand creating steep drop.", remarks:"Retaining stone pitching approved; urgent repair active.", feedback:""},
    {cid:11, vid:4, did:1, haz:true, pri:10, days: 2, aoid:101, status:"In Progress", sub_at:"2026-11-26 11:05:44", res_at:"", rating:0, desc:"Sparking feeder transformer leaking hot oil outside Anganwadi gate.", remarks:"Feeder isolated; oil seal gasket replacement started.", feedback:""},
    {cid:12, vid:1, did:0, haz:false, pri: 5, days: 4, aoid:102, status:"Pending", sub_at:"2026-11-24 08:25:19", res_at:"", rating:0, desc:"Overhead tank sluice valve leaking continuously; West Tola supply pressure low.", remarks:"Valve assembly requisitioned from PHE store.", feedback:""},
    {cid:13, vid:3, did:3, haz:false, pri:10, days: 9, aoid:104, status:"Escalated", sub_at:"2026-11-19 13:50:11", res_at:"", rating:0, desc:"Solid-waste collection tractor inactive for 10 days; waste piling at market chowk.", remarks:"Alternate tractor requisitioned by Block Nodal Officer.", feedback:""},
    {cid:14, vid:2, did:4, haz:false, pri: 5, days: 3, aoid:105, status:"In Progress", sub_at:"2026-11-25 16:30:52", res_at:"", rating:0, desc:"Old-age and widow pension verification list pending e-KYC clearance at Block HQ.", remarks:"CSC biometric camp organized for 28 pending applicants.", feedback:""},
    {cid: 6, vid:5, did:0, haz:false, pri: 5, days: 1, aoid:106, status:"Pending", sub_at:"2026-11-27 11:18:09", res_at:"", rating:0, desc:"Solar borewell inverter tripped at northern hamlet drinking point.", remarks:"Solar technician inspection scheduled tomorrow morning.", feedback:""},
    {cid: 2, vid:2, did:2, haz:false, pri: 5, days: 0, aoid:103, status:"Resolved", sub_at:"2026-11-14 09:20:00", res_at:"2026-11-17 16:40:00", rating:5, desc:"Gravel resurfacing needed along Panchayat Bhavan approach lane.", remarks:"200m gravel compaction and roller levelling completed.", feedback:"Smooth road now, even ambulance enters easily!"},
    {cid: 3, vid:3, did:0, haz:true, pri:10, days: 0, aoid:102, status:"Resolved", sub_at:"2026-11-15 07:30:00", res_at:"2026-11-16 14:15:00", rating:5, desc:"Main drinking water pipeline burst near canal crossing.", remarks:"HDPE collar joint clamped and pressure tested cleanly.", feedback:"Water restored within 30 hours. Very responsive team."},
    {cid: 4, vid:4, did:3, haz:false, pri: 5, days: 0, aoid:104, status:"Resolved", sub_at:"2026-11-13 11:00:00", res_at:"2026-11-16 18:05:00", rating:4, desc:"Desilting and bleaching of community soak-pit drains required.", remarks:"All 6 soak pits desilted and chlorinated.", feedback:"Clean surroundings now, appreciate the follow-up."},
    {cid: 5, vid:5, did:1, haz:true, pri:10, days: 0, aoid:101, status:"Resolved", sub_at:"2026-11-12 18:10:00", res_at:"2026-11-14 13:20:00", rating:5, desc:"Leaning LT electricity pole over livestock shed after windstorm.", remarks:"Pole straightened with concrete collar and guy wire anchored.", feedback:"Saved our cattle shed before nightfall, thank you."},
    {cid: 8, vid:2, did:1, haz:false, pri: 5, days: 0, aoid:101, status:"Resolved", sub_at:"2026-11-16 10:00:00", res_at:"2026-11-19 15:45:00", rating:3, desc:"Frequent fuse blowouts along dairy cooperative feeder line.", remarks:"Upgraded HRC fuse rating and tightened loose jumper clamps.", feedback:"Issue solved, though response took three days."},
    {cid: 9, vid:3, did:4, haz:false, pri: 5, days: 0, aoid:105, status:"Resolved", sub_at:"2026-11-14 12:40:00", res_at:"2026-11-18 17:10:00", rating:5, desc:"Ration card e-KYC family member linkage stuck for 12 households.", remarks:"District Supply portal sync completed for all 12 families.", feedback:"Everyone received November quota smoothly."},
    {cid:10, vid:1, did:4, haz:false, pri: 5, days: 0, aoid:105, status:"Resolved", sub_at:"2026-11-17 10:15:00", res_at:"2026-11-21 16:00:00", rating:0, desc:"PM-KISAN Aadhaar land record seeding camp requested for smallholders.", remarks:"Special Gram Sabha verification camp held; 34 farmers updated.", feedback:""},
    {cid: 1, vid:5, did:4, haz:false, pri: 5, days: 0, aoid:105, status:"Resolved", sub_at:"2026-11-18 14:50:00", res_at:"2026-11-22 15:25:00", rating:0, desc:"MNREGA job-card renewal batch pending for Ward 2 agricultural workers.", remarks:"19 renewed job cards issued and verified at Panchayat Kendra.", feedback:""},
    {cid:16, vid:1, did:4, haz:false, pri: 5, days: 3, aoid:111, status:"In Progress", sub_at:"2026-11-25 10:15:00", res_at:"", rating:0, desc:"Maternity benefit disbursement delayed for 9 registered mothers in Rampur.", remarks:"PFMS bank account validation cleared for 7 beneficiaries.", feedback:""},
    {cid:17, vid:2, did:2, haz:false, pri: 5, days: 2, aoid:113, status:"Pending", sub_at:"2026-11-26 09:05:00", res_at:"", rating:0, desc:"Broken speed-breaker slabs near Sitapur High School entrance.", remarks:"Bitumen patch estimate prepared by junior engineer.", feedback:""},
    {cid:18, vid:3, did:0, haz:true, pri:10, days: 2, aoid:112, status:"In Progress", sub_at:"2026-11-24 13:20:00", res_at:"", rating:0, desc:"Main chlorinator dosing pump failed at Gopalpur overhead reservoir.", remarks:"Emergency manual dosing running; standby pump dispatched.", feedback:""},
    {cid:19, vid:3, did:4, haz:false, pri:10, days: 8, aoid:116, status:"Escalated", sub_at:"2026-11-20 11:45:00", res_at:"", rating:0, desc:"Crop insurance hailstorm loss survey pending for 18 marginal farmers.", remarks:"Revenue-agriculture joint verification team mobilized.", feedback:""},
    {cid:20, vid:4, did:3, haz:true, pri:10, days: 7, aoid:110, status:"Escalated", sub_at:"2026-11-21 14:10:00", res_at:"", rating:0, desc:"Dead livestock carcass disposal pit flooded near Krishnapur eastern bund.", remarks:"Sanitation team with lime & earthmover deployed urgently.", feedback:""},
    {cid:21, vid:5, did:1, haz:true, pri:10, days: 1, aoid:109, status:"Pending", sub_at:"2026-11-27 16:05:00", res_at:"", rating:0, desc:"Snapped service drop cable sparking above Balipur ration shop roof.", remarks:"Lineman alerted for morning shutoff and cable replacement.", feedback:""},
    {cid: 8, vid:1, did:0, haz:false, pri: 5, days: 0, aoid:102, status:"Resolved", sub_at:"2026-11-01 08:00:00", res_at:"2026-11-03 11:00:00", rating:5, desc:"Check-dam sluice shutter jammed near irrigation tank.", remarks:"Gate lubricated and rubber gasket seated.", feedback:"Water flow stabilized immediately."},
    {cid:11, vid:2, did:1, haz:true, pri:10, days: 0, aoid:109, status:"Resolved", sub_at:"2026-11-02 09:07:00", res_at:"2026-11-05 12:11:00", rating:4, desc:"Damaged capacitor bank at rural 11kV substation bay.", remarks:"Capacitor bank unit swapped; power factor restored.", feedback:"Voltage improved significantly after repair."},
    {cid:14, vid:3, did:2, haz:false, pri: 5, days: 0, aoid:117, status:"Resolved", sub_at:"2026-11-03 10:14:00", res_at:"2026-11-07 13:22:00", rating:5, desc:"Waterlogged bus-stop layby causing passenger slip hazard.", remarks:"Stone aggregate compacted and side trench cleared.", feedback:"Clean dry platform now, thank you."},
    {cid:17, vid:4, did:3, haz:false, pri: 5, days: 0, aoid:120, status:"Resolved", sub_at:"2026-11-04 11:21:00", res_at:"2026-11-06 14:33:00", rating:4, desc:"Blocked culvert grating collecting plastic debris near school.", remarks:"Grating cleared and wire-mesh trap fitted.", feedback:"No stagnation during last rain."},
    {cid:20, vid:5, did:4, haz:false, pri: 5, days: 0, aoid:125, status:"Resolved", sub_at:"2026-11-05 12:28:00", res_at:"2026-11-08 15:44:00", rating:5, desc:"Widow pension bank IFSC migration pending post bank merger.", remarks:"Bulk IFSC code update pushed cleanly.", feedback:"Pension credited for this month."},
    {cid:23, vid:1, did:0, haz:false, pri: 5, days: 0, aoid:106, status:"Resolved", sub_at:"2026-11-06 13:35:00", res_at:"2026-11-10 16:55:00", rating:4, desc:"Handpump platform apron cracked letting dirty runoff seep in.", remarks:"Concrete apron rebuilt with soak-pit channel.", feedback:"Platform is clean and hygienic now."},
    {cid:26, vid:2, did:1, haz:false, pri: 5, days: 0, aoid:114, status:"Resolved", sub_at:"2026-11-07 14:42:00", res_at:"2026-11-09 17:06:00", rating:5, desc:"Loose neutral conductor causing flickering in Harijan Basti.", remarks:"Neutral lug crimped and load rebalanced.", feedback:"Bulbs and fans running steadily."},
    {cid: 2, vid:3, did:2, haz:true, pri:10, days: 0, aoid:122, status:"Resolved", sub_at:"2026-11-08 15:49:00", res_at:"2026-11-11 11:17:00", rating:5, desc:"Overgrown thorny scrub narrowing blind turn toward canal road.", remarks:"Roadside jungle clearance completed for 600m.", feedback:"Clear visibility for morning school vans."},
    {cid:32, vid:4, did:3, haz:false, pri: 5, days: 0, aoid:104, status:"Resolved", sub_at:"2026-11-09 16:56:00", res_at:"2026-11-13 12:28:00", rating:4, desc:"Mosquito fogging overdue around low-lying paddy fringes.", remarks:"Thermal fogging & larvicide spray conducted twice.", feedback:"Much better at dusk now."},
    {cid:35, vid:5, did:4, haz:false, pri: 5, days: 0, aoid:125, status:"Resolved", sub_at:"2026-11-10 08:03:00", res_at:"2026-11-12 13:39:00", rating:5, desc:"PMAY-G second installment geo-tag photo verification stuck.", remarks:"AwaasSoft inspection uploaded on site.", feedback:"Installment approved within 48 hours."},
    {cid:11, vid:1, did:0, haz:false, pri: 5, days: 0, aoid:112, status:"Resolved", sub_at:"2026-11-11 09:10:00", res_at:"2026-11-14 14:50:00", rating:4, desc:"Standpost brass tap stolen leaving community point running continuously.", remarks:"Heavy-duty pushcock tap installed and locked.", feedback:"Stops water wastage cleanly."},
    {cid:41, vid:2, did:1, haz:false, pri: 5, days: 0, aoid:119, status:"Resolved", sub_at:"2026-11-12 10:17:00", res_at:"2026-11-16 15:01:00", rating:5, desc:"High-mast solar tower battery controller fault at bazaar chowk.", remarks:"MPPT controller replaced under warranty.", feedback:"Chowk brightly lit all night."},
    {cid:44, vid:3, did:2, haz:false, pri: 5, days: 0, aoid:103, status:"Resolved", sub_at:"2026-11-13 11:24:00", res_at:"2026-11-15 16:12:00", rating:4, desc:"Missing kilometer milestones and curve warning boards on link road.", remarks:"Reflective signage and painted stones installed.", feedback:"Much safer for night riders."},
    {cid: 1, vid:4, did:3, haz:true, pri:10, days: 0, aoid:110, status:"Resolved", sub_at:"2026-11-14 12:31:00", res_at:"2026-11-17 17:23:00", rating:3, desc:"Community toilet overhead tank float valve broken.", remarks:"PVC ballcock replaced and plumbing checked.", feedback:"Works fine now, took a few reminders."},
    {cid: 4, vid:5, did:4, haz:false, pri: 5, days: 0, aoid:125, status:"Resolved", sub_at:"2026-11-15 13:38:00", res_at:"2026-11-19 11:34:00", rating:5, desc:"PM-SYM labour e-Shram card printouts pending at Kendra.", remarks:"Kendra batch printed and distributed 26 cards.", feedback:"Helpful staff and zero hassle."},
    {cid: 7, vid:1, did:0, haz:false, pri: 5, days: 0, aoid:118, status:"Resolved", sub_at:"2026-11-01 14:45:00", res_at:"2026-11-03 12:45:00", rating:5, desc:"Fluoride filtration unit media backwash overdue at school plant.", remarks:"Activated alumina media regenerated and tested.", feedback:"Water tastes clean again."},
    {cid:10, vid:2, did:1, haz:false, pri: 5, days: 0, aoid:101, status:"Resolved", sub_at:"2026-11-02 15:52:00", res_at:"2026-11-05 13:56:00", rating:4, desc:"Bird-fault tripping on Rampur-Sitapur 11kV spur feeder.", remarks:"Insulator hoods installed along 14 span poles.", feedback:"No trippings in five days."},
    {cid:13, vid:3, did:2, haz:false, pri: 5, days: 0, aoid:113, status:"Resolved", sub_at:"2026-11-03 16:59:00", res_at:"2026-11-07 14:07:00", rating:5, desc:"Wooden footbridge planks rotted over seasonal nallah.", remarks:"Replaced with bolted precast concrete slabs.", feedback:"Very sturdy work by road team."},
    {cid:16, vid:4, did:3, haz:false, pri: 5, days: 0, aoid:115, status:"Resolved", sub_at:"2026-11-04 08:06:00", res_at:"2026-11-06 15:18:00", rating:4, desc:"Compost pit shed tin roof blown off in squall.", remarks:"Corrugated sheets re-bolted with J-hooks.", feedback:"Protected before rains started."},
    {cid:19, vid:5, did:4, haz:true, pri:10, days: 0, aoid:125, status:"Resolved", sub_at:"2026-11-05 09:13:00", res_at:"2026-11-08 16:29:00", rating:5, desc:"Student pre-matric scholarship Aadhaar seeding correction needed.", remarks:"Verified 17 student bank mappings with school.", feedback:"Payments cleared cleanly."},
    {cid:22, vid:1, did:0, haz:false, pri: 5, days: 0, aoid:102, status:"Resolved", sub_at:"2026-11-06 10:20:00", res_at:"2026-11-10 17:40:00", rating:4, desc:"Public drinking trough tap leaking beside cattle fair ground.", remarks:"Installed heavy brass bibcock with masonry collar.", feedback:"Dry ground now, clean water for cattle."},
    {cid:25, vid:2, did:1, haz:false, pri: 5, days: 0, aoid:109, status:"Resolved", sub_at:"2026-11-07 11:27:00", res_at:"2026-11-09 11:51:00", rating:5, desc:"Damaged meter terminal box after surge at Panchayat well.", remarks:"Weatherproof polycarbonate box & MCB fitted.", feedback:"Pump running safely again."},
    {cid:28, vid:3, did:2, haz:false, pri: 5, days: 0, aoid:117, status:"Resolved", sub_at:"2026-11-08 12:34:00", res_at:"2026-11-11 12:02:00", rating:5, desc:"Collapsed retaining brick wall along steep pond embankment.", remarks:"Constructed 18m stepped stone retaining wall.", feedback:"Pathway feels completely secure now."},
    {cid:31, vid:4, did:3, haz:false, pri: 5, days: 0, aoid:120, status:"Resolved", sub_at:"2026-11-09 13:41:00", res_at:"2026-11-13 13:13:00", rating:4, desc:"Public handwashing unit drainpipe clogged at Anganwadi.", remarks:"Replaced 40mm trap pipe and cleared gully.", feedback:"Children can wash hands easily."},
    {cid:34, vid:5, did:4, haz:false, pri: 5, days: 0, aoid:125, status:"Resolved", sub_at:"2026-11-10 14:48:00", res_at:"2026-11-12 14:24:00", rating:5, desc:"KCC crop loan renewal no-dues certificate camp requested.", remarks:"Joint revenue-bank counter cleared 22 files.", feedback:"Saved multiple trips to block town."},
    {cid:37, vid:1, did:0, haz:true, pri:10, days: 0, aoid:106, status:"Resolved", sub_at:"2026-11-11 15:55:00", res_at:"2026-11-14 15:35:00", rating:4, desc:"Turbid borewell supply after submersible motor vibration.", remarks:"Pulled riser pipe, replaced worn brass bush.", feedback:"Clear water pumped cleanly."},
    {cid:40, vid:2, did:1, haz:false, pri: 5, days: 0, aoid:114, status:"Resolved", sub_at:"2026-11-12 16:02:00", res_at:"2026-11-16 16:46:00", rating:5, desc:"Uninsulated jumper sparking near threshing yard.", remarks:"Replaced with shrouded ABC connector clamp.", feedback:"Prevented fire risk during harvest."},
    {cid: 2, vid:3, did:2, haz:false, pri: 5, days: 0, aoid:122, status:"Resolved", sub_at:"2026-11-13 08:09:00", res_at:"2026-11-15 17:57:00", rating:0, desc:"Loose cobbles on inner lane outside cooperative bank.", remarks:"Re-laid interlocking pavers over compacted sand.", feedback:""},
    {cid:46, vid:4, did:3, haz:false, pri: 5, days: 0, aoid:104, status:"Resolved", sub_at:"2026-11-14 09:16:00", res_at:"2026-11-17 11:08:00", rating:4, desc:"Sanitation tricycle tyres punctured blocking ward waste pickup.", remarks:"Solid puncture-proof tyres fitted across 4 carts.", feedback:"Daily door-to-door pickup resumed."},
    {cid: 6, vid:5, did:4, haz:false, pri: 5, days: 0, aoid:125, status:"Resolved", sub_at:"2026-11-15 10:23:00", res_at:"2026-11-19 12:19:00", rating:0, desc:"Ujjwala LPG subsidy bank linkage verification batch.", remarks:"Completed NPCI mapper check for 15 families.", feedback:""},
    {cid:22, vid:1, did:1, haz:true,  pri:10, days: 8, aoid:101, status:"Escalated", sub_at:"2026-11-20 08:45:00", res_at:"", rating:0, desc:"Fallen 11kV conductor also blocking school bus lane in Rampur East.", remarks:"Sent to divisional lineman team for pole isolation.", feedback:""},
    {cid:23, vid:1, did:1, haz:false, pri:10, days: 7, aoid:101, status:"Escalated", sub_at:"2026-11-21 09:10:00", res_at:"", rating:0, desc:"40 Ward 1 homes without power from the same snapped high-tension wire.", remarks:"Sent to divisional lineman team for pole isolation.", feedback:""},
    {cid:24, vid:2, did:0, haz:false, pri: 5, days: 5, aoid:102, status:"Pending", sub_at:"2026-11-21 11:00:00", res_at:"", rating:0, desc:"Ward 3 families walking 1.5km for drinking water while handpump sits broken.", remarks:"Spare cylinder indented from block store.", feedback:""},
    {cid:25, vid:2, did:0, haz:false, pri: 5, days: 4, aoid:102, status:"Pending", sub_at:"2026-11-22 10:15:00", res_at:"", rating:0, desc:"Primary school kitchen also lacks drinking water from broken Ward 3 pump.", remarks:"Spare cylinder indented from block store.", feedback:""},
    {cid:26, vid:3, did:2, haz:false, pri:10, days: 1, aoid:103, status:"In Progress", sub_at:"2026-11-25 14:20:00", res_at:"", rating:0, desc:"Ambulance vans and two-wheelers stuck in flooded trench near PHC gate.", remarks:"Road crew dispatched with bitumen mix. ETA 2 days.", feedback:""},
    {cid:30, vid:2, did:2, haz:false, pri: 5, days: 0, aoid:103, status:"Resolved", sub_at:"2026-11-14 11:05:00", res_at:"2026-11-17 16:40:00", rating:4, desc:"School auto-rickshaws also getting stuck in potholes along Panchayat Bhavan approach lane.", remarks:"200m gravel compaction and roller levelling completed.", feedback:"Approach lane leveled well, school autos run smoothly now."}
  ];

  const grievances = [];
  let seedOffId = 501;
  seeds.forEach((s, i) => {
    const ctid = 1001 + i;
    let otid = 0;
    if (s.status !== 'Resolved') {
      const existing = grievances.find(x => x.village_id === s.vid && x.dept_id === s.did && x.status !== 'Resolved');
      if (existing) otid = existing.official_ticket_id;
    } else if (s.res_at) {
      const existingRes = grievances.find(x => x.village_id === s.vid && x.dept_id === s.did && x.status === 'Resolved' && x.resolved_at === s.res_at);
      if (existingRes) otid = existingRes.official_ticket_id;
    }
    if (!otid) otid = seedOffId++;
    const sev   = (s.haz || s.status === 'Escalated') ? 100 : (s.pri >= 10 ? 75 : 50);
    const pop   = s.haz ? 950 : (s.pri >= 10 ? 350 : 150);
    const rec   = s.haz ? 2 : 1;
    const score = computePriorityScore(sev, pop, rec, s.days);
    const isHaz = isHazardPriority(score);
    grievances.push({
      ticket_id:          ctid,
      citizen_ticket_id:  ctid,
      official_ticket_id: otid,
      citizen_id:         s.cid,
      village_id:         s.vid,
      dept_id:            s.did,
      is_hazard:          isHaz,
      severity:           sev,
      affected_population: pop,
      recurrence_count:   rec,
      description:        s.desc,
      status:             s.status,
      priority:           score,
      days_pending:       s.days,
      assigned_official_id: s.aoid,
      remarks:            s.remarks,
      submitted_at:       s.sub_at || ts,
      resolved_at:        s.res_at,
      rating:             s.rating,
      feedback:           s.feedback
    });
  });

  [...new Set(grievances.filter(g => g.status !== 'Resolved').map(g => g.official_ticket_id))].forEach(otid => {
    recomputeOfficialCasePriority(grievances, otid);
  });

  const history = [
    {ticket_id:1066, action:"Resolved", actor:"System", timestamp:"2026-11-17 16:40:00"},
    {ticket_id:1065, action:"In Progress", actor:"System", timestamp:"2026-11-25 14:20:00"},
    {ticket_id:1064, action:"Pending", actor:"System", timestamp:"2026-11-22 10:15:00"},
    {ticket_id:1063, action:"Pending", actor:"System", timestamp:"2026-11-21 11:00:00"},
    {ticket_id:1062, action:"Escalated", actor:"System", timestamp:"2026-11-21 09:10:00"},
    {ticket_id:1061, action:"Escalated", actor:"System", timestamp:"2026-11-20 08:45:00"},
    {ticket_id:1030, action:"Submitted Emergency Hazard", actor:"Nirmala Devi", timestamp:"2026-11-27 16:05:00"},
    {ticket_id:1016, action:"Submitted", actor:"Vikram Singh", timestamp:"2026-11-27 11:18:09"},
    {ticket_id:1007, action:"Submitted Emergency Hazard", actor:"Arjun Yadav", timestamp:"2026-11-27 09:40:22"},
    {ticket_id:1012, action:"In Progress", actor:"Suresh Verma", timestamp:"2026-11-26 16:20:00"},
    {ticket_id:1004, action:"Submitted", actor:"Priya Sharma", timestamp:"2026-11-26 14:05:18"},
    {ticket_id:1012, action:"Submitted Emergency Hazard", actor:"Mahesh Prasad", timestamp:"2026-11-26 11:05:44"},
    {ticket_id:1029, action:"Auto-Escalated (Day Threshold)", actor:"System", timestamp:"2026-11-26 09:15:00"},
    {ticket_id:1028, action:"Auto-Escalated (Day Threshold)", actor:"System", timestamp:"2026-11-26 09:15:00"},
    {ticket_id:1014, action:"Auto-Escalated (Day Threshold)", actor:"System", timestamp:"2026-11-26 09:15:00"},
    {ticket_id:1011, action:"Auto-Escalated (Day Threshold)", actor:"System", timestamp:"2026-11-26 09:15:00"},
    {ticket_id:1008, action:"Escalated by Official", actor:"Rajan Tiwari", timestamp:"2026-11-26 09:15:00"},
    {ticket_id:1001, action:"Auto-Escalated (Day Threshold)", actor:"System", timestamp:"2026-11-26 09:15:00"},
    {ticket_id:1026, action:"Submitted", actor:"Meera Rathore", timestamp:"2026-11-26 09:05:00"},
    {ticket_id:1015, action:"Submitted", actor:"Sarita Patel", timestamp:"2026-11-25 16:30:52"},
    {ticket_id:1025, action:"In Progress", actor:"Rameshwar Gupta", timestamp:"2026-11-25 16:20:00"},
    {ticket_id:1015, action:"In Progress", actor:"Vinod Yadav", timestamp:"2026-11-25 16:20:00"},
    {ticket_id:1009, action:"In Progress", actor:"Meena Kulkarni", timestamp:"2026-11-25 16:20:00"},
    {ticket_id:1009, action:"Submitted Emergency Hazard", actor:"Kamla Verma", timestamp:"2026-11-25 12:15:30"},
    {ticket_id:1025, action:"Submitted", actor:"Santosh Tiwari", timestamp:"2026-11-25 10:15:00"},
    {ticket_id:1027, action:"In Progress", actor:"Neha Chaudhary", timestamp:"2026-11-24 16:20:00"},
    {ticket_id:1003, action:"In Progress", actor:"Rajan Tiwari", timestamp:"2026-11-24 16:20:00"},
    {ticket_id:1027, action:"Submitted Emergency Hazard", actor:"Kailash Maurya", timestamp:"2026-11-24 13:20:00"},
    {ticket_id:1003, action:"Submitted Emergency Hazard", actor:"Mohan Singh", timestamp:"2026-11-24 11:20:45"},
    {ticket_id:1013, action:"Submitted", actor:"Rekha Dubey", timestamp:"2026-11-24 08:25:19"},
    {ticket_id:1005, action:"Submitted", actor:"Lakshmi Bai", timestamp:"2026-11-23 08:50:10"},
    {ticket_id:1010, action:"In Progress", actor:"Suresh Verma", timestamp:"2026-11-22 16:20:00"},
    {ticket_id:1010, action:"Submitted", actor:"Harish Chandra", timestamp:"2026-11-22 15:40:00"},
    {ticket_id:1024, action:"Resolved", actor:"Vinod Yadav", timestamp:"2026-11-22 15:25:00"},
    {ticket_id:1023, action:"Resolved", actor:"Vinod Yadav", timestamp:"2026-11-21 16:00:00"},
    {ticket_id:1029, action:"Submitted Emergency Hazard", actor:"Raghavendra Pal", timestamp:"2026-11-21 14:10:00"},
    {ticket_id:1011, action:"Submitted", actor:"Geeta Kumari", timestamp:"2026-11-21 10:12:05"},
    {ticket_id:1006, action:"Feedback Submitted", actor:"Ramesh Kumar", timestamp:"2026-11-20 19:30:00"},
    {ticket_id:1006, action:"Resolved", actor:"Suresh Verma", timestamp:"2026-11-20 17:15:12"},
    {ticket_id:1028, action:"Submitted", actor:"Savita Nishad", timestamp:"2026-11-20 11:45:00"},
    {ticket_id:1002, action:"Submitted", actor:"Sunita Devi", timestamp:"2026-11-20 10:30:00"},
    {ticket_id:1045, action:"Feedback Submitted", actor:"Priya Sharma", timestamp:"2026-11-19 19:30:00"},
    {ticket_id:1021, action:"Feedback Submitted", actor:"Kamla Verma", timestamp:"2026-11-19 19:30:00"},
    {ticket_id:1021, action:"Resolved", actor:"Suresh Verma", timestamp:"2026-11-19 15:45:00"},
    {ticket_id:1014, action:"Submitted", actor:"Dinesh Chauhan", timestamp:"2026-11-19 13:50:11"},
    {ticket_id:1060, action:"Resolved", actor:"Bharti Menon", timestamp:"2026-11-19 12:19:00"},
    {ticket_id:1045, action:"Resolved", actor:"Bharti Menon", timestamp:"2026-11-19 11:34:00"},
    {ticket_id:1001, action:"Submitted Emergency Hazard", actor:"Ramesh Kumar", timestamp:"2026-11-19 09:15:12"},
    {ticket_id:1022, action:"Feedback Submitted", actor:"Harish Chandra", timestamp:"2026-11-18 19:30:00"},
    {ticket_id:1022, action:"Resolved", actor:"Vinod Yadav", timestamp:"2026-11-18 17:10:00"},
    {ticket_id:1006, action:"Submitted", actor:"Ramesh Kumar", timestamp:"2026-11-18 16:10:00"},
    {ticket_id:1024, action:"Submitted", actor:"Ramesh Kumar", timestamp:"2026-11-18 14:50:00"},
    {ticket_id:1008, action:"Submitted Emergency Hazard", actor:"Vikram Singh", timestamp:"2026-11-18 07:45:00"},
    {ticket_id:1059, action:"Feedback Submitted", actor:"Malti Sen", timestamp:"2026-11-17 19:30:00"},
    {ticket_id:1044, action:"Feedback Submitted", actor:"Ramesh Kumar", timestamp:"2026-11-17 19:30:00"},
    {ticket_id:1017, action:"Feedback Submitted", actor:"Sunita Devi", timestamp:"2026-11-17 19:30:00"},
    {ticket_id:1044, action:"Resolved", actor:"Vandana Joshi", timestamp:"2026-11-17 17:23:00"},
    {ticket_id:1017, action:"Resolved", actor:"Rajan Tiwari", timestamp:"2026-11-17 16:40:00"},
    {ticket_id:1059, action:"Resolved", actor:"Meena Kulkarni", timestamp:"2026-11-17 11:08:00"},
    {ticket_id:1023, action:"Submitted", actor:"Geeta Kumari", timestamp:"2026-11-17 10:15:00"},
    {ticket_id:1057, action:"Feedback Submitted", actor:"Kavita Solanki", timestamp:"2026-11-16 19:30:00"},
    {ticket_id:1042, action:"Feedback Submitted", actor:"Gopal Ji Tiwari", timestamp:"2026-11-16 19:30:00"},
    {ticket_id:1019, action:"Feedback Submitted", actor:"Priya Sharma", timestamp:"2026-11-16 19:30:00"},
    {ticket_id:1018, action:"Feedback Submitted", actor:"Mohan Singh", timestamp:"2026-11-16 19:30:00"},
    {ticket_id:1019, action:"Resolved", actor:"Meena Kulkarni", timestamp:"2026-11-16 18:05:00"},
    {ticket_id:1057, action:"Resolved", actor:"Seema Bhargava", timestamp:"2026-11-16 16:46:00"},
    {ticket_id:1042, action:"Resolved", actor:"Pooja Rathore", timestamp:"2026-11-16 15:01:00"},
    {ticket_id:1018, action:"Resolved", actor:"Anita Pandey", timestamp:"2026-11-16 14:15:00"},
    {ticket_id:1021, action:"Submitted", actor:"Kamla Verma", timestamp:"2026-11-16 10:00:00"},
    {ticket_id:1043, action:"Feedback Submitted", actor:"Pushpa Tomar", timestamp:"2026-11-15 19:30:00"},
    {ticket_id:1058, action:"Resolved", actor:"Tarun Bhasin", timestamp:"2026-11-15 17:57:00"},
    {ticket_id:1043, action:"Resolved", actor:"Rajan Tiwari", timestamp:"2026-11-15 16:12:00"},
    {ticket_id:1045, action:"Submitted", actor:"Priya Sharma", timestamp:"2026-11-15 13:38:00"},
    {ticket_id:1060, action:"Submitted", actor:"Vikram Singh", timestamp:"2026-11-15 10:23:00"},
    {ticket_id:1018, action:"Submitted Emergency Hazard", actor:"Mohan Singh", timestamp:"2026-11-15 07:30:00"},
    {ticket_id:1056, action:"Feedback Submitted", actor:"Munna Lal", timestamp:"2026-11-14 19:30:00"},
    {ticket_id:1041, action:"Feedback Submitted", actor:"Mahesh Prasad", timestamp:"2026-11-14 19:30:00"},
    {ticket_id:1020, action:"Feedback Submitted", actor:"Lakshmi Bai", timestamp:"2026-11-14 19:30:00"},
    {ticket_id:1056, action:"Resolved", actor:"Deepak Patel", timestamp:"2026-11-14 15:35:00"},
    {ticket_id:1041, action:"Resolved", actor:"Neha Chaudhary", timestamp:"2026-11-14 14:50:00"},
    {ticket_id:1020, action:"Resolved", actor:"Suresh Verma", timestamp:"2026-11-14 13:20:00"},
    {ticket_id:1022, action:"Submitted", actor:"Harish Chandra", timestamp:"2026-11-14 12:40:00"},
    {ticket_id:1044, action:"Submitted Emergency Hazard", actor:"Ramesh Kumar", timestamp:"2026-11-14 12:31:00"},
    {ticket_id:1017, action:"Submitted", actor:"Sunita Devi", timestamp:"2026-11-14 09:20:00"},
    {ticket_id:1059, action:"Submitted", actor:"Malti Sen", timestamp:"2026-11-14 09:16:00"},
    {ticket_id:1054, action:"Feedback Submitted", actor:"Narendra Kushwaha", timestamp:"2026-11-13 19:30:00"},
    {ticket_id:1039, action:"Feedback Submitted", actor:"Shashi Kala", timestamp:"2026-11-13 19:30:00"},
    {ticket_id:1054, action:"Resolved", actor:"Nitin Chaturvedi", timestamp:"2026-11-13 13:13:00"},
    {ticket_id:1039, action:"Resolved", actor:"Meena Kulkarni", timestamp:"2026-11-13 12:28:00"},
    {ticket_id:1043, action:"Submitted", actor:"Pushpa Tomar", timestamp:"2026-11-13 11:24:00"},
    {ticket_id:1019, action:"Submitted", actor:"Priya Sharma", timestamp:"2026-11-13 11:00:00"},
    {ticket_id:1058, action:"Submitted", actor:"Sunita Devi", timestamp:"2026-11-13 08:09:00"},
    {ticket_id:1055, action:"Feedback Submitted", actor:"Phoolwati Devi", timestamp:"2026-11-12 19:30:00"},
    {ticket_id:1040, action:"Feedback Submitted", actor:"Devendra Rajput", timestamp:"2026-11-12 19:30:00"},
    {ticket_id:1020, action:"Submitted Emergency Hazard", actor:"Lakshmi Bai", timestamp:"2026-11-12 18:10:00"},
    {ticket_id:1057, action:"Submitted", actor:"Kavita Solanki", timestamp:"2026-11-12 16:02:00"},
    {ticket_id:1055, action:"Resolved", actor:"Bharti Menon", timestamp:"2026-11-12 14:24:00"},
    {ticket_id:1040, action:"Resolved", actor:"Bharti Menon", timestamp:"2026-11-12 13:39:00"},
    {ticket_id:1042, action:"Submitted", actor:"Gopal Ji Tiwari", timestamp:"2026-11-12 10:17:00"},
    {ticket_id:1053, action:"Feedback Submitted", actor:"Brijesh Lodhi", timestamp:"2026-11-11 19:30:00"},
    {ticket_id:1038, action:"Feedback Submitted", actor:"Sunita Devi", timestamp:"2026-11-11 19:30:00"},
    {ticket_id:1056, action:"Submitted Emergency Hazard", actor:"Munna Lal", timestamp:"2026-11-11 15:55:00"},
    {ticket_id:1053, action:"Resolved", actor:"Harinder Gill", timestamp:"2026-11-11 12:02:00"},
    {ticket_id:1038, action:"Resolved", actor:"Tarun Bhasin", timestamp:"2026-11-11 11:17:00"},
    {ticket_id:1041, action:"Submitted", actor:"Mahesh Prasad", timestamp:"2026-11-11 09:10:00"},
    {ticket_id:1051, action:"Feedback Submitted", actor:"Prakash Vishwakarma", timestamp:"2026-11-10 19:30:00"},
    {ticket_id:1036, action:"Feedback Submitted", actor:"Anita Rawat", timestamp:"2026-11-10 19:30:00"},
    {ticket_id:1051, action:"Resolved", actor:"Anita Pandey", timestamp:"2026-11-10 17:40:00"},
    {ticket_id:1036, action:"Resolved", actor:"Deepak Patel", timestamp:"2026-11-10 16:55:00"},
    {ticket_id:1055, action:"Submitted", actor:"Phoolwati Devi", timestamp:"2026-11-10 14:48:00"},
    {ticket_id:1040, action:"Submitted", actor:"Devendra Rajput", timestamp:"2026-11-10 08:03:00"},
    {ticket_id:1052, action:"Feedback Submitted", actor:"Babita Gautam", timestamp:"2026-11-09 19:30:00"},
    {ticket_id:1037, action:"Feedback Submitted", actor:"Shyam Sunder", timestamp:"2026-11-09 19:30:00"},
    {ticket_id:1037, action:"Resolved", actor:"Seema Bhargava", timestamp:"2026-11-09 17:06:00"},
    {ticket_id:1039, action:"Submitted", actor:"Shashi Kala", timestamp:"2026-11-09 16:56:00"},
    {ticket_id:1054, action:"Submitted", actor:"Narendra Kushwaha", timestamp:"2026-11-09 13:41:00"},
    {ticket_id:1052, action:"Resolved", actor:"Alok Tripathi", timestamp:"2026-11-09 11:51:00"},
    {ticket_id:1050, action:"Feedback Submitted", actor:"Savita Nishad", timestamp:"2026-11-08 19:30:00"},
    {ticket_id:1035, action:"Feedback Submitted", actor:"Raghavendra Pal", timestamp:"2026-11-08 19:30:00"},
    {ticket_id:1050, action:"Resolved", actor:"Bharti Menon", timestamp:"2026-11-08 16:29:00"},
    {ticket_id:1038, action:"Submitted Emergency Hazard", actor:"Sunita Devi", timestamp:"2026-11-08 15:49:00"},
    {ticket_id:1035, action:"Resolved", actor:"Bharti Menon", timestamp:"2026-11-08 15:44:00"},
    {ticket_id:1053, action:"Submitted", actor:"Brijesh Lodhi", timestamp:"2026-11-08 12:34:00"},
    {ticket_id:1048, action:"Feedback Submitted", actor:"Dinesh Chauhan", timestamp:"2026-11-07 19:30:00"},
    {ticket_id:1033, action:"Feedback Submitted", actor:"Sarita Patel", timestamp:"2026-11-07 19:30:00"},
    {ticket_id:1037, action:"Submitted", actor:"Shyam Sunder", timestamp:"2026-11-07 14:42:00"}
  ];

  return { citizens, officials, grievances, history };
}

const BASELINE_DB_VERSION = 'v8_hazard75_sla3_66g';

function seedInitialData() {
  const base = buildBaselineDataset();
  saveCitizens(base.citizens);
  saveOfficials(base.officials);
  saveGrievances(base.grievances);
  saveHistory(base.history);
  nextTicketId       = 1067;
  nextOfficialCaseId = 561;
  nextCitizenId      = 51;
  nextOfficialId     = 126;
  persistIds();
  LS.set('gms_db_version', BASELINE_DB_VERSION);
}

function integrateBaselineDataset() {
  if (LS.get('gms_db_version', '') === BASELINE_DB_VERSION &&
      getGrievances().length > 0 && getCitizens().length > 0) {
    return;
  }
  const curC = getCitizens();
  const curO = getOfficials();
  const curG = getGrievances();
  const curH = getHistory();

  /* Untouched or legacy <=1065 baseline without custom submissions -> cleanly upgrade to 66 Dual-ID records */
  if (!curG.length || !curC.length ||
      (curC.length <= 50 && curO.length <= 25 && curG.every(g => g.ticket_id <= 1065))) {
    seedInitialData();
    return;
  }

  /* Custom user additions exist -> non-destructively merge missing baseline records */
  const base = buildBaselineDataset();
  const cById = new Map(curC.map(c => [c.id, c]));
  const cAadhaar = new Set(curC.map(c => c.aadhaar));
  base.citizens.forEach(c => {
    if (!cById.has(c.id) && !cAadhaar.has(c.aadhaar)) {
      cById.set(c.id, c);
      cAadhaar.add(c.aadhaar);
    }
  });
  const mergedC = [...cById.values()].sort((a, b) => a.id - b.id);

  const oById = new Map(curO.map(o => [o.id, o]));
  const oUser = new Set(curO.map(o => o.username));
  base.officials.forEach(o => {
    if (!oById.has(o.id) && !oUser.has(o.username)) {
      oById.set(o.id, o);
      oUser.add(o.username);
    }
  });
  const mergedO = [...oById.values()].sort((a, b) => a.id - b.id);

  const gById = new Map(curG.map(g => [g.ticket_id, g]));
  base.grievances.forEach(g => {
    if (!gById.has(g.ticket_id)) {
      gById.set(g.ticket_id, g);
    } else {
      const existing = gById.get(g.ticket_id);
      if (existing.status === g.status) {
        existing.days_pending = g.days_pending;
        existing.severity = g.severity;
        existing.affected_population = g.affected_population;
        existing.recurrence_count = g.recurrence_count;
        existing.priority = g.priority;
        existing.is_hazard = g.is_hazard;
      }
    }
  });
  const mergedG = [...gById.values()].sort((a, b) => a.ticket_id - b.ticket_id);
  let fallbackOff = 561;
  mergedG.forEach(g => {
    if (!g.citizen_ticket_id) g.citizen_ticket_id = g.ticket_id;
    if (!g.official_ticket_id) g.official_ticket_id = fallbackOff++;
    g.is_hazard = isHazardPriority(g.priority);
  });
  [...new Set(mergedG.filter(g => g.status !== 'Resolved').map(g => g.official_ticket_id))].forEach(otid => {
    recomputeOfficialCasePriority(mergedG, otid);
  });

  const hKeys = new Set(curH.map(h => `${h.ticket_id}|${h.action}|${h.timestamp}`));
  const mergedH = [...curH];
  base.history.forEach(h => {
    const k = `${h.ticket_id}|${h.action}|${h.timestamp}`;
    if (!hKeys.has(k)) { hKeys.add(k); mergedH.push(h); }
  });
  mergedH.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || '') || b.ticket_id - a.ticket_id);

  saveCitizens(mergedC);
  saveOfficials(mergedO);
  saveGrievances(mergedG);
  saveHistory(mergedH.slice(0, 200));

  const maxC = mergedC.reduce((m, x) => Math.max(m, x.id), 0);
  const maxO = mergedO.reduce((m, x) => Math.max(m, x.id), 100);
  const maxG = mergedG.reduce((m, x) => Math.max(m, x.ticket_id), 1000);
  const maxCase = mergedG.reduce((m, x) => Math.max(m, x.official_ticket_id || 500), 500);
  nextCitizenId      = Math.max(nextCitizenId,  maxC + 1, 51);
  nextOfficialId     = Math.max(nextOfficialId, maxO + 1, 126);
  nextTicketId       = Math.max(nextTicketId,   maxG + 1, 1067);
  nextOfficialCaseId = Math.max(nextOfficialCaseId, maxCase + 1, 561);
  persistIds();
  LS.set('gms_db_version', BASELINE_DB_VERSION);
}

/* Purge legacy V1 storage keys if present */
['gms_tickets', 'gms_stack', 'gms_next_id'].forEach(k => localStorage.removeItem(k));

/* Integrate full baseline database on first load or legacy cached storage */
integrateBaselineDataset();

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   UTILITY
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function nowTs() {
  return new Date().toISOString().replace('T',' ').slice(0,19);
}
function pushHistory(tid, action, actor) {
  const h = getHistory();
  h.unshift({ticket_id:tid, action, actor, timestamp:nowTs()});
  saveHistory(h.slice(0, 200));  /* cap at 200 entries */
}

/* Status badge HTML */
function statusBadge(s) {
  const map = {
    'Pending':     'badge-pending',
    'In Progress': 'badge-progress',
    'Escalated':   'badge-escalated',
    'Resolved':    'badge-resolved'
  };
  return `<span class="badge ${map[s]||'badge-pending'}">${s}</span>`;
}

/* Priority pill HTML (0-100% weighted score) */
function priPill(p) {
  const n = Math.max(0, Math.min(100, parseInt(p, 10) || 0));
  return `<span class="priority-pill ${n>=75?'p10':n>=50?'p7':'p5'}">${n}%</span>`;
}

function parseFlexTicketId(raw) {
  const s = String(raw == null ? '' : raw).trim().replace(/^#/, '').toUpperCase();
  const num = parseInt(s.replace(/^CT-?/, '').replace(/^OFF-?/, ''), 10);
  return Number.isNaN(num) ? 0 : num;
}

/* Stars HTML */
function starsHtml(r) {
  if (!r) return '<span style="color:var(--muted)">—</span>';
  return `<span class="stars">${'★'.repeat(r)}${'☆'.repeat(5-r)}</span>`;
}

/* Toast notification (smooth enter/exit with timer reset) */
let toastTimer = null;
function toast(msg, type='success') {
  const el = document.getElementById('toast');
  const cfg = {
    success: ['#ecfdf5','#14532d','#86efac'],
    error:   ['#fef2f2','#991b1b','#fca5a5'],
    warn:    ['#fffbeb','#92400e','#fcd34d'],
    info:    ['#eef6ef','#1b4332','#86efac']
  }[type] || ['#ecfdf5','#14532d','#86efac'];
  el.style.background = cfg[0];
  el.style.color      = cfg[1];
  el.style.border     = `1px solid ${cfg[2]}`;
  el.textContent      = msg;
  el.classList.add('toast-show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('toast-show'), 3200);
}

/* Populate <select> with villages */
function populateVillageSelect(id, skipZero=true) {
  const sel = document.getElementById(id);
  if (!sel) return;
  sel.innerHTML = '';
  VILLAGES.forEach((v, i) => {
    if (skipZero && i===0) return;
    sel.innerHTML += `<option value="${i}">${v}</option>`;
  });
}

/* Populate <select> with departments */
function populateDeptSelect(id, withAll=false) {
  const sel = document.getElementById(id);
  if (!sel) return;
  sel.innerHTML = '';
  if (withAll) sel.innerHTML = '<option value="-1">All Departments</option>';
  DEPARTMENTS.forEach((d, i) => {
    sel.innerHTML += `<option value="${i}">${d}</option>`;
  });
}

/* Alert HTML helpers */
const alertHtml = (msg, type='info') => `<div class="alert alert-${type}">${msg}</div>`;

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   TAB SWITCHING
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function switchTab(id) {
  document.querySelectorAll('.tab-btn').forEach(t => {
    t.classList.toggle('active', t.getAttribute('data-tab') === id);
  });
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  const targetPanel = document.getElementById('panel-' + id);
  if (targetPanel) targetPanel.classList.add('active');
  if (['overview', 'admin', 'official', 'citizen'].includes(id)) {
    syncStateFromFolder();
  }
  if (id==='overview') renderOverview();
  if (id==='admin' && currentAdmin) renderAdminDash();
  if (id==='official' && currentOfficial) renderOfficialDash();
  if (id==='citizen'  && currentCitizen)  renderMyGrievances();
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   SECTION 1 — OVERVIEW
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
let ledgerFilter = 'all';

function renderOverview() {
  const G = getGrievances();
  const C = getCitizens();

  /* KPIs */
  const total = G.length;
  const pend  = G.filter(g=>g.status==='Pending').length;
  const inp   = G.filter(g=>g.status==='In Progress').length;
  const esc   = G.filter(g=>g.status==='Escalated').length;
  const res   = G.filter(g=>g.status==='Resolved').length;

  document.getElementById('kpi-row').innerHTML = [
    kpi('Total Tickets',  total,     'blue'),
    kpi('Pending',        pend,      'yellow'),
    kpi('In Progress',    inp,       'purple'),
    kpi('Escalated 🚨',  esc,       'red'),
    kpi('Resolved ✅',   res,       'green'),
    kpi('Citizens',       C.length,  'blue')
  ].join('');

  /* Dept analytics (Array counters) */
  const dT=[0,0,0,0,0],dP=[0,0,0,0,0],dI=[0,0,0,0,0],
        dE=[0,0,0,0,0],dR=[0,0,0,0,0],dRat=[0,0,0,0,0],dRc=[0,0,0,0,0];
  const vT=Array(6).fill(0), vA=Array(6).fill(0);

  G.forEach(g => {
    const d=g.dept_id, v=g.village_id;
    dT[d]++; vT[v]++;
    if (g.status==='Pending')     { dP[d]++; vA[v]++; }
    else if (g.status==='In Progress') { dI[d]++; vA[v]++; }
    else if (g.status==='Escalated')   { dE[d]++; vA[v]++; }
    else if (g.status==='Resolved')    {
      dR[d]++;
      if (g.rating>0){ dRat[d]+=g.rating; dRc[d]++; }
    }
  });

  document.getElementById('dept-tbody').innerHTML =
    DEPARTMENTS.map((dep,i) => {
      const avg = dRc[i]>0 ? (dRat[i]/dRc[i]).toFixed(1)+'/5' : '—';
      return `<tr>
        <td><span class="dept-chip">${dep}</span></td>
        <td>${dT[i]}</td><td>${dP[i]}</td><td>${dI[i]}</td>
        <td>${dE[i]>0?`<span style="color:var(--red)">${dE[i]}</span>`:0}</td>
        <td>${dR[i]}</td><td>${avg}</td>
      </tr>`;
    }).join('');

  document.getElementById('village-tbody').innerHTML =
    VILLAGES.map((v,i) => `<tr>
      <td><span class="village-chip">${v}</span></td>
      <td>${vT[i]}</td>
      <td>${vA[i]>0?`<span style="color:var(--orange)">${vA[i]}</span>`:0}</td>
    </tr>`).join('');

  renderEscalatedTables(G);
}

function escSafeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderEscalatedTables(GOverride) {
  const G = GOverride || getGrievances();
  const C = getCitizens();
  const cMap = {};
  C.forEach(c => { cMap[c.id] = c.name; });

  const renderRows = (cases, opts) => {
    const colspan = opts.includeCitizen ? 13 : (opts.includeDept ? 12 : 11);
    if (!cases.length) {
      return `<tr><td colspan="${colspan}" style="color:var(--muted);text-align:center">No unresolved escalated grievances right now.</td></tr>`;
    }
    return cases.map(c => {
      const ctList = c.linked_ticket_ids.map(id => `CT-${id}`).join(', ');
      const citNames = (c.citizen_ids || []).map(cid => escSafeHtml(cMap[cid] || `#${cid}`)).join(', ');
      const rmk = escSafeHtml(c.remarks || '—');
      const trAttr = opts.clickable
        ? ` class="esc-row-click" title="Click to select OFF-${c.official_ticket_id}" onclick="selectOfficialTicket(${c.official_ticket_id})"`
        : '';
      return `<tr${trAttr}>
        <td><strong>OFF-${c.official_ticket_id}</strong><br><small style="color:var(--accent);font-weight:600;">${ctList}</small></td>
        ${opts.includeCitizen ? `<td>${citNames}</td>` : ''}
        <td><span class="village-chip">${VILLAGES[c.village_id] || 'Unknown'}</span></td>
        ${opts.includeDept ? `<td><span class="dept-chip">${DEPARTMENTS[c.dept_id] || 'Unknown'}</span></td>` : ''}
        <td>${priPill(c.priority)}</td>
        <td>${hazardBadgeHtml(c.is_hazard)}</td>
        <td>${severityLabel(c.severity, c.is_hazard)}</td>
        <td>${c.affected_population}</td>
        <td>${c.recurrence_count}x</td>
        <td>${c.petitioner_count} ${c.petitioner_count === 1 ? 'rpt' : 'rpts'}</td>
        <td>Day ${c.days_pending}</td>
        <td>${statusBadge(c.status)}</td>
        <td style="font-size:.77rem;max-width:240px;">${rmk}</td>
      </tr>`;
    }).join('');
  };

  /* Helper re-normalizes village_id/dept_id aliases on each item for display */
  const enrichCases = (filterFn) => getUnresolvedEscalatedCases(G, filterFn).map(c => {
    const sample = G.find(x => (x.official_ticket_id || x.ticket_id) === c.official_ticket_id);
    return {
      ...c,
      village_id: sample ? sample.village_id : 0,
      dept_id:    sample ? sample.dept_id : 0,
    };
  });

  const citEl = document.getElementById('cit-escalated-tbody');
  const citCnt = document.getElementById('cit-esc-count');
  if (citEl && currentCitizen) {
    const myEscalatedOtids = new Set(
      G.filter(g => g.citizen_id === currentCitizen.id && g.status === 'Escalated')
       .map(g => g.official_ticket_id || g.ticket_id)
    );
    const citCases = enrichCases(g => myEscalatedOtids.has(g.official_ticket_id || g.ticket_id));
    if (citCnt) citCnt.textContent = `${citCases.length} Active Escalated`;
    citEl.innerHTML = renderRows(citCases, { includeDept: true });
  }

  const offEl = document.getElementById('off-escalated-tbody');
  const offCnt = document.getElementById('off-esc-count');
  if (offEl && currentOfficial) {
    const offCases = enrichCases(g => deptMatch(g));
    if (offCnt) offCnt.textContent = `${offCases.length} Unresolved Escalated`;
    offEl.innerHTML = renderRows(offCases, { includeDept: false, clickable: true });
  }

  const admEl = document.getElementById('adm-escalated-tbody');
  const admCnt = document.getElementById('adm-esc-count');
  if (admEl) {
    const admCases = enrichCases(null);
    if (admCnt) admCnt.textContent = `${admCases.length} Unresolved Escalated Case${admCases.length === 1 ? '' : 's'}`;
    admEl.innerHTML = renderRows(admCases, { includeDept: true, includeCitizen: true });
  }
}

function kpi(label, val, col) {
  return `<div class="kpi"><div class="kpi-label">${label}</div>
    <div class="kpi-value ${col}">${val}</div></div>`;
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   SECTION 2 — CITIZEN PORTAL
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
let currentCitizen = null;
let feedbackTargetId = null;

function showCitLogin()   { document.getElementById('cit-auth-mode').style.display='none'; document.getElementById('cit-login-form').style.display='block'; document.getElementById('cit-register-form').style.display='none'; }
function showCitRegister(){ document.getElementById('cit-auth-mode').style.display='none'; document.getElementById('cit-register-form').style.display='block'; document.getElementById('cit-login-form').style.display='none'; }
function showCitAuthMode(){ document.getElementById('cit-auth-mode').style.display='block'; document.getElementById('cit-login-form').style.display='none'; document.getElementById('cit-register-form').style.display='none'; }

function citizenRegister() {
  const name    = document.getElementById('reg-name').value.trim();
  const aadhaar = document.getElementById('reg-aadhaar').value.trim();
  const phone   = document.getElementById('reg-phone').value.trim();
  if (!name||!aadhaar||!phone) { toast('Fill all fields','error'); return; }

  const citizens = getCitizens();
  if (citizens.find(c=>c.aadhaar===aadhaar)) {
    toast('Aadhaar already registered — please login','error'); return;
  }
  const id = nextCitizenId++;
  citizens.push({id, name, aadhaar, phone, active: true});
  saveCitizens(citizens);
  persistIds();
  appendRecordEvent('CITIZEN_REGISTER', id, name, `Name: ${name}; Aadhaar: ${aadhaar}; Phone: ${phone}; Status: Active`);
  toast(`Registered! Welcome, ${name}. Please login now.`);
  showCitAuthMode();
}

/** Synchronize currentCitizen from storage so Admin/Self status toggles stay consistent. */
function syncCurrentCitizenRecord() {
  if (!currentCitizen) return null;
  const fresh = getCitizens().find(x => x.id === currentCitizen.id);
  if (fresh) currentCitizen = fresh;
  return currentCitizen;
}

/** Update Citizen Profile topbar status badge, toggle button, and read-only lock banner. */
function renderCitizenProfileBar() {
  const c = syncCurrentCitizenRecord();
  if (!c) return;
  const isActive = c.active !== false;
  const welEl = document.getElementById('cit-welcome');
  const infoEl = document.getElementById('cit-info');
  const statEl = document.getElementById('cit-profile-status');
  const btnEl = document.getElementById('btn-cit-toggle-status');
  const alertEl = document.getElementById('cit-profile-alert');
  if (welEl) welEl.textContent = `👤 Welcome, ${c.name}`;
  if (infoEl) infoEl.textContent = `Citizen ID: #${c.id} · Aadhaar: ${c.aadhaar} · Phone: ${c.phone}`;
  if (statEl) {
    statEl.innerHTML = isActive
      ? '<span class="profile-status-active">✓ Active</span>'
      : '<span class="profile-status-deactivated">Deactivated</span>';
  }
  if (btnEl) {
    btnEl.textContent = isActive ? 'Deactivate' : 'Activate';
    btnEl.className = isActive ? 'btn btn-ghost btn-sm' : 'btn btn-success btn-sm';
  }
  if (alertEl) {
    if (isActive) {
      alertEl.style.display = 'none';
      alertEl.innerHTML = '';
    } else {
      alertEl.style.display = 'block';
      alertEl.innerHTML = alertHtml('Your citizen profile is currently Deactivated. Click Activate above to reactivate your account before submitting, reopening, or rating grievances.', 'warn');
    }
  }
  ['btn-cit-submit', 'btn-cit-reopen', 'btn-fb-submit'].forEach(bid => {
    const b = document.getElementById(bid);
    if (b) b.disabled = !isActive;
  });
}

/** Shared helper for toggling citizen active status from either Citizen Profile or Admin Directory. */
function toggleCitizenAccountStatus(id, actorLabel) {
  const C = getCitizens();
  const c = C.find(x => x.id === id);
  if (!c) return null;
  c.active = (c.active === false) ? true : false;
  saveCitizens(C);
  if (currentCitizen && currentCitizen.id === c.id) {
    currentCitizen = c;
  }
  const verb = c.active ? 'Reactivated' : 'Deactivated';
  pushHistory(c.id, `Citizen #${c.id} ${verb} by ${actorLabel}`, actorLabel);
  appendRecordEvent(
    c.active ? 'CITIZEN_REACTIVATE' : 'CITIZEN_DEACTIVATE',
    c.id,
    actorLabel,
    `Citizen ${c.name} ${c.active ? 'reactivated' : 'deactivated'} (${actorLabel})`
  );
  if (currentCitizen) {
    renderCitizenProfileBar();
    renderMyGrievances();
  }
  renderAdminDash();
  renderOverview();
  return c;
}

function citizenToggleSelfStatus() {
  const cur = syncCurrentCitizenRecord();
  if (!cur) return;
  const updated = toggleCitizenAccountStatus(cur.id, cur.name);
  if (!updated) return;
  toast(
    updated.active ? `Profile activated for ${updated.name}` : `Profile deactivated for ${updated.name}`,
    updated.active ? 'success' : 'warn'
  );
}

function requireActiveCitizenProfile() {
  const c = syncCurrentCitizenRecord();
  if (!c) return false;
  if (c.active !== false) return true;
  renderCitizenProfileBar();
  toast('Your citizen profile is deactivated. Click Activate first.', 'error');
  return false;
}

function citizenLogin() {
  const ident = document.getElementById('cit-aadhaar').value.trim();
  const cleanId = ident.replace(/^#/, '').replace(/^CTZ-?/i, '');
  const phone   = document.getElementById('cit-phone').value.trim();
  const c = getCitizens().find(x => (x.aadhaar===ident || (cleanId && /^\d+$/.test(cleanId) && x.id===parseInt(cleanId, 10))) && x.phone===phone);
  if (!c) { toast('Invalid Citizen ID / Aadhaar or Phone number','error'); return; }
  currentCitizen = c;
  document.getElementById('cit-auth').style.display='none';
  document.getElementById('cit-dash').style.display='block';
  /* Populate selects */
  populateVillageSelect('grv-village');
  populateDeptSelect('grv-dept');
  renderCitizenProfileBar();
  renderMyGrievances();
  toast(
    c.active === false
      ? `Welcome, ${c.name}. Your profile is Deactivated — click Activate to resume actions.`
      : `Welcome back, ${c.name}!`,
    c.active === false ? 'warn' : 'success'
  );
}

function citizenLogout() {
  currentCitizen = null;
  feedbackTargetId = null;
  document.getElementById('cit-auth').style.display='block';
  document.getElementById('cit-dash').style.display='none';
  showCitAuthMode();
  document.getElementById('submit-receipt').innerHTML='';
  document.getElementById('submit-alert').innerHTML='';
  document.getElementById('track-result').innerHTML='';
  document.getElementById('reopen-result').innerHTML='';
  document.getElementById('feedback-panel').style.display='none';
  toast('Logged out','info');
}

/* ── 1. Submit Grievance — with STRICT DUPLICATE REJECTION ── */
function citizenSubmit() {
  if (!requireActiveCitizenProfile()) return;
  const vid   = parseInt(document.getElementById('grv-village').value);
  const did   = parseInt(document.getElementById('grv-dept').value);
  const desc  = document.getElementById('grv-desc').value.trim();
  const sev   = normalizeSeverity(document.getElementById('grv-severity')?.value || 50, false);
  const pop   = Math.max(1, parseInt(document.getElementById('grv-affected')?.value || '150', 10) || 150);
  const rec   = Math.max(1, parseInt(document.getElementById('grv-recurrence')?.value || '1', 10) || 1);
  const initScore = computePriorityScore(sev, pop, rec, 0);
  const haz   = isHazardPriority(initScore);

  if (!desc) { toast('Description is required','error'); return; }

  const G = getGrievances();

  /* ── DUPLICATE REJECTION (mirrors ll_duplicate_check in C) ──
     Same village_id + dept_id with status != "Resolved" → REJECT */
  const sameCitizenDup = G.find(g =>
    g.citizen_id===currentCitizen.id && g.village_id===vid && g.dept_id===did && g.status!=='Resolved'
  );
  if (sameCitizenDup) {
    const ocid = sameCitizenDup.official_ticket_id || sameCitizenDup.ticket_id;
    document.getElementById('submit-alert').innerHTML = `
      <div class="alert alert-danger">
        <strong>⛔ DUPLICATE SUBMISSION REJECTED (SAME CITIZEN)</strong><br>
        You already have an active unresolved complaint for <strong>${DEPARTMENTS[did]}</strong>
        in <strong>${VILLAGES[vid]}</strong>.<br>
        <strong>Citizen Ticket: CT-${sameCitizenDup.ticket_id} | Official Case: OFF-${ocid}</strong><br>
        Please track CT-${sameCitizenDup.ticket_id} before submitting again.
      </div>`;
    document.getElementById('submit-receipt').innerHTML='';
    return;
  }
  document.getElementById('submit-alert').innerHTML='';

  const activeCase = G.find(g =>
    g.village_id===vid && g.dept_id===did && g.status!=='Resolved'
  );
  const tid  = nextTicketId++;
  const otid = activeCase ? (activeCase.official_ticket_id || nextOfficialCaseId++) : nextOfficialCaseId++;
  const ts   = nowTs();

  G.push({
    ticket_id:          tid,
    citizen_ticket_id:  tid,
    official_ticket_id: otid,
    citizen_id:         currentCitizen.id,
    village_id:         vid,
    dept_id:            did,
    is_hazard:          haz,
    severity:           sev,
    affected_population: pop,
    recurrence_count:   rec,
    description:        desc,
    status:             activeCase ? activeCase.status : 'Pending',
    priority:           computePriorityScore(sev, pop, rec, 0),
    days_pending:       0,
    assigned_official_id: activeCase ? activeCase.assigned_official_id : -1,
    remarks:            activeCase ? (activeCase.remarks || '') : '',
    submitted_at:       ts,
    resolved_at:        '',
    rating:             0,
    feedback:           ''
  });
  const pri = recomputeOfficialCasePriority(G, otid);
  const finalHaz = isHazardPriority(pri);
  saveGrievances(G);
  persistIds();
  const petCount = G.filter(x => x.official_ticket_id === otid).length;
  pushHistory(tid, activeCase ? 'Attached to Active Case' : 'Submitted', currentCitizen.name);
  appendRecordEvent(activeCase ? 'GRIEVANCE_CONSOLIDATE' : 'GRIEVANCE_SUBMIT', tid, currentCitizen.name, `CT-${tid} -> OFF-${otid} | Petitioners: ${petCount} | Village: ${VILLAGES[vid]}; Dept: ${DEPARTMENTS[did]}; Priority: ${pri}% (${finalHaz ? 'Hazard >=75%' : 'Standard <75%'} | Sev:${sev} Pop:${pop} Rec:${rec}); Desc: ${desc}`);

  document.getElementById('submit-receipt').innerHTML = `
    <div class="receipt">
      <div class="receipt-head">${activeCase ? '🔗 Grievance Linked to Active Field Case' : '✅ Grievance Registered — Digital Receipt'}</div>
      <div class="receipt-grid">
        <span class="r-label">Citizen Ticket ID</span><span class="r-val">CT-${tid}</span>
        <span class="r-label">Official Case ID</span><span class="r-val">OFF-${otid} (${petCount} ${petCount===1?'citizen':'citizens'})</span>
        <span class="r-label">Category</span><span class="r-val">${DEPARTMENTS[did]}</span>
        <span class="r-label">Village</span><span class="r-val">${VILLAGES[vid]}</span>
        <span class="r-label">Priority &amp; Hazard</span><span class="r-val">${pri}% · ${finalHaz ? '&#9888; Hazard (3-Day SLA)' : 'Standard (7-Day SLA)'} (Sev:${sev} · Pop:${pop} · Rec:${rec})</span>
        <span class="r-label">Status</span><span class="r-val">${activeCase ? activeCase.status : 'Pending'}</span>
        <span class="r-label">Submitted At</span><span class="r-val">${ts}</span>
      </div>
    </div>`;
  document.getElementById('grv-desc').value='';
  updateCitPriorityPreview();
  renderMyGrievances();
  renderOverview();
  toast(activeCase ? `CT-${tid} linked to OFF-${otid}!` : `CT-${tid} (OFF-${otid}) submitted!`);
}

/* ── 2. Track Grievance ── */
function citizenTrack() {
  const tid = parseFlexTicketId(document.getElementById('track-id').value);
  const G = getGrievances();
  const g = G.find(x => x.ticket_id===tid);
  const el = document.getElementById('track-result');
  if (!g) { el.innerHTML = alertHtml(`Citizen Ticket CT-${tid} not found.`,'danger'); return; }
  const otid = g.official_ticket_id || (500 + Math.max(1, g.ticket_id - 1000));
  const pets = G.filter(x => (x.official_ticket_id || x.ticket_id) === otid).length;
  el.innerHTML = `
    <div class="alert alert-info">
      <strong>CT-${g.ticket_id}</strong> · <strong>OFF-${otid}</strong> (${pets} co-petitioner(s))<br>
      ${DEPARTMENTS[g.dept_id]} · ${VILLAGES[g.village_id]}<br>
      Priority: ${g.priority}% · Hazard: ${isHazardPriority(g.priority) ? '&#9888; YES' : 'No'} · Days: ${g.days_pending}<br>
      ${statusBadge(g.status)}<br>
      <small style="color:var(--muted)">${g.description}</small>
      ${g.remarks?`<br><small>Remarks: ${g.remarks}</small>`:''}
    </div>`;
}

/* ── 3. My Grievances ── */
function renderMyGrievances() {
  if (!currentCitizen) return;
  renderCitizenProfileBar();
  const allG = getGrievances();
  const G = allG.filter(g => g.citizen_id===currentCitizen.id);
  document.getElementById('my-grievances-tbody').innerHTML =
    G.length ? G.map(g => {
      const otid = g.official_ticket_id || (500 + Math.max(1, g.ticket_id - 1000));
      const rpts = allG.filter(x => (x.official_ticket_id || x.ticket_id) === otid).length;
      return `<tr>
      <td><strong>CT-${g.ticket_id}</strong><br><small style="color:var(--accent);font-weight:600;">OFF-${otid} · ${rpts} ${rpts===1?'rpt':'rpts'}</small></td>
      <td><span class="village-chip">${VILLAGES[g.village_id]}</span></td>
      <td><span class="dept-chip">${DEPARTMENTS[g.dept_id]}</span></td>
      <td>${priPill(g.priority)}</td>
      <td>${g.days_pending}</td>
      <td>${statusBadge(g.status)}</td>
      <td>${
        g.status==='Resolved' && g.rating===0
          ? `<button class="btn btn-warn btn-sm" onclick="showFeedbackPanel(${g.ticket_id})">⭐ Rate</button>`
          : g.rating>0 ? starsHtml(g.rating) : '—'
      }</td>
    </tr>`;
    }).join('')
    : '<tr><td colspan="7" style="color:var(--muted);text-align:center">No grievances on record</td></tr>';
  renderEscalatedTables(allG);
}

/* ── 4. Reopen Resolved Grievance ── */
function citizenReopen() {
  if (!requireActiveCitizenProfile()) return;
  const tid = parseFlexTicketId(document.getElementById('reopen-id').value);
  const el  = document.getElementById('reopen-result');
  const G   = getGrievances();
  const g   = G.find(x => x.ticket_id===tid);

  if (!g) { el.innerHTML=alertHtml(`Citizen Ticket CT-${tid} not found.`,'danger'); return; }
  if (g.citizen_id!==currentCitizen.id) { el.innerHTML=alertHtml('You can only reopen your own tickets.','danger'); return; }
  if (g.status!=='Resolved') { el.innerHTML=alertHtml(`Ticket is not resolved — current status: ${g.status}`,'warn'); return; }

  const activeSame = G.find(x => x.ticket_id !== tid && x.village_id === g.village_id && x.dept_id === g.dept_id && x.status !== 'Resolved');
  if (activeSame) {
    g.official_ticket_id = activeSame.official_ticket_id;
    g.status = activeSame.status;
    g.remarks = activeSame.remarks || '';
  } else {
    g.status = 'Pending';
  }
  g.days_pending = 0;
  g.recurrence_count = (parseInt(g.recurrence_count, 10) || 1) + 1;
  g.severity     = normalizeSeverity(g.severity, isHazardPriority(g.priority) || g.is_hazard);
  g.affected_population = parseInt(g.affected_population, 10) || (isHazardPriority(g.priority) ? 950 : 150);
  g.priority     = computePriorityScore(g.severity, g.affected_population, g.recurrence_count, 0);
  g.is_hazard    = isHazardPriority(g.priority);
  const score    = recomputeOfficialCasePriority(G, g.official_ticket_id);
  g.rating       = 0;
  g.feedback     = '';
  g.resolved_at  = '';
  saveGrievances(G);
  pushHistory(tid, 'Reopened by Citizen', currentCitizen.name);
  appendRecordEvent('GRIEVANCE_REOPEN', tid, currentCitizen.name, `CT-${tid} (OFF-${g.official_ticket_id}) Status: ${g.status}; Priority: ${score}% (${isHazardPriority(score) ? 'Hazard >=75%' : 'Standard'})`);

  el.innerHTML = alertHtml(`✅ CT-${tid} reopened (Case OFF-${g.official_ticket_id}) — status reset to ${g.status}.`,'success');
  renderMyGrievances();
  renderOverview();
  toast(`CT-${tid} reopened`,'warn');
}

/* ── 5. Feedback ── */
function showFeedbackPanel(tid) {
  if (!requireActiveCitizenProfile()) return;
  feedbackTargetId = tid;
  document.getElementById('fb-tid').textContent = tid;
  document.getElementById('fb-rating').value='5';
  document.getElementById('fb-comment').value='';
  document.getElementById('feedback-panel').style.display='block';
  document.getElementById('feedback-panel').scrollIntoView({behavior:'smooth'});
}

function submitFeedback() {
  if (!requireActiveCitizenProfile() || !feedbackTargetId) return;
  const G = getGrievances();
  const g = G.find(x=>x.ticket_id===feedbackTargetId);
  if (!g) return;
  if (g.rating>0) { toast('Already rated','error'); return; }
  g.rating   = parseInt(document.getElementById('fb-rating').value);
  g.feedback = document.getElementById('fb-comment').value.trim();
  saveGrievances(G);
  pushHistory(feedbackTargetId,'Feedback Submitted',currentCitizen.name);
  appendRecordEvent('FEEDBACK_SUBMIT', feedbackTargetId, currentCitizen.name, `Rating: ${g.rating}/5; Comment: ${g.feedback || 'None'}`);
  document.getElementById('feedback-panel').style.display='none';
  feedbackTargetId=null;
  renderMyGrievances();
  toast('Feedback recorded — thank you!');
}

/* Shared 3-attempt security lockout state & handler */
const loginState = {
  official: { attempts: 0, locked: false },
  admin:    { attempts: 0, locked: false }
};

/** Track consecutive failed login attempts and lock portal after MAX_LOGIN_ATTEMPTS. */
function handleFailedLogin(key, alertId, fieldIds, btnId, label) {
  const st = loginState[key];
  st.attempts++;
  const alertEl = document.getElementById(alertId);
  if (st.attempts >= MAX_LOGIN_ATTEMPTS) {
    st.locked = true;
    fieldIds.forEach(fid => { document.getElementById(fid).disabled = true; });
    document.getElementById(btnId).disabled = true;
    const msg = '[SECURITY ALERT] Maximum login attempts exceeded. System locked.';
    if (alertEl) alertEl.innerHTML = alertHtml(msg, 'danger');
    toast(msg, 'error');
    return;
  }
  const msg = `Invalid ${label} (${st.attempts}/${MAX_LOGIN_ATTEMPTS} attempts failed)`;
  if (alertEl) alertEl.innerHTML = alertHtml(msg, 'warn');
  toast(msg, 'error');
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   SECTION 3 — OFFICIAL PORTAL
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
let currentOfficial = null;

function officialLogin() {
  if (loginState.official.locked) {
    toast('[SECURITY ALERT] Maximum login attempts exceeded. System locked.', 'error');
    return;
  }
  const uname = document.getElementById('off-uname').value.trim();
  const pass  = document.getElementById('off-pass').value.trim();
  const off   = getOfficials().find(o => o.username===uname && o.password===pass && o.active);
  if (!off) {
    handleFailedLogin('official', 'off-lock-alert', ['off-uname', 'off-pass'], 'off-login-btn', 'credentials');
    return;
  }
  loginState.official.attempts = 0;
  const offAlert = document.getElementById('off-lock-alert');
  if (offAlert) offAlert.innerHTML = '';
  currentOfficial = off;
  document.getElementById('off-auth').style.display='none';
  document.getElementById('off-dash').style.display='block';
  document.getElementById('off-welcome').textContent=`🔧 Welcome, ${off.name}`;
  const deptStr = off.dept===-1||off.dept===undefined ? 'All Departments' : DEPARTMENTS[off.dept];
  document.getElementById('off-dept-info').textContent=`Department: ${deptStr}`;
  renderOfficialDash();
  toast(`Welcome, ${off.name}!`);
}

function officialLogout() {
  currentOfficial=null;
  document.getElementById('off-pass').value='';
  document.getElementById('off-auth').style.display='block';
  document.getElementById('off-dash').style.display='none';
  toast('Logged out','info');
}

function deptMatch(g) {
  if (!currentOfficial) return false;
  return currentOfficial.dept===-1 || currentOfficial.dept===undefined || g.dept_id===currentOfficial.dept;
}

function selectOfficialTicket(otid) {
  ['off-view-id', 'off-esc-id', 'off-upd-id', 'off-res-id'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = `OFF-${otid}`;
  });
  officialViewDetails();
}

function renderOfficialDash() {
  if (!currentOfficial) return;
  const G = getGrievances();

  /* Consolidated Priority Dispatch Queue (1 row per active official_ticket_id) */
  const buckets = new Map();
  G.filter(g => g.status!=='Resolved' && deptMatch(g)).forEach(g => {
    const otid = g.official_ticket_id || g.ticket_id;
    let b = buckets.get(otid);
    if (!b) {
      b = {
        official_ticket_id: otid,
        village_id: g.village_id,
        dept_id: g.dept_id,
        priority: g.priority,
        days_pending: g.days_pending,
        status: g.status,
        remarks: g.remarks || '',
        is_hazard: isHazardPriority(g.priority),
        items: []
      };
      buckets.set(otid, b);
    }
    b.priority = Math.max(b.priority, g.priority);
    b.days_pending = Math.max(b.days_pending, g.days_pending);
    b.is_hazard = isHazardPriority(b.priority);
    if (!b.remarks && g.remarks) b.remarks = g.remarks;
    b.items.push(g);
  });
  const active = [...buckets.values()].sort(
    (a,b) => b.priority - a.priority || b.items.length - a.items.length || b.days_pending - a.days_pending
  );

  document.getElementById('off-pq-display').innerHTML = active.length
    ? active.map((c,i) => {
        const cids = c.items.map(x => `CT-${x.ticket_id}`).join(', ');
        return `
        <div class="pq-item ${c.status==='Escalated'?'pq-escalated':''}" title="Click to inspect &amp; select OFF-${c.official_ticket_id}" onclick="selectOfficialTicket(${c.official_ticket_id})">
          <div class="pq-rank">#${i+1}</div>
          <div class="pq-info">
            <div class="pq-ticket">OFF-${c.official_ticket_id} — ${DEPARTMENTS[c.dept_id]} (${c.items.length} ${c.items.length===1?'Citizen':'Citizens'})</div>
            <div class="pq-sub">
              ${VILLAGES[c.village_id]} · Day ${c.days_pending} · ${cids}
              ${c.is_hazard?'· <span style="color:var(--red)">&#9888; Hazard</span>':''}
              ${c.remarks?`· <em>${c.remarks.slice(0,40)}…</em>`:''}
            </div>
          </div>
          ${priPill(c.priority)} ${statusBadge(c.status)}
        </div>`;
      }).join('')
    : '<p style="color:var(--muted)">No active consolidated cases in your department.</p>';

  renderEscalatedTables(G);

  /* Archive */
  const resolved = G.filter(g => g.status==='Resolved' && deptMatch(g));
  document.getElementById('off-archive-tbody').innerHTML = resolved.length
    ? resolved.map(g=>{
        const otid = g.official_ticket_id || (500 + Math.max(1, g.ticket_id - 1000));
        return `<tr>
        <td><strong>CT-${g.ticket_id}</strong><br><small style="color:var(--accent);font-weight:600;">OFF-${otid}</small></td>
        <td>${VILLAGES[g.village_id]}</td>
        <td>${DEPARTMENTS[g.dept_id]}</td>
        <td style="font-size:.78rem">${g.resolved_at||'—'}</td>
        <td>${starsHtml(g.rating)}</td>
        <td style="font-size:.78rem">${g.remarks||'—'}</td>
      </tr>`;
      }).join('')
    : '<tr><td colspan="6" style="color:var(--muted);text-align:center">No resolved tickets yet</td></tr>';

  renderHistoryDisplay('off-history-display', 20);
}

/* ── 3. View consolidated case / ticket details ── */
function officialViewDetails() {
  const num = parseFlexTicketId(document.getElementById('off-view-id').value);
  const el  = document.getElementById('off-detail-result');
  const G   = getGrievances();
  let group = G.filter(x => x.official_ticket_id === num);
  if (!group.length) {
    const byCt = G.find(x => x.ticket_id === num);
    if (byCt) group = G.filter(x => (x.official_ticket_id || x.ticket_id) === (byCt.official_ticket_id || byCt.ticket_id));
  }
  if (!group.length) { el.innerHTML=alertHtml('Case or Ticket not found','danger'); return; }
  const C = getCitizens();
  const rep = group[0];
  const otid = rep.official_ticket_id || rep.ticket_id;
  const maxPri = Math.max(...group.map(x => x.priority));
  const maxDays = Math.max(...group.map(x => x.days_pending));
  const anyHaz = isHazardPriority(maxPri);
  const lines = group.map(x => {
    const cit = C.find(c => c.id === x.citizen_id);
    return `<div><strong>CT-${x.ticket_id}</strong> · ${cit ? `${cit.name} (${cit.phone})` : `#${x.citizen_id}`} — <em>${x.description}</em></div>`;
  }).join('');
  el.innerHTML = `<div class="alert alert-info" style="font-size:.8rem;line-height:1.9;">
    <strong>OFF-${otid}</strong> ${statusBadge(rep.status)} · <strong>${group.length} Citizens Reported</strong><br>
    Village: ${VILLAGES[rep.village_id]} · Dept: ${DEPARTMENTS[rep.dept_id]}<br>
    Priority: ${maxPri}% · Max Days: ${maxDays} · Hazard: ${anyHaz?'&#9888; YES':'No'}
    ${rep.remarks?`<br>Remarks: ${rep.remarks}`:''}
    <div style="margin-top:6px;padding-top:6px;border-top:1px dashed rgba(30,95,67,.25);font-size:.76rem;">${lines}</div>
  </div>`;
}

/* ── 4. Update status (synchronized across official case cohort) ── */
function officialUpdateStatus() {
  const tid     = parseFlexTicketId(document.getElementById('off-upd-id').value);
  const newStat = document.getElementById('off-upd-status').value;
  const remarks = document.getElementById('off-upd-remarks').value.trim();
  const el      = document.getElementById('off-upd-result');

  const G = getGrievances();
  const g = G.find(x=>x.ticket_id===tid || (x.official_ticket_id===tid && x.status!=='Resolved'));
  if (!g) { el.innerHTML=alertHtml('Ticket / Case not found','danger'); return; }
  if (g.status==='Resolved') { el.innerHTML=alertHtml('Ticket is already resolved','warn'); return; }
  if (!deptMatch(g)) { el.innerHTML=alertHtml('Ticket not in your department','danger'); return; }

  const otid = g.official_ticket_id || g.ticket_id;
  let synced = 0;
  G.forEach(x => {
    if ((x.official_ticket_id === otid || x.ticket_id === g.ticket_id) && x.status !== 'Resolved') {
      x.status = newStat;
      if (newStat==='Escalated') x.severity = 100;
      if (remarks) x.remarks = remarks;
      synced++;
    }
  });
  const updScore = recomputeOfficialCasePriority(G, otid);
  saveGrievances(G);
  pushHistory(otid, newStat, currentOfficial.name);
  appendRecordEvent('STATUS_UPDATE', otid, currentOfficial.name, `OFF-${otid} (${synced} synced) Status: ${newStat}; Priority: ${updScore}%; Remarks: ${g.remarks || 'None'}`);
  el.innerHTML = alertHtml(`✅ Case OFF-${otid} updated → ${newStat} (${synced} ticket(s) synced)`,'success');
  renderOfficialDash();
  renderOverview();
  toast(`Status updated to ${newStat}`);
}

/* ── 5. Escalate ── */
function officialEscalate() {
  const tid = parseFlexTicketId(document.getElementById('off-esc-id').value);
  const el  = document.getElementById('off-esc-result');
  const G   = getGrievances();
  const g   = G.find(x=>x.ticket_id===tid || (x.official_ticket_id===tid && x.status!=='Resolved'));
  if (!g) { el.innerHTML=alertHtml('Ticket / Case not found','danger'); return; }
  if (g.status==='Resolved') { el.innerHTML=alertHtml('Cannot escalate resolved ticket','warn'); return; }
  if (!deptMatch(g)) { el.innerHTML=alertHtml('Not in your department','danger'); return; }
  const otid = g.official_ticket_id || g.ticket_id;
  let synced = 0;
  G.forEach(x => {
    if ((x.official_ticket_id === otid || x.ticket_id === g.ticket_id) && x.status !== 'Resolved') {
      x.status   = 'Escalated';
      x.severity = 100;
      synced++;
    }
  });
  const escScore = recomputeOfficialCasePriority(G, otid);
  saveGrievances(G);
  pushHistory(otid,'Escalated by Official',currentOfficial.name);
  appendRecordEvent('GRIEVANCE_ESCALATE', otid, currentOfficial.name, `OFF-${otid} (${synced} synced) Status: Escalated; Priority: ${escScore}% (${isHazardPriority(escScore) ? 'Hazard >=75%' : 'Standard'})`);
  el.innerHTML=alertHtml(`🚨 Case OFF-${otid} escalated (Priority ${escScore}% · ${isHazardPriority(escScore) ? '&#9888; Hazard' : 'Standard'} · ${synced} ticket(s) synced)`,'warn');
  renderOfficialDash();
  renderOverview();
  toast(`Case OFF-${otid} escalated`,'warn');
}

/* ── 6. Mark Resolved ── */
function officialResolve() {
  const tid     = parseFlexTicketId(document.getElementById('off-res-id').value);
  const remarks = document.getElementById('off-res-remarks').value.trim();
  const el      = document.getElementById('off-res-result');
  const G       = getGrievances();
  const g       = G.find(x=>x.ticket_id===tid || (x.official_ticket_id===tid && x.status!=='Resolved'));
  if (!g) { el.innerHTML=alertHtml('Ticket / Case not found','danger'); return; }
  if (g.status==='Resolved') { el.innerHTML=alertHtml('Already resolved','warn'); return; }
  if (!deptMatch(g)) { el.innerHTML=alertHtml('Not in your department','danger'); return; }
  const otid = g.official_ticket_id || g.ticket_id;
  const ts   = nowTs();
  let synced = 0;
  G.forEach(x => {
    if ((x.official_ticket_id === otid || x.ticket_id === g.ticket_id) && x.status !== 'Resolved') {
      x.status       = 'Resolved';
      x.days_pending = 0;
      x.resolved_at  = ts;
      x.is_hazard    = isHazardPriority(x.priority);
      if (remarks) x.remarks = remarks;
      synced++;
    }
  });
  saveGrievances(G);
  pushHistory(otid,'Resolved',currentOfficial.name);
  appendRecordEvent('GRIEVANCE_RESOLVE', otid, currentOfficial.name, `OFF-${otid} (${synced} synced) Status: Resolved; ResolvedAt: ${ts}; Remarks: ${remarks || 'None'}`);
  el.innerHTML=alertHtml(`✅ Case OFF-${otid} marked Resolved (${synced} citizen ticket(s) synced) and removed from unresolved escalated lists.`,'success');
  renderOfficialDash();
  renderOverview();
  document.getElementById('off-res-remarks').value='';
  toast(`Case OFF-${otid} resolved!`);
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   SECTION 4 — ADMIN PORTAL
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
let currentAdmin = false;

function adminLogin() {
  if (loginState.admin.locked) {
    toast('[SECURITY ALERT] Maximum login attempts exceeded. System locked.', 'error');
    return;
  }
  const u = document.getElementById('adm-uname').value.trim();
  const p = document.getElementById('adm-pass').value.trim();
  if (u !== ADMIN_USER || hashPassword(p) !== ADMIN_PASS_HASH) {
    handleFailedLogin('admin', 'adm-lock-alert', ['adm-uname', 'adm-pass'], 'adm-login-btn', 'admin credentials');
    return;
  }
  loginState.admin.attempts = 0;
  const admAlert = document.getElementById('adm-lock-alert');
  if (admAlert) admAlert.innerHTML = '';
  currentAdmin = true;
  document.getElementById('adm-auth').style.display='none';
  document.getElementById('adm-dash').style.display='block';
  populateDeptSelect('adm-off-dept', true);
  populateDeptSelect('adm-assign-dept', true);
  renderAdminDash();
  toast('Admin access granted');
}

function adminLogout() {
  currentAdmin=false;
  document.getElementById('adm-uname').value='';
  document.getElementById('adm-pass').value='';
  document.getElementById('adm-auth').style.display='block';
  document.getElementById('adm-dash').style.display='none';
  switchTab('overview');
  toast('Admin logged out','info');
}

function renderAdminDash() {
  if (!currentAdmin) return;
  renderMasterLedger();
  renderEscalatedTables();
  renderAdminMasterLog();
  renderAdminOfficials();
  renderAdminCitizens();
  renderAdminAnalytics();
  renderHistoryDisplay('adm-history', 50);
  renderDS();
  updateFolderSyncBadges();
}

function renderAdminCitizens() {
  const C = getCitizens();
  const activeCount = C.filter(c => c.active !== false).length;
  const countEl = document.getElementById('adm-cit-count');
  if (countEl) countEl.textContent = `👥 Total: ${C.length} (${activeCount} Active)`;
  const qEl = document.getElementById('adm-cit-search');
  const q = qEl ? qEl.value.trim().toLowerCase() : '';
  const list = q ? C.filter(c =>
    String(c.id).includes(q) ||
    (c.name || '').toLowerCase().includes(q) ||
    (c.aadhaar || '').toLowerCase().includes(q) ||
    (c.phone || '').toLowerCase().includes(q)
  ) : C;
  const el = document.getElementById('adm-citizens-tbody');
  if (!el) return;
  el.innerHTML = list.map(c => {
    const isActive = c.active !== false;
    return `<tr>
      <td><strong>${c.id}</strong></td>
      <td>${c.name}</td>
      <td><span style="font-family:var(--mono);font-size:.78rem">${c.aadhaar}</span></td>
      <td>${c.phone}</td>
      <td>${isActive ? '<span style="color:var(--green)">✓ Active</span>' : '<span style="color:var(--red)">Deactivated</span>'}</td>
      <td style="white-space:nowrap;">
        <button class="btn btn-primary btn-sm" style="padding:3px 8px;font-size:.72rem;" onclick="adminOpenEditCitizen(${c.id})">✏ Edit</button>
        <button class="btn btn-ghost btn-sm" style="padding:3px 8px;font-size:.72rem;" onclick="adminToggleCitizen(${c.id})">
          ${isActive ? 'Deactivate' : 'Activate'}
        </button>
        <button class="btn btn-danger btn-sm" style="padding:3px 8px;font-size:.72rem;" onclick="adminDeleteCitizen(${c.id})">🗑 Delete</button>
      </td>
    </tr>`;
  }).join('') || '<tr><td colspan="6" style="color:var(--muted)">No registered citizens</td></tr>';
}

function adminOpenEditCitizen(id) {
  const c = getCitizens().find(x => x.id === id);
  if (!c) return;
  document.getElementById('edit-cit-id').value = c.id;
  document.getElementById('edit-cit-id-title').textContent = c.id;
  document.getElementById('edit-cit-name').value = c.name;
  document.getElementById('edit-cit-phone').value = c.phone;
  document.getElementById('edit-cit-aadhaar').value = c.aadhaar;
  document.getElementById('adm-edit-cit-card').style.display = 'block';
  document.getElementById('adm-edit-cit-card').scrollIntoView({ behavior: 'smooth' });
}

function adminCancelCitizenEdit() {
  document.getElementById('adm-edit-cit-card').style.display = 'none';
}

function adminSaveCitizenEdit() {
  const id = parseInt(document.getElementById('edit-cit-id').value);
  const name = document.getElementById('edit-cit-name').value.trim();
  const phone = document.getElementById('edit-cit-phone').value.trim();
  const aadhaar = document.getElementById('edit-cit-aadhaar').value.trim();

  if (!name || !phone || !aadhaar) { toast('Please fill in all fields', 'error'); return; }

  const C = getCitizens();
  const dup = C.find(x => x.id !== id && x.aadhaar === aadhaar);
  if (dup) { toast('Aadhaar already registered by another citizen', 'error'); return; }

  const c = C.find(x => x.id === id);
  if (!c) return;
  c.name = name;
  c.phone = phone;
  c.aadhaar = aadhaar;

  saveCitizens(C);
  pushHistory(id, `Citizen Profile #${id} Updated by Admin`, 'Admin');
  appendRecordEvent('CITIZEN_EDIT', id, 'Admin', `Name: ${name}; Aadhaar: ${aadhaar}; Phone: ${phone}`);
  adminCancelCitizenEdit();
  renderAdminDash();
  renderOverview();
  toast(`Citizen #${id} (${name}) profile updated!`);
}

function adminToggleCitizen(id) {
  const c = toggleCitizenAccountStatus(id, 'Admin');
  if (!c) return;
  toast(`Citizen #${id} ${c.active ? 'reactivated' : 'deactivated'}`);
}

function adminDeleteCitizen(id) {
  const C = getCitizens();
  const c = C.find(x => x.id === id);
  if (!c) return;
  if (!confirm(`Permanently delete citizen #${id} (${c.name})?\n\nNote: Deactivating is safer to preserve historical records. Click OK to permanently delete.`)) return;

  const filtered = C.filter(x => x.id !== id);
  saveCitizens(filtered);
  pushHistory(id, `Citizen #${id} Permanently Deleted by Admin`, 'Admin');
  appendRecordEvent('CITIZEN_DELETE', id, 'Admin', `Citizen ${c.name} permanently deleted from directory`);
  adminCancelCitizenEdit();
  renderAdminDash();
  renderOverview();
  toast(`Citizen #${id} deleted permanently`, 'warn');
}

function renderAdminOfficials() {
  const O = getOfficials();
  const activeCount = O.filter(o => o.active).length;
  const countEl = document.getElementById('adm-off-count');
  if (countEl) countEl.textContent = `🏛 Total: ${O.length} (${activeCount} Active)`;
  const qEl = document.getElementById('adm-off-search');
  const q = qEl ? qEl.value.trim().toLowerCase() : '';
  const list = q ? O.filter(o => {
    const deptName = (o.dept===-1||o.dept===undefined ? 'all departments' : DEPARTMENTS[o.dept]).toLowerCase();
    return String(o.id).includes(q) ||
      (o.name || '').toLowerCase().includes(q) ||
      (o.username || '').toLowerCase().includes(q) ||
      deptName.includes(q);
  }) : O;
  document.getElementById('adm-officials-tbody').innerHTML = list.map(o=>`<tr>
    <td>${o.id}</td>
    <td>${o.name}</td>
    <td><span style="font-family:var(--mono);font-size:.78rem">${o.username}</span></td>
    <td>${o.dept===-1||o.dept===undefined?'<span style="color:var(--muted)">All</span>':`<span class="dept-chip">${DEPARTMENTS[o.dept]}</span>`}</td>
    <td>${o.active?'<span style="color:var(--green)">✓ Active</span>':'<span style="color:var(--red)">Inactive</span>'}</td>
    <td>
      <button class="btn btn-ghost btn-sm" onclick="adminToggleOfficial(${o.id})">
        ${o.active?'Deactivate':'Activate'}
      </button>
    </td>
  </tr>`).join('') || '<tr><td colspan="6" style="color:var(--muted)">No officials</td></tr>';
}

function adminAddOfficial() {
  const name  = document.getElementById('adm-off-name').value.trim();
  const uname = document.getElementById('adm-off-uname').value.trim();
  const pass  = document.getElementById('adm-off-pass').value.trim();
  const dept  = parseInt(document.getElementById('adm-off-dept').value);
  if (!name||!uname||!pass) { toast('Fill all fields','error'); return; }

  const O = getOfficials();
  if (O.find(o=>o.username===uname)) { toast('Username already taken','error'); return; }
  const id = nextOfficialId++;
  O.push({id, name, username:uname, password:pass, dept: isNaN(dept)?-1:dept, active:true});
  saveOfficials(O);
  persistIds();
  const deptLabel = isNaN(dept) || dept === -1 ? 'All Departments' : DEPARTMENTS[dept];
  appendRecordEvent('OFFICIAL_ADD', id, 'Admin', `Name: ${name}; Username: ${uname}; Dept: ${deptLabel}`);
  renderAdminDash();
  ['adm-off-name','adm-off-uname','adm-off-pass'].forEach(i=>document.getElementById(i).value='');
  toast(`Official ${name} (ID:${id}) added`);
}

function adminToggleOfficial(id) {
  const O = getOfficials();
  const o = O.find(x=>x.id===id);
  if (o) {
    o.active=!o.active;
    saveOfficials(O);
    appendRecordEvent(o.active ? 'OFFICIAL_REACTIVATE' : 'OFFICIAL_DEACTIVATE', id, 'Admin', `Official ${o.name} (${o.username}) ${o.active ? 'activated' : 'deactivated'}`);
    renderAdminDash();
    toast(`Official ${o.name} ${o.active?'activated':'deactivated'}`);
  }
}

function adminAssignDept() {
  const id   = parseInt(document.getElementById('adm-assign-id').value);
  const dept = parseInt(document.getElementById('adm-assign-dept').value);
  const O    = getOfficials();
  const o    = O.find(x=>x.id===id&&x.active);
  const el   = document.getElementById('adm-assign-result');
  if (!o) { el.innerHTML=alertHtml('Official not found','danger'); return; }
  o.dept = isNaN(dept)?-1:dept;
  saveOfficials(O);
  const deptLabel = o.dept===-1 ? 'All Departments' : DEPARTMENTS[o.dept];
  appendRecordEvent('OFFICIAL_ASSIGN', id, 'Admin', `Official ${o.name} assigned to ${deptLabel}`);
  el.innerHTML=alertHtml(`✅ ${o.name} assigned to ${deptLabel}`,'success');
  renderAdminDash();
  /* sync currentOfficial if logged in */
  if (currentOfficial&&currentOfficial.id===id) currentOfficial.dept=o.dept;
}

function adminSimulateDay() {
  const G = getGrievances();
  let newEsc = 0;
  const escalatedEvents = [];
  const activeOtids = new Set();
  G.forEach(g => {
    if (g.status !== 'Resolved') {
      g.days_pending++;
      activeOtids.add(g.official_ticket_id || g.ticket_id);
    }
  });
  activeOtids.forEach(otid => {
    const grp = G.filter(x => (x.official_ticket_id || x.ticket_id) === otid && x.status !== 'Resolved');
    const curScore = recomputeOfficialCasePriority(G, otid);
    const maxDays = Math.max(...grp.map(x => x.days_pending));
    const hazNow = isHazardPriority(curScore);
    const threshold = getEscalationThreshold(curScore);
    const needsEsc = grp.some(x => x.status !== 'Escalated');
    if (maxDays >= threshold && needsEsc) {
      grp.forEach(x => {
        x.status = 'Escalated';
        x.severity = 100;
      });
      const escScore = recomputeOfficialCasePriority(G, otid);
      const slaTag = hazNow ? '3-Day Hazard SLA' : '7-Day Standard SLA';
      pushHistory(otid, `Auto-Escalated (${slaTag}, Day ${maxDays})`, 'System');
      escalatedEvents.push({
        recordType: 'SLA_AUTO_ESCALATE',
        refId: otid,
        actor: 'System',
        details: `OFF-${otid} (${grp.length} synced) Auto-Escalated (${slaTag}) to Priority ${escScore}% at Day ${maxDays}`
      });
      newEsc += grp.length;
    }
  });
  saveGrievances(G);
  appendBatchRecordEvents([
    ...escalatedEvents,
    { recordType: 'SLA_CYCLE_CHECK', refId: newEsc, actor: 'Admin', details: `SLA Cycle (+1 Day: Hazard 3d / Std 7d) completed; newly escalated citizen tickets: ${newEsc}` }
  ]);
  renderAdminDash();
  renderOverview();
  toast(`SLA cycle advanced (+1 day · 3d Hazard / 7d Std). Auto-escalated tickets: ${newEsc}`, newEsc>0?'warn':'success');
}

function adminResetDatabase() {
  if (!confirm('Reset all portal records to baseline? Newly submitted records will be cleared.')) return;
  /* Clear localStorage keys */
  ['gms_citizens','gms_grievances','gms_officials','gms_history',
   'gms_next_ticket','gms_next_official_case','gms_next_citizen','gms_next_official'].forEach(k=>localStorage.removeItem(k));
  nextTicketId=1001; nextOfficialCaseId=501; nextCitizenId=1; nextOfficialId=101;
  seedInitialData();
  /* Reset IDs */
  nextTicketId       = LS.get('gms_next_ticket',1067);
  nextOfficialCaseId = LS.get('gms_next_official_case',561);
  nextCitizenId      = LS.get('gms_next_citizen',51);
  nextOfficialId     = LS.get('gms_next_official',126);
  appendRecordEvent('SYSTEM_SEED', 66, 'Admin', 'Portal records reset to Dual Ticket ID baseline dataset (cumulative log preserved)');
  renderAdminDash();
  renderOverview();
  toast('Portal records restored to baseline.');
}

function renderAdminAnalytics() {
  const G = getGrievances();
  const total=G.length,
        pend=G.filter(g=>g.status==='Pending').length,
        inp=G.filter(g=>g.status==='In Progress').length,
        esc=G.filter(g=>g.status==='Escalated').length,
        res=G.filter(g=>g.status==='Resolved').length;

  document.getElementById('adm-kpi').innerHTML = [
    kpi('Total',  total,'blue'),
    kpi('Pending', pend,'yellow'),
    kpi('In Prog', inp, 'purple'),
    kpi('Escalated 🚨', esc, 'red'),
    kpi('Resolved',res,'green')
  ].join('');

  /* Dept */
  const dT=[0,0,0,0,0],dP=[0,0,0,0,0],dI=[0,0,0,0,0],
        dE=[0,0,0,0,0],dR=[0,0,0,0,0],dRat=[0,0,0,0,0],dRc=[0,0,0,0,0];
  const vT=Array(6).fill(0),vA=Array(6).fill(0);
  G.forEach(g=>{
    const d=g.dept_id,v=g.village_id; dT[d]++; vT[v]++;
    if(g.status==='Pending')    {dP[d]++;vA[v]++;}
    else if(g.status==='In Progress'){dI[d]++;vA[v]++;}
    else if(g.status==='Escalated')  {dE[d]++;vA[v]++;}
    else if(g.status==='Resolved')   {dR[d]++;if(g.rating>0){dRat[d]+=g.rating;dRc[d]++;}}
  });
  document.getElementById('adm-dept-tbody').innerHTML=DEPARTMENTS.map((d,i)=>{
    const avg=dRc[i]>0?(dRat[i]/dRc[i]).toFixed(1)+'/5':'—';
    return `<tr><td><span class="dept-chip">${d}</span></td>
      <td>${dT[i]}</td><td>${dP[i]}</td><td>${dI[i]}</td>
      <td>${dE[i]>0?`<span style="color:var(--red)">${dE[i]}</span>`:0}</td>
      <td>${dR[i]}</td><td>${avg}</td></tr>`;
  }).join('');
  document.getElementById('adm-vill-tbody').innerHTML=VILLAGES.map((v,i)=>`<tr>
    <td><span class="village-chip">${v}</span></td>
    <td>${vT[i]}</td>
    <td>${vA[i]>0?`<span style="color:var(--orange)">${vA[i]}</span>`:0}</td>
  </tr>`).join('');
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   HISTORY DISPLAY
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function renderHistoryDisplay(elId, limit=20) {
  const H = getHistory().slice(0, limit);
  const el = document.getElementById(elId);
  if (!H.length) { el.innerHTML='<p style="color:var(--muted)">No history entries</p>'; return; }
  el.innerHTML = H.map((h,i)=>{
    const ref = h.ticket_id >= 1001 ? `CT-${h.ticket_id}` : `OFF-${h.ticket_id}`;
    return `
    <div class="stack-item">
      <div class="stack-num">${i+1}</div>
      <div>
        <span style="color:var(--accent);font-weight:700;">${ref}</span>
        <span style="color:var(--muted);font-size:.72rem;"> [${h.actor}] ${h.timestamp}</span><br>
        <span style="color:var(--orange)">${h.action}</span>
      </div>
    </div>`;
  }).join('');
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   SECTION 5 — LIVE OPERATIONAL QUEUES & REGISTRIES
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function renderDS() {
  const G = getGrievances();
  const C = getCitizens();
  const O = getOfficials();
  const H = getHistory();

  /* Ticket flow badges */
  document.getElementById('ll-visual').innerHTML =
    G.length
      ? G.map(g=>`
          <span class="ll-node" style="border-color:${statusColor(g.status)};margin:2px;">
            <span class="ll-id">#${g.ticket_id}</span>
            <span class="ll-info">${DEPARTMENTS[g.dept_id].slice(0,10)}</span>
            <span class="ll-info">${VILLAGES[g.village_id].slice(0,9)}</span>
          </span>`)
        .join('')
      : '<span style="color:var(--muted)">No grievance records</span>';

  /* Priority dispatch queue */
  const active=G.filter(g=>g.status!=='Resolved')
    .sort((a,b)=>b.priority-a.priority||b.days_pending-a.days_pending);
  document.getElementById('pq-visual').innerHTML = active.length
    ? active.map((g,i)=>`
        <div class="bst-row" style="gap:12px;">
          <span style="color:var(--muted);font-size:.72rem;min-width:20px">${i+1}.</span>
          ${priPill(g.priority)}
          <span class="bst-id">#${g.ticket_id}</span>
          <span style="font-size:.78rem;color:var(--muted)">${DEPARTMENTS[g.dept_id]} · Day ${g.days_pending}</span>
          ${statusBadge(g.status)}
        </div>`)
      .join('')
    : '<span style="color:var(--muted)">No pending cases in dispatch queue</span>';

  /* Sorted by ticket ID ascending */
  const sorted=[...G].sort((a,b)=>a.ticket_id-b.ticket_id);
  document.getElementById('bst-visual').innerHTML = sorted.length
    ? sorted.map(g=>`
        <div class="bst-row">
          <span class="bst-id">#${g.ticket_id}</span>
          <span class="dept-chip" style="font-size:.7rem">${DEPARTMENTS[g.dept_id].slice(0,10)}</span>
          <span class="village-chip" style="font-size:.7rem">${VILLAGES[g.village_id]}</span>
          ${statusBadge(g.status)}
        </div>`)
      .join('')
    : '<span style="color:var(--muted)">No tickets on record</span>';

  /* Activity log */
  document.getElementById('stack-visual').innerHTML = H.length
    ? H.slice(0,10).map((h,i)=>`
        <div class="stack-item">
          <div class="stack-num">${i+1}</div>
          <div style="font-size:.76rem">
            <span style="color:var(--accent)">#${h.ticket_id}</span>
            <span style="color:var(--muted)"> · ${h.actor} · ${h.timestamp}</span><br>
            <span style="color:var(--orange)">${h.action}</span>
          </div>
        </div>`)
      .join('')
    : '<span style="color:var(--muted)">No audit activity logged</span>';

  /* Citizen directory cards */
  document.getElementById('citizen-arr-visual').innerHTML = C.map(c=>`
    <div style="background:var(--surface2);border:1px solid ${c.active!==false?'var(--border2)':'var(--red)'};border-radius:7px;padding:9px 13px;font-size:.74rem;min-width:140px;">
      <div style="color:var(--accent);font-weight:700">Citizen #${c.id}</div>
      <div>${c.name}</div>
      <div style="color:var(--muted)">${c.phone}</div>
    </div>`).join('') || '<span style="color:var(--muted)">No registered citizens</span>';

  /* Official directory cards */
  document.getElementById('official-arr-visual').innerHTML = O.map(o=>`
    <div style="background:var(--surface2);border:1px solid ${o.active?'var(--green)':'var(--border2)'};border-radius:7px;padding:9px 13px;font-size:.74rem;min-width:140px;">
      <div style="color:var(--purple);font-weight:700">Officer #${o.id}</div>
      <div>${o.name}</div>
      <div style="color:var(--muted);font-size:.7rem">${o.dept===-1||o.dept===undefined?'All Departments':DEPARTMENTS[o.dept]}</div>
      <div style="color:${o.active?'var(--green)':'var(--red)'};font-size:.68rem">${o.active?'Active':'Inactive'}</div>
    </div>`).join('') || '<span style="color:var(--muted)">No field officers registered</span>';
}

function statusColor(s) {
  return {
    'Pending':'#238636','In Progress':'#9e6a03',
    'Escalated':'#da3633','Resolved':'#1b6f74'
  }[s]||'var(--border2)';
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   FOLDER PERSISTENCE & FULL .TXT DATABASE LINKAGE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
const SYNC_ORIGIN = window.location.protocol.startsWith('http') ? '' : 'http://127.0.0.1:8765';
let activeBridgeOrigin = SYNC_ORIGIN;
let folderSyncMode = 'offline-seed'; /* 'bridge' | 'fs-api' | 'static-txt' | 'imported-txt' | 'offline-seed' */
let folderSyncConnected = false;
let txtDirHandle = null;
let isSyncingFolder = false;
let masterEntriesCount = 0;
let masterRecords = LS.get('gms_master_record_log', []);
let adminKeyBound = false;
let fileStatsState = [];
let rawTxtFiles = {};

function sanitizePipes(txt) {
  if (txt === null || txt === undefined) return '';
  return String(txt).replace(/\|/g, '/').replace(/[\r\n]+/g, ' ').trim();
}

function getBridgeCandidates() {
  const list = ['http://127.0.0.1:8765'];
  if (window.location.protocol.startsWith('http')) {
    list.unshift('');
  }
  return [...new Set(list)];
}

/* Parse C-compatible pipe-delimited .txt files directly in browser */
function parseCitizensTxt(text) {
  const list = [];
  let nxt = 1;
  String(text || '').split(/\r?\n/).forEach(line => {
    const s = line.trim();
    if (!s || s.startsWith('#')) {
      if (s.startsWith('# NEXT_CITIZEN_ID:')) {
        const v = parseInt(s.split(':').slice(1).join(':').trim(), 10);
        if (!isNaN(v)) nxt = Math.max(nxt, v);
      }
      return;
    }
    const p = line.replace(/\r$/, '').split('|');
    if (p.length >= 5) {
      const id = parseInt(p[0], 10);
      if (!isNaN(id)) {
        list.push({ id, aadhaar: p[1], phone: p[2], active: parseInt(p[3], 10) !== 0, name: p[4] });
        nxt = Math.max(nxt, id + 1);
      }
    }
  });
  return { citizens: list, nextCitizenId: nxt };
}

function parseOfficialsTxt(text) {
  const list = [];
  let nxt = 101;
  String(text || '').split(/\r?\n/).forEach(line => {
    const s = line.trim();
    if (!s || s.startsWith('#')) {
      if (s.startsWith('# NEXT_OFFICIAL_ID:')) {
        const v = parseInt(s.split(':').slice(1).join(':').trim(), 10);
        if (!isNaN(v)) nxt = Math.max(nxt, v);
      }
      return;
    }
    const p = line.replace(/\r$/, '').split('|');
    if (p.length >= 6) {
      const id = parseInt(p[0], 10);
      if (!isNaN(id)) {
        list.push({
          id, username: p[1], password: p[2],
          dept: parseInt(p[3], 10), active: parseInt(p[4], 10) !== 0, name: p[5]
        });
        nxt = Math.max(nxt, id + 1);
      }
    }
  });
  return { officials: list, nextOfficialId: nxt };
}

function parseGrievancesTxt(text) {
  const list = [];
  let nxt = 1001;
  let nxtCase = 501;
  let isDualFormat = false;
  String(text || '').split(/\r?\n/).forEach(line => {
    const s = line.trim();
    if (!s || s.startsWith('#')) {
      if (s.startsWith('# NEXT_CITIZEN_TICKET_ID:')) {
        const v = parseInt(s.split(':').slice(1).join(':').trim(), 10);
        if (!isNaN(v)) nxt = Math.max(nxt, v);
      } else if (s.startsWith('# NEXT_OFFICIAL_CASE_ID:')) {
        const v = parseInt(s.split(':').slice(1).join(':').trim(), 10);
        if (!isNaN(v)) nxtCase = Math.max(nxtCase, v);
      } else if (s.startsWith('# NEXT_TICKET_ID:')) {
        const v = parseInt(s.split(':').slice(1).join(':').trim(), 10);
        if (!isNaN(v)) nxt = Math.max(nxt, v);
      } else if (s.startsWith('# citizen_ticket_id|official_ticket_id|')) {
        isDualFormat = true;
      }
      return;
    }
    const p = line.replace(/\r$/, '').split('|');
    if ((isDualFormat && p.length >= 14) || p.length >= 16) {
      const ctid = parseInt(p[0], 10);
      const otid = parseInt(p[1], 10);
      if (!isNaN(ctid) && !isNaN(otid)) {
        const priVal = parseInt(p[6], 10) || 0;
        const haz = isHazardPriority(priVal);
        const sev = (p.length > 16 && p[16]) ? normalizeSeverity(p[16], haz) : (haz ? 100 : 50);
        const pop = (p.length > 17 && parseInt(p[17], 10) > 0) ? parseInt(p[17], 10) : (haz ? 950 : 150);
        const rec = (p.length > 18 && parseInt(p[18], 10) > 0) ? parseInt(p[18], 10) : (haz ? 2 : 1);
        list.push({
          ticket_id: ctid,
          citizen_ticket_id: ctid,
          official_ticket_id: otid,
          citizen_id: parseInt(p[2], 10),
          village_id: parseInt(p[3], 10),
          dept_id: parseInt(p[4], 10),
          is_hazard: haz,
          severity: sev,
          affected_population: pop,
          recurrence_count: rec,
          priority: parseInt(p[6], 10),
          days_pending: parseInt(p[7], 10),
          assigned_official_id: parseInt(p[8], 10),
          status: p[9],
          submitted_at: p[10],
          resolved_at: p[11],
          rating: parseInt(p[12], 10) || 0,
          description: p[13],
          remarks: p[14] || '',
          feedback: p[15] || ''
        });
        nxt = Math.max(nxt, ctid + 1);
        nxtCase = Math.max(nxtCase, otid + 1);
      }
    } else if (p.length >= 13) {
      const tid = parseInt(p[0], 10);
      if (!isNaN(tid)) {
        const otid = 500 + (tid - 1000);
        list.push({
          ticket_id: tid,
          citizen_ticket_id: tid,
          official_ticket_id: otid,
          citizen_id: parseInt(p[1], 10),
          village_id: parseInt(p[2], 10),
          dept_id: parseInt(p[3], 10),
          is_hazard: parseInt(p[4], 10) !== 0,
          priority: parseInt(p[5], 10),
          days_pending: parseInt(p[6], 10),
          assigned_official_id: parseInt(p[7], 10),
          status: p[8],
          submitted_at: p[9],
          resolved_at: p[10],
          rating: parseInt(p[11], 10) || 0,
          description: p[12],
          remarks: p[13] || '',
          feedback: p[14] || ''
        });
        nxt = Math.max(nxt, tid + 1);
        nxtCase = Math.max(nxtCase, otid + 1);
      }
    }
  });
  return { grievances: list, nextTicketId: nxt, nextOfficialCaseId: nxtCase };
}

function parseHistoryTxt(text) {
  const list = [];
  String(text || '').split(/\r?\n/).forEach(line => {
    const s = line.trim();
    if (!s || s.startsWith('#')) return;
    const p = line.replace(/\r$/, '').split('|');
    if (p.length >= 4) {
      const tid = parseInt(p[0], 10);
      if (!isNaN(tid)) {
        list.push({ ticket_id: tid, action: p[1], actor: p[2], timestamp: p[3] });
      }
    }
  });
  return list;
}

function parseMasterRecordsTxt(text) {
  const rows = [];
  String(text || '').split(/\r?\n/).forEach(line => {
    const s = line.replace(/\r$/, '').trim();
    if (!s || s.startsWith('#')) return;
    const parts = s.split('|');
    if (parts.length >= 6) {
      rows.push({
        timestamp: parts[0].trim(),
        source: parts[1].trim(),
        recordType: parts[2].trim(),
        refId: parts[3].trim(),
        actor: parts[4].trim(),
        details: parts.slice(5).join('|').trim()
      });
    } else {
      rows.push({ timestamp: '', source: 'FILE', recordType: 'RAW', refId: '-', actor: 'System', details: s });
    }
  });
  return rows;
}

function serializeCitizensTxt(snapshot) {
  const lines = [
    '# CITIZEN REGISTRY',
    `# NEXT_CITIZEN_ID: ${snapshot.nextCitizenId}`,
    '# citizen_id|aadhaar|phone|active|name'
  ];
  snapshot.citizens.forEach(c => {
    lines.push(`${parseInt(c.id, 10)}|${sanitizePipes(c.aadhaar)}|${sanitizePipes(c.phone)}|${c.active !== false ? 1 : 0}|${sanitizePipes(c.name)}`);
  });
  return lines.join('\n') + '\n';
}

function serializeOfficialsTxt(snapshot) {
  const lines = [
    '# OFFICIAL ACCOUNTS REGISTRY',
    `# NEXT_OFFICIAL_ID: ${snapshot.nextOfficialId}`,
    '# official_id|username|password|dept_assigned|active|name'
  ];
  snapshot.officials.forEach(o => {
    const dept = (o.dept === undefined || o.dept === null) ? -1 : parseInt(o.dept, 10);
    lines.push(`${parseInt(o.id, 10)}|${sanitizePipes(o.username)}|${sanitizePipes(o.password)}|${dept}|${o.active ? 1 : 0}|${sanitizePipes(o.name)}`);
  });
  return lines.join('\n') + '\n';
}

function serializeGrievancesTxt(snapshot) {
  const lines = [
    '# GRIEVANCES DATABASE (Dual Ticket ID Architecture)',
    `# NEXT_CITIZEN_TICKET_ID: ${snapshot.nextTicketId}`,
    `# NEXT_OFFICIAL_CASE_ID: ${snapshot.nextOfficialCaseId || nextOfficialCaseId}`,
    '# citizen_ticket_id|official_ticket_id|citizen_id|village_id|dept_id|is_hazard|priority|days_pending|assigned_official_id|status|submitted_at|resolved_at|rating|description|remarks|feedback|severity|affected_population|recurrence_count'
  ];
  snapshot.grievances.forEach(g => {
    const ctid = parseInt(g.citizen_ticket_id || g.ticket_id, 10);
    const otid = parseInt(g.official_ticket_id || (500 + (ctid - 1000)), 10);
    const aoid = (g.assigned_official_id === undefined || g.assigned_official_id === null) ? -1 : parseInt(g.assigned_official_id, 10);
    const priVal = parseInt(g.priority, 10) || 0;
    const isHaz = isHazardPriority(priVal);
    const sev = normalizeSeverity(g.severity, isHaz);
    const pop = parseInt(g.affected_population, 10) || (isHaz ? 950 : 150);
    const rec = parseInt(g.recurrence_count, 10) || (isHaz ? 2 : 1);
    lines.push(
      `${ctid}|${otid}|${parseInt(g.citizen_id, 10)}|${parseInt(g.village_id, 10)}|${parseInt(g.dept_id, 10)}|` +
      `${isHaz ? 1 : 0}|${priVal}|${parseInt(g.days_pending, 10)}|${aoid}|` +
      `${sanitizePipes(g.status)}|${sanitizePipes(g.submitted_at || '')}|${sanitizePipes(g.resolved_at || '')}|${parseInt(g.rating || 0, 10)}|` +
      `${sanitizePipes(g.description)}|${sanitizePipes(g.remarks || '')}|${sanitizePipes(g.feedback || '')}|${sev}|${pop}|${rec}`
    );
  });
  return lines.join('\n') + '\n';
}

function serializeHistoryTxt(snapshot) {
  const lines = [
    '# ACTION / AUDIT HISTORY LOG (Most recent on top)',
    '# ticket_id|action|actor|timestamp'
  ];
  snapshot.history.forEach(h => {
    lines.push(`${parseInt(h.ticket_id, 10)}|${sanitizePipes(h.action)}|${sanitizePipes(h.actor)}|${sanitizePipes(h.timestamp || '')}`);
  });
  return lines.join('\n') + '\n';
}

function formatMasterLogEntry(item) {
  const ts = sanitizePipes(item.timestamp || nowTs());
  const src = sanitizePipes(item.source || 'WEB').padEnd(8, ' ');
  const rtype = sanitizePipes(item.recordType || 'RECORD').padEnd(18, ' ');
  const ref = ('#' + sanitizePipes(String(item.refId ?? 0))).padEnd(7, ' ');
  const act = sanitizePipes(item.actor || 'System').padEnd(18, ' ');
  const det = sanitizePipes(item.details || '');
  return `${ts} | ${src} | ${rtype} | ${ref} | ${act} | ${det}`;
}

function refreshRawTxtCacheFromSnapshot() {
  const snap = getCurrentSnapshot();
  rawTxtFiles['citizens.txt'] = serializeCitizensTxt(snap);
  rawTxtFiles['officials.txt'] = serializeOfficialsTxt(snap);
  rawTxtFiles['grievances.txt'] = serializeGrievancesTxt(snap);
  rawTxtFiles['history.txt'] = serializeHistoryTxt(snap);
}

function getCurrentSnapshot() {
  return {
    citizens: getCitizens(),
    officials: getOfficials(),
    grievances: getGrievances(),
    history: getHistory(),
    nextCitizenId,
    nextOfficialId,
    nextTicketId,
    nextOfficialCaseId
  };
}

function updateFolderSyncBadges() {
  const topBadge = document.getElementById('adm-sync-status');
  const noteBadge = document.getElementById('adm-folder-sync-note');
  const pending = LS.get('gms_pending_appends', []);
  const mCnt = masterEntriesCount || masterRecords.length;
  if (folderSyncMode === 'bridge' || folderSyncMode === 'fs-api') {
    const modeTxt = folderSyncMode === 'bridge' ? '🟢 Live Folder Append Active' : '🟢 Local Folder Handle Synced';
    const label = mCnt > 0 ? `🟢 Folder Archive Synced (${mCnt} records)` : '🟢 Folder Archive Synced';
    if (topBadge) {
      topBadge.textContent = modeTxt;
      topBadge.style.cssText = 'background:#dcfce7;color:#166534;border-color:#86efac;';
    }
    if (noteBadge) {
      noteBadge.textContent = label;
      noteBadge.style.cssText = 'background:#dcfce7;color:#166534;border-color:#86efac;';
    }
  } else {
    const qNote = pending.length ? ` · ${pending.length} queued` : '';
    const srcLabel = folderSyncMode === 'static-txt' ? '🔵 HTTP .txt Read-Only' : `🟡 Local Session${qNote}`;
    if (topBadge) {
      topBadge.textContent = srcLabel;
      topBadge.style.cssText = 'background:#fef3c7;color:#92400e;border-color:#fcd34d;';
    }
    if (noteBadge) {
      noteBadge.textContent = folderSyncMode === 'static-txt'
        ? `🔵 Loaded from .txt (${mCnt} master lines) · Run portal_server.py for write-back`
        : `🟡 Local Session Active (Run portal_server.py for live .txt sync${qNote})`;
      noteBadge.style.cssText = 'background:#fef3c7;color:#92400e;border-color:#fcd34d;';
    }
  }
}

async function applyParsedFilesMap(fileTextMap, modeName) {
  let loadedAny = false;
  if (typeof fileTextMap['citizens.txt'] === 'string') {
    const p = parseCitizensTxt(fileTextMap['citizens.txt']);
    if (p.citizens.length) {
      saveCitizens(p.citizens);
      nextCitizenId = Math.max(p.nextCitizenId, ...p.citizens.map(c => c.id + 1), 1);
      rawTxtFiles['citizens.txt'] = fileTextMap['citizens.txt'];
      loadedAny = true;
    }
  }
  if (typeof fileTextMap['officials.txt'] === 'string') {
    const p = parseOfficialsTxt(fileTextMap['officials.txt']);
    if (p.officials.length) {
      saveOfficials(p.officials);
      nextOfficialId = Math.max(p.nextOfficialId, ...p.officials.map(o => o.id + 1), 101);
      rawTxtFiles['officials.txt'] = fileTextMap['officials.txt'];
      loadedAny = true;
    }
  }
  if (typeof fileTextMap['grievances.txt'] === 'string') {
    const p = parseGrievancesTxt(fileTextMap['grievances.txt']);
    if (p.grievances.length) {
      saveGrievances(p.grievances);
      nextTicketId = Math.max(p.nextTicketId, ...p.grievances.map(g => g.ticket_id + 1), 1001);
      nextOfficialCaseId = Math.max(p.nextOfficialCaseId || 501, ...p.grievances.map(g => (g.official_ticket_id || 500) + 1), 501);
      rawTxtFiles['grievances.txt'] = fileTextMap['grievances.txt'];
      loadedAny = true;
    }
  }
  if (typeof fileTextMap['history.txt'] === 'string') {
    const h = parseHistoryTxt(fileTextMap['history.txt']);
    saveHistory(h);
    rawTxtFiles['history.txt'] = fileTextMap['history.txt'];
    loadedAny = true;
  }
  if (typeof fileTextMap['panchayat_records.txt'] === 'string') {
    masterRecords = parseMasterRecordsTxt(fileTextMap['panchayat_records.txt']);
    masterEntriesCount = masterRecords.length;
    LS.set('gms_master_record_log', masterRecords.slice(-1000));
    rawTxtFiles['panchayat_records.txt'] = fileTextMap['panchayat_records.txt'];
    loadedAny = true;
  }
  if ('admin_device.key' in fileTextMap) {
    adminKeyBound = Boolean(fileTextMap['admin_device.key']);
  }
  if (loadedAny) {
    folderSyncMode = modeName;
    folderSyncConnected = (modeName === 'fs-api' || modeName === 'bridge');
    persistIds();
    LS.set('gms_db_version', BASELINE_DB_VERSION);
  }
  return loadedAny;
}

async function readTxtFilesFromDirHandle(dirHandle) {
  const map = {};
  for (const fname of ['citizens.txt', 'officials.txt', 'grievances.txt', 'history.txt', 'panchayat_records.txt']) {
    try {
      const fh = await dirHandle.getFileHandle(fname, { create: false });
      const f = await fh.getFile();
      map[fname] = await f.text();
    } catch (e) { /* File optional until created */ }
  }
  try {
    await dirHandle.getFileHandle('admin_device.key', { create: false });
    map['admin_device.key'] = true;
  } catch (e) {
    map['admin_device.key'] = false;
  }
  return map;
}

async function writeSnapshotToDirHandle(dirHandle, entriesToAppend) {
  const snap = getCurrentSnapshot();
  const pairs = [
    ['citizens.txt',   serializeCitizensTxt(snap)],
    ['officials.txt',  serializeOfficialsTxt(snap)],
    ['grievances.txt', serializeGrievancesTxt(snap)],
    ['history.txt',    serializeHistoryTxt(snap)]
  ];
  for (const [fname, content] of pairs) {
    const fh = await dirHandle.getFileHandle(fname, { create: true });
    const w = await fh.createWritable();
    await w.write(content);
    await w.close();
    rawTxtFiles[fname] = content;
  }
  if (entriesToAppend && entriesToAppend.length) {
    const mfh = await dirHandle.getFileHandle('panchayat_records.txt', { create: true });
    const existingFile = await mfh.getFile();
    let existing = await existingFile.text();
    if (!existing.trim()) {
      existing = '# ============================================================================\n' +
        '# RURAL PUBLIC SERVICE REQUEST & GRIEVANCE MANAGEMENT SYSTEM\n' +
        '# Master Append-Only Record Ledger (panchayat_records.txt)\n' +
        '# Format: TIMESTAMP | SOURCE | RECORD_TYPE | ID | ACTOR | DETAILS\n' +
        '# Note  : New actions and records are strictly appended; prior lines persist.\n' +
        '# ============================================================================\n';
    } else if (!existing.endsWith('\n')) {
      existing += '\n';
    }
    const appendedText = entriesToAppend.map(formatMasterLogEntry).join('\n') + '\n';
    const mw = await mfh.createWritable();
    await mw.write(existing + appendedText);
    await mw.close();
    rawTxtFiles['panchayat_records.txt'] = existing + appendedText;
    masterRecords = parseMasterRecordsTxt(rawTxtFiles['panchayat_records.txt']);
    masterEntriesCount = masterRecords.length;
  }
}

async function flushPendingAppends(origin = activeBridgeOrigin) {
  const pending = LS.get('gms_pending_appends', []);
  const dirty = LS.get('gms_dirty_snapshot', false);
  if (!pending.length && !dirty) return true;
  try {
    const payload = { appendEntries: pending };
    if (dirty) payload.snapshot = getCurrentSnapshot();
    else payload.appendOnly = true;
    const res = await fetch(`${origin}/api/append`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      const data = await res.json();
      LS.set('gms_pending_appends', []);
      LS.set('gms_dirty_snapshot', false);
      if (typeof data.masterEntriesCount === 'number') {
        masterEntriesCount = data.masterEntriesCount;
      }
      return true;
    }
  } catch (e) { /* Stay silent offline */ }
  return false;
}

async function syncStateFromFolder(manualClick = false) {
  if (isSyncingFolder) return;
  isSyncingFolder = true;
  try {
    /* 1. Try local Python bridge (current HTTP origin or localhost:8765) */
    for (const origin of getBridgeCandidates()) {
      try {
        await flushPendingAppends(origin);
        const res = await fetch(`${origin}/api/state`, { cache: 'no-store' });
        if (!res.ok) continue;
        const data = await res.json();
        if (!data || !data.connected) continue;

        activeBridgeOrigin = origin;
        folderSyncMode = 'bridge';
        folderSyncConnected = true;
        masterEntriesCount = data.masterEntriesCount || 0;
        adminKeyBound = Boolean(data.adminKeyBound);
        fileStatsState = Array.isArray(data.fileStats) ? data.fileStats : [];
        if (Array.isArray(data.masterRecords)) {
          masterRecords = data.masterRecords;
          LS.set('gms_master_record_log', masterRecords.slice(-1000));
        }

        if (data.hasData) {
          saveCitizens(data.citizens || []);
          saveOfficials(data.officials || []);
          saveGrievances(data.grievances || []);
          saveHistory(data.history || []);
          if (data.nextCitizenId)      nextCitizenId      = data.nextCitizenId;
          if (data.nextOfficialId)     nextOfficialId     = data.nextOfficialId;
          if (data.nextTicketId)       nextTicketId       = data.nextTicketId;
          if (data.nextOfficialCaseId) nextOfficialCaseId = data.nextOfficialCaseId;
          persistIds();
          LS.set('gms_db_version', BASELINE_DB_VERSION);
        }
        refreshRawTxtCacheFromSnapshot();

        renderOverview();
        if (currentCitizen) renderMyGrievances();
        if (currentOfficial) renderOfficialDash();
        if (currentAdmin) renderAdminDash();
        updateFolderSyncBadges();
        if (manualClick) toast('Synced all 5 .txt databases from local bridge');
        return;
      } catch (e) { /* Try next candidate */ }
    }

    /* 2. Try File System Access API folder handle if user linked folder */
    if (txtDirHandle) {
      try {
        const dirty = LS.get('gms_dirty_snapshot', false);
        const pending = LS.get('gms_pending_appends', []);
        if (dirty || pending.length) {
          await writeSnapshotToDirHandle(txtDirHandle, pending);
          LS.set('gms_pending_appends', []);
          LS.set('gms_dirty_snapshot', false);
        } else {
          const map = await readTxtFilesFromDirHandle(txtDirHandle);
          await applyParsedFilesMap(map, 'fs-api');
        }
        renderOverview();
        if (currentCitizen) renderMyGrievances();
        if (currentOfficial) renderOfficialDash();
        if (currentAdmin) renderAdminDash();
        updateFolderSyncBadges();
        if (manualClick) toast('Reloaded all .txt files from linked folder');
        return;
      } catch (e) { /* Handle expired or unavailable */ }
    }

    /* 3. Try direct static .txt HTTP fetch (e.g. Live Server / python -m http.server) */
    if (window.location.protocol.startsWith('http')) {
      const map = {};
      for (const fn of ['citizens.txt', 'officials.txt', 'grievances.txt', 'history.txt', 'panchayat_records.txt']) {
        try {
          const r = await fetch(`./${fn}`, { cache: 'no-store' });
          if (r.ok) map[fn] = await r.text();
        } catch (e) {}
      }
      if (await applyParsedFilesMap(map, 'static-txt')) {
        renderOverview();
        if (currentCitizen) renderMyGrievances();
        if (currentOfficial) renderOfficialDash();
        if (currentAdmin) renderAdminDash();
        updateFolderSyncBadges();
        if (manualClick) toast('Loaded project .txt files via HTTP');
        return;
      }
    }

    /* 4. Offline browser mode fallback */
    folderSyncConnected = false;
    if (folderSyncMode !== 'imported-txt') folderSyncMode = 'offline-seed';
    refreshRawTxtCacheFromSnapshot();
    updateFolderSyncBadges();
    if (manualClick) {
      toast('Local server offline — run "python portal_server.py" to connect .txt files', 'info');
    }
  } finally {
    isSyncingFolder = false;
  }
}

function appendBatchRecordEvents(items) {
  if (!items || !items.length) return;
  const ts = nowTs();
  const formatted = items.map(it => ({
    timestamp: ts,
    source: folderSyncMode === 'fs-api' ? 'WEB/FS' : 'WEB',
    recordType: it.recordType || 'RECORD',
    refId: it.refId ?? 0,
    actor: it.actor || 'System',
    details: it.details || ''
  }));

  /* Append to durable in-browser master journal as well */
  const log = LS.get('gms_master_record_log', []);
  log.push(...formatted);
  LS.set('gms_master_record_log', log.slice(-1000));
  masterRecords = [...(masterRecords || []), ...formatted];
  masterEntriesCount = Math.max(masterEntriesCount + formatted.length, masterRecords.length);
  refreshRawTxtCacheFromSnapshot();
  if (rawTxtFiles['panchayat_records.txt']) {
    rawTxtFiles['panchayat_records.txt'] += formatted.map(formatMasterLogEntry).join('\n') + '\n';
  }
  renderOverview();

  if (folderSyncMode === 'fs-api' && txtDirHandle) {
    writeSnapshotToDirHandle(txtDirHandle, formatted)
      .then(() => { updateFolderSyncBadges(); if (currentAdmin) { renderAdminMasterLog(); } })
      .catch(() => {
        const pending = LS.get('gms_pending_appends', []);
        pending.push(...formatted);
        LS.set('gms_pending_appends', pending.slice(-500));
        LS.set('gms_dirty_snapshot', true);
        updateFolderSyncBadges();
      });
    return;
  }

  fetch(`${activeBridgeOrigin}/api/append`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      appendEntries: formatted,
      snapshot: getCurrentSnapshot()
    })
  }).then(async res => {
    if (!res.ok) throw new Error('Sync failed');
    const data = await res.json();
    folderSyncMode = 'bridge';
    folderSyncConnected = true;
    if (typeof data.masterEntriesCount === 'number') {
      masterEntriesCount = data.masterEntriesCount;
    }
    updateFolderSyncBadges();
    if (currentAdmin) {
      renderAdminMasterLog();
    }
  }).catch(() => {
    const pending = LS.get('gms_pending_appends', []);
    pending.push(...formatted);
    LS.set('gms_pending_appends', pending.slice(-500));
    LS.set('gms_dirty_snapshot', true);
    folderSyncConnected = false;
    updateFolderSyncBadges();
  });
}

function appendRecordEvent(recordType, refId, actor, details) {
  appendBatchRecordEvents([{ recordType, refId, actor, details }]);
}

function renderAdminMasterLog() {
  const countEl = document.getElementById('adm-masterlog-count');
  const tbody = document.getElementById('adm-masterlog-tbody');
  const qEl = document.getElementById('adm-masterlog-search');
  if (!tbody) return;
  const all = (masterRecords && masterRecords.length) ? masterRecords : LS.get('gms_master_record_log', []);
  const q = qEl ? qEl.value.trim().toLowerCase() : '';
  const filtered = q ? all.filter(r =>
    (r.timestamp || '').toLowerCase().includes(q) ||
    (r.source || '').toLowerCase().includes(q) ||
    (r.recordType || '').toLowerCase().includes(q) ||
    String(r.refId || '').toLowerCase().includes(q) ||
    (r.actor || '').toLowerCase().includes(q) ||
    (r.details || '').toLowerCase().includes(q)
  ) : all;
  if (countEl) countEl.textContent = `Showing ${filtered.length} of ${all.length} Master Entries`;
  tbody.innerHTML = [...filtered].reverse().map(r => `<tr>
    <td style="font-size:.73rem;white-space:nowrap;color:var(--muted);">${r.timestamp || '—'}</td>
    <td><span class="badge badge-progress" style="font-size:.68rem;">${r.source || '—'}</span></td>
    <td><code style="font-size:.73rem;color:var(--accent2);font-weight:700;">${r.recordType || '—'}</code></td>
    <td><strong>${String(r.refId || '').startsWith('#') ? r.refId : '#' + r.refId}</strong></td>
    <td style="font-size:.78rem;">${r.actor || '—'}</td>
    <td style="font-size:.77rem;color:var(--muted2);">${r.details || '—'}</td>
  </tr>`).join('') || '<tr><td colspan="6" style="color:var(--muted);text-align:center;">No master ledger entries loaded yet</td></tr>';
}

function renderMasterLedger() {
  const C = getCitizens();
  const G = getGrievances();

  /* Status Filter Chips (Moved from Overview to Admin Grievance Register) */
  const filtersEl = document.getElementById('ledger-filters');
  if (filtersEl) {
    const statuses = ['all', 'Pending', 'In Progress', 'Escalated', 'Resolved'];
    filtersEl.innerHTML = statuses.map(s =>
      `<span class="filter-chip ${ledgerFilter === s ? 'active-chip' : ''}"
             onclick="ledgerFilter='${s}';renderMasterLedger()">
         ${s === 'all' ? 'All' : s} (${s === 'all' ? G.length : G.filter(g => g.status === s).length})
       </span>`
    ).join('');
  }

  const cMap = {};
  C.forEach(c => cMap[c.id] = c.name);
  const qEl = document.getElementById('adm-ledger-search');
  const q = qEl ? qEl.value.trim().toLowerCase() : '';
  const filtered = G.filter(g => {
    if (ledgerFilter !== 'all' && g.status !== ledgerFilter) return false;
    if (!q) return true;
    const citName = (cMap[g.citizen_id] || String(g.citizen_id)).toLowerCase();
    return String(g.ticket_id).includes(q) ||
           String(g.official_ticket_id || '').includes(q) ||
           `ct-${g.ticket_id}`.includes(q) ||
           `off-${g.official_ticket_id || ''}`.includes(q) ||
           citName.includes(q) ||
           VILLAGES[g.village_id].toLowerCase().includes(q) ||
           DEPARTMENTS[g.dept_id].toLowerCase().includes(q) ||
           (g.status || '').toLowerCase().includes(q) ||
           (g.description || '').toLowerCase().includes(q);
  });

  const countEl = document.getElementById('adm-ledger-count');
  if (countEl) {
    countEl.textContent = `📋 Showing ${filtered.length} of ${G.length} Tickets (${G.filter(g=>g.status!=='Resolved').length} Active · ${G.filter(g=>g.status==='Resolved').length} Resolved)`;
  }
  const tbody = document.getElementById('adm-master-ledger-tbody');
  if (!tbody) return;
  tbody.innerHTML = [...filtered].reverse().map(g => {
    const otid = g.official_ticket_id || (500 + Math.max(1, g.ticket_id - 1000));
    return `
    <tr>
      <td><strong>CT-${g.ticket_id}</strong><br><small style="color:var(--accent);font-weight:600;">OFF-${otid}</small></td>
      <td>${cMap[g.citizen_id] || g.citizen_id}</td>
      <td><span class="village-chip">${VILLAGES[g.village_id]}</span></td>
      <td><span class="dept-chip">${DEPARTMENTS[g.dept_id]}</span></td>
      <td>${priPill(g.priority)}</td>
      <td>${g.days_pending}</td>
      <td>${hazardBadgeHtml(isHazardPriority(g.priority))}</td>
      <td>${statusBadge(g.status)}</td>
      <td style="font-size:.72rem;color:var(--muted);white-space:nowrap;">${g.submitted_at || '—'}</td>
      <td style="max-width:250px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${(g.description||'').replace(/"/g,'&quot;')}">${g.description}</td>
      <td>${g.rating > 0 ? starsHtml(g.rating) : '<span style="color:var(--muted)">—</span>'}</td>
    </tr>
  `; }).join('') || '<tr><td colspan="11" style="color:var(--muted);text-align:center">No matching grievances recorded</td></tr>';
  renderEscalatedTables(G);
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   BOOT
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
renderOverview();
syncStateFromFolder();

/* Hidden admin portal access via ?sys-admin, #sys-admin, or Ctrl+Shift+A */
(function initHiddenAdminAccess() {
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.has('sys-admin') || window.location.hash === '#sys-admin') {
    switchTab('admin');
  }
  document.addEventListener('keydown', e => {
    if (e.ctrlKey && e.shiftKey && e.key && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      switchTab('admin');
    }
  });
})();
