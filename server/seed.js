// Demo data so the app can be explored immediately. Everything here is fictional.
// Run: npm run seed -- --reset   (wipes the database first)
import fs from 'node:fs';
import { config } from './config.js';
import { openDb, closeDb, get, all, insert, run, tx, today, addDays, nextCode, getSettings } from './db.js';
import { hashPassword } from './lib/auth.js';
import { statusForCheckIn } from './modules/attendance.js';
import { recomputeProjectProgress } from './modules/projects.js';

export const DEMO_PASSWORD = 'Demo@12345';

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

export function seed({ reset = false, quiet = false } = {}) {
  if (reset) {
    closeDb();
    for (const f of [config.dbFile, config.dbFile + '-wal', config.dbFile + '-shm']) fs.rmSync(f, { force: true });
    openDb();
  }
  if (get('SELECT id FROM users LIMIT 1')) {
    if (!quiet) console.log('Database already has users. Use `npm run seed -- --reset` to wipe and reseed.');
    return false;
  }
  const rand = rng(42);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const t0 = today();
  const pw = hashPassword(DEMO_PASSWORD);
  const ts = (date, time = '10:00') => `${date} ${time}:00`;

  tx(() => {
    run("INSERT INTO settings (key, value) VALUES ('company_name', 'Northwind Studio') ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    const D = {};
    for (const [name, slug, desc] of [
      ['Management / Administration', 'management', 'Leadership, finance and operations'],
      ['Video Editors', 'video-editors', 'Video editing and post-production'],
      ['Graphic Designers', 'graphic-designers', 'Brand, social and print design'],
      ['Drivers', 'drivers', 'Transport for crew, equipment and deliveries'],
      ['Social Media Managers', 'social-media', 'Content calendars and community'],
      ['Marketing Team', 'marketing', 'Campaigns, ads and client growth']
    ]) D[slug] = insert('departments', { name, slug, description: desc });

    const people = [
      ['Amina Qureshi', 'management', 'Founder & CEO', 'super_admin', 'admin@northwind.test', 0],
      ['Bilal Ahmed', 'management', 'Operations Manager', 'manager', 'manager@northwind.test', 1],
      ['Sara Khan', 'video-editors', 'Lead Video Editor', 'dept_manager', 'sara@northwind.test', 1],
      ['Omar Farooq', 'video-editors', 'Video Editor', 'employee', 'omar@northwind.test', 2],
      ['Hina Malik', 'video-editors', 'Junior Video Editor', 'employee', 'hina@northwind.test', 2],
      ['Zain Raza', 'graphic-designers', 'Senior Graphic Designer', 'employee', 'zain@northwind.test', 1],
      ['Ali Hassan', 'drivers', 'Driver', 'employee', 'ali@northwind.test', 1],
      ['Mehwish Iqbal', 'social-media', 'Social Media Manager', 'employee', 'mehwish@northwind.test', 1],
      ['Usman Tariq', 'marketing', 'Marketing Executive', 'employee', 'usman@northwind.test', 1]
    ];
    const E = {}, U = {};
    const managerOf = { 0: null, 1: 0, 2: 1, 3: 2, 4: 2, 5: 1, 6: 1, 7: 1, 8: 1 };
    people.forEach(([name, dept, title, role, email], i) => {
      const id = insert('employees', {
        code: nextCode('EMP'), full_name: name, email, phone: `+92 300 ${String(1000000 + i * 137731).slice(0, 7)}`, department_id: D[dept],
        designation: title, joining_date: addDays(t0, -900 + i * 70), employment_type: i === 4 ? 'intern' : 'full_time',
        salary: [450000, 260000, 210000, 140000, 60000, 170000, 70000, 120000, 115000][i], status: 'active',
        drive_url: `https://drive.google.com/drive/folders/demo-employee-${i + 1}`
      });
      E[i] = id;
      U[i] = insert('users', { email, password_hash: pw, role, employee_id: id, must_change_password: 0, last_login_at: ts(addDays(t0, -1), '09:40') });
    });
    people.forEach((_, i) => { if (managerOf[i] !== null) run('UPDATE employees SET manager_id = ? WHERE id = ?', E[managerOf[i]], E[i]); });
    run('UPDATE departments SET head_id = ? WHERE id = ?', E[0], D.management);
    run('UPDATE departments SET head_id = ? WHERE id = ?', E[2], D['video-editors']);
    run('UPDATE departments SET head_id = ? WHERE id = ?', E[5], D['graphic-designers']);
    for (const slug of ['video-editors', 'graphic-designers', 'drivers', 'social-media', 'marketing']) run('INSERT INTO user_departments (user_id, department_id) VALUES (?, ?)', U[1], D[slug]);

    // Clients
    const clientRows = [
      ['Saffron Bistro', 'Nadia Hussain', 'Restaurant', 'active'],
      ['Peak Fitness Club', 'Kamran Ali', 'Fitness', 'active'],
      ['Indus Real Estate', 'Fahad Mirza', 'Real estate', 'active'],
      ['Lumen Skincare', 'Ayesha Siddiqui', 'E-commerce / beauty', 'active'],
      ['Crescent Motors', 'Imran Sheikh', 'Automotive', 'lead']
    ];
    const C = clientRows.map(([company, contact, type, status], i) => insert('clients', {
      code: nextCode('CLI'), company_name: company, contact_person: contact, email: `${contact.split(' ')[0].toLowerCase()}@${company.split(' ')[0].toLowerCase()}.example`,
      phone: `+92 321 55${String(10000 + i * 3911).slice(0, 5)}`, business_type: type, manager_id: E[1], status, notes: i === 0 ? 'Prefers WhatsApp updates. Monthly retainer.' : null
    }));

    // Projects
    const projectRows = [
      ['Saffron — Monthly Social Retainer', 0, 'social-media', 7, -40, 20, 'high', 'active'],
      ['Peak Fitness — Ramadan Campaign Videos', 1, 'video-editors', 2, -25, 6, 'urgent', 'active'],
      ['Indus — Property Walkthrough Series', 2, 'video-editors', 2, -15, 30, 'medium', 'active'],
      ['Lumen — Brand Refresh & Launch Kit', 3, 'graphic-designers', 5, -30, 12, 'high', 'active'],
      ['Lumen — Meta Ads Q4', 3, 'marketing', 8, -20, 25, 'medium', 'active'],
      ['Crescent Motors — Pitch Deck', 4, 'graphic-designers', 5, -60, -35, 'low', 'completed']
    ];
    const P = projectRows.map(([name, ci, dept, mgr, start, end, pri, status]) => insert('projects', {
      code: nextCode('PRJ'), client_id: C[ci], name, description: `Deliverables and timeline for ${name.split('—')[1]?.trim() || name}.`, department_id: D[dept], manager_id: E[mgr],
      start_date: addDays(t0, start), deadline: addDays(t0, end), priority: pri, status, progress_mode: 'auto',
      drive_url: `https://drive.google.com/drive/folders/demo-project-${name.length}`, created_by: U[1]
    }));
    const members = [[0, [7, 5, 3]], [1, [2, 3, 4, 6]], [2, [2, 4, 6]], [3, [5, 8]], [4, [8, 5, 7]], [5, [5]]];
    for (const [pi, emps] of members) for (const ei of emps) run('INSERT INTO project_members (project_id, employee_id) VALUES (?, ?)', P[pi], E[ei]);

    // Tasks
    const taskTitles = {
      0: ['Draft November content calendar', 'Write captions for week 2', 'Schedule Instagram reels', 'Monthly analytics summary', 'Reply to DMs backlog', 'Story highlight covers'],
      1: ['Storyboard hero video', 'Shoot day call sheet', 'Edit 30s teaser', 'Colour grade final cut', 'Export vertical cut-downs', 'Subtitle pass (EN/UR)'],
      2: ['Shot list for DHA villa', 'Edit walkthrough episode 1', 'Drone footage selects', 'Music licensing check', 'Edit walkthrough episode 2'],
      3: ['Moodboard & palette options', 'Logo refinement round 2', 'Packaging label artwork', 'Brand guidelines PDF', 'Launch social templates'],
      4: ['Audience research', 'Ad copy variations', 'Creative brief for static ads', 'Set up conversion tracking', 'Weekly performance report'],
      5: ['Pitch deck design', 'Final export & handover']
    };
    const assigneeFor = { 0: [7, 7, 7, 7, 7, 5], 1: [2, 6, 3, 2, 4, 4], 2: [2, 3, 6, 4, 3], 3: [5, 5, 5, 5, 8], 4: [8, 8, 5, 8, 8], 5: [5, 5] };
    const taskIds = [];
    for (const [pi, titles] of Object.entries(taskTitles)) {
      titles.forEach((title, k) => {
        const created = addDays(t0, -30 + k * 4 + Number(pi));
        const deadline = pi === '5' ? addDays(t0, -40 + k * 4) : addDays(t0, -12 + k * 6 + Number(pi) * 2);
        let status;
        if (pi === '5') status = 'completed';
        else if (deadline < addDays(t0, -6)) status = rand() < 0.8 ? 'completed' : 'in_progress';
        else if (deadline < t0) status = pick(['completed', 'completed', 'in_progress', 'under_review', 'blocked']);
        else status = pick(['not_started', 'in_progress', 'in_progress', 'under_review', 'on_hold']);
        const completedAt = status === 'completed' ? ts(rand() < 0.75 ? addDays(deadline, -Math.floor(rand() * 3)) : addDays(deadline, 1 + Math.floor(rand() * 3)), '16:30') : null;
        const tid = insert('tasks', {
          code: nextCode('TSK'), title, description: `${title} for ${projectRows[pi][0]}.`, project_id: P[pi], client_id: C[projectRows[pi][1]],
          department_id: D[projectRows[pi][2]], priority: pick(['low', 'medium', 'medium', 'high', 'urgent']), status, start_date: created, deadline,
          progress: status === 'completed' ? 100 : status === 'not_started' ? 0 : 20 + Math.floor(rand() * 60), completed_at: completedAt && completedAt > ts(t0, '23:59') ? ts(t0, '11:00') : completedAt,
          created_by: U[1], created_at: ts(created, '09:15'), updated_at: ts(addDays(created, 2), '12:00')
        });
        run('INSERT INTO task_assignees (task_id, employee_id) VALUES (?, ?)', tid, E[assigneeFor[pi][k]]);
        taskIds.push({ id: tid, emp: assigneeFor[pi][k], project: P[pi], status, title });
      });
    }
    const someTask = taskIds.find(t => t.status === 'under_review');
    if (someTask) {
      insert('comments', { entity: 'task', entity_id: someTask.id, user_id: U[someTask.emp], body: 'Uploaded the draft to the project Drive folder — ready for a look.', created_at: ts(addDays(t0, -1), '15:10') });
      insert('comments', { entity: 'task', entity_id: someTask.id, user_id: U[1], body: 'Thanks! Reviewing this afternoon.', created_at: ts(addDays(t0, -1), '16:02') });
    }

    // Videos and designs with submission history
    const videoRows = [
      ['Ramadan hero film 60s', 1, 'Brand film', 3, -14, 2, 2, 'pending'],
      ['Teaser 15s vertical', 1, 'Reel / Short', 4, -10, -1, 1, 'changes_requested'],
      ['Gym tour walkthrough', 1, 'Walkthrough', 3, -20, -6, 1, 'approved_delivered'],
      ['DHA villa episode 1', 2, 'Property tour', 4, -12, 4, 2, 'approved'],
      ['DHA villa episode 2', 2, 'Property tour', 3, -4, 9, 0, 'editing'],
      ['Client testimonial — Peak', 1, 'Testimonial', 4, -2, 12, 0, 'not_started'],
      ['Saffron chef reel', 0, 'Reel / Short', 3, -9, -2, 3, 'approved_delivered'],
      ['Lumen launch teaser', 3, 'Product video', 4, -6, 5, 1, 'pending'],
      ['Indus drone montage', 2, 'Promo', 3, -18, -3, 1, 'internal_review']
    ];
    const designRows = [
      ['Lumen logo — final', 3, 'Logo', -25, -10, 2, 'approved_delivered'],
      ['Lumen label front/back', 3, 'Packaging', -12, 3, 1, 'pending'],
      ['Saffron weekly post set', 0, 'Social post', -5, 1, 1, 'changes_requested'],
      ['Peak Ramadan poster', 1, 'Poster / print', -8, -1, 1, 'approved'],
      ['Meta ad statics x6', 4, 'Ad creative', -3, 6, 0, 'editing'],
      ['Brand guideline PDF', 3, 'Brand guidelines', -2, 10, 0, 'not_started'],
      ['Crescent pitch deck', 5, 'Presentation', -55, -38, 1, 'approved_delivered']
    ];
    const mkCreative = (kind, title, pi, category, assigneeIdx, assignedOff, deadlineOff, revisions, state) => {
      const assigned = addDays(t0, assignedOff);
      let production = 'not_started', approval = 'not_submitted', final = null, delivery = null, feedback = null;
      const subs = [];
      for (let rev = 1; rev <= revisions; rev++) {
        const minD = (a, b) => (a < b ? a : b);
        const subDate = minD(addDays(assigned, rev * 2), t0);
        const decidedDate = minD(addDays(subDate, 1), t0);
        const last = rev === revisions;
        let decision = 'changes_requested', fb = pick(['Tighten the intro and lift the music under dialogue.', 'Logo too small on end card; brighten skin tones.', 'Swap the second shot, client prefers the wide angle.', 'Colours feel off-brand — use the approved palette.']);
        if (last) {
          if (state === 'pending') { decision = null; fb = null; }
          else if (state === 'changes_requested') decision = 'changes_requested';
          else { decision = 'approved'; fb = 'Looks great — approved.'; }
        }
        subs.push({ revision: rev, preview_url: `https://drive.google.com/file/d/demo-${kind}-${title.length}-${rev}/view`, note: rev === 1 ? 'First cut for review.' : `Revision ${rev}: addressed feedback.`, submitted_at: ts(subDate, '08:20'), decision, feedback: fb, decided_at: decision ? ts(decidedDate, '09:00') : null });
        if (last) feedback = fb;
      }
      if (state === 'pending') { production = 'submitted_for_approval'; approval = 'pending'; }
      else if (state === 'changes_requested') { production = 'revision_required'; approval = 'changes_requested'; }
      else if (state === 'approved') { production = 'approved'; approval = 'approved'; final = subs.at(-1).preview_url; }
      else if (state === 'approved_delivered') { production = 'delivered'; approval = 'approved'; final = subs.at(-1).preview_url; delivery = addDays(t0, Math.min(-1, deadlineOff)); }
      else production = state;
      const id = insert('creatives', {
        kind, code: nextCode(kind === 'video' ? 'VID' : 'DSG'), client_id: C[projectRows[pi][1]], project_id: P[pi], title, category, assignee_id: E[assigneeIdx],
        assigned_date: assigned, deadline: addDays(t0, deadlineOff), brief: `Brief: ${title}. Follow the client brand kit in the project Drive folder.`,
        raw_url: kind === 'video' ? `https://drive.google.com/drive/folders/demo-raw-${title.length}` : null, source_url: production !== 'not_started' ? `https://drive.google.com/drive/folders/demo-src-${title.length}` : null,
        preview_url: subs.at(-1)?.preview_url || null, final_url: final, production_status: production, approval_status: approval, reviewer_id: kind === 'video' ? U[2] : U[1],
        feedback, revision: revisions, delivery_date: delivery, created_by: U[1], created_at: ts(assigned, '09:30')
      });
      for (const s of subs) insert('creative_submissions', { creative_id: id, ...s, submitted_by: U[assigneeIdx], decided_by: s.decision ? (kind === 'video' ? U[2] : U[1]) : null });
      return id;
    };
    for (const v of videoRows) mkCreative('video', v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7]);
    for (const d of designRows) mkCreative('design', d[0], d[1], d[2], 5, d[3], d[4], d[5], d[6]);

    // Attendance for last 45 days + daily work reports for last 21 days
    const s = getSettings();
    const weekend = String(s.weekend_days).split(',').map(Number);
    for (let back = 45; back >= 0; back--) {
      const d = addDays(t0, -back);
      if (weekend.includes(new Date(d + 'T00:00:00Z').getUTCDay())) continue;
      for (let i = 0; i < people.length; i++) {
        if (back === 0 && i > 5) continue; // a few people haven't checked in yet today
        const r = rand();
        if (r < 0.04) continue; // absent
        const lateBy = r > 0.86 ? 20 + Math.floor(rand() * 40) : Math.floor(rand() * 14) - 10;
        const inMin = 9 * 60 + 30 + lateBy;
        const checkIn = `${String(Math.floor(inMin / 60)).padStart(2, '0')}:${String(inMin % 60).padStart(2, '0')}`;
        const half = rand() < 0.04;
        const worked = half ? 240 : 480 + Math.floor(rand() * 60) - 20;
        const outMin = inMin + worked;
        const checkOut = back === 0 ? null : `${String(Math.floor(outMin / 60)).padStart(2, '0')}:${String(outMin % 60).padStart(2, '0')}`;
        let status = statusForCheckIn(checkIn, s);
        if (checkOut && half) status = 'half_day';
        insert('attendance', { employee_id: E[i], date: d, check_in: checkIn, check_out: checkOut, minutes: checkOut ? worked : null, status, source: 'self', created_at: ts(d, checkIn) });

        if (back <= 21 && i > 0 && checkOut) {
          const myTasks = taskIds.filter(t => t.emp === i);
          const tk = myTasks.length ? pick(myTasks) : null;
          const repStatus = back > 3 ? (rand() < 0.9 ? 'approved' : 'revision_required') : (back > 1 && rand() < 0.5 ? 'approved' : 'pending');
          const startT = checkIn, endT = `${String(Math.floor((inMin + 240) / 60)).padStart(2, '0')}:${String((inMin + 240) % 60).padStart(2, '0')}`;
          insert('work_reports', {
            date: d, employee_id: E[i], department_id: get('SELECT department_id FROM employees WHERE id = ?', E[i]).department_id, project_id: tk?.project || null, task_id: tk?.id || null,
            description: tk ? `Worked on “${tk.title}”. ${pick(['Completed first pass.', 'Made revisions from feedback.', 'Coordinated with the client on details.', 'Prepared files and organised the Drive folder.'])}` : pick(['Vehicle maintenance check and fuel log.', 'Crew pickup and equipment transport.', 'Admin and planning.']),
            start_time: startT, end_time: endT, hours: 4, proof_url: tk ? `https://drive.google.com/drive/folders/demo-proof-${tk.id}` : null,
            challenges: rand() < 0.15 ? 'Waiting on client assets.' : null, status: repStatus, reviewer_id: repStatus !== 'pending' ? (i >= 3 && i <= 4 ? U[2] : U[1]) : null,
            feedback: repStatus === 'revision_required' ? 'Please add the Drive link to the files you worked on.' : null, reviewed_at: repStatus !== 'pending' ? ts(addDays(d, 1), '10:00') : null,
            submitted_at: ts(d, '18:10')
          });
        }
      }
    }

    // Leave
    insert('leave_requests', { employee_id: E[4], type: 'sick', start_date: addDays(t0, -9), end_date: addDays(t0, -9), days: 1, reason: 'Fever', status: 'approved', reviewer_id: U[2], decided_at: ts(addDays(t0, -10)) });
    insert('leave_requests', { employee_id: E[7], type: 'annual', start_date: addDays(t0, 8), end_date: addDays(t0, 10), days: 3, reason: 'Family wedding', status: 'pending' });
    insert('leave_requests', { employee_id: E[3], type: 'casual', start_date: addDays(t0, 3), end_date: addDays(t0, 3), days: 0.5, half_day: 1, reason: 'Bank appointment', status: 'pending' });
    run('DELETE FROM attendance WHERE employee_id = ? AND date = ?', E[4], addDays(t0, -9));

    // Vehicles & trips
    const V1 = insert('vehicles', { name: 'Toyota Hiace', plate: 'LEA-1234', type: 'Van', status: 'active', notes: 'Crew + equipment' });
    const V2 = insert('vehicles', { name: 'Suzuki Cultus', plate: 'LEB-5678', type: 'Car', status: 'active' });
    const places = ['Office', 'Gulberg studio', 'DHA Phase 6', 'Peak Fitness, Johar Town', 'Saffron Bistro, MM Alam', 'Lumen warehouse', 'Print shop, Hall Road', 'Airport'];
    for (let back = 30; back >= -2; back -= 1 + Math.floor(rand() * 2)) {
      const d = addDays(t0, -back);
      const from = pick(places), to = pick(places.filter(p => p !== from));
      const future = back < 0 || (back === 0);
      const dep = `${String(9 + Math.floor(rand() * 7)).padStart(2, '0')}:${pick(['00', '15', '30', '45'])}`;
      insert('trips', {
        code: nextCode('TRP'), date: d, driver_id: E[6], vehicle_id: rand() < 0.7 ? V1 : V2, pickup: from, destination: to,
        purpose: pick(['Crew pickup for shoot', 'Equipment delivery', 'Client meeting', 'Print collection', 'Airport drop']),
        departure_time: dep, arrival_time: future ? null : `${String(+dep.slice(0, 2) + 1).padStart(2, '0')}:${dep.slice(3)}`,
        distance_km: future ? null : Math.round((5 + rand() * 35) * 10) / 10, fuel_expense: future ? null : Math.round((600 + rand() * 2500) / 10) * 10,
        status: future ? 'scheduled' : 'completed', created_by: U[1], created_at: ts(addDays(d, -1))
      });
    }

    // Notifications and an activity trail
    const n = (u, type, title, body, link, ago) => insert('notifications', { user_id: U[u], type, title, body, link, dedupe_key: `seed:${u}:${title}`, created_at: ts(addDays(t0, -ago), '11:00') });
    const pendingVid = get("SELECT id, title, revision FROM creatives WHERE kind = 'video' AND approval_status = 'pending' LIMIT 1");
    n(1, 'approval.requested', `Approval needed: ${pendingVid.title} (v${pendingVid.revision})`, 'Omar Farooq submitted a video preview.', `/videos/${pendingVid.id}`, 0);
    n(2, 'approval.requested', `Approval needed: ${pendingVid.title} (v${pendingVid.revision})`, 'Omar Farooq submitted a video preview.', `/videos/${pendingVid.id}`, 0);
    const chVid = get("SELECT id, title, revision FROM creatives WHERE kind = 'video' AND approval_status = 'changes_requested' LIMIT 1");
    n(4, 'revision.requested', `Revisions requested: ${chVid.title} (v${chVid.revision})`, 'Logo too small on end card.', `/videos/${chVid.id}`, 1);
    const myTask = taskIds.find(t => t.emp === 3 && t.status !== 'completed');
    if (myTask) n(3, 'task.assigned', `New task: ${myTask.title}`, 'HIGH priority', `/tasks/${myTask.id}`, 2);
    n(0, 'work.submitted', 'Mehwish Iqbal submitted a daily report', 'Scheduled Instagram reels for the week.', '/reports/daily', 0);

    const act = (u, action, entity, id, summary, ago, time) => insert('audit_logs', { user_id: U[u], action, entity, entity_id: id, summary, created_at: ts(addDays(t0, -ago), time) });
    act(3, 'creative.submitted', 'creative', pendingVid.id, `Submitted revision ${pendingVid.revision} for approval`, 0, '10:12');
    act(2, 'creative.changes_requested', 'creative', chVid.id, `Requested changes on revision ${chVid.revision}`, 1, '15:40');
    act(1, 'task.created', 'task', taskIds[3].id, `Created task "${taskIds[3].title}"`, 1, '09:05');
    act(7, 'work_report.submitted', 'work_report', 1, 'Submitted daily report', 0, '09:55');
    act(5, 'creative.submitted', 'creative', get("SELECT id FROM creatives WHERE kind = 'design' AND approval_status = 'pending' LIMIT 1").id, 'Submitted revision 1 for approval', 0, '11:30');
    act(6, 'trip.completed', 'trip', 1, 'Trip completed', 1, '17:20');
  });

  for (const p of all('SELECT id FROM projects')) recomputeProjectProgress(p.id);
  if (!quiet) {
    console.log('\nDemo data loaded. Sign in with any of these (password for all: ' + DEMO_PASSWORD + '):');
    console.log('  Super Admin ........ admin@northwind.test');
    console.log('  Manager ............ manager@northwind.test');
    console.log('  Dept. Manager ...... sara@northwind.test   (Video Editors)');
    console.log('  Employees .......... omar@ / hina@ (editors), zain@ (designer), ali@ (driver), mehwish@ (social), usman@ (marketing)  @northwind.test\n');
  }
  return true;
}
