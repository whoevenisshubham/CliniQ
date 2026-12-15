import { createHash } from "node:crypto";

const WS_ID = "10000000-0000-4000-8000-000000000001";
const PRIMARY_DOC = "10000000-0000-4000-8000-000000000101";
const DOC_KAVITA = "10000000-0000-4000-8000-000000000102";
const U_REC = "10000000-0000-4000-8000-000000000103";

const EXTRA_DOCTORS = [
  { id: "10000000-0000-4000-8000-000000000106", email: "dr.rohan@cliniq.demo", role: "doctor", name: "Dr. Rohan Verma", department: "Pulmonology & Respiratory", phone: "+91 98110 11006" },
  { id: "10000000-0000-4000-8000-000000000107", email: "dr.ananya@cliniq.demo", role: "doctor", name: "Dr. Ananya Nair", department: "Pediatrics", phone: "+91 98110 11007" },
  { id: "10000000-0000-4000-8000-000000000108", email: "dr.siddharth@cliniq.demo", role: "doctor", name: "Dr. Siddharth Joshi", department: "Orthopedics", phone: "+91 98110 11008" },
];

const EXTRA_PATIENT_SPECS = [
  { num: 7,  name: "Aarav Mehta",    dob: "2018-06-14", gender: "M", bg: "O+",  allergies: ["Amoxicillin"], chronic: ["Recurrent Tonsillitis"], lang: "hi",       doc: "10000000-0000-4000-8000-000000000107", addr: "Sector 50, Gurugram (Synthetic)" },
  { num: 8,  name: "Neha Gupta",     dob: "1994-03-22", gender: "F", bg: "B+",  allergies: [],              chronic: ["Gestational Diabetes (Resolved)", "PCOS"], lang: "en", doc: DOC_KAVITA, addr: "Sector 56, Gurugram (Synthetic)" },
  { num: 9,  name: "Harbans Lal",    dob: "1956-10-08", gender: "M", bg: "A+",  allergies: ["Aspirin"],     chronic: ["COPD", "Essential Hypertension"], lang: "hi", doc: "10000000-0000-4000-8000-000000000106", addr: "DLF Phase 2, Gurugram (Synthetic)" },
  { num: 10, name: "Karan Malhotra", dob: "1998-08-19", gender: "M", bg: "AB+", allergies: [],              chronic: [], lang: "hinglish", doc: PRIMARY_DOC, addr: "Sector 29, Gurugram (Synthetic)" },
  { num: 11, name: "Pooja Iyer",     dob: "1991-01-11", gender: "F", bg: "O-",  allergies: ["Ibuprofen"],   chronic: ["Chronic Migraine"], lang: "en", doc: PRIMARY_DOC, addr: "South City 1, Gurugram (Synthetic)" },
  { num: 12, name: "Riya Chatterjee",dob: "1996-09-27", gender: "F", bg: "A-",  allergies: [],              chronic: ["Hypothyroidism"], lang: "en", doc: DOC_KAVITA, addr: "Sushant Lok 1, Gurugram (Synthetic)" },
  { num: 13, name: "Sunita Devi",    dob: "1962-04-04", gender: "F", bg: "B-",  allergies: ["Diclofenac"],  chronic: ["Knee Osteoarthritis", "Type 2 Diabetes"], lang: "hi", doc: "10000000-0000-4000-8000-000000000108", addr: "Palam Vihar, Gurugram (Synthetic)" },
  { num: 14, name: "Kavya Nair",     dob: "1985-12-03", gender: "F", bg: "O+",  allergies: ["Sulfa drugs"], chronic: ["Recurrent UTI"], lang: "en", doc: PRIMARY_DOC, addr: "Nirvana Country, Gurugram (Synthetic)" },
  { num: 15, name: "Rajesh Khanna",  dob: "1967-05-16", gender: "M", bg: "A+",  allergies: [],              chronic: ["Coronary Artery Disease", "Dyslipidemia"], lang: "hi", doc: DOC_KAVITA, addr: "Sector 43, Gurugram (Synthetic)" },
  { num: 16, name: "Diya Kulkarni",  dob: "2019-11-21", gender: "F", bg: "B+",  allergies: [],              chronic: ["Mild Intermittent Asthma"], lang: "en", doc: "10000000-0000-4000-8000-000000000107", addr: "Sector 47, Gurugram (Synthetic)" },
  { num: 17, name: "Anjali Bose",    dob: "2001-07-08", gender: "F", bg: "A+",  allergies: [],              chronic: ["Iron Deficiency Anemia"], lang: "en", doc: PRIMARY_DOC, addr: "Cyber Hub Residences, Gurugram (Synthetic)" },
  { num: 18, name: "Manish Tiwari",  dob: "1989-02-14", gender: "M", bg: "O+",  allergies: [],              chronic: ["GERD"], lang: "hinglish", doc: PRIMARY_DOC, addr: "Sector 14, Gurugram (Synthetic)" },
  { num: 19, name: "Mohan Lal",      dob: "1964-06-30", gender: "M", bg: "B+",  allergies: ["Codeine"],     chronic: ["Type 2 Diabetes", "Diabetic Neuropathy"], lang: "hi", doc: DOC_KAVITA, addr: "Old DLF Colony, Gurugram (Synthetic)" },
  { num: 20, name: "Deepak Yadav",   dob: "1979-08-05", gender: "M", bg: "AB-", allergies: [],              chronic: ["Allergic Rhinitis", "Acute Bronchitis"], lang: "hinglish", doc: "10000000-0000-4000-8000-000000000106", addr: "Sector 15, Gurugram (Synthetic)" },
  { num: 21, name: "Shruti Menon",   dob: "1993-04-28", gender: "F", bg: "O+",  allergies: [],              chronic: ["Chronic Sinusitis"], lang: "en", doc: "10000000-0000-4000-8000-000000000106", addr: "MG Road, Gurugram (Synthetic)" },
  { num: 22, name: "Gaurav Sethi",   dob: "1977-09-12", gender: "M", bg: "A+",  allergies: ["Naproxen"],    chronic: ["Hyperuricemia", "Essential Hypertension"], lang: "en", doc: "10000000-0000-4000-8000-000000000108", addr: "Sector 49, Gurugram (Synthetic)" },
  { num: 23, name: "Alka Bansal",    dob: "1973-03-17", gender: "F", bg: "B+",  allergies: [],              chronic: ["Cervical Spondylosis"], lang: "hi", doc: "10000000-0000-4000-8000-000000000108", addr: "Sector 21, Gurugram (Synthetic)" },
  { num: 24, name: "Farhan Qureshi", dob: "1986-10-25", gender: "M", bg: "O+",  allergies: [],              chronic: ["Fatty Liver (MASLD)"], lang: "hinglish", doc: PRIMARY_DOC, addr: "Sector 38, Gurugram (Synthetic)" },
];

