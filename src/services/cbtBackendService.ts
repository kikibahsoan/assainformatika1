import {
  INITIAL_QUESTIONS_FULL,
  QuestionClient,
  QuestionFull,
} from '../data/questionsData';
import { DATA_KELAS_10_SISWA } from '../data/studentsData';

export const DEFAULT_GAS_WEBAPP_URL =
  'https://script.google.com/macros/s/AKfycbxunHBXeoyU7VZu9rFheHWbMvaZP1SMmh0fg1fTD8m6BkvVqUcSR7ZLUMQYfFwQha7WPw/exec';

// ===================== 9 SPREADSHEET SHEET INTERFACES =====================

export interface PengaturanState {
  judul_ujian: string;
  durasi_menit: number;
  bobot_pg: number;
  bobot_pgk: number;
  bobot_menjodohkan: number;
  bobot_isian: number;
  bobot_uraian: number;
  mode_skor_pgk: 'PARSIAL' | 'MUTLAK';
  batas_pelanggaran: number;
  pin_pengawas: string;
  status_ujian: 'BELUM_MULAI' | 'BERJALAN' | 'SELESAI';
  tampilkan_nilai: boolean;
  gas_webapp_url: string;
}

export interface SiswaRecord {
  nis: string;
  nama: string;
  kelas: string;
  ruang: string;
  password_plain_hint?: string;
  password_hash: string;
}

export interface RuangRecord {
  kode_ruang: string;
  nama_ruang: string;
  token_ujian: string;
  status_mulai: 'BELUM' | 'BERJALAN' | 'SELESAI';
  jam_mulai: string;
}

export type SessionStatus = 'BELUM' | 'MENGERJAKAN' | 'TERKUNCI' | 'SELESAI';

export interface SesiRecord {
  nis: string;
  ruang: string;
  token_sesi: string;
  device_id: string;
  waktu_mulai: string;
  batas_waktu: string;
  tambahan_menit: number;
  status: SessionStatus;
  jumlah_pelanggaran: number;
  soal_terakhir: number;
  jumlah_terjawab: number;
  waktu_aktif_terakhir: string;
  is_simulated?: boolean;
}

export interface JawabanRecord {
  nis: string;
  no_soal: number;
  jawaban: string;
  ragu_ragu?: boolean;
  waktu_simpan: string;
}

export interface LogPelanggaranRecord {
  id: string;
  waktu: string;
  nis: string;
  nama: string;
  ruang: string;
  jenis_pelanggaran:
    | 'KELUAR_FULLSCREEN'
    | 'PINDAH_TAB'
    | 'BLUR_JENDELA'
    | 'SHORTCUT_TERLARANG'
    | 'KLIK_KANAN_COPY';
  keterangan: string;
}

export interface NilaiRecord {
  nis: string;
  nama: string;
  kelas: string;
  ruang: string;
  skor_pg: number;
  skor_pgk: number;
  skor_menjodohkan: number;
  skor_isian: number;
  skor_uraian: number;
  skor_uraian_per_soal: Record<number, number>;
  nilai_akhir: number;
  status_uraian: 'BELUM' | 'SUDAH';
  jumlah_pelanggaran: number;
  durasi_menit: number;
  waktu_selesai: string;
  dinilai_oleh?: string;
  waktu_dinilai?: string;
}

export interface PenggunaRecord {
  username: string;
  password_hash: string;
  peran: 'GURU' | 'PENGAWAS';
  ruang_tugas: string;
  nama_lengkap: string;
}

export interface SpreadsheetDatabase {
  pengaturan: PengaturanState;
  bank_soal: QuestionFull[];
  siswa: SiswaRecord[];
  ruang: RuangRecord[];
  sesi: Record<string, SesiRecord>;
  jawaban: Record<string, Record<number, JawabanRecord>>;
  log_pelanggaran: LogPelanggaranRecord[];
  nilai: Record<string, NilaiRecord>;
  pengguna: PenggunaRecord[];
}

// Bumped storage key to V5 so Ruang Ujian Utama & Ruang Ujian 2 are removed
const DB_STORAGE_KEY = 'ASSA_INFORMATIKA_SMKN2_GTO_KELAS10_V5';

export function simpleSha256Simulation(raw: string): string {
  const str = `${raw.trim()}::SMKN2_GTO_TKA_2026`;
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0, ch; i < str.length; i++) {
    ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

// ===================== GOOGLE APPS SCRIPT LIVE API CLIENT =====================

export async function callGasWebApp(
  action: string,
  payload: Record<string, unknown> = {}
): Promise<Record<string, any> | null> {
  const db = loadDatabase();
  const url = (db.pengaturan.gas_webapp_url || DEFAULT_GAS_WEBAPP_URL).trim();
  if (!url) return null;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify({
        action,
        ...payload,
      }),
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data;
  } catch {
    return null;
  }
}

export async function checkGasWebAppStatus(): Promise<{
  connected: boolean;
  sheetsReady?: boolean;
  diagnosticError?: string;
  service?: string;
  serverTime?: string;
}> {
  const db = loadDatabase();
  const url = (db.pengaturan.gas_webapp_url || DEFAULT_GAS_WEBAPP_URL).trim();
  if (!url) return { connected: false, sheetsReady: false };

  try {
    const res = await fetch(url, { method: 'GET' });
    if (!res.ok) return { connected: false, sheetsReady: false };
    const json = await res.json();

    // Probe if the 9 sheets (Bank_Soal, Sesi, Jawaban) actually exist in the Spreadsheet
    const probe = await callGasWebApp('getQuestionsForStudent', { nis: 'PROBE' });
    const isMissingSheets = Boolean(
      probe && probe.ok === false && String(probe.error || '').includes('null')
    );

    if (isMissingSheets) {
      // Attempt automatic remote setup if newer Code.gs is deployed
      await callGasWebApp('setupSpreadsheet', {});
    }

    return {
      connected: Boolean(json && json.ok),
      sheetsReady: !isMissingSheets,
      diagnosticError: isMissingSheets
        ? '9 Sheet (Sesi, Jawaban, Nilai, Bank_Soal) belum dibuat di Google Spreadsheet. Jalankan fungsi setupSpreadsheet() di Apps Script!'
        : undefined,
      service: json?.service,
      serverTime: json?.serverTime,
    };
  } catch {
    return { connected: false, sheetsReady: false };
  }
}

// ===================== SEEDED PRNG FOR DETERMINISTIC NIS SHUFFLING =====================

