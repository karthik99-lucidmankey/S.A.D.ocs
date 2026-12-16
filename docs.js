/* Document types: form schema, defaults, validation and the text of each document.
   Text follows claude/adrah-master-templates-v2.md (v2.2). */
(function (root) {
  'use strict';
  const U = root.U || (typeof require !== 'undefined' ? require('./util.js') : null);

  /* ---------- context helpers ---------- */
  const LIVE = s => s !== 'Cancelled' && s !== 'Superseded';
  function byId(list, id) { return (list || []).find(x => x.id === id) || null; }
  function rowsFor(ctx, pred) { return (ctx.register || []).filter(r => LIVE(r.status) && pred(r)); }
  function latest(rows) { return rows.slice().sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt)))[0] || null; }

  function projectFinance(ctx, projectId, excludeRowId) {
    const pr = byId(ctx.projects, projectId);
    const fp = latest(rowsFor(ctx, r => r.type === 'FP' && r.projectId === projectId));
    let agreed = pr && pr.totalAgreed ? pr.totalAgreed : (fp && fp.amount ? fp.amount : null);
    const received = rowsFor(ctx, r => r.type === 'RC' && r.projectId === projectId && r.id !== excludeRowId)
      .reduce((a, r) => a + (r.amount || 0), 0);
    return { agreed, received, fp, stages: fp && fp.data && Array.isArray(fp.data.feeRows) ? fp.data.feeRows : [] };
  }
  function offerOf(ctx, personId) { return latest(rowsFor(ctx, r => r.type === 'OL' && r.personId === personId)); }
  function internshipOf(ctx, personId) { return latest(rowsFor(ctx, r => r.type === 'IL' && r.personId === personId)); }
  function hasDoc(ctx, personId, type) { return rowsFor(ctx, r => r.type === type && r.personId === personId).length > 0; }

  function signatory(ctx, id) {
    const p = byId(ctx.people, id) || (ctx.people || []).find(x => x.isSignatory) || { name: 'Rahul Ch', designation: 'Founder and Principal Architect' };
    return p;
  }
  function signBlock(ctx, data, mode, accept) {
    const s = signatory(ctx, data.signatoryId);
    return { t: 'sign', mode, name: s.name, designation: s.designation, coa: s.coaNo || '', accept,
      systemNote: 'This is a system-generated document and does not require a signature. To verify, quote the reference number to ' + ((ctx.settings && ctx.settings.email) || 'studioadrah@gmail.com') + '.' };
  }
  function addrLines(s) { return String(s || '').split(/\n/).map(x => x.trim()).filter(Boolean).slice(0, 4); }
  function paras(text) {
    const blocks = []; const chunks = String(text || '').replace(/\r/g, '').split(/\n\s*\n/);
    for (const ch of chunks) {
      const lines = ch.split('\n').map(l => l.trimEnd()).filter(l => l.trim());
      if (!lines.length) continue;
      if (lines.every(l => /^\s*[-•]\s+/.test(l))) blocks.push({ t: 'list', items: lines.map(l => l.replace(/^\s*[-•]\s+/, '')) });
      else blocks.push({ t: 'p', text: lines.join('\n') });
    }
    return blocks;
  }
  function req(v) { return v != null && String(v).trim() !== ''; }

  /* ---------- types ---------- */
  const T = {};

  /* Receipt */
  T.RC = {
    code: 'RC', dir: 'E', label: 'Receipt', hint: 'Payment received', group: 'client', sign: 'system', icon: 'receipt',
    sections: [
      { title: 'Client', fields: [{ k: 'clientId', type: 'client', required: true }] },
      { title: 'Project', fields: [{ k: 'projectId', type: 'project', required: true }] },
      { title: 'Payment', fields: [
        { k: 'amount', type: 'money', label: 'Amount received', required: true, words: true },
        { k: 'mode', type: 'chips', label: 'Paid by', options: ['UPI', 'Bank transfer', 'Cheque', 'Cash'], required: true },
        { k: 'paidOn', type: 'date', label: 'Paid on', required: true, half: true },
        { k: 'txnRef', type: 'text', label: 'Reference', placeholder: 'UTR / cheque no.', half: true, max: 40 },
        { k: 'towards', type: 'towards', label: 'Towards', required: true, max: 120 },
      ] },
      { title: 'Balance', fields: [{ k: '_balance', type: 'balance' }] },
    ],
    defaults(ctx) { return { mode: 'UPI', paidOn: U.todayISO(ctx.now) }; },
    validate(d, ctx) {
      const e = {};
      if (!req(d.clientId)) e.clientId = 'Pick or add the client.';
      if (!req(d.projectId)) e.projectId = 'Pick or add the project.';
      const a = U.toPaise(d.amount);
      if (a == null || a <= 0) e.amount = 'Enter the amount received.';
      else if (a > 1e11) e.amount = 'That amount looks too large. Check the digits.';
      if (!req(d.mode)) e.mode = 'Choose how it was paid.';
      if (d.mode === 'Cash' && a != null && a >= 20000000) e.mode = 'Cash of ₹2,00,000 or more can\'t be accepted. Use bank transfer or UPI.';
      if (!U.parseISO(d.paidOn)) e.paidOn = 'Choose the payment date.';
      else if (d.paidOn > U.todayISO(ctx.now)) e.paidOn = 'Payment date can\'t be in the future.';
      if (!req(d.towards)) e.towards = 'Say what this payment is for.';
      return e;
    },
    warnings(d, ctx) {
      const w = []; const a = U.toPaise(d.amount);
      if (d.projectId && a) {
        const f = projectFinance(ctx, d.projectId, d._editingRowId);
        if (f.agreed != null && f.received + a > f.agreed) w.push('This takes the amount received above the agreed total of ' + U.inr(f.agreed) + '.');
      }
      if (d.txnRef && (ctx.register || []).some(r => r.type === 'RC' && LIVE(r.status) && r.data && r.data.txnRef && r.data.txnRef.trim().toLowerCase() === d.txnRef.trim().toLowerCase()))
        w.push('A receipt with reference "' + d.txnRef.trim() + '" already exists. Check it is not a duplicate.');
      return w;
    },
    build(d, ctx) {
      const cl = byId(ctx.clients, d.clientId) || {}; const pr = byId(ctx.projects, d.projectId) || {};
      const a = U.toPaise(d.amount); const f = projectFinance(ctx, d.projectId, d._editingRowId);
      const after = f.received + a;
      const towards = d.towards + (f.fp ? ' as per Design Fee Proposal ' + f.fp.ref + ' dated ' + U.fmtDate(f.fp.docDate) : '');
      const blocks = [
        { t: 'title', text: 'Payment Receipt' },
        { t: 'kv', rows: [['Received from', cl.name, true], ['Address', cl.address], ['Project', [pr.name, pr.location].filter(Boolean).join(', ') + (pr.id ? '  ·  ' + pr.id : '')], ['Towards', towards], ['Payment date', U.fmtDate(d.paidOn)], ['Mode', d.mode], ['Reference', d.txnRef]] },
        { t: 'amount', label: 'AMOUNT RECEIVED', amount: U.inr(a), words: U.rupeesLine(a) },
        { t: 'h', text: 'Account summary' },
        { t: 'kv', rows: f.agreed != null ? [['Total agreed fee', U.inr(f.agreed)], ['Received to date (incl. this)', U.inr(after)], ['Balance', U.inr(Math.max(0, f.agreed - after)), true]] : [['Received to date (incl. this)', U.inr(after), true]] },
        { t: 'small', text: 'This receipt acknowledges payment received. It is not a tax invoice.' },
        signBlock(ctx, d, 'system'),
      ];
      return { title: 'Payment Receipt', recipient: cl.name, clientId: cl.id, projectId: pr.id, amount: a, blocks,
        summary: [['To', cl.name], ['Project', (pr.id || '') + ' · ' + (pr.name || '')], ['Amount', U.inr(a)], ['', U.rupeesLine(a)], ['Towards', d.towards], ['Paid by', d.mode + ' · ' + U.fmtDateShort(d.paidOn)], ['Balance after this', f.agreed != null ? U.inr(Math.max(0, f.agreed - after)) : '—']] };
    },
  };

  /* Fee proposal */
  const SCOPE = ['Furniture layout to finalise all positioning.', 'Mood boards to set the design style and its development.', 'Finalisation of the above and start of the 3D design.', 'SketchUp model and 3D renders.', 'Assistance with material selection for finishes.', 'Drawings for ceiling lighting positions.'];
  const FEE_ROWS = [
    { stage: 'Design retainer', deliverable: 'On signing', amount: '', payable: 'On signing' },
    { stage: 'Mood boards and furniture layout', deliverable: 'Layout and mood boards', amount: '', payable: 'On presentation of layout' },
    { stage: '3D SketchUp model', deliverable: '3D model', amount: '', payable: 'On presentation of 3D model' },
    { stage: '3D renders', deliverable: 'Final renders', amount: '', payable: 'On delivery of renders' },
    { stage: 'Execution assistance', deliverable: 'Site support during execution', amount: '', payable: 'At start of execution' },
  ];
  T.FP = {
    code: 'FP', dir: 'E', label: 'Fee proposal', hint: 'Scope and fees', group: 'client', sign: 'sign', icon: 'fee',
    sections: [
      { title: 'Client', fields: [{ k: 'clientId', type: 'client', required: true }] },
      { title: 'Project', fields: [{ k: 'projectId', type: 'project', required: true }, { k: 'projectType', type: 'chips', label: 'Type', options: ['Apartment interiors', 'Villa interiors', 'Office interiors', 'Residence'], required: true, allowOther: true }] },
      { title: 'Scope', fields: [{ k: 'scope', type: 'checklist', label: 'Scope of work', required: true }] },
      { title: 'Fees', fields: [{ k: 'feeRows', type: 'feeRows', label: 'Payment schedule', required: true }, { k: 'paymentDays', type: 'int', label: 'Pay within (days of each stage)', required: true, half: true, min: 1, max: 90 }, { k: 'validUntil', type: 'date', label: 'Valid until', required: true, half: true }] },
      { title: 'Meetings and visits', collapsed: true, fields: [
        { k: 'meetingPlan', type: 'text', label: 'Design meetings', max: 160 },
        { k: 'visitInterval', type: 'text', label: 'Visit during execution every', half: true, max: 30 },
        { k: 'visitCap', type: 'int', label: 'Up to (visits)', half: true, min: 0, max: 99 },
        { k: 'extraVisitFee', type: 'money', label: 'Extra visit fee (optional)' },
      ] },
      { title: 'Signed by', collapsed: true, fields: [{ k: 'signatoryId', type: 'signatory', label: 'Signatory' }] },
    ],
    defaults(ctx) { const df = (ctx.settings && ctx.settings.defaults) || {};
      return { projectType: 'Apartment interiors', scope: SCOPE.map(s => ({ text: s, on: true })), feeRows: FEE_ROWS.map(r => Object.assign({}, r)),
        paymentDays: 7, validUntil: U.addDays(U.todayISO(ctx.now), 15), meetingPlan: df.meetingPlan || 'first meeting – common areas; second meeting – bedrooms',
        visitInterval: df.visitInterval || '10–15 days', visitCap: df.visitCap || 6, signatoryId: defaultSignatory(ctx) }; },
    validate(d, ctx) {
      const e = {};
      if (!req(d.clientId)) e.clientId = 'Pick or add the client.';
      if (!req(d.projectId)) e.projectId = 'Pick or add the project.';
      if (!req(d.projectType)) e.projectType = 'Choose the type of project.';
      if (!(d.scope || []).some(s => s.on && req(s.text))) e.scope = 'Keep at least one scope item.';
      const rows = (d.feeRows || []).filter(r => req(r.stage) || req(r.amount));
      if (!rows.length) e.feeRows = 'Add at least one fee stage.';
      else if (rows.some(r => !req(r.stage) || U.toPaise(r.amount) == null || U.toPaise(r.amount) <= 0)) e.feeRows = 'Every stage needs a name and an amount.';
      if (!(+d.paymentDays >= 1 && +d.paymentDays <= 90)) e.paymentDays = 'Between 1 and 90 days.';
      if (!U.parseISO(d.validUntil)) e.validUntil = 'Choose a date.';
      else if (d.validUntil < U.todayISO(ctx.now)) e.validUntil = 'Valid-until date is in the past.';
      return e;
    },
    build(d, ctx) {
      const cl = byId(ctx.clients, d.clientId) || {}; const pr = byId(ctx.projects, d.projectId) || {};
      const rows = (d.feeRows || []).filter(r => req(r.stage));
      const total = rows.reduce((a, r) => a + (U.toPaise(r.amount) || 0), 0);
      const scope = (d.scope || []).filter(s => s.on && req(s.text)).map(s => s.text.trim());
      const where = [pr.name, pr.location].filter(Boolean).join(', ');
      const visits = 'Site visits included: (a) initial measurements; (b) marking of internal partitions' + (req(d.visitInterval) ? '; (c) during execution, one visit every ' + d.visitInterval + (d.visitCap ? ', up to ' + d.visitCap + ' visits' : '') : '') + '.';
      const blocks = [
        { t: 'to', lines: [cl.name].concat(addrLines(cl.address)) },
        { t: 'subject', text: 'Design Fee Proposal – ' + d.projectType + ' at ' + where },
        { t: 'p', text: 'Dear ' + cl.name + ',', align: 'left' },
        { t: 'p', text: 'Thank you for considering Studio Adrah. This proposal sets out the scope of our design services, our fees and the payment schedule for the ' + d.projectType.toLowerCase() + ' at ' + where + '. It is valid until **' + U.fmtDate(d.validUntil) + '**.' },
        { t: 'h', text: '1. Site verification' },
        { t: 'p', text: 'The architect will first visit the site to verify the drawings you have provided.' },
        { t: 'h', text: '2. Scope of work' },
        { t: 'list', numbered: true, items: scope },
        { t: 'h', text: '3. Meetings and site visits' },
        req(d.meetingPlan) ? { t: 'p', text: 'Design meetings: ' + d.meetingPlan + '.' } : null,
        { t: 'p', text: visits },
        U.toPaise(d.extraVisitFee) ? { t: 'p', text: 'Additional visits: ' + U.inr(U.toPaise(d.extraVisitFee)) + ' per visit.' } : null,
        { t: 'h', text: '4. Fees and payment schedule' },
        { t: 'table', cols: [{ label: 'Stage', w: 34 }, { label: 'Payable', w: 34 }, { label: 'Amount', w: 20, align: 'right' }],
          rows: rows.map(r => [r.stage, r.payable || '', U.inr(U.toPaise(r.amount))]), foot: ['Total', '', U.inr(total)] },
        { t: 'p', text: 'Total: ' + U.rupeesLine(total) + '. Each stage amount is payable within ' + d.paymentDays + ' days of the stage.' },
        { t: 'keep', blocks: [{ t: 'p', text: 'We look forward to working with you.', after: 2 }, signBlock(ctx, d, 'sign', { title: 'Accepted', fields: [{ label: 'Name', value: cl.name }, { label: 'Signature' }, { label: 'Date' }] })] },
      ];
      return { title: 'Design Fee Proposal', recipient: cl.name, clientId: cl.id, projectId: pr.id, amount: total, blocks,
        summary: [['To', cl.name], ['Project', (pr.id || '') + ' · ' + where], ['Scope', scope.length + ' items'], ['Total fee', U.inr(total)], ['', U.rupeesLine(total)], ['Valid until', U.fmtDateShort(d.validUntil)]] };
    },
  };

  /* Letters (external and internal share the build) */
  function letterType(dir) {
    return {
      code: 'LT', dir, label: 'Letter', hint: dir === 'E' ? 'Any subject' : 'To a team member', group: dir === 'E' ? 'client' : 'team', sign: 'sign', icon: 'mail',
      sections: [
        { title: 'To', fields: dir === 'E'
          ? [{ k: 'clientId', type: 'client', label: 'Client (optional)', optional: true }, { k: 'recipient', type: 'text', label: 'Recipient name', required: true, max: 80 }, { k: 'address', type: 'textarea', label: 'Address', rows: 2, max: 240 }]
          : [{ k: 'personId', type: 'person', label: 'Team member', required: true, kinds: ['employee', 'intern', 'candidate'] }] },
        { title: 'Letter', fields: [{ k: 'subject', type: 'text', label: 'Subject', required: true, max: 140 }, { k: 'salutation', type: 'text', label: 'Greeting', max: 80, placeholder: 'Dear …,' }, { k: 'body', type: 'textarea', label: 'Body', required: true, rows: 8, max: 6000, help: 'Blank line = new paragraph. Lines starting with "- " become bullets. **Bold** for emphasis.' }] },
        { title: 'Signed by', collapsed: true, fields: [{ k: 'signatoryId', type: 'signatory', label: 'Signatory' }] },
      ],
      defaults(ctx) { return { signatoryId: defaultSignatory(ctx) }; },
      validate(d) { const e = {}; if (dir === 'E' && !req(d.recipient)) e.recipient = 'Who is the letter to?'; if (dir === 'I' && !req(d.personId)) e.personId = 'Pick the team member.';
        if (!req(d.subject)) e.subject = 'Add a subject.'; if (!req(d.body)) e.body = 'Write the letter.'; return e; },
      build(d, ctx) {
        let name, address, personId, clientId;
        if (dir === 'E') { name = d.recipient; address = d.address; clientId = d.clientId || null; }
        else { const p = byId(ctx.people, d.personId) || {}; name = p.name; address = p.address; personId = p.id; }
        const greet = req(d.salutation) ? d.salutation : 'Dear ' + name + ',';
        const body = paras(d.body);
        const last = body.pop();
        const blocks = [{ t: 'to', lines: [name].concat(addrLines(address)).concat(dir === 'I' && personId ? ['Person ID: ' + personId] : []) }, { t: 'subject', text: d.subject }, { t: 'p', text: greet, align: 'left' }]
          .concat(body).concat([{ t: 'keep', blocks: [last, signBlock(ctx, d, 'sign')] }]);
        return { title: d.subject, recipient: name, personId, clientId, blocks, summary: [['To', name], ['Subject', d.subject], ['Length', (d.body || '').trim().split(/\s+/).length + ' words']] };
      },
    };
  }
  T.LT_E = letterType('E'); T.LT_I = letterType('I');

  /* Offer letter */
  const HOURS = ['9:00 AM to 6:00 PM', '10:00 AM to 7:00 PM'];
  T.OL = {
    code: 'OL', dir: 'I', label: 'Offer letter', group: 'team', sign: 'sign', icon: 'badge',
    sections: [
      { title: 'Candidate', fields: [{ k: 'personId', type: 'person', label: 'Candidate', required: true, allowNew: true, newKind: 'candidate', kinds: ['candidate', 'intern'] }] },
      { title: 'Role and monthly pay', fields: [
        { k: 'designation', type: 'text', label: 'Designation', required: true, max: 60, suggest: ['Junior Interior Designer', 'Interior Designer', 'Site Supervisor', 'Architect'] },
        { k: 'joiningDate', type: 'date', label: 'Joining date', required: true },
        { k: 'probationSalary', type: 'money', label: 'Salary in probation', required: true, half: true, suffix: 'per month' },
        { k: 'confirmedSalary', type: 'money', label: 'Salary after', required: true, half: true, suffix: 'per month' },
      ] },
      { title: 'Notice period', fields: [
        { k: 'noticeProbation', type: 'text', label: 'During probation', required: true, half: true, max: 30, suggest: ['15 days', '1 month'] },
        { k: 'noticeConfirmed', type: 'text', label: 'After confirmation', required: true, half: true, max: 30, suggest: ['1 month', '2 months'] },
      ] },
      { title: 'Probation and hours', collapsed: true, fields: [
        { k: 'acceptBy', type: 'date', label: 'Accept by', half: true },
        { k: 'probationMonths', type: 'int', label: 'Probation (months)', half: true, min: 1, max: 12 },
        { k: 'probationExtMax', type: 'int', label: 'Extension up to (months)', half: true, min: 0, max: 6 },
        { k: 'officeHours', type: 'chips', label: 'Office hours', options: HOURS },
      ] },
      { title: 'Leave and work from home', collapsed: true, fields: [
        { k: 'wfhDays', type: 'int', label: 'WFH days a month', half: true, min: 0, max: 31 },
        { k: 'elTerms', type: 'text', label: 'Earned leave', max: 120 },
        { k: 'slTerms', type: 'text', label: 'Sick / casual leave', max: 120 },
      ] },
      { title: 'Reporting and signing', collapsed: true, fields: [
        { k: 'reportingTo', type: 'manager', label: 'Reporting to' },
        { k: 'siteRole', type: 'toggle', label: 'Site role (location also captured at site visits)' },
        { k: 'signatoryId', type: 'signatory', label: 'Signatory' },
      ] },
    ],
    defaults(ctx) { const df = (ctx.settings && ctx.settings.defaults) || {}; const t = U.todayISO(ctx.now);
      return { acceptBy: U.addDays(t, 7), probationMonths: df.probationMonths || 6, probationExtMax: df.probationExtMax || 3, officeHours: df.officeHours || HOURS[0],
        wfhDays: df.wfhDays != null ? df.wfhDays : 1, elTerms: df.elTerms || '1 day for each completed month of service', slTerms: df.slTerms || '4 days per calendar year',
        reportingTo: defaultManager(ctx), signatoryId: defaultSignatory(ctx), noticeProbation: df.noticeProbation || '', noticeConfirmed: df.noticeConfirmed || '' }; },
    validate(d, ctx) {
      const e = {};
      if (!req(d.personId)) e.personId = 'Add the candidate.';
      if (!req(d.designation)) e.designation = 'Add the designation.';
      if (!U.parseISO(d.joiningDate)) e.joiningDate = 'Choose the joining date.';
      const a = U.toPaise(d.probationSalary), b = U.toPaise(d.confirmedSalary);
      if (a == null || a <= 0) e.probationSalary = 'Enter the monthly salary.';
      if (b == null || b <= 0) e.confirmedSalary = 'Enter the monthly salary.';
      if (!req(d.noticeProbation)) e.noticeProbation = 'Required.';
      if (!req(d.noticeConfirmed)) e.noticeConfirmed = 'Required.';
      if (d.acceptBy && !U.parseISO(d.acceptBy)) e.acceptBy = 'Choose a date.';
      if (U.parseISO(d.acceptBy) && U.parseISO(d.joiningDate) && d.acceptBy > d.joiningDate) e.acceptBy = 'Accept-by date is after the joining date.';
      if (!(+d.probationMonths >= 1 && +d.probationMonths <= 12)) e.probationMonths = '1 to 12 months.';
      return e;
    },
    warnings(d) { const w = []; const a = U.toPaise(d.probationSalary), b = U.toPaise(d.confirmedSalary);
      if (a && b && b < a) w.push('Salary after confirmation is lower than during probation.'); return w; },
    build(d, ctx) {
      const p = byId(ctx.people, d.personId) || {}; const mgr = byId(ctx.people, d.reportingTo) || signatory(ctx, d.reportingTo);
      const a = U.toPaise(d.probationSalary), b = U.toPaise(d.confirmedSalary);
      const fn = U.firstName(p.name);
      const blocks = [
        { t: 'to', lines: [p.name].concat(addrLines(p.address)).concat(p.id ? ['Person ID: ' + p.id] : []) },
        { t: 'subject', text: 'Offer of Employment – ' + d.designation },
        { t: 'p', text: 'Dear ' + fn + ',', align: 'left' },
        { t: 'p', text: 'We are pleased to offer you full-time employment with Studio Adrah, a sole proprietorship of ' + (ctx.settings.proprietor || 'Rahul Ch') + ' (the "Firm"), as **' + d.designation + '**, on the terms below.' + (d.acceptBy ? ' Please confirm your acceptance by **' + U.fmtDate(d.acceptBy) + '**; this offer lapses after that date.' : '') },
        { t: 'h', text: '1. Joining and location' },
        { t: 'p', text: 'You will join on **' + U.fmtDate(d.joiningDate) + '**. Your base location is the Firm\'s office in Hyderabad, Telangana. Project work may require you to be at client sites in and around Hyderabad.' },
        { t: 'h', text: '2. Role and reporting' },
        { t: 'p', text: 'You will report to ' + mgr.name + (mgr.designation ? ', ' + mgr.designation : '') + '. You will carry out the duties of your role and other reasonable work-related assignments with professionalism and care, and keep and submit timesheets, attendance and work records as the Firm reasonably requires.' },
        { t: 'h', text: '3. Compensation' },
        { t: 'p', text: 'During probation: gross salary of **' + U.inr(a) + '** (' + U.rupeesLine(a) + ') per month.\nOn confirmation: gross salary of **' + U.inr(b) + '** (' + U.rupeesLine(b) + ') per month, reviewed annually.' },
        { t: 'p', text: 'Salary is paid monthly by bank transfer on or before the 7th of the following month, after statutory deductions such as professional tax. A payslip is issued every month.' },
        { t: 'h', text: '4. Probation' },
        { t: 'p', text: 'Your probation is ' + d.probationMonths + ' months from your joining date, during which your work, conduct and attendance will be reviewed. Confirmation will be given in writing.' + (+d.probationExtMax > 0 ? ' The Firm may extend probation once, by up to ' + d.probationExtMax + ' months, with written reasons.' : '') },
        { t: 'h', text: '5. Working hours' },
        { t: 'p', text: 'Monday to Saturday, ' + d.officeHours + ' (8 working hours and a 1-hour break). Sunday is the weekly off. Work beyond these hours, when required, is compensated as set out in the HR Policy.' },
        { t: 'h', text: '6. Work from home' },
        { t: 'p', text: +d.wfhDays > 0 ? 'Work from office is the default. You may take up to ' + d.wfhDays + ' work-from-home day' + (+d.wfhDays === 1 ? '' : 's') + ' a month with your reporting manager\'s prior approval.' : 'Work from office is the default. Work from home is allowed only with your reporting manager\'s prior approval.' },
        { t: 'h', text: '7. Leave' },
        { t: 'p', text: 'Earned Leave: ' + d.elTerms + '.\nSick / Casual Leave: ' + d.slTerms + '.\nHow leave is applied for and approved is set out in the HR Policy.' },
        { t: 'h', text: '8. Attendance records' },
        { t: 'p', text: 'Attendance is recorded through the Firm\'s attendance app. Your location is captured only at check-in and check-out' + (d.siteRole ? ' and at site visits' : '') + '; it is not tracked at other times. You can see your own records.' },
        { t: 'h', text: '9. Confidentiality and work product' },
        { t: 'p', text: 'You will keep confidential all information about the Firm, its clients, vendors, projects, designs, drawings, pricing and business, and use it only for the Firm\'s work, during and after your employment. All drawings, designs, presentations, files and other work you create for the Firm belong to the Firm. With the Firm\'s written approval, you may show your work in a personal portfolio after project handover, without client names or personal details.' },
        { t: 'h', text: '10. Notice period and separation' },
        { t: 'p', text: 'During probation, either party may end the employment by giving ' + d.noticeProbation + ' written notice; after confirmation, ' + d.noticeConfirmed + '. The Firm may accept salary in lieu of notice, or waive notice, in writing.' },
        { t: 'p', text: 'The Firm may end the employment without notice for serious misconduct, after telling you the issue in writing and giving you a chance to respond.' },
        { t: 'p', text: 'On separation, you will hand over your work, files and all Firm property. Your salary and other dues will be paid within two working days of your last working day. Relieving and experience letters are issued after handover.' },
        { t: 'h', text: '11. Benefits' },
        { t: 'p', text: 'The Firm does not currently provide Provident Fund, gratuity, medical insurance or accident insurance. Any benefit introduced later will be communicated in writing.' },
        { t: 'h', text: '12. Policies' },
        { t: 'p', text: 'Your employment is also governed by the Studio Adrah HR Policy, which you acknowledge receiving with this letter. If this letter and the HR Policy differ, this letter prevails.' },
        { t: 'h', text: '13. Documents at joining' },
        { t: 'p', text: 'Please bring self-attested copies of your ID proof, address proof, PAN, educational certificates, bank details and, if applicable, your previous employer\'s relieving letter. The Firm does not keep original documents.' },
        { t: 'h', text: '14. Acceptance' },
        { t: 'keep', blocks: [{ t: 'p', text: 'Please sign and return a copy of this letter as your acceptance. We look forward to welcoming you to Studio Adrah.', after: 2 },
          signBlock(ctx, d, 'sign', { title: 'Accepted and agreed', fields: [{ label: 'Name', value: p.name }, { label: 'Signature' }, { label: 'Date' }, { label: 'Place' }] })] },
      ];
      return { title: 'Offer of Employment', recipient: p.name, personId: p.id, amount: null, blocks,
        summary: [['To', p.name], ['Designation', d.designation], ['Joining', U.fmtDateShort(d.joiningDate)], ['Salary', U.inr(a) + ' → ' + U.inr(b) + ' a month'], ['Notice', d.noticeProbation + ' / ' + d.noticeConfirmed], ['Accept by', d.acceptBy ? U.fmtDateShort(d.acceptBy) : '—']] };
    },
  };

  /* Internship letter */
  T.IL = {
    code: 'IL', dir: 'I', label: 'Internship letter', group: 'team', sign: 'sign', icon: 'doc',
    sections: [
      { title: 'Intern', fields: [{ k: 'personId', type: 'person', label: 'Intern', required: true, allowNew: true, newKind: 'intern', kinds: ['intern'] }] },
      { title: 'Internship', fields: [
        { k: 'role', type: 'text', label: 'Role', required: true, max: 60, suggest: ['Design Intern', 'Architecture Intern', 'Site Intern'] },
        { k: 'startDate', type: 'date', label: 'Start date', required: true, half: true },
        { k: 'endDate', type: 'date', label: 'End date', required: true, half: true },
        { k: 'mentorId', type: 'manager', label: 'Mentor' },
        { k: 'workAreas', type: 'text', label: 'Will work on', required: true, max: 160 },
        { k: 'paid', type: 'chips', label: 'Stipend', options: ['Paid', 'Unpaid'], required: true },
        { k: 'stipend', type: 'money', label: 'Stipend per month', showIf: d => d.paid === 'Paid' },
      ] },
      { title: 'Terms', collapsed: true, fields: [
        { k: 'acceptBy', type: 'date', label: 'Accept by', half: true },
        { k: 'leaveDays', type: 'int', label: 'Leave days', half: true, min: 0, max: 30 },
        { k: 'officeHours', type: 'chips', label: 'Office hours', options: HOURS },
        { k: 'notice', type: 'text', label: 'Notice to end early', max: 30, suggest: ['7 days', '15 days'] },
        { k: 'signatoryId', type: 'signatory', label: 'Signatory' },
      ] },
    ],
    defaults(ctx) { const t = U.todayISO(ctx.now); return { role: 'Design Intern', acceptBy: U.addDays(t, 7), leaveDays: 2, officeHours: HOURS[0], notice: '7 days', paid: 'Paid', mentorId: defaultManager(ctx), signatoryId: defaultSignatory(ctx), workAreas: 'design development, drawings and site documentation' }; },
    validate(d) { const e = {};
      if (!req(d.personId)) e.personId = 'Add the intern.'; if (!req(d.role)) e.role = 'Add the role.';
      if (!U.parseISO(d.startDate)) e.startDate = 'Choose the start date.'; if (!U.parseISO(d.endDate)) e.endDate = 'Choose the end date.';
      if (U.parseISO(d.startDate) && U.parseISO(d.endDate) && d.endDate <= d.startDate) e.endDate = 'End date must be after the start date.';
      if (!req(d.workAreas)) e.workAreas = 'Say what the intern will work on.';
      if (d.paid === 'Paid') { const s = U.toPaise(d.stipend); if (s == null || s <= 0) e.stipend = 'Enter the stipend, or choose Unpaid.'; }
      if (!req(d.notice)) e.notice = 'Required.';
      return e; },
    build(d, ctx) {
      const p = byId(ctx.people, d.personId) || {}; const m = byId(ctx.people, d.mentorId) || signatory(ctx, d.mentorId); const fn = U.firstName(p.name);
      const s = U.toPaise(d.stipend);
      const stip = d.paid === 'Paid' ? 'You will receive a stipend of **' + U.inr(s) + '** (' + U.rupeesLine(s) + ') per month, paid by the 7th of the following month.' : 'This is an unpaid internship.';
      const items = [
        '**Work and guidance:** You will work under the guidance of ' + m.name + (m.designation ? ', ' + m.designation : '') + ', on ' + d.workAreas + '.',
        '**Stipend:** ' + stip,
        '**Hours:** Monday to Saturday, ' + d.officeHours + '. You may take up to ' + (d.leaveDays || 0) + ' day' + (+d.leaveDays === 1 ? '' : 's') + ' of leave during the internship with prior approval.',
        '**Site visits:** You will visit sites only with a supervisor, and follow all site safety instructions.',
        '**Attendance:** Attendance is recorded through the Firm\'s attendance app; location is captured only at check-in and check-out.',
        '**Confidentiality and work product:** Information about the Firm, its clients and projects is confidential, during and after the internship. Work you create belongs to the Firm. With the Firm\'s written approval, you may include it in your portfolio after project handover, without client names or personal details.',
        '**Ending early:** Either side may end the internship by giving ' + d.notice + ' written notice.',
        '**Certificate:** On completing the internship, you will receive an internship certificate.',
        '**Policies:** The HR Policy applies to you where relevant, including conduct, confidentiality, safety and respectful workplace.',
      ];
      const blocks = [
        { t: 'to', lines: [p.name].concat(addrLines(p.address)).concat(p.id ? ['Person ID: ' + p.id] : []) },
        { t: 'subject', text: 'Internship Offer – ' + d.role },
        { t: 'p', text: 'Dear ' + fn + ',', align: 'left' },
        { t: 'p', text: 'We are pleased to offer you an internship with Studio Adrah as **' + d.role + '** from **' + U.fmtDate(d.startDate) + '** to **' + U.fmtDate(d.endDate) + '**.' + (d.acceptBy ? ' Please confirm your acceptance by ' + U.fmtDate(d.acceptBy) + '.' : '') },
        { t: 'list', numbered: true, items },
        { t: 'p', text: 'This internship is not an offer of employment.' },
        { t: 'keep', blocks: [{ t: 'gap', h: 2 }, signBlock(ctx, d, 'sign', { title: 'Accepted', fields: [{ label: 'Name', value: p.name }, { label: 'Signature' }, { label: 'Date' }] })] },
      ];
      return { title: 'Internship Offer', recipient: p.name, personId: p.id, blocks,
        summary: [['To', p.name], ['Role', d.role], ['Dates', U.fmtDateShort(d.startDate) + ' – ' + U.fmtDateShort(d.endDate)], ['Stipend', d.paid === 'Paid' ? U.inr(s) + ' a month' : 'Unpaid']] };
    },
  };

  /* Internship certificate */
  T.IC = {
    code: 'IC', dir: 'I', label: 'Internship certificate', group: 'team', sign: 'sign', icon: 'award',
    sections: [
      { title: 'Intern', fields: [{ k: 'personId', type: 'person', label: 'Intern', required: true, kinds: ['intern'], allowNew: true, newKind: 'intern' }] },
      { title: 'Internship', fields: [
        { k: 'role', type: 'text', label: 'Role', required: true, max: 60 },
        { k: 'startDate', type: 'date', label: 'Start date', required: true, half: true },
        { k: 'endDate', type: 'date', label: 'End date', required: true, half: true },
        { k: 'endedEarly', type: 'toggle', label: 'Internship ended early' },
        { k: 'workSummary', type: 'textarea', label: 'Worked on', required: true, rows: 3, max: 400 },
        { k: 'performanceLine', type: 'textarea', label: 'Performance line (optional)', rows: 2, max: 300 },
      ] },
      { title: 'Signed by', collapsed: true, fields: [{ k: 'signatoryId', type: 'signatory', label: 'Signatory' }] },
    ],
    defaults(ctx) { return { signatoryId: defaultSignatory(ctx) }; },
    prefill(d, ctx) { const il = internshipOf(ctx, d.personId); if (il && il.data) { d.role = d.role || il.data.role; d.startDate = d.startDate || il.data.startDate; d.endDate = d.endDate || il.data.endDate; } return d; },
    validate(d) { const e = {}; if (!req(d.personId)) e.personId = 'Pick the intern.'; if (!req(d.role)) e.role = 'Add the role.';
      if (!U.parseISO(d.startDate)) e.startDate = 'Choose the start date.'; if (!U.parseISO(d.endDate)) e.endDate = 'Choose the end date.';
      if (U.parseISO(d.startDate) && U.parseISO(d.endDate) && d.endDate <= d.startDate) e.endDate = 'End date must be after the start date.';
      if (!req(d.workSummary)) e.workSummary = 'Describe the work in a line or two.'; return e; },
    build(d, ctx) {
      const p = byId(ctx.people, d.personId) || {}; const fn = U.firstName(p.name);
      const first = d.endedEarly
        ? 'This is to certify that **' + p.name + '** was an intern with Studio Adrah, Hyderabad, as ' + d.role + ' from ' + U.fmtDate(d.startDate) + ' to ' + U.fmtDate(d.endDate) + '.'
        : 'This is to certify that **' + p.name + '** completed an internship with Studio Adrah, Hyderabad, as ' + d.role + ' from ' + U.fmtDate(d.startDate) + ' to ' + U.fmtDate(d.endDate) + '.';
      const blocks = [{ t: 'title', text: 'Internship Certificate', before: 18 }, { t: 'gap', h: 8 }, { t: 'p', text: first }, { t: 'p', text: 'During the internship, ' + fn + ' worked on ' + d.workSummary.trim().replace(/\.$/, '') + '.' }];
      if (req(d.performanceLine)) blocks.push({ t: 'p', text: d.performanceLine.trim() });
      blocks.push({ t: 'keep', blocks: [{ t: 'p', text: 'We wish ' + fn + ' every success.' }, signBlock(ctx, d, 'sign')] });
      return { title: 'Internship Certificate', recipient: p.name, personId: p.id, blocks, summary: [['Intern', p.name], ['Role', d.role], ['Dates', U.fmtDateShort(d.startDate) + ' – ' + U.fmtDateShort(d.endDate)], ['Wording', d.endedEarly ? 'Ended early' : 'Completed']] };
    },
  };

  /* Probation confirmation */
  T.PC = {
    code: 'PC', dir: 'I', label: 'Confirmation', hint: 'End of probation', group: 'team', sign: 'sign', icon: 'okcircle',
    sections: [
      { title: 'Employee', fields: [{ k: 'personId', type: 'person', label: 'Employee', required: true, kinds: ['employee', 'candidate'] }] },
      { title: 'Confirmation', fields: [
        { k: 'confirmationDate', type: 'date', label: 'Confirmed from', required: true },
        { k: 'salary', type: 'money', label: 'Gross salary from this date', required: true, suffix: 'per month' },
        { k: 'designation', type: 'text', label: 'Current designation', required: true, max: 60 },
        { k: 'newDesignation', type: 'text', label: 'New designation (optional)', max: 60 },
        { k: 'noticeConfirmed', type: 'text', label: 'Notice period from this date', required: true, max: 30 },
        { k: 'appreciationLine', type: 'textarea', label: 'Appreciation line (optional)', rows: 2, max: 300 },
      ] },
      { title: 'Offer letter', collapsed: true, fields: [
        { k: 'olRef', type: 'text', label: 'Offer letter ref', half: true, max: 40 }, { k: 'olDate', type: 'date', label: 'Offer letter date', half: true },
        { k: 'signatoryId', type: 'signatory', label: 'Signatory' }] },
    ],
    defaults(ctx) { return { signatoryId: defaultSignatory(ctx) }; },
    prefill(d, ctx) {
      const ol = offerOf(ctx, d.personId); const p = byId(ctx.people, d.personId) || {};
      if (ol) { d.olRef = d.olRef || ol.ref; d.olDate = d.olDate || ol.docDate; const od = ol.data || {};
        d.designation = d.designation || od.designation; d.salary = d.salary || od.confirmedSalary; d.noticeConfirmed = d.noticeConfirmed || od.noticeConfirmed;
        if (!d.confirmationDate && od.joiningDate) d.confirmationDate = U.addMonths(od.joiningDate, +od.probationMonths || 6); }
      d.designation = d.designation || p.designation;
      return d;
    },
    validate(d) { const e = {}; if (!req(d.personId)) e.personId = 'Pick the employee.'; if (!U.parseISO(d.confirmationDate)) e.confirmationDate = 'Choose the date.';
      const s = U.toPaise(d.salary); if (s == null || s <= 0) e.salary = 'Enter the monthly salary.'; if (!req(d.designation)) e.designation = 'Required.';
      if (!req(d.noticeConfirmed)) e.noticeConfirmed = 'Required.'; return e; },
    build(d, ctx) {
      const p = byId(ctx.people, d.personId) || {}; const fn = U.firstName(p.name); const s = U.toPaise(d.salary);
      const intro = (req(d.olRef) ? 'Further to your offer letter ' + d.olRef + (U.parseISO(d.olDate) ? ' dated ' + U.fmtDate(d.olDate) : '') + ', w' : 'W') + 'e are pleased to confirm your employment as **' + d.designation + '** with effect from **' + U.fmtDate(d.confirmationDate) + '**, on successful completion of your probation.';
      const blocks = [
        { t: 'to', lines: [p.name].concat(p.id ? ['Person ID: ' + p.id] : []) },
        { t: 'subject', text: 'Confirmation of Employment' },
        { t: 'p', text: 'Dear ' + fn + ',', align: 'left' },
        { t: 'p', text: intro },
        { t: 'p', text: 'From ' + U.fmtDate(d.confirmationDate) + ', your gross salary will be **' + U.inr(s) + '** (' + U.rupeesLine(s) + ') per month' + (req(d.newDesignation) ? ', and your designation will be **' + d.newDesignation + '**' : '') + '. Your notice period from this date is ' + d.noticeConfirmed + '. All other terms of your offer letter and the HR Policy remain unchanged.' },
      ];
      const close = req(d.appreciationLine) ? { t: 'p', text: d.appreciationLine.trim() } : { t: 'gap', h: 2 };
      blocks.push({ t: 'keep', blocks: [close, signBlock(ctx, d, 'sign')] });
      return { title: 'Confirmation of Employment', recipient: p.name, personId: p.id, blocks,
        summary: [['To', p.name], ['Confirmed from', U.fmtDateShort(d.confirmationDate)], ['Salary', U.inr(s) + ' a month'], ['Designation', req(d.newDesignation) ? d.newDesignation + ' (new)' : d.designation]] };
    },
  };

  /* Experience and relieving letter */
  T.XL = {
    code: 'XL', dir: 'I', label: 'Experience letter', hint: 'Relieving and experience', group: 'team', sign: 'sign', icon: 'doc',
    sections: [
      { title: 'Employee', fields: [{ k: 'personId', type: 'person', label: 'Employee', required: true, kinds: ['employee'] }] },
      { title: 'Service', fields: [
        { k: 'joiningDate', type: 'date', label: 'Joined on', required: true, half: true },
        { k: 'lastWorkingDay', type: 'date', label: 'Last working day', required: true, half: true },
        { k: 'designation', type: 'text', label: 'Last designation', required: true, max: 60 },
        { k: 'workSummary', type: 'textarea', label: 'Worked on (optional)', rows: 2, max: 400 },
        { k: 'duesSettled', type: 'toggle', label: 'All dues have been settled' },
        { k: 'conductLine', type: 'textarea', label: 'Conduct line (optional)', rows: 2, max: 300 },
      ] },
      { title: 'Signed by', collapsed: true, fields: [{ k: 'signatoryId', type: 'signatory', label: 'Signatory' }] },
    ],
    defaults(ctx) { return { signatoryId: defaultSignatory(ctx), duesSettled: false }; },
    prefill(d, ctx) { const p = byId(ctx.people, d.personId) || {}; const ol = offerOf(ctx, d.personId);
      d.joiningDate = d.joiningDate || p.joiningDate || (ol && ol.data && ol.data.joiningDate) || ''; d.designation = d.designation || p.designation || (ol && ol.data && ol.data.designation) || ''; return d; },
    validate(d) { const e = {}; if (!req(d.personId)) e.personId = 'Pick the employee.'; if (!U.parseISO(d.joiningDate)) e.joiningDate = 'Choose the date.';
      if (!U.parseISO(d.lastWorkingDay)) e.lastWorkingDay = 'Choose the date.';
      else if (U.parseISO(d.joiningDate) && d.lastWorkingDay < d.joiningDate) e.lastWorkingDay = 'Last working day is before the joining date.';
      if (!req(d.designation)) e.designation = 'Required.'; return e; },
    build(d, ctx) {
      const p = byId(ctx.people, d.personId) || {}; const fn = U.firstName(p.name);
      const blocks = [
        { t: 'to', lines: [p.name].concat(p.id ? ['Person ID: ' + p.id] : []) },
        { t: 'subject', text: 'Relieving and Experience Letter' },
        { t: 'p', text: 'This is to certify that **' + p.name + '** was employed with Studio Adrah, Hyderabad, from ' + U.fmtDate(d.joiningDate) + ' to ' + U.fmtDate(d.lastWorkingDay) + ', and last held the position of **' + d.designation + '**.' },
      ];
      if (req(d.workSummary)) blocks.push({ t: 'p', text: 'During this period, ' + fn + ' worked on ' + d.workSummary.trim().replace(/\.$/, '') + '.' });
      blocks.push({ t: 'p', text: fn + ' has been relieved from the services of Studio Adrah at the close of working hours on ' + U.fmtDate(d.lastWorkingDay) + ', after completing the handover of work and Firm property.' + (d.duesSettled ? ' All dues have been settled.' : '') });
      if (req(d.conductLine)) blocks.push({ t: 'p', text: d.conductLine.trim() });
      blocks.push({ t: 'keep', blocks: [{ t: 'p', text: 'We thank ' + fn + ' for the contribution to Studio Adrah and wish every success in the future.' }, signBlock(ctx, d, 'sign')] });
      return { title: 'Relieving and Experience Letter', recipient: p.name, personId: p.id, blocks,
        summary: [['To', p.name], ['Service', U.fmtDateShort(d.joiningDate) + ' – ' + U.fmtDateShort(d.lastWorkingDay)], ['Designation', d.designation], ['Dues settled', d.duesSettled ? 'Yes' : 'Not stated']] };
    },
  };

  /* Circular */
  T.CR = {
    code: 'CR', dir: 'I', label: 'Circular', hint: 'Notice to all staff', group: 'team', sign: 'system', icon: 'megaphone',
    sections: [{ title: 'Circular', fields: [
      { k: 'title', type: 'text', label: 'Title', required: true, max: 100, suggest: ['Holiday list 2027', 'HR Policy update'] },
      { k: 'audience', type: 'text', label: 'For', max: 80 },
      { k: 'effective', type: 'date', label: 'Effective from', half: true },
      { k: 'body', type: 'textarea', label: 'Text', required: true, rows: 10, max: 12000, help: 'Blank line = new paragraph. Lines starting with "- " become bullets.' },
    ] }],
    defaults(ctx) { return { audience: 'All employees and interns', effective: U.todayISO(ctx.now) }; },
    validate(d) { const e = {}; if (!req(d.title)) e.title = 'Add a title.'; if (!req(d.body)) e.body = 'Write the circular.'; return e; },
    build(d, ctx) {
      const blocks = [{ t: 'title', text: d.title }, { t: 'kv', rows: [['For', d.audience], ['Effective from', U.fmtDate(d.effective)]] }].concat(paras(d.body)).concat([signBlock(ctx, d, 'system')]);
      return { title: d.title, recipient: d.audience || 'All staff', blocks, summary: [['Title', d.title], ['For', d.audience], ['Effective', U.fmtDateShort(d.effective)]] };
    },
  };


  /* Payslip (system-generated, no signature). One fixed component, one optional second component, no deductions. */
  const MONTHS_ = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function isMonth(m) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || '')); }
  function monthLabel(m) { return isMonth(m) ? MONTHS_[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4) : ''; }
  function monthShift(m, n) { const y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + n; const d = new Date(Date.UTC(y, mo, 1)); return d.toISOString().slice(0, 7); }
  function monthDays(m) { return new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate(); }
  function payslipsOf(ctx, personId) { return rowsFor(ctx, r => r.type === 'PS' && r.personId === personId).sort((a, b) => String((b.data || {}).month).localeCompare(String((a.data || {}).month))); }
  function salaryFor(ctx, personId, month) {
    // newest wins: last payslip, then confirmation letter, then offer letter (probation pay until probation ends)
    const ps = payslipsOf(ctx, personId)[0]; if (ps && ps.data && ps.data.fixed) return { fixed: ps.data.fixed, from: 'last payslip' };
    const pc = latest(rowsFor(ctx, r => r.type === 'PC' && r.personId === personId)); if (pc && pc.data && pc.data.salary) return { fixed: pc.data.salary, from: 'confirmation letter' };
    const ol = offerOf(ctx, personId); const od = ol && ol.data || {};
    if (ol && od.joiningDate) { const end = U.addMonths(od.joiningDate, +od.probationMonths || 6).slice(0, 7); const sal = month && month >= end ? od.confirmedSalary : od.probationSalary; if (sal) return { fixed: sal, from: 'offer letter' }; }
    return null;
  }
  T.PS = {
    code: 'PS', dir: 'I', label: 'Payslip', hint: 'Monthly salary', group: 'team', sign: 'system', icon: 'wallet',
    sections: [
      { title: 'Employee', fields: [{ k: 'personId', type: 'person', label: 'Employee', required: true, kinds: ['employee'] }] },
      { title: 'Pay', fields: [
        { k: 'month', type: 'month', label: 'Salary for', required: true },
        { k: 'fixed', type: 'money', label: 'Fixed salary', required: true, suffix: 'for the month' },
        { k: 'otherLabel', type: 'text', label: 'Other component', half: true, max: 40, suggest: ['Bonus', 'Incentive', 'Arrears', 'Reimbursement'] },
        { k: 'otherAmount', type: 'money', label: 'Amount (optional)', half: true },
        { k: '_netpay', type: 'netpay' },
      ] },
      { title: 'Payment', fields: [
        { k: 'mode', type: 'chips', label: 'Paid by', options: ['Bank transfer', 'UPI', 'Cheque', 'Cash'], required: true },
        { k: 'paidOn', type: 'date', label: 'Paid on', required: true, half: true },
        { k: 'txnRef', type: 'text', label: 'Reference (optional)', placeholder: 'UTR / cheque no.', half: true, max: 40 },
      ] },
    ],
    defaults(ctx) { return { month: monthShift(U.todayISO(ctx.now).slice(0, 7), -1), otherLabel: 'Bonus', mode: 'Bank transfer', paidOn: U.todayISO(ctx.now) }; },
    prefill(d, ctx) {
      const last = payslipsOf(ctx, d.personId)[0];
      if (last && last.data) { const ld = last.data; d.mode = ld.mode || d.mode; d.otherLabel = ld.otherLabel || d.otherLabel; if (isMonth(ld.month) && (!d.month || d.month <= ld.month)) d.month = monthShift(ld.month, 1); }
      const s = salaryFor(ctx, d.personId, d.month); if (s) d.fixed = String(s.fixed);
      return d;
    },
    similar(d, ctx) { const o = { otherAmount: '', txnRef: '', paidOn: U.todayISO(ctx.now) }; if (isMonth(d.month)) o.month = monthShift(d.month, 1); return o; },
    validate(d, ctx) {
      const e = {}; const now = U.todayISO(ctx.now).slice(0, 7);
      if (!req(d.personId)) e.personId = 'Pick the employee.';
      if (!isMonth(d.month)) e.month = 'Choose the month.'; else if (d.month > now) e.month = 'That month hasn\'t started yet.';
      const f = U.toPaise(d.fixed); if (f == null || f <= 0) e.fixed = 'Enter the fixed salary.'; else if (f > 1e10) e.fixed = 'That amount looks too large. Check the digits.';
      if (req(d.otherAmount)) { const o = U.toPaise(d.otherAmount); if (o == null || o < 0) e.otherAmount = 'Check the amount.'; else if (o > 0 && !req(d.otherLabel)) e.otherLabel = 'Name this component, e.g. Bonus.'; }
      if (!req(d.mode)) e.mode = 'Choose how it was paid.';
      if (!U.parseISO(d.paidOn)) e.paidOn = 'Choose the payment date.'; else if (d.paidOn > U.todayISO(ctx.now)) e.paidOn = 'Payment date can\'t be in the future.';
      return e;
    },
    warnings(d, ctx) {
      const w = [];
      if (d.personId && isMonth(d.month)) {
        const dup = payslipsOf(ctx, d.personId).find(r => r.data && r.data.month === d.month && r.id !== d._editingRowId);
        if (dup) w.push('A payslip for ' + monthLabel(d.month) + ' already exists (' + dup.ref + '). To change it, use Correct on that one instead.');
        const s = salaryFor(ctx, d.personId, d.month); const f = U.toPaise(d.fixed);
        const sp = s ? U.toPaise(s.fixed) : null; if (sp && f && f !== sp) w.push('Fixed salary differs from the ' + s.from + ' (' + U.inr(sp) + ').');
      }
      if (isMonth(d.month) && U.parseISO(d.paidOn) && d.paidOn < d.month + '-01') w.push('Paid before the month began. Check the month and the date.');
      return w;
    },
    build(d, ctx) {
      const p = byId(ctx.people, d.personId) || {};
      const f = U.toPaise(d.fixed) || 0; const o = U.toPaise(d.otherAmount) || 0; const net = f + o;
      const period = isMonth(d.month) ? '1–' + monthDays(d.month) + ' ' + monthLabel(d.month) : '';
      const rows = [['Fixed salary', U.inr(f)]]; if (o > 0) rows.push([d.otherLabel || 'Bonus', U.inr(o)]);
      const blocks = [
        { t: 'title', text: 'Payslip – ' + monthLabel(d.month) },
        { t: 'kv', rows: [['Employee', p.name, true], ['Person ID', p.id], ['Designation', p.designation], ['Pay period', period], ['Paid on', U.fmtDate(d.paidOn)], ['Paid by', d.mode + (req(d.txnRef) ? '  ·  ' + d.txnRef : '')]] },
        { t: 'table', cols: [{ label: 'Earnings', w: 3 }, { label: 'Amount', w: 1.4, align: 'right' }], rows, foot: ['Total earnings', U.inr(net)] },
        { t: 'amount', label: 'NET PAY', amount: U.inr(net), words: U.rupeesLine(net) },
        signBlock(ctx, d, 'system'),
      ];
      return { title: 'Payslip – ' + monthLabel(d.month), recipient: p.name, personId: p.id, amount: net, blocks,
        summary: [['Employee', p.name], ['Month', monthLabel(d.month)], ['Fixed salary', U.inr(f)], o > 0 ? [d.otherLabel || 'Bonus', U.inr(o)] : null, ['Net pay', U.inr(net)], ['', U.rupeesLine(net)], ['Paid', d.mode + ' · ' + U.fmtDateShort(d.paidOn)]].filter(Boolean) };
    },
  };

  /* Quotation number (no PDF) */
  T.QT = {
    code: 'QT', dir: 'E', label: 'Quotation no.', hint: 'Number for the sheet', group: 'client', sign: 'none', noPdf: true, icon: 'list',
    sections: [
      { title: 'Client', fields: [{ k: 'clientId', type: 'client', required: true }] },
      { title: 'Project', fields: [{ k: 'projectId', type: 'project', required: true }] },
      { title: 'Quotation', fields: [{ k: 'amount', type: 'money', label: 'Quoted total (optional)' }, { k: 'note', type: 'text', label: 'Note (optional)', max: 120 }] },
    ],
    defaults() { return {}; },
    validate(d) { const e = {}; if (!req(d.clientId)) e.clientId = 'Pick or add the client.'; if (!req(d.projectId)) e.projectId = 'Pick or add the project.';
      if (req(d.amount) && U.toPaise(d.amount) == null) e.amount = 'Check the amount.'; return e; },
    build(d, ctx) { const cl = byId(ctx.clients, d.clientId) || {}; const pr = byId(ctx.projects, d.projectId) || {}; const a = U.toPaise(d.amount);
      return { title: 'Quotation', recipient: cl.name, clientId: cl.id, projectId: pr.id, amount: a, blocks: [], summary: [['Client', cl.name], ['Project', (pr.id || '') + ' · ' + (pr.name || '')], ['Total', a ? U.inr(a) : '—']] }; },
  };

  function defaultSignatory(ctx) { const s = (ctx.people || []).find(p => p.isSignatory && p.active !== false); return s ? s.id : ''; }
  function defaultManager(ctx) { const s = (ctx.people || []).find(p => p.isManager && p.active !== false); return s ? s.id : defaultSignatory(ctx); }

  const ORDER = { client: ['RC', 'FP', 'LT_E', 'QT'], team: ['PS', 'OL', 'PC', 'XL', 'IL', 'IC', 'CR', 'LT_I'] };
  function key(code, dir) { return code === 'LT' ? 'LT_' + dir : code; }
  function footer(ctx) { const s = ctx.settings || {}; return 'Studio Adrah, sole proprietorship of ' + (s.proprietor || 'Rahul Ch') + (s.udyamNo ? '  ·  Udyam Reg. No. ' + s.udyamNo : ''); }
  function firm(ctx) { const s = ctx.settings || {}; return { phone: s.phone || '+91 7207261076', email: s.email || 'studioadrah@gmail.com', address: s.address || 'H. No. 6-9, Anupuram Colony, Dr. AS Rao Nagar, Kapra, Hyderabad 500062' }; }

  /* Next document suggestions for a person */
  function nextFor(ctx, person) {
    const today = U.todayISO(ctx.now); const out = [];
    const ol = offerOf(ctx, person.id);
    if (ol && !hasDoc(ctx, person.id, 'PC') && !hasDoc(ctx, person.id, 'XL') && ol.data && ol.data.joiningDate) {
      const end = U.addMonths(ol.data.joiningDate, +ol.data.probationMonths || 6);
      if (end <= today) out.push({ type: 'PC', text: 'Probation ended on ' + U.fmtDateShort(end) + '. Issue the confirmation letter?', cta: 'Issue confirmation' });
    }
    const lastPs = payslipsOf(ctx, person.id)[0]; const due = monthShift(today.slice(0, 7), -1);
    if (person.kind === 'employee' && person.active !== false && lastPs && lastPs.data && isMonth(lastPs.data.month) && lastPs.data.month < due && !hasDoc(ctx, person.id, 'XL'))
      out.push({ type: 'PS', text: 'No payslip yet for ' + monthLabel(due) + '.', cta: 'Issue payslip' });
    const il = internshipOf(ctx, person.id);
    if (il && !hasDoc(ctx, person.id, 'IC') && il.data && il.data.endDate && il.data.endDate <= today)
      out.push({ type: 'IC', text: 'Internship ended on ' + U.fmtDateShort(il.data.endDate) + '. Issue the certificate?', cta: 'Issue certificate' });
    return out;
  }

  const api = { T, ORDER, key, footer, firm, projectFinance, offerOf, internshipOf, nextFor, byId, LIVE, paras, monthLabel, monthShift, isMonth };
  root.Docs = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