const CLINICAL_TEMPLATES = [
  {
    complaint: "High fever with retro-orbital headache and myalgia for 3 days",
    exam: "Febrile (101.8F), mild conjunctival injection, tourniquet negative",
    symptoms: ["Fever", "Retro-orbital headache", "Myalgia"],
    diagnosis: ["Dengue fever without warning signs"],
    icd: [{ code: "A90", description: "Dengue fever [classical dengue]", confidence: 0.94 }],
    meds: [{ name: "Paracetamol", dose: "650 mg", freq: "SOS q6h max 4/day", dur: "5 days", brand: "Dolo 650", bp: 34, gp: 12, ja: 7 }],
    labs: ["Dengue NS1 Antigen", "Complete Blood Count", "SGOT/SGPT"],
    bpS: 112, bpD: 74, hr: 98, temp: 101.8, spo2: 98, hba1c: null,
    summary: "Suspected monsoon dengue; hydration protocol explained, avoid NSAIDs, repeat platelet count in 24h.",
    hindiHeadline: "तेज बुखार और डेंगू जांच सलाह",
  },
  {
    complaint: "Persistent productive cough, wheezing, and evening breathlessness",
    exam: "Bilateral expiratory rhonchi, SpO2 94% on room air",
    symptoms: ["Productive cough", "Wheezing", "Dyspnea on exertion"],
    diagnosis: ["Acute bronchitis", "Mild bronchial asthma"],
    icd: [{ code: "J20.9", description: "Acute bronchitis, unspecified", confidence: 0.93 }, { code: "J45.909", description: "Unspecified asthma, uncomplicated", confidence: 0.89 }],
    meds: [
      { name: "Azithromycin", dose: "500 mg", freq: "Once daily", dur: "5 days", brand: "Azithral 500", bp: 119, gp: 42, ja: 24 },
      { name: "Budesonide", dose: "200 mcg", freq: "2 puffs twice daily", dur: "30 days", brand: "Budecort 200", bp: 315, gp: 145, ja: 82 },
    ],
    labs: ["Spirometry PFT", "Chest X-Ray PA"],
    bpS: 126, bpD: 80, hr: 90, temp: 99.1, spo2: 94, hba1c: null,
    summary: "Airway inflammation; started short course macrolide and inhaled corticosteroid.",
    hindiHeadline: "सांस और खांसी के लिए इनहेलर व दवा योजना",
  },
  {
    complaint: "Quarterly Type 2 Diabetes and hypertension review with fasting labs",
    exam: "BMI 26.4, foot monofilament intact bilaterally, S1/S2 normal",
    symptoms: ["Mild post-prandial fatigue"],
    diagnosis: ["Type 2 diabetes mellitus without complications", "Essential hypertension"],
    icd: [{ code: "E11.9", description: "Type 2 diabetes mellitus without complications", confidence: 0.97 }, { code: "I10", description: "Essential (primary) hypertension", confidence: 0.95 }],
    meds: [
      { name: "Metformin", dose: "500 mg", freq: "Twice daily after meals", dur: "30 days", brand: "Glycomet 500 SR", bp: 98, gp: 22, ja: 16 },
      { name: "Telmisartan", dose: "40 mg", freq: "Once daily morning", dur: "30 days", brand: "Telma 40", bp: 185, gp: 42, ja: 24 },
    ],
    labs: ["HbA1c", "Urine Microalbumin", "Fasting Lipid Profile"],
    bpS: 132, bpD: 84, hr: 76, temp: 98.4, spo2: 99, hba1c: 7.2,
    summary: "Stable glycemic and BP control; reinforce Jan Aushadhi generic adherence and low-salt diet.",
    hindiHeadline: "डायबिटीज और बीपी नियमित फॉलो-अप सारांश",
  },
  {
    complaint: "Bilateral knee stiffness worse climbing stairs for 2 months",
    exam: "Mild medial joint line tenderness, crepitus present, no effusion",
    symptoms: ["Knee arthralgia", "Morning stiffness < 20 min"],
    diagnosis: ["Osteoarthritis of knee, unspecified"],
    icd: [{ code: "M17.9", description: "Osteoarthritis of knee, unspecified", confidence: 0.91 }],
    meds: [
      { name: "Paracetamol", dose: "650 mg", freq: "Twice daily after food", dur: "10 days", brand: "Dolo 650", bp: 34, gp: 12, ja: 7 },
      { name: "Pantoprazole", dose: "40 mg", freq: "Once daily before breakfast", dur: "15 days", brand: "Pan 40", bp: 155, gp: 28, ja: 14 },
    ],
    labs: ["Serum Uric Acid", "Vitamin D 25-OH", "X-Ray Both Knees Standing"],
    bpS: 136, bpD: 84, hr: 74, temp: 98.2, spo2: 98, hba1c: null,
    summary: "Early degenerative knee osteoarthritis; quadriceps strengthening advised, avoided systemic NSAIDs due to gastric/renal caution.",
    hindiHeadline: "घुटनों के दर्द और फिजियोथेरेपी सलाह",
  },
  {
    complaint: "Weight gain, lethargy, and TSH elevation check",
    exam: "No thyromegaly, bradycardia absent, dry skin noted",
    symptoms: ["Lethargy", "Cold intolerance"],
    diagnosis: ["Hypothyroidism, unspecified"],
    icd: [{ code: "E03.9", description: "Hypothyroidism, unspecified", confidence: 0.96 }],
    meds: [{ name: "Levothyroxine", dose: "50 mcg", freq: "Empty stomach early morning", dur: "30 days", brand: "Thyronorm 50", bp: 110, gp: 38, ja: 21 }],
    labs: ["TSH Reflex Free T4"],
    bpS: 118, bpD: 76, hr: 68, temp: 98.0, spo2: 99, hba1c: null,
    summary: "Titrated morning levothyroxine; keep 45 min gap before breakfast or tea.",
    hindiHeadline: "थायरॉयड दवा और सुबह सेवन नियम",
  },
  {
    complaint: "Burning micturition and urinary frequency for 2 days",
    exam: "Suprapubic mild tenderness, no flank CVA tenderness",
    symptoms: ["Dysuria", "Urinary frequency"],
    diagnosis: ["Urinary tract infection, site not specified"],
    icd: [{ code: "N39.0", description: "Urinary tract infection, site not specified", confidence: 0.92 }],
    meds: [{ name: "Nitrofurantoin", dose: "100 mg", freq: "Twice daily with food", dur: "7 days", brand: "Martifur MR", bp: 148, gp: 56, ja: 32 }],
    labs: ["Urine Routine & Microscopy", "Urine Culture & Sensitivity"],
    bpS: 120, bpD: 78, hr: 84, temp: 99.6, spo2: 99, hba1c: null,
    summary: "Uncomplicated lower UTI; oral nitrofurantoin started, sulfa avoided.",
    hindiHeadline: "यूरिन इंफेक्शन जांच और एंटीबायोटिक कोर्स",
  },
];