export function createSeededRng(seedString: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedString.length; i++) {
    h ^= seedString.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededShuffle<T>(items: T[], seedStr: string): T[] {
  const rng = createSeededRng(seedStr);
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function getQuestionsShuffledForStudent(
  questions: QuestionClient[],
  nis: string
): QuestionClient[] {
  const pg = seededShuffle(
    questions.filter((q) => q.tipe === 'PG'),
    `${nis}_PG`
  );
  const pgk = seededShuffle(
    questions.filter((q) => q.tipe === 'PGK'),
    `${nis}_PGK`
  );
  const menjodohkan = seededShuffle(
    questions.filter((q) => q.tipe === 'MENJODOHKAN'),
    `${nis}_MENJODOHKAN`
  );
  const isian = seededShuffle(
    questions.filter((q) => q.tipe === 'ISIAN'),
    `${nis}_ISIAN`
  );
  const uraian = seededShuffle(
    questions.filter((q) => q.tipe === 'URAIAN'),
    `${nis}_URAIAN`
  );
  return [...pg, ...pgk, ...menjodohkan, ...isian, ...uraian];
}

export function getShuffledOptionsForQuestion(
  question: QuestionClient,
  nis: string
): { originalKey: string; displayLabel: string; text: string }[] {
  const rawOptions: { originalKey: string; text: string }[] = [];
  if (question.opsi_A) rawOptions.push({ originalKey: 'A', text: question.opsi_A });
  if (question.opsi_B) rawOptions.push({ originalKey: 'B', text: question.opsi_B });
  if (question.opsi_C) rawOptions.push({ originalKey: 'C', text: question.opsi_C });
  if (question.opsi_D) rawOptions.push({ originalKey: 'D', text: question.opsi_D });
  if (question.opsi_E) rawOptions.push({ originalKey: 'E', text: question.opsi_E });

  const shuffled = seededShuffle(rawOptions, `${nis}_OPT_${question.no}`);
  const labels = ['A', 'B', 'C', 'D', 'E'];
  return shuffled.map((item, idx) => ({
    originalKey: item.originalKey,
    displayLabel: labels[idx] || item.originalKey,
    text: item.text,
  }));
}

// ===================== INITIAL DATABASE (ONLY DATA KELAS 10 PDF & KIKYBAHSOAN) =====================

function buildInitialStudentsList(): SiswaRecord[] {
  const defaultPassHash = simpleSha256Simulation('123456');
  let guruCounter = 1;
  let siswaCounter = 1;

  return DATA_KELAS_10_SISWA.map((entry) => {
    const isGuruTrial = entry.kelas === 'GURU-INFORMATIKA';
    const nis = entry.nis
      ? entry.nis
      : isGuruTrial
      ? `GURU${String(guruCounter++).padStart(2, '0')}`
      : String(10000 + siswaCounter++);
    return {
      nis,
      nama: entry.nama,
      kelas: entry.kelas,
      ruang: entry.kelas,
      password_hash: defaultPassHash,
    };
  });
}

function buildInitialStaffList(): PenggunaRecord[] {
  const staffPassHash = simpleSha256Simulation('In123123123');
  return [
    {
      username: 'kikybahsoan',
      password_hash: staffPassHash,
      peran: 'GURU',
      ruang_tugas: 'ALL',
      nama_lengkap: 'Kiky Bahsoan (Guru & Pengawas ASAS Informatika)',
    },
    {
      username: 'guru1',
      password_hash: staffPassHash,
      peran: 'GURU',
      ruang_tugas: 'ALL',
      nama_lengkap: 'Guru Informatika 1 (Akun Percobaan)',
    },
    {
      username: 'guru2',
      password_hash: staffPassHash,
      peran: 'GURU',
      ruang_tugas: 'ALL',
      nama_lengkap: 'Guru Informatika 2 (Akun Percobaan)',
    },
    {
      username: 'guru3',
      password_hash: staffPassHash,
      peran: 'GURU',
      ruang_tugas: 'ALL',
      nama_lengkap: 'Guru Informatika 3 (Akun Percobaan)',
    },
    {
      username: 'guru4',
      password_hash: staffPassHash,
      peran: 'GURU',
      ruang_tugas: 'ALL',
      nama_lengkap: 'Guru Informatika 4 (Akun Percobaan)',
    },
    {
      username: 'guru5',
      password_hash: staffPassHash,
      peran: 'GURU',
      ruang_tugas: 'ALL',
      nama_lengkap: 'Guru Informatika 5 (Akun Percobaan)',
    },
  ];
}

function buildInitialDatabase(): SpreadsheetDatabase {
  const siswa = buildInitialStudentsList();
  const startIso = new Date().toISOString();

  return {
    pengaturan: {
      judul_ujian: 'ASAS (Asesmen Sumatif Akhir Semester) Informatika Kelas X — SMKN 2 Gorontalo',
      durasi_menit: 90,
      bobot_pg: 1,
      bobot_pgk: 2,
      bobot_menjodohkan: 3,
      bobot_isian: 2,
      bobot_uraian: 7,
      mode_skor_pgk: 'PARSIAL',
      batas_pelanggaran: 3,
      pin_pengawas: '2026',
      status_ujian: 'BERJALAN',
      tampilkan_nilai: false,
      gas_webapp_url: DEFAULT_GAS_WEBAPP_URL,
    },
    bank_soal: INITIAL_QUESTIONS_FULL,
    siswa,
    ruang: [
      {
        kode_ruang: 'KELAS-X',
        nama_ruang: 'ASAS (Asesmen Sumatif Akhir Semester) Informatika Kelas X',
        token_ujian: 'INF26A',
        status_mulai: 'BERJALAN',
        jam_mulai: startIso,
      },
    ],
    sesi: {},
    jawaban: {},
    log_pelanggaran: [],
    nilai: {},
    pengguna: buildInitialStaffList(),
  };
}

// ===================== SERVER-SIDE AUTO-GRADING ENGINE =====================

export function normalizeShortText(val: string): string {
  return String(val || '')
    .toLowerCase()
    .replace(/[.,!?;:"']+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function evaluateSingleQuestionServerSide(
  question: QuestionFull,
  rawAnswer: string | undefined,
  pengaturan: PengaturanState
): number {
  if (!rawAnswer || String(rawAnswer).trim() === '') return 0;

  const tipe = question.tipe;
  const bobot =
    tipe === 'PG'
      ? pengaturan.bobot_pg
      : tipe === 'PGK'
      ? pengaturan.bobot_pgk
      : tipe === 'MENJODOHKAN'
      ? pengaturan.bobot_menjodohkan
      : tipe === 'ISIAN'
      ? pengaturan.bobot_isian
      : pengaturan.bobot_uraian;

  const kunci = String(question.kunci).trim();

  if (tipe === 'PG') {
    return String(rawAnswer).trim().toUpperCase() === kunci.toUpperCase() ? bobot : 0;
  }

  if (tipe === 'PGK') {
    const keySet = new Set(
      kunci
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
    );
    const picked = String(rawAnswer)
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (picked.length === 0 || keySet.size === 0) return 0;

    let benarDipilih = 0;
    let salahDipilih = 0;
    picked.forEach((p) => {
      if (keySet.has(p)) benarDipilih++;
      else salahDipilih++;
    });

    if (pengaturan.mode_skor_pgk === 'MUTLAK') {
      return benarDipilih === keySet.size && salahDipilih === 0 ? bobot : 0;
    }

    const ratio = (benarDipilih - salahDipilih) / keySet.size;
    return Math.max(0, Math.round(ratio * bobot * 100) / 100);
  }

  if (tipe === 'MENJODOHKAN') {
    try {
      const keyMap: Record<string, string> = JSON.parse(kunci);
      const ansMap: Record<string, string> = JSON.parse(rawAnswer);
      const premisKeys = Object.keys(keyMap);
      if (premisKeys.length === 0) return 0;
      let benar = 0;
      premisKeys.forEach((k) => {
        if (ansMap[k] && ansMap[k].toUpperCase() === keyMap[k].toUpperCase()) {
          benar++;
        }
      });
      return Math.round((benar / premisKeys.length) * bobot * 100) / 100;
    } catch {
      return 0;
    }
  }

  if (tipe === 'ISIAN') {
    const normAns = normalizeShortText(rawAnswer);
    const alternatives = kunci.split('|').map(normalizeShortText);
    return alternatives.includes(normAns) ? bobot : 0;
  }

  return 0;
}

export function calculateStudentScoreServerSide(
  db: SpreadsheetDatabase,
  nis: string,
  existingEssayScores?: Record<number, number>
): NilaiRecord {
  const student = db.siswa.find((s) => s.nis === nis) || {
    nis,
    nama: `Siswa ${nis}`,
    kelas: '10-APHP-1',
    ruang: '10-APHP-1',
  };
  const studentAnswers = db.jawaban[nis] || {};
  const session = db.sesi[nis];
  const prevNilai = db.nilai[nis];

  const essayScoresMap: Record<number, number> = {
    ...(prevNilai?.skor_uraian_per_soal || {}),
    ...(existingEssayScores || {}),
  };

  let skor_pg = 0;
  let skor_pgk = 0;
  let skor_menjodohkan = 0;
  let skor_isian = 0;
  let skor_uraian = 0;

  let maxTotalBobot = 0;

  const hasPerSoalScores = Object.keys(essayScoresMap).length > 0;
  let maxEssayBobot = 0;

  db.bank_soal.forEach((q) => {
    const ansObj = studentAnswers[q.no];
    const rawAns = ansObj?.jawaban;
    const bobotSoal =
      q.tipe === 'PG'
        ? db.pengaturan.bobot_pg
        : q.tipe === 'PGK'
        ? db.pengaturan.bobot_pgk
        : q.tipe === 'MENJODOHKAN'
        ? db.pengaturan.bobot_menjodohkan
        : q.tipe === 'ISIAN'
        ? db.pengaturan.bobot_isian
        : db.pengaturan.bobot_uraian;

    maxTotalBobot += bobotSoal;

    if (q.tipe === 'URAIAN') {
      maxEssayBobot += bobotSoal;
      const manualScore = essayScoresMap[q.no];
      if (typeof manualScore === 'number') {
        skor_uraian += Math.min(bobotSoal, Math.max(0, manualScore));
      }
    } else {
      const s = evaluateSingleQuestionServerSide(q, rawAns, db.pengaturan);
      if (q.tipe === 'PG') skor_pg += s;
      else if (q.tipe === 'PGK') skor_pgk += s;
      else if (q.tipe === 'MENJODOHKAN') skor_menjodohkan += s;
      else if (q.tipe === 'ISIAN') skor_isian += s;
    }
  });

  // Preserve total skor_uraian loaded from Google Spreadsheet when per-question rincian_uraian is empty
  if (
    !hasPerSoalScores &&
    (prevNilai?.status_uraian === 'SUDAH' || Number(prevNilai?.skor_uraian || 0) > 0)
  ) {
    skor_uraian = Math.min(
      maxEssayBobot > 0 ? maxEssayBobot : 35,
      Math.max(0, Number(prevNilai?.skor_uraian || 0))
    );
  }

  const essayQuestions = db.bank_soal.filter((q) => q.tipe === 'URAIAN');
  const allEssaysGraded =
    essayQuestions.length > 0 &&
    essayQuestions.every((q) => typeof essayScoresMap[q.no] === 'number');

  const totalSkor =
    skor_pg + skor_pgk + skor_menjodohkan + skor_isian + skor_uraian;
  const nilai_akhir =
    maxTotalBobot > 0 ? Math.round((totalSkor / maxTotalBobot) * 10000) / 100 : 0;

  let durasi_menit = 0;
  if (session?.waktu_mulai) {
    const diffMs = Date.now() - new Date(session.waktu_mulai).getTime();
    durasi_menit = Math.max(1, Math.min(db.pengaturan.durasi_menit, Math.round(diffMs / 60000)));
  }

  return {
    nis: student.nis,
    nama: student.nama,
    kelas: student.kelas,
    ruang: student.ruang,
    skor_pg: Math.round(skor_pg * 100) / 100,
    skor_pgk: Math.round(skor_pgk * 100) / 100,
    skor_menjodohkan: Math.round(skor_menjodohkan * 100) / 100,
    skor_isian: Math.round(skor_isian * 100) / 100,
    skor_uraian: Math.round(skor_uraian * 100) / 100,
    skor_uraian_per_soal: essayScoresMap,
    nilai_akhir,
    status_uraian:
      prevNilai?.status_uraian === 'SUDAH' || allEssaysGraded || skor_uraian > 0
        ? 'SUDAH'
        : 'BELUM',
    jumlah_pelanggaran: session?.jumlah_pelanggaran || 0,
    durasi_menit,
    waktu_selesai: prevNilai?.waktu_selesai || new Date().toISOString(),
    dinilai_oleh: prevNilai?.dinilai_oleh,
    waktu_dinilai: prevNilai?.waktu_dinilai,
  };
}

// ===================== REALTIME EVENT BUS & SPREADSHEET SYNC ENGINE =====================

const REALTIME_CHANNEL_NAME = 'ASSA_CBT_REALTIME_CHANNEL_V5';
const LOCAL_CUSTOM_EVENT = 'assa-cbt-db-updated';

let broadcastChannel: BroadcastChannel | null = null;
try {
  if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
    broadcastChannel = new BroadcastChannel(REALTIME_CHANNEL_NAME);
  }
} catch {
  broadcastChannel = null;
}

export function markStudentResetTimestamp(nis: string, tsMs = Date.now()): void {
  try {
    localStorage.setItem(`ASSA_RESET_TS_${nis}`, String(tsMs));
  } catch {
    // ignore
  }
}

export function clearStudentResetTimestamp(nis: string): void {
  try {
    localStorage.removeItem(`ASSA_RESET_TS_${nis}`);
  } catch {
    // ignore
  }
}

export function getStudentResetTimestamp(nis: string): number {
  try {
    const val = localStorage.getItem(`ASSA_RESET_TS_${nis}`);
    return val ? Number(val) || 0 : 0;
  } catch {
    return 0;
  }
}

export function loadDatabase(): SpreadsheetDatabase {
  try {
    const raw = localStorage.getItem(DB_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SpreadsheetDatabase;
      if (parsed && parsed.bank_soal && parsed.bank_soal.length > 0) {
        let needsSave = false;

        if (
          !parsed.pengaturan.gas_webapp_url ||
          parsed.pengaturan.gas_webapp_url.includes('AKfycbzEN_p5NQvBZmwGwuHuzf_MvSjfvDoQ2Q5mwkm32FJxiMvuOnYx4Hjj4lawiFKEoNhI') ||
          parsed.pengaturan.gas_webapp_url.includes('AKfycbxU21xslWFy3JQLX7TqMM0EDeBc5K6xnIFWG76sAdf9zWZMx8P-50kRYka0OBid7muh')
        ) {
          parsed.pengaturan.gas_webapp_url = DEFAULT_GAS_WEBAPP_URL;
          needsSave = true;
        }

        // Ensure all default students (5 Guru Percobaan + all Kelas 10 students) exist in cached DB
        const freshStudents = buildInitialStudentsList();
        const existingNisSet = new Set((parsed.siswa || []).map((s) => s.nis));
        const hasMissingDefaultStudent = freshStudents.some((s) => !existingNisSet.has(s.nis));
        if (hasMissingDefaultStudent) {
          const freshNisSet = new Set(freshStudents.map((s) => s.nis));
          const extraStudents = (parsed.siswa || []).filter((s) => !freshNisSet.has(s.nis));
          parsed.siswa = [...freshStudents, ...extraStudents];
          needsSave = true;
        }

        // Ensure 5 staff trial accounts (guru1..guru5) exist in parsed.pengguna
        const hasStaffGuru1 = parsed.pengguna?.some((u) => u.username === 'guru1');
        if (!hasStaffGuru1) {
          parsed.pengguna = buildInitialStaffList();
          needsSave = true;
        }

        // Migrate cached ASSA title to ASAS (Asesmen Sumatif Akhir Semester) without altering student data
        if (parsed.pengaturan?.judul_ujian?.startsWith('ASSA ')) {
          parsed.pengaturan.judul_ujian = parsed.pengaturan.judul_ujian.replace(
            /^ASSA\b/,
            'ASAS (Asesmen Sumatif Akhir Semester)'
          );
          needsSave = true;
        }
        if (parsed.ruang?.[0]?.nama_ruang?.startsWith('ASSA ')) {
          parsed.ruang[0].nama_ruang = parsed.ruang[0].nama_ruang.replace(
            /^ASSA\b/,
            'ASAS (Asesmen Sumatif Akhir Semester)'
          );
          needsSave = true;
        }
        if (parsed.pengguna) {
          parsed.pengguna = parsed.pengguna.map((u) => {
            if (u.nama_lengkap?.includes('ASSA Informatika')) {
              needsSave = true;
              return {
                ...u,
                nama_lengkap: u.nama_lengkap.replace('ASSA Informatika', 'ASAS Informatika'),
              };
            }
            return u;
          });
        }

        if (needsSave) {
          try {
            localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(parsed));
          } catch {
            // ignore
          }
        }
        return parsed;
      }
    }
  } catch (e) {
    console.warn('Gagal memuat DB lokal, membuat ulang data bersih:', e);
  }
  const initial = buildInitialDatabase();
  saveDatabase(initial, false);
  return initial;
}

export function saveDatabase(db: SpreadsheetDatabase, notifyRealtime = true): void {
  try {
    localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(db));
    if (notifyRealtime && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(LOCAL_CUSTOM_EVENT));
      try {
        broadcastChannel?.postMessage({
          type: 'DB_UPDATED',
          timestamp: Date.now(),
        });
      } catch {
        // ignore channel errors
      }
    }
  } catch (e) {
    console.error('Gagal menyimpan DB ke localStorage:', e);
  }
}