const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex");
const uuidPadded = (prefix, num) => `${prefix}-0000-4000-8000-${String(num).padStart(12, "0")}`;

export async function seedExpandedCohort(admin, { demoPassword, existingAuthByEmail }) {
  // 1. Ensure extra clinicians in public.users + Supabase Auth + workspace_memberships
  let extraAuthCreated = 0;
  let extraUsersLinked = 0;

  for (const doc of EXTRA_DOCTORS) {
    let authUser = existingAuthByEmail.get(doc.email.toLowerCase());
    if (!authUser) {
      const created = await admin.auth.admin.createUser({
        email: doc.email,
        password: demoPassword,
        email_confirm: true,
        user_metadata: { name: doc.name, synthetic_demo: true },
      });
      if (!created.error && created.data.user) {
        authUser = created.data.user;
        existingAuthByEmail.set(doc.email.toLowerCase(), authUser);
        extraAuthCreated += 1;
      }
    }
    const { data: existingDoc } = await admin.from("users").select("id,auth_user_id").eq("id", doc.id).maybeSingle();
    if (!existingDoc) {
      await admin.from("users").insert({
        id: doc.id,
        email: doc.email,
        role: doc.role,
        name: doc.name,
        phone: doc.phone,
        department: doc.department,
        language_pref: "en",
        is_active: true,
        is_demo: true,
        auth_user_id: authUser?.id ?? null,
      });
      extraUsersLinked += 1;
    } else if (authUser && existingDoc.auth_user_id !== authUser.id) {
      await admin.from("users").update({ auth_user_id: authUser.id }).eq("id", doc.id).eq("is_demo", true);
      extraUsersLinked += 1;
    }

    await admin.from("workspace_memberships").upsert(
      { workspace_id: WS_ID, user_id: doc.id, role: "doctor", status: "active" },
      { onConflict: "workspace_id,user_id", ignoreDuplicates: true }
    );
  }

  // 2. Ensure 18 additional synthetic patients + users + care relationships
  const allExtraUserIds = EXTRA_PATIENT_SPECS.map((s) => uuidPadded("10000000", 200 + s.num));
  const { data: existingExtraUsers } = await admin.from("users").select("id").in("id", allExtraUserIds);
  const haveUserIds = new Set((existingExtraUsers ?? []).map((u) => u.id));

  const missingPatientUsers = [];
  const missingPatients = [];
  for (const s of EXTRA_PATIENT_SPECS) {
    const uid = uuidPadded("10000000", 200 + s.num);
    const pid = uuidPadded("20000000", s.num);
    if (!haveUserIds.has(uid)) {
      const slug = s.name.toLowerCase().replace(/[^a-z]+/g, ".");
      missingPatientUsers.push({
        id: uid,
        email: `${slug}@cliniq.demo`,
        role: "patient",
        name: s.name,
        phone: `+91 98765 432${String(s.num).padStart(2, "0")}`,
        language_pref: s.lang,
        is_active: true,
        is_demo: true,
      });
    }
    missingPatients.push({
      id: pid,
      user_id: uid,
      name: s.name,
      dob: s.dob,
      gender: s.gender,
      blood_group: s.bg,
      allergies: s.allergies,
      chronic_conditions: s.chronic,
      phone: `+91 98765 432${String(s.num).padStart(2, "0")}`,
      address: s.addr,
      emergency_contact: `Family Contact +91 98765 000${String(s.num).padStart(2, "0")}`,
      is_demo: true,
    });
  }
  if (missingPatientUsers.length) {
    await admin.from("users").upsert(missingPatientUsers, { onConflict: "email", ignoreDuplicates: true });
  }
  const { data: existingPts } = await admin.from("patients").select("id").in("id", missingPatients.map((p) => p.id));
  const havePtIds = new Set((existingPts ?? []).map((p) => p.id));
  const toInsertPatients = missingPatients.filter((p) => !havePtIds.has(p.id));
  if (toInsertPatients.length) {
    await admin.from("patients").insert(toInsertPatients);
  }

  // Grant clinical care_relationships to Dr. Arjun + assigned specialist + receptionist for seamless demos
  const { data: existingRels } = await admin
    .from("care_relationships")
    .select("patient_id,provider_id,scope")
    .eq("workspace_id", WS_ID);
  const relKeySet = new Set((existingRels ?? []).map((r) => `${r.patient_id}:${r.provider_id}:${r.scope}`));

  const relRows = [];
  for (const s of EXTRA_PATIENT_SPECS) {
    const uid = uuidPadded("10000000", 200 + s.num);
    const pid = uuidPadded("20000000", s.num);
    const providers = [...new Set([PRIMARY_DOC, s.doc])];
    for (const docId of providers) {
      if (!relKeySet.has(`${pid}:${docId}:clinical`)) {
        relRows.push({ patient_id: pid, workspace_id: WS_ID, provider_id: docId, scope: "clinical", granted_by: uid });
      }
    }
    if (!relKeySet.has(`${pid}:${U_REC}:intake`)) {
      relRows.push({ patient_id: pid, workspace_id: WS_ID, provider_id: U_REC, scope: "intake", granted_by: uid });
    }
  }
  if (relRows.length) {
    await admin.from("care_relationships").insert(relRows);
  }

  // 3. Seed 36 multi-month historical consultations spanning 165 days + drafts + immutable versions
  const consultationSeeds = [];
  const basePatients = [
    ...EXTRA_PATIENT_SPECS,
    { num: 1, name: "Priya Sharma", doc: PRIMARY_DOC },
    { num: 2, name: "Ramesh Patel", doc: DOC_KAVITA },
    { num: 3, name: "Anita Verma", doc: "10000000-0000-4000-8000-000000000106" },
    { num: 4, name: "Suresh Kumar", doc: PRIMARY_DOC },
    { num: 5, name: "Meera Singh", doc: DOC_KAVITA },
    { num: 6, name: "Vikram Malhotra", doc: PRIMARY_DOC },
  ];

  // Spread 36 visits across months (-165d to -2d) so 7D, 30D, 90D, and 6M analytics curves look dense
  const daysOffsets = [
    165, 158, 151, 144, 138, 132,
    124, 118, 110, 102, 95, 88,
    82, 76, 70, 64, 58, 52,
    46, 40, 35, 29, 26, 22,
    19, 16, 13, 11, 9, 7,
    6, 5, 4, 3, 2, 1,
  ];

  for (let idx = 0; idx < daysOffsets.length; idx++) {
    const seq = 101 + idx;
    const cid = uuidPadded("30000000", seq);
    const evId = uuidPadded("40000000", seq);
    const pat = basePatients[idx % basePatients.length];
    const patId = uuidPadded("20000000", pat.num);
    const tpl = CLINICAL_TEMPLATES[idx % CLINICAL_TEMPLATES.length];
    const startedMs = Date.now() - daysOffsets[idx] * 86_400_000 - (idx % 6) * 3_600_000;
    const startedAt = new Date(startedMs).toISOString();
    const endedAt = new Date(startedMs + (14 + (idx % 12)) * 60_000).toISOString();
    const docIds = [PRIMARY_DOC, DOC_KAVITA, "10000000-0000-4000-8000-000000000106", "10000000-0000-4000-8000-000000000107", "10000000-0000-4000-8000-000000000108"];
    const docId = idx % 3 === 0 ? PRIMARY_DOC : (pat.doc || docIds[idx % docIds.length]);

    const meds = tpl.meds.map((m, mi) => ({
      id: uuidPadded("50000000", seq * 10 + mi),
      name: m.name,
      dose: m.dose,
      frequency: m.freq,
      duration: m.dur,
      route: m.name === "Budesonide" ? "Inhalation" : "Oral",
      instructions: m.freq,
      unknownFields: [],
    }));
    const vitals = [
      { name: "bp_systolic", value: tpl.bpS + (idx % 5) - 2, unit: "mmHg", observedAt: startedAt },
      { name: "bp_diastolic", value: tpl.bpD + (idx % 4) - 1, unit: "mmHg", observedAt: startedAt },
      { name: "heart_rate", value: tpl.hr + (idx % 7) - 3, unit: "bpm", observedAt: startedAt },
      { name: "temperature", value: tpl.temp, unit: "°F", observedAt: startedAt },
      { name: "spo2", value: tpl.spo2, unit: "%", observedAt: startedAt },
      ...(tpl.hba1c ? [{ name: "hba1c", value: tpl.hba1c, unit: "%", observedAt: startedAt }] : []),
    ];
    // STRICT 8-KEY SNAPSHOT INVARIANT
    const snapshot = {
      chief_complaint: tpl.complaint,
      physical_examination: tpl.exam,
      symptoms: tpl.symptoms,
      diagnosis: tpl.diagnosis,
      medications: meds,
      lab_tests_ordered: tpl.labs,
      vitals,
      clinical_summary: tpl.summary,
    };

    consultationSeeds.push({ seq, cid, evId, patId, patNum: pat.num, docId, startedAt, endedAt, tpl, snapshot });
  }

  const { data: existingConsults } = await admin
    .from("consultations")
    .select("id")
    .in("id", consultationSeeds.map((c) => c.cid));
  const haveConsultIds = new Set((existingConsults ?? []).map((c) => c.id));
  const newConsults = consultationSeeds
    .filter((c) => !haveConsultIds.has(c.cid))
    .map((c) => ({
      id: c.cid,
      doctor_id: c.docId,
      patient_id: c.patId,
      workspace_id: WS_ID,
      started_at: c.startedAt,
      ended_at: c.endedAt,
      status: "completed",
      consultation_type: c.seq % 3 === 0 ? "followup" : c.seq % 7 === 0 ? "emergency" : "general",
      chief_complaint: c.tpl.complaint,
      consent_recorded: true,
      consent_timestamp: c.startedAt,
      mode: c.seq % 5 === 0 ? "teleconsult" : "in-person",
      revision: 3,
      finalized_revision: 2,
      is_demo: true,
    }));
  if (newConsults.length) {
    const { error } = await admin.from("consultations").insert(newConsults);
    if (error) throw new Error(`Consultation cohort insert error: ${error.message}`);
  }

  const { data: existingDrafts } = await admin
    .from("clinical_drafts")
    .select("consultation_id")
    .in("consultation_id", consultationSeeds.map((c) => c.cid));
  const haveDraftIds = new Set((existingDrafts ?? []).map((d) => d.consultation_id));
  const newDrafts = consultationSeeds
    .filter((c) => !haveDraftIds.has(c.cid))
    .map((c) => ({
      consultation_id: c.cid,
      revision: 2,
      snapshot: c.snapshot,
      provenance: {},
      updated_by: c.docId,
      icd_codes: c.tpl.icd,
      vernacular_summary: {
        language: "hi",
        headline: c.tpl.hindiHeadline,
        summary: c.tpl.summary,
      },
      follow_up_due_at: new Date(new Date(c.startedAt).getTime() + 14 * 86_400_000).toISOString(),
    }));
  if (newDrafts.length) {
    const { error } = await admin.from("clinical_drafts").insert(newDrafts);
    if (error) throw new Error(`Draft cohort insert error: ${error.message}`);
  }

  // Insert only missing immutable emr_versions (BEFORE INSERT trigger computes SHA-256 verification_hash)
  const { data: existingVersions } = await admin
    .from("emr_versions")
    .select("id")
    .in("id", consultationSeeds.map((c) => c.evId));
  const haveVerIds = new Set((existingVersions ?? []).map((v) => v.id));
  const newVersions = consultationSeeds
    .filter((c) => !haveVerIds.has(c.evId))
    .map((c) => ({
      id: c.evId,
      consultation_id: c.cid,
      version_no: 1,
      snapshot: c.snapshot,
      field_provenance: {},
      icd_codes: c.tpl.icd,
      vernacular_summary: { language: "hi", headline: c.tpl.hindiHeadline, summary: c.tpl.summary },
      reviewed_by: c.docId,
      reviewed_at: c.endedAt,
      source_revision: 2,
      content_sha256: sha(JSON.stringify(c.snapshot)),
      acknowledgements: {},
    }));
  if (newVersions.length) {
    const { error } = await admin.from("emr_versions").insert(newVersions);
    if (error) throw new Error(`EMR versions cohort insert error: ${error.message}`);
  }

  // 4. Expanded Prescriptions + Billing Drafts + Safety Alerts across 6 months
  const rxRows = [];
  const billRows = [];
  const alertRows = [];
  for (let i = 0; i < consultationSeeds.length; i++) {
    const c = consultationSeeds[i];
    const m = c.tpl.meds[0];
    rxRows.push({
      id: uuidPadded("51000000", c.seq),
      consultation_id: c.cid,
      patient_id: c.patId,
      doctor_id: c.docId,
      approved_emr_version_id: c.evId,
      medication_item_id: c.snapshot.medications[0].id,
      medication_name: m.name,
      dosage: m.dose,
      frequency: m.freq,
      duration: m.dur,
      route: c.snapshot.medications[0].route,
      instructions: m.freq,
      unknown_fields: [],
      brand_name: m.brand,
      brand_price: m.bp,
      generic_name: `${m.name} ${m.dose}`,
      generic_price: m.gp,
      jan_aushadhi_available: true,
      jan_aushadhi_price: m.ja,
      jan_aushadhi_store: "PM Janaushadhi Kendra - Sector 15 Gurugram",
      monthly_savings: Number((m.bp - m.ja).toFixed(2)),
      status: i >= consultationSeeds.length - 10 ? "active" : "completed",
      prescribed_at: c.endedAt,
    });

    const consultFee = c.seq % 3 === 0 ? 500 : 750;
    const labFee = (i % 3) * 350 + 300;
    const diagFee = i % 2 === 0 ? 350 : 0;
    const subtotal = consultFee + labFee + diagFee;
    const insured = i % 4 === 0;
    const covered = insured ? Math.round(subtotal * 0.65) : 0;
    const payMethods = ["UPI", "Card", "Cash", "UPI"];
    const paid = i < consultationSeeds.length - 4;

    billRows.push({
      id: uuidPadded("73000000", c.seq),
      consultation_id: c.cid,
      line_items: [
        { description: "Outpatient Specialist Consultation", category: "consultation", quantity: 1, unitPrice: consultFee, total: consultFee },
        { description: `${c.tpl.labs[0] ?? "Diagnostic Panel"}`, category: "laboratory", quantity: 1, unitPrice: labFee, total: labFee },
        ...(diagFee > 0 ? [{ description: "Point-of-Care Diagnostics", category: "diagnostics", quantity: 1, unitPrice: diagFee, total: diagFee }] : []),
      ],
      subtotal,
      tax: 0,
      total: subtotal,
      subtotal_paise: subtotal * 100,
      tax_paise: 0,
      total_paise: subtotal * 100,
      discount: 0,
      insurance_name: insured ? "Star Health Synthetic" : null,
      insurance_covered: covered,
      patient_payable: subtotal - covered,
      payment_status: paid ? "paid" : i % 2 === 0 ? "partial" : "pending",
      payment_method: paid ? payMethods[i % payMethods.length] : null,
      receipt_no: `CLQ-2026-${String(100 + i).padStart(4, "0")}`,
      status: paid ? "finalized" : "draft",
      revision: 1,
      created_at: c.endedAt,
    });

    if (i % 3 === 0) {
      const ack = i < consultationSeeds.length - 6;
      const alertConfigs = [
        { type: "allergy", sev: "high", title: "NSAID Hypersensitivity Avoided", desc: "Patient allergic to NSAIDs/Ibuprofen; Paracetamol substituted for analgesia.", da: "Ibuprofen", db: "Paracetamol", mech: "Cross-reactive COX-1 intolerance", alts: ["Paracetamol 650 mg"] },
        { type: "drug_interaction", sev: "critical", title: "Anticoagulant + NSAID Bleed Guard", desc: "Concurrent NSAID avoided during antiplatelet/anticoagulant review.", da: "Warfarin", db: "Diclofenac", mech: "CYP2C9 & gastric mucosal bleeding synergy", alts: ["Paracetamol", "Topical cold compress"] },
        { type: "dosage", sev: "medium", title: "Renal Dose Adjustment Verified", desc: "Verified eGFR > 60 mL/min before continuing Metformin maintenance dose.", da: "Metformin", db: null, mech: "Renal clearance check against lactic acidosis", alts: ["Sitagliptin (renal adjusted)"] },
      ];
      const ac = alertConfigs[i % alertConfigs.length];
      alertRows.push({
        id: uuidPadded("63000000", c.seq),
        consultation_id: c.cid,
        alert_type: ac.type,
        severity: ac.sev,
        title: ac.title,
        description: ac.desc,
        drug_a: ac.da,
        drug_b: ac.db,
        mechanism: ac.mech,
        alternatives: ac.alts,
        acknowledged: ack,
        acknowledged_by: ack ? c.docId : null,
        override_reason: ack ? "Alternative selected and patient counseled." : null,
        created_at: c.endedAt,
      });
    }
  }

  const { data: existingRx } = await admin.from("prescriptions").select("id").in("id", rxRows.map((r) => r.id));
  const haveRx = new Set((existingRx ?? []).map((r) => r.id));
  const toInsertRx = rxRows.filter((r) => !haveRx.has(r.id));
  if (toInsertRx.length) await admin.from("prescriptions").insert(toInsertRx);

  const { data: existingBill } = await admin.from("billing_drafts").select("id").in("id", billRows.map((b) => b.id));
  const haveBill = new Set((existingBill ?? []).map((b) => b.id));
  const toInsertBill = billRows.filter((b) => !haveBill.has(b.id));
  if (toInsertBill.length) await admin.from("billing_drafts").insert(toInsertBill);

  const { data: existingAlerts } = await admin.from("safety_alerts").select("id").in("id", alertRows.map((a) => a.id));
  const haveAlerts = new Set((existingAlerts ?? []).map((a) => a.id));
  const toInsertAlerts = alertRows.filter((a) => !haveAlerts.has(a.id));
  if (toInsertAlerts.length) await admin.from("safety_alerts").insert(toInsertAlerts);

  // 5. Real clinical documents + actual Storage file uploads + rich multi-page document_chunks for Hybrid RAG
  const DOC_SEED = [
    {
      docId: "70000000-0000-4000-8000-000000000001",
      verId: "71000000-0000-4000-8000-000000000001",
      patId: uuidPadded("20000000", 1),
      ownerUserId: uuidPadded("10000000", 201),
      key: "demo/priya-sharma/hba1c-metabolic-2026.txt",
      title: "Thyrocare Comprehensive Metabolic & HbA1c Report",
      kind: "lab_report",
      pages: [
        "THYROCARE DIAGNOSTICS — SYNTHETIC REPORT\nPatient: Priya Sharma (42F) · Age 42 · Ref: Dr. Arjun Sharma\n\nPage 1 — Glycemic & Renal Panel\nHbA1c (HPLC): 7.6% (Down from 9.2% baseline 90 days ago; Target < 7.0%)\nEstimated Average Glucose (eAG): 171 mg/dL\nFasting Plasma Glucose: 118 mg/dL (Ref: 70 - 100 mg/dL)\nSerum Creatinine: 0.85 mg/dL (Ref: 0.6 - 1.1 mg/dL)\neGFR (CKD-EPI): >90 mL/min/1.73m2 — Renal function preserved, safe for continuing Metformin 500 mg BD.\nUrine Microalbumin/Creatinine Ratio: 14 mg/g (Normal < 30 mg/g).",
        "Page 2 — Lipid Profile & Liver Enzymes (LFT)\nTotal Cholesterol: 186 mg/dL (Desirable < 200)\nLDL Cholesterol: 108 mg/dL\nHDL Cholesterol: 48 mg/dL\nTriglycerides: 152 mg/dL\nSGOT (AST): 24 U/L · SGPT (ALT): 26 U/L · Vitamin B12: 342 pg/mL.\nClinical Interpretation: Significant glycemic improvement over 3 months on Metformin 500 mg twice daily and Telmisartan 40 mg OD.",
      ],
    },
    {
      docId: "70000000-0000-4000-8000-000000000002",
      verId: "71000000-0000-4000-8000-000000000002",
      patId: uuidPadded("20000000", 2),
      ownerUserId: uuidPadded("10000000", 202),
      key: "demo/ramesh-patel/cardiology-lipid-2026.txt",
      title: "Cardiology Lipid & Echo Baseline Summary",
      kind: "clinical_summary",
      pages: [
        "CLINIQ+ CARDIOLOGY DIAGNOSTICS — SYNTHETIC REPORT\nPatient: Ramesh Patel (59M) · Ref: Dr. Arjun Sharma\nLDL Cholesterol: 94 mg/dL · HDL: 44 mg/dL · Triglycerides: 148 mg/dL.\n2D Echocardiography: LVEF 55%, mild concentric left ventricular hypertrophy, no regional wall motion abnormality, trivial MR. Continue Atorvastatin 20 mg at bedtime.",
      ],
    },
    {
      docId: "70000000-0000-4000-8000-000000000103",
      verId: "71000000-0000-4000-8000-000000000103",
      patId: uuidPadded("20000000", 1),
      ownerUserId: uuidPadded("10000000", 201),
      key: "demo/priya-sharma/opd-bp-log-2026.txt",
      title: "90-Day Home Blood Pressure & Lifestyle Care Plan",
      kind: "discharge_summary",
      pages: [
        "HOME BLOOD PRESSURE & DIET LOG — SYNTHETIC RECORD\nPatient: Priya Sharma\nAverage Morning BP (Last 14 Days): 134/84 mmHg (Improved from 154/96 mmHg).\nDietary Advice: DASH Indian diet (< 5g salt/day), 30 min brisk morning walk, Metformin 500 mg strictly after breakfast and dinner, Telmisartan 40 mg at 8:00 AM daily. Avoid Penicillin and Amoxicillin due to recorded beta-lactam allergy.",
      ],
    },
    {
      docId: "70000000-0000-4000-8000-000000000104",
      verId: "71000000-0000-4000-8000-000000000104",
      patId: uuidPadded("20000000", 1),
      ownerUserId: uuidPadded("10000000", 201),
      key: "demo/priya-sharma/thyroid-vitamin-panel-2026.txt",
      title: "Annual Preventive Thyroid & Vitamin D/B12 Panel",
      kind: "lab_report",
      pages: [
        "PREVENTIVE ENDOCRINE PANEL — SYNTHETIC REPORT\nPatient: Priya Sharma\nTSH Ultrasensitive: 2.84 mIU/L (Ref: 0.4 - 4.2 mIU/L — Euthyroid)\nVitamin D (25-Hydroxy): 31.4 ng/mL (Sufficient >= 30 ng/mL)\nHemoglobin: 12.6 g/dL · Platelet Count: 2.42 Lakhs/cumm.\nNote: Maternal history of Hypothyroidism monitored annually.",
      ],
    },
  ];

  // Upload actual text bytes into Supabase Storage for both original & new documents
  await admin.storage.createBucket("clinical-documents", { public: false }).catch(() => {});
  for (const d of DOC_SEED) {
    const fullText = d.pages.join("\n\n--- PAGE BREAK ---\n\n");
    const bytes = Buffer.from(fullText, "utf8");
    await admin.storage.from("clinical-documents").upload(d.key, bytes, { contentType: "text/plain; charset=utf-8", upsert: true });

    const { data: existingDoc } = await admin.from("documents").select("id").eq("id", d.docId).maybeSingle();
    if (!existingDoc) {
      await admin.from("documents").insert({
        id: d.docId,
        patient_id: d.patId,
        created_by: d.ownerUserId,
        title: d.title,
        kind: d.kind,
        status: "ready",
        current_version_id: null,
        revision: 1,
      });
    }
    const { data: existingVer } = await admin.from("document_versions").select("id").eq("id", d.verId).maybeSingle();
    if (!existingVer) {
      await admin.from("document_versions").insert({
        id: d.verId,
        document_id: d.docId,
        version_no: 1,
        object_key: d.key,
        mime: "text/plain",
        byte_size: bytes.length,
        sha256: sha(fullText),
        extraction_status: "text_ready",
        page_count: d.pages.length,
        parser_version: "local-text-v1",
        source_class: "original",
      });
    } else {
      await admin.from("document_versions").update({ byte_size: bytes.length, sha256: sha(fullText), page_count: d.pages.length }).eq("id", d.verId);
    }
    await admin.from("documents").update({ current_version_id: d.verId, status: "ready" }).eq("id", d.docId);
    const { data: exGrant } = await admin
      .from("document_grants")
      .select("document_id")
      .eq("document_id", d.docId)
      .eq("provider_id", PRIMARY_DOC)
      .maybeSingle();
    if (!exGrant) {
      await admin.from("document_grants").insert({ document_id: d.docId, provider_id: PRIMARY_DOC, workspace_id: WS_ID, granted_by: d.ownerUserId });
    }

    for (let pi = 0; pi < d.pages.length; pi++) {
      const chunkId = uuidPadded("72000000", (d.docId.endsWith("0001") ? 1 : d.docId.endsWith("0002") ? 2 : Number(d.docId.slice(-3))) * 10 + pi);
      const { data: exChunk } = await admin.from("document_chunks").select("id").eq("id", chunkId).maybeSingle();
      if (!exChunk) {
        await admin.from("document_chunks").insert({
          id: chunkId,
          document_id: d.docId,
          version_id: d.verId,
          input_revision: 1,
          ordinal: pi,
          page: pi + 1,
          text: d.pages[pi],
          offset_start: 0,
          offset_end: d.pages[pi].length,
          text_sha256: sha(d.pages[pi]),
          source_class: "original",
        });
      }
    }
  }

  // 6. Seed Today Queue check-ins + extra family trees + open future slots
  const todayIst = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const queueSeeds = [
    { id: uuidPadded("61000000", 101), patNum: 10, name: "Karan Malhotra", docId: PRIMARY_DOC, docName: "Dr. Arjun Sharma", qno: 4, status: "waiting", pri: "urgent", reason: "High fever 101.8F · Dengue NS1 check", type: "walk-in", vit: { systolic: { value: 112, unit: "mmHg" }, diastolic: { value: 74, unit: "mmHg" }, pulse: { value: 102, unit: "bpm" }, temperature: { value: 101.8, unit: "°F" }, spo2: { value: 98, unit: "%" } } },
    { id: uuidPadded("61000000", 102), patNum: 11, name: "Pooja Iyer", docId: PRIMARY_DOC, docName: "Dr. Arjun Sharma", qno: 5, status: "waiting", pri: "normal", reason: "Chronic migraine prophylaxis follow-up", type: "appointment", vit: { systolic: { value: 118, unit: "mmHg" }, diastolic: { value: 76, unit: "mmHg" }, pulse: { value: 74, unit: "bpm" }, spo2: { value: 99, unit: "%" } } },
    { id: uuidPadded("61000000", 103), patNum: 9,  name: "Harbans Lal", docId: "10000000-0000-4000-8000-000000000106", docName: "Dr. Rohan Verma", qno: 1, status: "waiting", pri: "urgent", reason: "COPD exacerbation & inhaler check", type: "walk-in", vit: { systolic: { value: 142, unit: "mmHg" }, diastolic: { value: 88, unit: "mmHg" }, pulse: { value: 92, unit: "bpm" }, spo2: { value: 93, unit: "%" } } },
    { id: uuidPadded("61000000", 104), patNum: 7,  name: "Aarav Mehta", docId: "10000000-0000-4000-8000-000000000107", docName: "Dr. Ananya Nair", qno: 1, status: "waiting", pri: "normal", reason: "Pediatric sore throat & fever 100.4F", type: "appointment", vit: { pulse: { value: 106, unit: "bpm" }, temperature: { value: 100.4, unit: "°F" }, spo2: { value: 99, unit: "%" } } },
  ];
  const { data: exQueue } = await admin.from("patient_queue").select("id").in("id", queueSeeds.map((q) => q.id));
  const haveQ = new Set((exQueue ?? []).map((q) => q.id));
  const newQueue = queueSeeds
    .filter((q) => !haveQ.has(q.id))
    .map((q) => ({
      id: q.id,
      patient_id: uuidPadded("20000000", q.patNum),
      patient_name: q.name,
      doctor_id: q.docId,
      doctor_name: q.docName,
      patient_ref: uuidPadded("20000000", q.patNum),
      doctor_ref: q.docId,
      workspace_id: WS_ID,
      service_date: todayIst,
      queue_number: q.qno,
      status: q.status,
      priority: q.pri,
      reason: q.reason,
      visit_type: q.type,
      registered_by: U_REC,
      vitals_recorded: q.vit,
    }));
  if (newQueue.length) await admin.from("patient_queue").insert(newQueue);

  // Additional open booking slots for new doctors
  const slotSeeds = [];
  for (let d = 1; d <= 3; d++) {
    for (const [si, docId] of [PRIMARY_DOC, DOC_KAVITA, "10000000-0000-4000-8000-000000000106", "10000000-0000-4000-8000-000000000107"].entries()) {
      const slotId = uuidPadded("60000000", 100 + d * 10 + si);
      const start = new Date(Date.now() + d * 86_400_000);
      start.setUTCHours(4 + si, 30, 0, 0);
      const end = new Date(start.getTime() + 30 * 60_000);
      slotSeeds.push({ id: slotId, workspace_id: WS_ID, provider_id: docId, starts_at: start.toISOString(), ends_at: end.toISOString(), time_zone: "Asia/Kolkata", status: "open", synthetic: true });
    }
  }
  const { data: exSlots } = await admin.from("availability_slots").select("id").in("id", slotSeeds.map((s) => s.id));
  const haveSlots = new Set((exSlots ?? []).map((s) => s.id));
  const toInsertSlots = slotSeeds.filter((s) => !haveSlots.has(s.id));
  if (toInsertSlots.length) await admin.from("availability_slots").insert(toInsertSlots);

  // Family trees for Ramesh Patel (p2) & Vikram Malhotra (p6) so Digital Twin graph is populated for multiple patients
  const extraFamilyParents = [
    { id: uuidPadded("80000000", 201), patient_id: uuidPadded("20000000", 2), name: "Harish Patel", relation: "Father", age: 82, gender: "M", conditions: ["Coronary Artery Disease", "Hypertension"], deceased: true, is_patient: false, parent_id: null, generation: 0 },
    { id: uuidPadded("80000000", 202), patient_id: uuidPadded("20000000", 2), name: "Savita Patel", relation: "Mother", age: 79, gender: "F", conditions: ["Dyslipidemia"], deceased: false, is_patient: false, parent_id: null, generation: 0 },
    { id: uuidPadded("80000000", 601), patient_id: uuidPadded("20000000", 6), name: "Devraj Malhotra", relation: "Father", age: 85, gender: "M", conditions: ["Atrial Fibrillation", "Type 2 Diabetes"], deceased: true, is_patient: false, parent_id: null, generation: 0 },
  ];
  const extraFamilyChildren = [
    { id: uuidPadded("80000000", 203), patient_id: uuidPadded("20000000", 2), name: "Ramesh Patel", relation: "Self", age: 59, gender: "M", conditions: ["Coronary Artery Disease", "Dyslipidemia"], deceased: false, is_patient: true, parent_id: uuidPadded("80000000", 201), generation: 1 },
    { id: uuidPadded("80000000", 602), patient_id: uuidPadded("20000000", 6), name: "Vikram Malhotra", relation: "Self", age: 67, gender: "M", conditions: ["Atrial Fibrillation", "Type 2 Diabetes"], deceased: false, is_patient: true, parent_id: uuidPadded("80000000", 601), generation: 1 },
  ];
  const { data: exFam } = await admin.from("family_members").select("id").in("id", [...extraFamilyParents, ...extraFamilyChildren].map((f) => f.id));
  const haveFam = new Set((exFam ?? []).map((f) => f.id));
  const famP = extraFamilyParents.filter((f) => !haveFam.has(f.id));
  if (famP.length) await admin.from("family_members").insert(famP);
  const famC = extraFamilyChildren.filter((f) => !haveFam.has(f.id));
  if (famC.length) await admin.from("family_members").insert(famC);

  // Append chained audit_log events for recent visits if fewer than 10 audit rows exist
  const { data: latestAudit } = await admin
    .from("audit_log")
    .select("sequence_no,hash")
    .order("sequence_no", { ascending: false })
    .limit(1)
    .maybeSingle();

  let seqNo = latestAudit?.sequence_no ?? 6;
  let prevHash = latestAudit?.hash ?? "0".repeat(64);
  const { count: auditCount } = await admin.from("audit_log").select("id", { count: "exact", head: true });
  if ((auditCount ?? 0) < 12) {
    const newAuditRows = [];
    for (let i = 0; i < 8; i++) {
      const c = consultationSeeds[consultationSeeds.length - 1 - i];
      seqNo += 1;
      const evType = i % 2 === 0 ? "CONSULTATION_ENDED" : "PRESCRIPTION_ADDED";
      const payload = { source: "expanded_cohort_seed", approvedVersionId: c.evId, diagnosisCount: c.tpl.diagnosis.length };
      const hash = sha(`${prevHash}|${evType}|${JSON.stringify(payload)}|${c.endedAt}`);
      newAuditRows.push({
        id: uuidPadded("75000000", 100 + i),
        consultation_id: c.cid,
        event_type: evType,
        actor_id: c.docId,
        actor_role: "doctor",
        payload,
        hash,
        previous_hash: prevHash,
        workspace_id: WS_ID,
        sequence_no: seqNo,
        event_version: 1,
        timestamp: c.endedAt,
      });
      prevHash = hash;
    }
    const { data: exAudit } = await admin.from("audit_log").select("id").in("id", newAuditRows.map((a) => a.id));
    const haveAudit = new Set((exAudit ?? []).map((a) => a.id));
    const toInsertAudit = newAuditRows.filter((a) => !haveAudit.has(a.id));
    if (toInsertAudit.length) await admin.from("audit_log").insert(toInsertAudit);
  }

  return {
    extraDoctorsAuthCreated: extraAuthCreated,
    extraDoctorsLinked: extraUsersLinked,
    extraPatientsAdded: toInsertPatients.length,
    historicalConsultationsAdded: newConsults.length,
    prescriptionsAdded: toInsertRx.length,
    billingDraftsAdded: toInsertBill.length,
    safetyAlertsAdded: toInsertAlerts.length,
    documentsSynced: DOC_SEED.length,
    todayQueueAdded: newQueue.length,
  };
}