export function subscribeToRealtimeDatabase(
  onUpdate: (freshDb: SpreadsheetDatabase) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleLocalUpdate = () => {
    onUpdate(loadDatabase());
  };

  const handleStorageEvent = (e: StorageEvent) => {
    if (!e.key || e.key === DB_STORAGE_KEY || e.key.startsWith('ASSA_LOCAL_ANS_')) {
      onUpdate(loadDatabase());
    }
  };

  let subChannel: BroadcastChannel | null = null;
  try {
    if ('BroadcastChannel' in window) {
      subChannel = new BroadcastChannel(REALTIME_CHANNEL_NAME);
      subChannel.onmessage = () => {
        onUpdate(loadDatabase());
      };
    }
  } catch {
    subChannel = null;
  }

  window.addEventListener(LOCAL_CUSTOM_EVENT, handleLocalUpdate);
  window.addEventListener('storage', handleStorageEvent);

  return () => {
    window.removeEventListener(LOCAL_CUSTOM_EVENT, handleLocalUpdate);
    window.removeEventListener('storage', handleStorageEvent);
    try {
      subChannel?.close();
    } catch {
      // ignore
    }
  };
}

export function syncLocalAnswerBuffersIntoDb(db: SpreadsheetDatabase): boolean {
  if (typeof window === 'undefined') return false;
  let changed = false;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith('ASSA_LOCAL_ANS_')) continue;
      const nis = key.replace('ASSA_LOCAL_ANS_', '').trim();
      if (!nis) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Record<
        string,
        { jawaban: string; ragu_ragu: boolean }
      >;
      if (!db.jawaban[nis]) db.jawaban[nis] = {};
      let studentAnsCount = 0;
      let latestNo = db.sesi[nis]?.soal_terakhir || 1;
      Object.entries(parsed).forEach(([noStr, item]) => {
        const noSoal = Number(noStr);
        if (!Number.isNaN(noSoal) && item) {
          const jwb = String(item.jawaban ?? '');
          if (jwb.trim() !== '') {
            studentAnsCount++;
            latestNo = Math.max(latestNo, noSoal);
          }
          const existing = db.jawaban[nis][noSoal];
          if (!existing || existing.jawaban !== jwb || existing.ragu_ragu !== Boolean(item.ragu_ragu)) {
            db.jawaban[nis][noSoal] = {
              nis,
              no_soal: noSoal,
              jawaban: jwb,
              ragu_ragu: Boolean(item.ragu_ragu),
              waktu_simpan: existing?.waktu_simpan || new Date().toISOString(),
            };
            changed = true;
          }
        }
      });

      if (db.sesi[nis]) {
        if (db.sesi[nis].jumlah_terjawab !== studentAnsCount) {
          db.sesi[nis].jumlah_terjawab = studentAnsCount;
          changed = true;
        }
        if (studentAnsCount > 0) {
          db.nilai[nis] = calculateStudentScoreServerSide(
            db,
            nis,
            db.nilai[nis]?.skor_uraian_per_soal
          );
        }
      } else if (studentAnsCount > 0) {
        const student = db.siswa.find((s) => s.nis === nis);
        const nowIso = new Date().toISOString();
        db.sesi[nis] = {
          nis,
          ruang: student?.kelas || '10-APHP-1',
          token_sesi: `SES-${nis}`,
          device_id: 'LOCAL-BUFFER',
          waktu_mulai: nowIso,
          batas_waktu: new Date(Date.now() + db.pengaturan.durasi_menit * 60000).toISOString(),
          tambahan_menit: 0,
          status: 'MENGERJAKAN',
          jumlah_pelanggaran: 0,
          soal_terakhir: latestNo,
          jumlah_terjawab: studentAnsCount,
          waktu_aktif_terakhir: nowIso,
        };
        db.nilai[nis] = calculateStudentScoreServerSide(db, nis);
        changed = true;
      }
    }
  } catch {
    // ignore storage iteration error
  }
  return changed;
}

export function mergeRemoteMonitorData(
  db: SpreadsheetDatabase,
  remote: Record<string, any>
): boolean {
  let changed = syncLocalAnswerBuffersIntoDb(db);

  // 1. Merge remote Sesi (supports both Array and Object map { [nis]: SesiRecord })
  const remoteSesiList: any[] = Array.isArray(remote.sesi)
    ? remote.sesi
    : remote.sesi && typeof remote.sesi === 'object'
    ? Object.values(remote.sesi)
    : [];

  remoteSesiList.forEach((rSesi: any) => {
    const nis = String(rSesi?.nis || rSesi?.NIS || '').trim();
    if (!nis) return;

    // Skip reset sessions or sessions older than reset timestamp
    const rStatus = String(rSesi?.status || '').toUpperCase();
    const rToken = String(rSesi?.token_sesi || '');
    if (rStatus === 'BELUM' || rStatus === 'RESET' || rToken === 'RESET') {
      return;
    }

    const resetTs = getStudentResetTimestamp(nis);
    const remoteTime = new Date(rSesi.waktu_aktif_terakhir || 0).getTime() || 0;
    if (resetTs > 0 && remoteTime <= resetTs + 1500) {
      return;
    }

    const localSesi = db.sesi[nis];
    const localTime = new Date(localSesi?.waktu_aktif_terakhir || 0).getTime() || 0;
    const remoteProgress = Number(rSesi.jumlah_terjawab || 0);
    const localProgress = Number(localSesi?.jumlah_terjawab || 0);

    if (
      !localSesi ||
      remoteTime >= localTime ||
      remoteProgress > localProgress ||
      (rSesi.status === 'SELESAI' && localSesi.status !== 'SELESAI')
    ) {
      const student = db.siswa.find((s) => s.nis === nis);
      db.sesi[nis] = {
        nis,
        ruang: String(rSesi.ruang || localSesi?.ruang || student?.kelas || '10-APHP-1'),
        token_sesi: String(rSesi.token_sesi || localSesi?.token_sesi || `SES-${nis}`),
        device_id: String(rSesi.device_id || localSesi?.device_id || 'REMOTE-CLIENT'),
        waktu_mulai: String(
          rSesi.waktu_mulai || localSesi?.waktu_mulai || new Date().toISOString()
        ),
        batas_waktu: String(
          rSesi.batas_waktu ||
            localSesi?.batas_waktu ||
            new Date(Date.now() + 90 * 60000).toISOString()
        ),
        tambahan_menit: Number(rSesi.tambahan_menit ?? localSesi?.tambahan_menit ?? 0),
        status: rSesi.status === 'SELESAI' || localSesi?.status === 'SELESAI' ? 'SELESAI' : 'MENGERJAKAN',
        jumlah_pelanggaran: Math.max(
          Number(rSesi.jumlah_pelanggaran || 0),
          Number(localSesi?.jumlah_pelanggaran || 0)
        ),
        soal_terakhir: Number(rSesi.soal_terakhir || localSesi?.soal_terakhir || 1),
        jumlah_terjawab: Math.max(remoteProgress, localProgress),
        waktu_aktif_terakhir: String(
          remoteTime >= localTime && rSesi.waktu_aktif_terakhir
            ? rSesi.waktu_aktif_terakhir
            : localSesi?.waktu_aktif_terakhir || new Date().toISOString()
        ),
      };
      changed = true;
    }
  });

  // 2. Merge remote Jawaban (supports Array of rows/objects OR nested object { [nis]: { [no_soal]: ... } })
  if (Array.isArray(remote.jawaban)) {
    remote.jawaban.forEach((row: any) => {
      const nis = String(Array.isArray(row) ? row[0] : row?.nis || row?.NIS || '').trim();
      const noSoal = Number(Array.isArray(row) ? row[1] : row?.no_soal || 0);
      const jwb = String(Array.isArray(row) ? row[2] : row?.jawaban ?? '');
      const waktu = String(
        Array.isArray(row) ? row[3] : row?.waktu_simpan || new Date().toISOString()
      );
      if (!nis || !noSoal || jwb.trim() === '') return;

      const resetTs = getStudentResetTimestamp(nis);
      const ansTime = new Date(waktu || 0).getTime() || 0;
      if (resetTs > 0 && ansTime <= resetTs + 1500) {
        return;
      }

      if (!db.jawaban[nis]) db.jawaban[nis] = {};
      const existing = db.jawaban[nis][noSoal];
      if (!existing || existing.jawaban !== jwb) {
        db.jawaban[nis][noSoal] = {
          nis,
          no_soal: noSoal,
          jawaban: jwb,
          ragu_ragu: existing?.ragu_ragu || false,
          waktu_simpan: waktu,
        };
        changed = true;
      }
    });
  } else if (remote.jawaban && typeof remote.jawaban === 'object') {
    Object.entries(remote.jawaban).forEach(([nisKey, perStudent]: [string, any]) => {
      const nis = String(nisKey).trim();
      if (!nis || !perStudent || typeof perStudent !== 'object') return;
      const resetTs = getStudentResetTimestamp(nis);

      Object.entries(perStudent).forEach(([noStr, item]: [string, any]) => {
        const noSoal = Number(item?.no_soal || noStr);
        const jwb = String(typeof item === 'object' ? item?.jawaban ?? '' : item ?? '');
        const waktu = String(item?.waktu_simpan || new Date().toISOString());
        if (!noSoal || jwb.trim() === '') return;

        const ansTime = new Date(waktu || 0).getTime() || 0;
        if (resetTs > 0 && ansTime <= resetTs + 1500) {
          return;
        }

        if (!db.jawaban[nis]) db.jawaban[nis] = {};
        const existing = db.jawaban[nis][noSoal];
        if (!existing || existing.jawaban !== jwb) {
          db.jawaban[nis][noSoal] = {
            nis,
            no_soal: noSoal,
            jawaban: jwb,
            ragu_ragu: Boolean(item?.ragu_ragu ?? existing?.ragu_ragu),
            waktu_simpan: waktu,
          };
          changed = true;
        }
      });
    });
  }

  // Recalculate jumlah_terjawab and live scores for all students with answers
  Object.keys(db.jawaban).forEach((nis) => {
    const ansMap = db.jawaban[nis] || {};
    const answeredItems = Object.values(ansMap).filter(
      (a) => a.jawaban && String(a.jawaban).trim() !== ''
    );
    const count = answeredItems.length;
    const maxSoalNo = answeredItems.reduce((acc, a) => Math.max(acc, a.no_soal || 1), 1);

    if (count > 0) {
      const student = db.siswa.find((s) => s.nis === nis);
      if (!db.sesi[nis]) {
        const nowIso = new Date().toISOString();
        db.sesi[nis] = {
          nis,
          ruang: student?.kelas || '10-APHP-1',
          token_sesi: `SES-${nis}`,
          device_id: 'REMOTE-SHEET',
          waktu_mulai: nowIso,
          batas_waktu: new Date(Date.now() + db.pengaturan.durasi_menit * 60000).toISOString(),
          tambahan_menit: 0,
          status: db.nilai[nis]?.status_uraian ? 'SELESAI' : 'MENGERJAKAN',
          jumlah_pelanggaran: 0,
          soal_terakhir: maxSoalNo,
          jumlah_terjawab: count,
          waktu_aktif_terakhir: nowIso,
        };
        changed = true;
      } else if (count !== db.sesi[nis].jumlah_terjawab) {
        db.sesi[nis].jumlah_terjawab = count;
        changed = true;
      }
      db.nilai[nis] = calculateStudentScoreServerSide(
        db,
        nis,
        db.nilai[nis]?.skor_uraian_per_soal
      );
    }
  });

  // 3. Merge remote Log_Pelanggaran
  if (Array.isArray(remote.log_pelanggaran)) {
    remote.log_pelanggaran.forEach((row: any) => {
      const waktu = String(Array.isArray(row) ? row[0] : row?.waktu || '');
      const nis = String(Array.isArray(row) ? row[1] : row?.nis || row?.NIS || '').trim();
      const jenis = String(
        Array.isArray(row) ? row[2] : row?.jenis_pelanggaran || 'PINDAH_TAB'
      ) as LogPelanggaranRecord['jenis_pelanggaran'];
      const ket = String(Array.isArray(row) ? row[3] : row?.keterangan || '');
      if (!nis || !waktu) return;

      const resetTs = getStudentResetTimestamp(nis);
      const logTime = new Date(waktu || 0).getTime() || 0;
      if (resetTs > 0 && logTime <= resetTs + 1500) {
        return;
      }

      const exists = db.log_pelanggaran.some(
        (l) => l.nis === nis && l.waktu === waktu && l.jenis_pelanggaran === jenis
      );
      if (!exists) {
        const st = db.siswa.find((s) => s.nis === nis);
        db.log_pelanggaran.unshift({
          id: `V-REM-${nis}-${new Date(waktu).getTime() || Date.now()}`,
          waktu,
          nis,
          nama: st?.nama || `Siswa ${nis}`,
          ruang: st?.kelas || '10-APHP-1',
          jenis_pelanggaran: jenis,
          keterangan: ket,
        });
        if (db.sesi[nis]) {
          const studentViolations = db.log_pelanggaran.filter((l) => l.nis === nis).length;
          if (studentViolations > (db.sesi[nis].jumlah_pelanggaran || 0)) {
            db.sesi[nis].jumlah_pelanggaran = studentViolations;
          }
        }
        changed = true;
      }
    });
  }

  // 4. Merge remote Nilai (so all 6 teachers on different devices see each other's essay grades in real-time)
  const pendingEssayQueue = readPendingEssayQueue();
  const remoteNilaiList: any[] = Array.isArray(remote.nilai)
    ? remote.nilai
    : remote.nilai && typeof remote.nilai === 'object'
    ? Object.values(remote.nilai)
    : [];

  remoteNilaiList.forEach((rVal: any) => {
    const isArr = Array.isArray(rVal);
    const nis = String(isArr ? rVal[0] : rVal?.nis || rVal?.NIS || '').trim();
    if (!nis) return;

    // Do not overwrite an in-flight local essay grade waiting to flush to Spreadsheet
    if (pendingEssayQueue[nis]) {
      return;
    }

    const resetTs = getStudentResetTimestamp(nis);
    const remoteGradedAt = String(
      isArr ? rVal[12] || '' : rVal?.waktu_dinilai || rVal?.waktu_selesai || ''
    );
    const remoteGradedTs = remoteGradedAt ? new Date(remoteGradedAt).getTime() || 0 : 0;
    if (resetTs > 0 && remoteGradedTs > 0 && remoteGradedTs <= resetTs + 1500) {
      return;
    }

    const remoteSkorUraian = Number(isArr ? rVal[7] : rVal?.skor_uraian || 0);
    const rawRemoteStatus = String(isArr ? rVal[9] : rVal?.status_uraian || 'BELUM')
      .trim()
      .toUpperCase();
    const remoteStatus: 'SUDAH' | 'BELUM' =
      rawRemoteStatus === 'SUDAH' || remoteSkorUraian > 0 ? 'SUDAH' : 'BELUM';

    const remotePg = Number(isArr ? rVal[3] : rVal?.skor_pg ?? 0);
    const remotePgk = Number(isArr ? rVal[4] : rVal?.skor_pgk ?? 0);
    const remoteJodoh = Number(isArr ? rVal[5] : rVal?.skor_menjodohkan ?? 0);
    const remoteIsian = Number(isArr ? rVal[6] : rVal?.skor_isian ?? 0);
    const rawRemoteFinal = Number(isArr ? rVal[8] : rVal?.nilai_akhir || 0);
    const remoteNilaiAkhir =
      rawRemoteFinal > 0
        ? Math.round(rawRemoteFinal * 100) / 100
        : Math.round((remotePg + remotePgk + remoteJodoh + remoteIsian + remoteSkorUraian) * 100) /
          100;
    const remoteDinilaiOleh =
      String(isArr ? rVal[11] || '' : rVal?.dinilai_oleh || '').trim() || undefined;

    let remotePerSoal: Record<number, number> = {};
    const rawPerSoal = isArr ? rVal[10] : rVal?.skor_uraian_per_soal ?? rVal?.rincian_uraian;
    if (rawPerSoal && typeof rawPerSoal === 'string' && rawPerSoal.trim().startsWith('{')) {
      try {
        const parsedMap = JSON.parse(rawPerSoal) as Record<string, unknown>;
        Object.entries(parsedMap).forEach(([k, v]) => {
          const qNo = Number(k);
          const num = Number(v);
          if (!Number.isNaN(qNo) && Number.isFinite(num)) {
            remotePerSoal[qNo] = num;
          }
        });
      } catch {
        // ignore malformed JSON
      }
    } else if (rawPerSoal && typeof rawPerSoal === 'object') {
      Object.entries(rawPerSoal).forEach(([k, v]) => {
        const qNo = Number(k);
        const num = Number(v);
        if (!Number.isNaN(qNo) && Number.isFinite(num)) {
          remotePerSoal[qNo] = num;
        }
      });
    }

    const localNilai = db.nilai[nis];
    const localGradedTs = localNilai?.waktu_dinilai
      ? new Date(localNilai.waktu_dinilai).getTime() || 0
      : 0;
    const localPerSoalCount = Object.keys(localNilai?.skor_uraian_per_soal || {}).length;
    const remotePerSoalCount = Object.keys(remotePerSoal).length;

    // Never downgrade a locally graded student to BELUM; always adopt Spreadsheet SUDAH grades
    // when local is missing/BELUM, or Spreadsheet has newer/updated score or per-question breakdown.
    const shouldAdoptRemote =
      !localNilai ||
      (remoteStatus === 'SUDAH' &&
        (localNilai.status_uraian !== 'SUDAH' ||
          remoteGradedTs > localGradedTs ||
          remotePerSoalCount > localPerSoalCount ||
          ((remoteGradedTs === 0 || remoteGradedTs >= localGradedTs) &&
            (remoteSkorUraian !== localNilai.skor_uraian ||
              remoteNilaiAkhir !== localNilai.nilai_akhir ||
              Boolean(remoteDinilaiOleh && remoteDinilaiOleh !== localNilai.dinilai_oleh)))));

    if (shouldAdoptRemote) {
      const st = db.siswa.find((s) => s.nis === nis);
      const mergedPerSoal =
        remotePerSoalCount > 0 ? remotePerSoal : localNilai?.skor_uraian_per_soal || {};
      const nextNilai: NilaiRecord = {
        nis,
        nama: String((isArr ? rVal[1] : rVal?.nama) || localNilai?.nama || st?.nama || `Siswa ${nis}`),
        kelas: String((isArr ? rVal[2] : rVal?.kelas) || localNilai?.kelas || st?.kelas || ''),
        ruang: localNilai?.ruang || st?.ruang || st?.kelas || '',
        skor_pg: Number.isFinite(remotePg) ? remotePg : localNilai?.skor_pg ?? 0,
        skor_pgk: Number.isFinite(remotePgk) ? remotePgk : localNilai?.skor_pgk ?? 0,
        skor_menjodohkan: Number.isFinite(remoteJodoh)
          ? remoteJodoh
          : localNilai?.skor_menjodohkan ?? 0,
        skor_isian: Number.isFinite(remoteIsian) ? remoteIsian : localNilai?.skor_isian ?? 0,
        skor_uraian: Math.round(remoteSkorUraian * 100) / 100,
        skor_uraian_per_soal: mergedPerSoal,
        nilai_akhir: remoteNilaiAkhir,
        status_uraian: remoteStatus,
        jumlah_pelanggaran: localNilai?.jumlah_pelanggaran ?? db.sesi[nis]?.jumlah_pelanggaran ?? 0,
        durasi_menit: localNilai?.durasi_menit ?? 0,
        waktu_selesai: localNilai?.waktu_selesai || remoteGradedAt || new Date().toISOString(),
        dinilai_oleh: remoteDinilaiOleh || localNilai?.dinilai_oleh,
        waktu_dinilai: remoteGradedAt || localNilai?.waktu_dinilai,
      };

      const isDifferent =
        !localNilai ||
        localNilai.status_uraian !== nextNilai.status_uraian ||
        localNilai.skor_uraian !== nextNilai.skor_uraian ||
        localNilai.nilai_akhir !== nextNilai.nilai_akhir ||
        localNilai.dinilai_oleh !== nextNilai.dinilai_oleh ||
        localNilai.waktu_dinilai !== nextNilai.waktu_dinilai ||
        JSON.stringify(localNilai.skor_uraian_per_soal || {}) !==
          JSON.stringify(nextNilai.skor_uraian_per_soal || {});

      if (isDifferent) {
        db.nilai[nis] = nextNilai;
        changed = true;
      }
    }
  });

  return changed;
}

// ===================== ATOMIC MULTI-DEVICE ESSAY GRADE SYNC TO SPREADSHEET =====================

const PENDING_ESSAY_SYNC_KEY = 'ASSA_PENDING_ESSAY_SYNC_V1';

interface PendingEssaySyncItem {
  nilai: NilaiRecord;
  gradedBy: string;
  studentStatus?: SessionStatus;
  queuedAt: number;
}

function readPendingEssayQueue(): Record<string, PendingEssaySyncItem> {
  try {
    const raw = localStorage.getItem(PENDING_ESSAY_SYNC_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, PendingEssaySyncItem>;
  } catch {
    return {};
  }
}

function writePendingEssayQueue(queue: Record<string, PendingEssaySyncItem>): void {
  try {
    localStorage.setItem(PENDING_ESSAY_SYNC_KEY, JSON.stringify(queue));
  } catch {
    // ignore storage quota error
  }
}

export function getPendingEssaySyncCount(): number {
  return Object.keys(readPendingEssayQueue()).length;
}

export interface EssayGradeSyncResult {
  ok: boolean;
  syncedAt: string;
  usedDedicatedEndpoint: boolean;
  message: string;
}

/**
 * Atomically upserts ONLY ONE student's graded Nilai row directly to Google Spreadsheet
 * under Apps Script LockService. Safe for 6+ teachers grading concurrently on separate devices
 * (never calls clearContents and never overwrites other students' grades).
 */
export async function saveEssayGradeToSpreadsheet(
  nilaiRec: NilaiRecord,
  options?: { gradedBy?: string; studentStatus?: SessionStatus }
): Promise<EssayGradeSyncResult> {
  const nowTime = new Date().toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const gradedBy = options?.gradedBy || nilaiRec.dinilai_oleh || 'GURU';
  const payloadNilai: NilaiRecord = {
    ...nilaiRec,
    status_uraian: 'SUDAH',
    dinilai_oleh: gradedBy,
    waktu_dinilai: nilaiRec.waktu_dinilai || new Date().toISOString(),
  };

  // Queue locally first so unstable network never loses a teacher's grade
  const queue = readPendingEssayQueue();
  queue[payloadNilai.nis] = {
    nilai: payloadNilai,
    gradedBy,
    studentStatus: options?.studentStatus,
    queuedAt: Date.now(),
  };
  writePendingEssayQueue(queue);

  try {
    let usedDedicated = false;
    await executeWithRetryAndJitter(async () => {
      // 1. Try dedicated atomic essay-grade action (supported by updated Code.gs)
      const dedicatedRes = await callGasWebApp('saveEssayGrade', {
        nis: payloadNilai.nis,
        nilai: payloadNilai,
        graded_by: gradedBy,
      });

      if (dedicatedRes && dedicatedRes.ok && dedicatedRes.savedEssayGrade === true) {
        usedDedicated = true;
        return;
      }

      if (dedicatedRes && dedicatedRes.retry) {
        throw new Error('Spreadsheet lock sibuk (saveEssayGrade)');
      }

      // 2. Fallback for currently deployed Code.gs:
      //    handleSubmitExam atomically upserts ONLY this 1 student's row in Sheet "Nilai"
      //    under LockService.getScriptLock(). Omit top-level body.nis when student is still active
      //    so their Sesi status is not prematurely changed to SELESAI.
      const submitPayload: Record<string, unknown> = {
        nilai: payloadNilai,
      };
      if (options?.studentStatus === 'SELESAI') {
        submitPayload.nis = payloadNilai.nis;
      }

      const submitRes = await callGasWebApp('submitExam', submitPayload);
      if (!submitRes || !submitRes.ok || submitRes.retry) {
        throw new Error(submitRes?.error || 'Gagal menulis baris Nilai ke Spreadsheet');
      }
    }, 5);

    // Remove from pending queue once Google Spreadsheet confirms write
    const latestQueue = readPendingEssayQueue();
    if (latestQueue[payloadNilai.nis]?.queuedAt <= queue[payloadNilai.nis].queuedAt) {
      delete latestQueue[payloadNilai.nis];
      writePendingEssayQueue(latestQueue);
    }

    return {
      ok: true,
      syncedAt: nowTime,
      usedDedicatedEndpoint: usedDedicated,
      message: `Tersimpan langsung di Spreadsheet pada ${nowTime} (Nilai Akhir: ${payloadNilai.nilai_akhir}).`,
    };
  } catch {
    return {
      ok: false,
      syncedAt: nowTime,
      usedDedicatedEndpoint: false,
      message: `Tersimpan di perangkat, menunggu koneksi ke Google Spreadsheet (akan dicoba ulang otomatis).`,
    };
  }
}

let isFlushingPendingEssays = false;

export async function flushPendingEssayGradesToSpreadsheet(): Promise<number> {
  if (isFlushingPendingEssays) return 0;
  const queue = readPendingEssayQueue();
  const items = Object.values(queue);
  if (items.length === 0) return 0;

  isFlushingPendingEssays = true;
  let flushedCount = 0;
  try {
    for (const item of items) {
      const res = await saveEssayGradeToSpreadsheet(item.nilai, {
        gradedBy: item.gradedBy,
        studentStatus: item.studentStatus,
      });
      if (res.ok) flushedCount++;
    }
  } finally {
    isFlushingPendingEssays = false;
  }
  return flushedCount;
}

export async function pullRealtimeMonitorFromSpreadsheet(): Promise<boolean> {
  // Flush any previously queued essay grades first so no teacher grade is ever stuck
  if (getPendingEssaySyncCount() > 0) {
    void flushPendingEssayGradesToSpreadsheet();
  }

  const db = loadDatabase();
  const localChanged = syncLocalAnswerBuffersIntoDb(db);
  const res = await callGasWebApp('getRealtimeMonitorData', {});
  let remoteChanged = false;
  if (res && res.ok) {
    remoteChanged = mergeRemoteMonitorData(db, res);
  }
  if (localChanged || remoteChanged) {
    saveDatabase(db, true);
    return true;
  }
  return false;
}

export interface SpreadsheetSyncResult {
  ok: boolean;
  syncedAt: string;
  sessionsCount: number;
  answersCount: number;
  violationsCount: number;
  scoresCount: number;
  message: string;
}

export async function syncAllWithGoogleSpreadsheet(): Promise<SpreadsheetSyncResult> {
  const nowTime = new Date().toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  // 1. Pull latest data from Google Spreadsheet first so multi-device teachers never overwrite each other
  await pullRealtimeMonitorFromSpreadsheet();
  await flushPendingEssayGradesToSpreadsheet();

  const db = loadDatabase();

  // 2. Ensure all students with answers, completed sessions, or graded essays have up-to-date scores
  const activeNisSet = new Set<string>([
    ...Object.keys(db.sesi),
    ...Object.keys(db.jawaban),
    ...Object.keys(db.nilai),
  ]);

  let totalAnswerItems = 0;
  activeNisSet.forEach((nis) => {
    const ansMap = db.jawaban[nis] || {};
    const ansCount = Object.values(ansMap).filter(
      (a) => a.jawaban && String(a.jawaban).trim() !== ''
    ).length;
    totalAnswerItems += ansCount;

    if (ansCount > 0 || db.sesi[nis]?.status === 'SELESAI' || db.nilai[nis]?.status_uraian === 'SUDAH') {
      const prevEssay = db.nilai[nis]?.skor_uraian_per_soal;
      const calc = calculateStudentScoreServerSide(db, nis, prevEssay);
      if (db.nilai[nis]?.status_uraian === 'SUDAH') {
        calc.status_uraian = 'SUDAH';
      }
      db.nilai[nis] = calc;
    }
  });

  saveDatabase(db, true);

  const sessionsList = Object.values(db.sesi);
  const scoresList = Object.values(db.nilai);
  const violationsList = db.log_pelanggaran;

  try {
    // 3. Multi-device safe upsert: NEVER call destructive clearContents syncAllToSpreadsheet
    //    because 6 teachers on 6 devices grade concurrently. Upsert each graded/scored student
    //    atomically in controlled chunks so LockService handles all writes safely.
    const gradedScores = scoresList.filter((n) => n.status_uraian === 'SUDAH');
    const ungradedScores = scoresList.filter((n) => n.status_uraian !== 'SUDAH');
    const orderedScores = [...gradedScores, ...ungradedScores];

    let syncedScoresOk = 0;
    const CHUNK_SIZE = 4;
    for (let i = 0; i < orderedScores.length; i += CHUNK_SIZE) {
      const chunk = orderedScores.slice(i, i + CHUNK_SIZE);
      const results = await Promise.allSettled(
        chunk.map(async (nilaiRec) => {
          if (nilaiRec.status_uraian === 'SUDAH') {
            const r = await saveEssayGradeToSpreadsheet(nilaiRec, {
              gradedBy: nilaiRec.dinilai_oleh || 'GURU',
              studentStatus: db.sesi[nilaiRec.nis]?.status,
            });
            return r.ok;
          }
          const payload: Record<string, unknown> = { nilai: nilaiRec };
          if (db.sesi[nilaiRec.nis]?.status === 'SELESAI') {
            payload.nis = nilaiRec.nis;
          }
          const r = await callGasWebApp('submitExam', payload);
          return Boolean(r && r.ok);
        })
      );
      results.forEach((res) => {
        if (res.status === 'fulfilled' && res.value) syncedScoresOk++;
      });
    }

    // Upsert local answers safely (non-destructive per-row upsert)
    const answerEntries = Object.entries(db.jawaban).filter(([, ansMap]) =>
      Object.values(ansMap).some((rec) => rec.jawaban && String(rec.jawaban).trim() !== '')
    );
    for (let i = 0; i < answerEntries.length; i += CHUNK_SIZE) {
      const chunk = answerEntries.slice(i, i + CHUNK_SIZE);
      await Promise.allSettled(
        chunk.map(([nis, ansMap]) => {
          const payloadMap: Record<string, string> = {};
          Object.values(ansMap).forEach((rec) => {
            if (rec.jawaban && String(rec.jawaban).trim() !== '') {
              payloadMap[String(rec.no_soal)] = rec.jawaban;
            }
          });
          return callGasWebApp('saveAnswerBatch', {
            nis,
            kelas: db.siswa.find((s) => s.nis === nis)?.kelas || '',
            answers: payloadMap,
          });
        })
      );
    }

    return {
      ok: orderedScores.length === 0 || syncedScoresOk > 0,
      syncedAt: nowTime,
      sessionsCount: sessionsList.length,
      answersCount: totalAnswerItems,
      violationsCount: violationsList.length,
      scoresCount: scoresList.length,
      message: `Tersinkron aman (multi-perangkat) ke Google Spreadsheet pada ${nowTime} (${syncedScoresOk}/${scoresList.length} Nilai · ${gradedScores.length} Uraian Dinilai · ${sessionsList.length} Sesi).`,
    };
  } catch {
    return {
      ok: false,
      syncedAt: nowTime,
      sessionsCount: sessionsList.length,
      answersCount: totalAnswerItems,
      violationsCount: violationsList.length,
      scoresCount: scoresList.length,
      message: `Gagal menghubungi URL Google Apps Script pada ${nowTime}. Data tetap aman di perangkat.`,
    };
  }
}

export async function resetStudentExamData(nis: string): Promise<void> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  markStudentResetTimestamp(nis, nowMs);

  try {
    localStorage.removeItem(`ASSA_LOCAL_ANS_${nis}`);
  } catch {
    // ignore
  }

  const db = loadDatabase();
  const student = db.siswa.find((s) => s.nis === nis);
  const previousAnswers = db.jawaban[nis] || {};
  const previousQuestionKeys = Object.keys(previousAnswers);

  delete db.sesi[nis];
  delete db.jawaban[nis];
  delete db.nilai[nis];
  db.log_pelanggaran = db.log_pelanggaran.filter((l) => l.nis !== nis);
  saveDatabase(db, true);

  // Build empty answer map to overwrite existing rows in Sheet Jawaban on older deployed Code.gs
  const emptyAnswersMap: Record<string, string> = {};
  if (previousQuestionKeys.length > 0) {
    previousQuestionKeys.forEach((k) => {
      emptyAnswersMap[k] = '';
    });
  } else {
    for (let i = 1; i <= 40; i++) {
      emptyAnswersMap[String(i)] = '';
    }
  }

  const remainingSesi = Object.values(db.sesi);
  const remainingNilai = Object.values(db.nilai);
  const remainingAnswersCount = Object.values(db.jawaban).reduce(
    (acc, ansMap) =>
      acc +
      Object.values(ansMap).filter((a) => a.jawaban && String(a.jawaban).trim() !== '').length,
    0
  );

  try {
    const tasks: Promise<any>[] = [
      // 1. Direct reset endpoint (supported by updated Code.gs)
      callGasWebApp('resetStudentExam', { nis }),
      // 2. Compatible clear on existing deployed Code.gs
      callGasWebApp('saveAnswerBatch', {
        nis,
        kelas: student?.kelas || '',
        soal_terakhir: 1,
        jumlah_terjawab: 0,
        answers: emptyAnswersMap,
      }),
      callGasWebApp('studentLogin', {
        nis,
        nama: student?.nama || '',
        kelas: student?.kelas || '',
        token_ruang: 'RESET',
        sesi: {
          nis,
          ruang: student?.kelas || '',
          token_sesi: 'RESET',
          waktu_mulai: '',
          batas_waktu: '',
          tambahan_menit: 0,
          status: 'BELUM',
          jumlah_pelanggaran: 0,
          soal_terakhir: 1,
          waktu_aktif_terakhir: nowIso,
        },
      }),
    ];

    if (remainingSesi.length === 0 && remainingAnswersCount === 0) {
      // If no other students have active answers, re-init the 9 sheets so Sesi, Jawaban, Nilai, Log_Pelanggaran are 100% empty
      tasks.push(callGasWebApp('setupSpreadsheet', {}));
    } else {
      tasks.push(
        callGasWebApp('syncAllToSpreadsheet', {
          siswa_count: db.siswa.length,
          sesi: remainingSesi,
          jawaban: db.jawaban,
          log_pelanggaran: db.log_pelanggaran,
          nilai: remainingNilai,
        })
      );
    }

    await Promise.allSettled(tasks);
  } catch {
    // ignore network error
  }
}

export async function resetAllExamData(): Promise<void> {
  const nowMs = Date.now();
  const db = loadDatabase();

  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('ASSA_LOCAL_ANS_')) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }

  db.siswa.forEach((s) => {
    markStudentResetTimestamp(s.nis, nowMs);
  });

  db.sesi = {};
  db.jawaban = {};
  db.nilai = {};
  db.log_pelanggaran = [];
  saveDatabase(db, true);

  try {
    await Promise.allSettled([
      callGasWebApp('resetAllExams', {}),
      callGasWebApp('setupSpreadsheet', {}),
    ]);
  } catch {
    // ignore
  }
}

export function resetDatabaseToDefault(): SpreadsheetDatabase {
  const initial = buildInitialDatabase();
  saveDatabase(initial);
  return initial;
}

export async function executeWithRetryAndJitter<T>(
  operation: () => Promise<T>,
  maxRetries = 3
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (err) {
      attempt++;
      if (attempt > maxRetries) throw err;
      const baseDelay = Math.pow(2, attempt) * 400;
      const jitter = Math.floor(Math.random() * 600);
      await new Promise((resolve) => setTimeout(resolve, baseDelay + jitter));
    }
  }
}

export function getPublicQuestionsFromServer(): QuestionClient[] {
  const db = loadDatabase();
  return db.bank_soal.map(({ kunci, pembahasan, ...publicFields }) => publicFields);
}
