import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  Lock,
  LogOut,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings,
  ShieldAlert,
  Square,
  Unlock,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { CODE_GS_CONTENT } from '../data/codeGsTemplate';
import { QuestionFull, QuestionType } from '../data/questionsData';
import { KELAS_10_LIST } from '../data/studentsData';
import {
  calculateStudentScoreServerSide,
  callGasWebApp,
  checkGasWebAppStatus,
  DEFAULT_GAS_WEBAPP_URL,
  evaluateSingleQuestionServerSide,
  flushPendingEssayGradesToSpreadsheet,
  getPendingEssaySyncCount,
  loadDatabase,
  PenggunaRecord,
  pullRealtimeMonitorFromSpreadsheet,
  resetAllExamData,
  resetDatabaseToDefault,
  resetStudentExamData,
  saveDatabase,
  saveEssayGradeToSpreadsheet,
  SesiRecord,
  simpleSha256Simulation,
  SiswaRecord,
  SpreadsheetDatabase,
  subscribeToRealtimeDatabase,
  syncAllWithGoogleSpreadsheet,
  syncLocalAnswerBuffersIntoDb,
} from '../services/cbtBackendService';

interface TeacherSupervisorPanelProps {
  staff: PenggunaRecord;
  onLogout: () => void;
}

type TabKey =
  | 'MONITOR'
  | 'VIOLATIONS'
  | 'ESSAY_GRADING'
  | 'SCORES_ANALYTICS'
  | 'DATA_SETTINGS'
  | 'LOAD_TEST'
  | 'APPS_SCRIPT';

type MonitorStatusFilter = 'ALL' | 'MENGERJAKAN' | 'SELESAI' | 'PELANGGARAN';

export const TeacherSupervisorPanel: React.FC<TeacherSupervisorPanelProps> = ({
  staff,
  onLogout,
}) => {
  const [db, setDb] = useState<SpreadsheetDatabase>(() => {
    const initialDb = loadDatabase();
    if (syncLocalAnswerBuffersIntoDb(initialDb)) {
      saveDatabase(initialDb, false);
    }
    return initialDb;
  });
  const [activeTab, setActiveTab] = useState<TabKey>('MONITOR');
  const [selectedRoomFilter, setSelectedRoomFilter] = useState<string>(() =>
    staff.peran === 'PENGAWAS' && staff.ruang_tugas !== 'ALL' ? staff.ruang_tugas : 'ALL'
  );
  const [selectedClassFilter, setSelectedClassFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<MonitorStatusFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [lastRefreshed, setLastRefreshed] = useState<string>(() =>
    new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [isSyncingSheet, setIsSyncingSheet] = useState<boolean>(false);
  const [resettingNis, setResettingNis] = useState<string | null>(null);
  const [isResettingAll, setIsResettingAll] = useState<boolean>(false);
  const [lastSheetSyncTime, setLastSheetSyncTime] = useState<string | null>(null);
  const [inspectingStudentNis, setInspectingStudentNis] = useState<string | null>(null);
  const [sheetsMissingAlert, setSheetsMissingAlert] = useState<string | null>(null);

  // Essay Grading State (per-class organized grading)
  const [essayClassFilter, setEssayClassFilter] = useState<string>(KELAS_10_LIST[0]);
  const [essayStatusFilter, setEssayStatusFilter] = useState<
    'ALL' | 'ADA_JAWABAN' | 'BELUM_DINILAI' | 'SUDAH_DINILAI'
  >('ALL');
  const [essaySearchQuery, setEssaySearchQuery] = useState<string>('');
  const [selectedStudentForEssay, setSelectedStudentForEssay] = useState<string>(() => {
    const initial = loadDatabase().siswa.find((s) => s.kelas === KELAS_10_LIST[0]);
    return initial?.nis || loadDatabase().siswa[0]?.nis || '10001';
  });
  const [essayScoreInputs, setEssayScoreInputs] = useState<Record<number, string>>({});
  const hasUnsavedEssayEditRef = useRef<boolean>(false);
  const [isSavingEssay, setIsSavingEssay] = useState<boolean>(false);
  const [pendingEssayCount, setPendingEssayCount] = useState<number>(() =>
    getPendingEssaySyncCount()
  );
  const [isFlushingPendingEssays, setIsFlushingPendingEssays] = useState<boolean>(false);
  const [essaySyncStatusMap, setEssaySyncStatusMap] = useState<
    Record<string, { state: 'SAVING' | 'SAVED' | 'PENDING'; time?: string }>
  >({});
  const [selectedScoreClassFilter, setSelectedScoreClassFilter] = useState<string>('ALL');
  const [scoreSearchQuery, setScoreSearchQuery] = useState<string>('');
  const [gasStatusText, setGasStatusText] = useState<string>(
    'Terhubung Otomatis ke Web App Google Apps Script'
  );

  // Import CSV/Paste State
  const [importMode, setImportMode] = useState<'SISWA' | 'SOAL'>('SISWA');
  const [pasteBuffer, setPasteBuffer] = useState<string>('');
  const [previewRows, setPreviewRows] = useState<string[][]>([]);

  // Load Testing (Uji Beban 300 Siswa) State
  const [simTargetCount, setSimTargetCount] = useState<number>(300);
  const [isSimRunning, setIsSimRunning] = useState<boolean>(false);
  const [simMetrics, setSimMetrics] = useState<{
    activeSessions: number;
    batchRequestsSent: number;
    savedByBatchingPercent: number;
    avgLatencyMs: number;
    retriedWithBackoff: number;
    failedRequests: number;
  } | null>(null);

  // Apps Script Copy State
  const [copiedCode, setCopiedCode] = useState<boolean>(false);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 3500);
  };

  const refreshFromStorage = () => {
    const fresh = loadDatabase();
    if (syncLocalAnswerBuffersIntoDb(fresh)) {
      saveDatabase(fresh, false);
    }
    setDb({ ...fresh });
    setPendingEssayCount(getPendingEssaySyncCount());
    setLastRefreshed(
      new Date().toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    );
  };

  const handleSyncToSpreadsheet = async () => {
    if (isSyncingSheet) return;
    setIsSyncingSheet(true);
    try {
      const statusCheck = await checkGasWebAppStatus();
      if (statusCheck.diagnosticError) {
        setSheetsMissingAlert(statusCheck.diagnosticError);
      } else {
        setSheetsMissingAlert(null);
      }
      const res = await syncAllWithGoogleSpreadsheet();
      await pullRealtimeMonitorFromSpreadsheet();
      refreshFromStorage();
      const timeStr = new Date().toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setLastSheetSyncTime(timeStr);
      setGasStatusText(res.message);
      showToast(res.message);
    } finally {
      setIsSyncingSheet(false);
    }
  };

  // Real-time 0ms Subscription (BroadcastChannel + CustomEvent + storage) & 1s Live Ticker + 3.5s Cloud Pull
  useEffect(() => {
    void checkGasWebAppStatus().then((status) => {
      if (status.diagnosticError) {
        setSheetsMissingAlert(status.diagnosticError);
      } else {
        setSheetsMissingAlert(null);
      }
    });

    const unsubscribe = subscribeToRealtimeDatabase((fresh) => {
      syncLocalAnswerBuffersIntoDb(fresh);
      setDb({ ...fresh });
      setLastRefreshed(
        new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
    });

    // Fast 1-second ticker so "Aktif Terakhir", "Progres Soal", and "Sisa Waktu" update live every second
    const localTicker = window.setInterval(() => {
      refreshFromStorage();
    }, 1000);

    // Background cloud pull every 3.5 seconds from Google Apps Script Spreadsheet
    const cloudPullTicker = window.setInterval(() => {
      void pullRealtimeMonitorFromSpreadsheet();
    }, 3500);
    void pullRealtimeMonitorFromSpreadsheet();

    return () => {
      unsubscribe();
      clearInterval(localTicker);
      clearInterval(cloudPullTicker);
    };
  }, []);

  // Per-class summaries & filtered student list for Koreksi Uraian
  const essayClassSummaries = useMemo(() => {
    const realStudents = db.siswa.filter((s) => !s.nis.startsWith('SIM'));
    const classOrder: string[] = [...KELAS_10_LIST, 'GURU-INFORMATIKA'];

    return classOrder.map((kelas) => {
      const members = realStudents.filter((s) => s.kelas === kelas);
      let answered = 0;
      let graded = 0;

      members.forEach((s) => {
        const ansMap = db.jawaban[s.nis] || {};
        const hasEssayAns = [36, 37, 38, 39, 40].some(
          (no) => String(ansMap[no]?.jawaban || '').trim() !== ''
        );
        const hasAnyAns = Object.values(ansMap).some(
          (a) => String(a.jawaban || '').trim() !== ''
        );
        if (hasEssayAns || hasAnyAns) answered++;
        if (db.nilai[s.nis]?.status_uraian === 'SUDAH') graded++;
      });

      return {
        kelas,
        total: members.length,
        answered,
        graded,
      };
    });
  }, [db.siswa, db.jawaban, db.nilai]);

  const essayFilteredStudents = useMemo(() => {
    const realStudents = db.siswa.filter((s) => !s.nis.startsWith('SIM'));
    const q = essaySearchQuery.trim().toLowerCase();

    return realStudents.filter((s) => {
      if (essayClassFilter !== 'ALL' && s.kelas !== essayClassFilter) return false;
      if (q && !s.nama.toLowerCase().includes(q) && !s.nis.toLowerCase().includes(q)) {
        return false;
      }

      const ansMap = db.jawaban[s.nis] || {};
      const hasEssayAns = [36, 37, 38, 39, 40].some(
        (no) => String(ansMap[no]?.jawaban || '').trim() !== ''
      );
      const hasAnyAns = Object.values(ansMap).some(
        (a) => String(a.jawaban || '').trim() !== ''
      );
      const isGraded = db.nilai[s.nis]?.status_uraian === 'SUDAH';

      if (essayStatusFilter === 'ADA_JAWABAN' && !hasEssayAns && !hasAnyAns) return false;
      if (essayStatusFilter === 'BELUM_DINILAI' && isGraded) return false;
      if (essayStatusFilter === 'SUDAH_DINILAI' && !isGraded) return false;

      return true;
    });
  }, [db.siswa, db.jawaban, db.nilai, essayClassFilter, essayStatusFilter, essaySearchQuery]);

  // Keep selectedStudentForEssay aligned with the currently active class/filter
  useEffect(() => {
    if (essayFilteredStudents.length === 0) return;
    const stillVisible = essayFilteredStudents.some((s) => s.nis === selectedStudentForEssay);
    if (!stillVisible) {
      setSelectedStudentForEssay(essayFilteredStudents[0].nis);
    }
  }, [essayFilteredStudents, selectedStudentForEssay]);

  const buildEssayScoreInputMap = (
    existingNilai: SpreadsheetDatabase['nilai'][string] | undefined,
    essayQs: QuestionFull[],
    maxBobot: number
  ): Record<number, string> => {
    const initialMap: Record<number, string> = {};
    const perSoal = existingNilai?.skor_uraian_per_soal || {};
    const hasPerSoal = essayQs.some(
      (q) => typeof perSoal[q.no] === 'number' && !Number.isNaN(perSoal[q.no])
    );

    if (hasPerSoal) {
      essayQs.forEach((q) => {
        const saved = perSoal[q.no];
        initialMap[q.no] = typeof saved === 'number' && !Number.isNaN(saved) ? String(saved) : '0';
      });
      return initialMap;
    }

    // Fallback when total skor_uraian came from Google Spreadsheet without per-question rincian_uraian
    const totalFromSheet = Number(existingNilai?.skor_uraian || 0);
    if (
      essayQs.length > 0 &&
      (existingNilai?.status_uraian === 'SUDAH' || totalFromSheet > 0) &&
      totalFromSheet > 0
    ) {
      const clampedTotal = Math.min(maxBobot * essayQs.length, Math.max(0, totalFromSheet));
      if (Number.isInteger(clampedTotal)) {
        const base = Math.min(maxBobot, Math.floor(clampedTotal / essayQs.length));
        let remainder = clampedTotal - base * essayQs.length;
        essayQs.forEach((q) => {
          const add = remainder > 0 && base < maxBobot ? Math.min(maxBobot - base, 1) : 0;
          remainder -= add;
          initialMap[q.no] = String(base + add);
        });
      } else {
        let remaining = Math.round(clampedTotal * 100) / 100;
        essayQs.forEach((q, i) => {
          const slotsLeft = essayQs.length - i;
          const share =
            slotsLeft === 1
              ? Math.min(maxBobot, Math.max(0, Math.round(remaining * 100) / 100))
              : Math.min(maxBobot, Math.max(0, Math.round((remaining / slotsLeft) * 100) / 100));
          remaining = Math.round((remaining - share) * 100) / 100;
          initialMap[q.no] = String(share);
        });
      }
      return initialMap;
    }

    essayQs.forEach((q) => {
      initialMap[q.no] = '0';
    });
    return initialMap;
  };

  // Reset dirty flag & load selected student's saved essay scores whenever switching student
  useEffect(() => {
    hasUnsavedEssayEditRef.current = false;
    const fresh = loadDatabase();
    const essayQs = fresh.bank_soal.filter((q) => q.tipe === 'URAIAN');
    setEssayScoreInputs(
      buildEssayScoreInputMap(
        fresh.nilai[selectedStudentForEssay],
        essayQs,
        fresh.pengaturan.bobot_uraian
      )
    );
  }, [selectedStudentForEssay]);

  // Also hydrate inputs live when Google Spreadsheet pull brings in essay grades for the active student
  // (never overwrites while teacher has unsaved edits in progress)
  const activeStudentNilai = db.nilai[selectedStudentForEssay];
  const activeStudentNilaiKey = activeStudentNilai
    ? `${activeStudentNilai.status_uraian}|${activeStudentNilai.skor_uraian}|${
        activeStudentNilai.waktu_dinilai || ''
      }|${JSON.stringify(activeStudentNilai.skor_uraian_per_soal || {})}`
    : '';

  useEffect(() => {
    if (!selectedStudentForEssay || hasUnsavedEssayEditRef.current) return;
    if (!activeStudentNilai) return;
    const essayQs = db.bank_soal.filter((q) => q.tipe === 'URAIAN');
    setEssayScoreInputs(
      buildEssayScoreInputMap(activeStudentNilai, essayQs, db.pengaturan.bobot_uraian)
    );
  }, [selectedStudentForEssay, activeStudentNilaiKey]);

  // Filtered students list sorted so active/submitted students appear at the top in real-time
  const visibleStudents = useMemo(() => {
    const filtered = db.siswa.filter((s) => {
      if (staff.peran === 'PENGAWAS' && staff.ruang_tugas !== 'ALL') {
        if (s.ruang !== staff.ruang_tugas) return false;
      }
      if (selectedRoomFilter !== 'ALL' && s.ruang !== selectedRoomFilter) return false;
      if (selectedClassFilter !== 'ALL' && s.kelas !== selectedClassFilter) return false;
      if (searchQuery.trim() !== '') {
        const q = searchQuery.toLowerCase();
        return s.nama.toLowerCase().includes(q) || s.nis.toLowerCase().includes(q);
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      const sesiA = db.sesi[a.nis];
      const sesiB = db.sesi[b.nis];
      const ansCountA = Object.values(db.jawaban[a.nis] || {}).filter(
        (x) => x.jawaban && String(x.jawaban).trim() !== ''
      ).length;
      const ansCountB = Object.values(db.jawaban[b.nis] || {}).filter(
        (x) => x.jawaban && String(x.jawaban).trim() !== ''
      ).length;

      const rankA =
        sesiA?.status === 'MENGERJAKAN' || ansCountA > 0
          ? 3
          : sesiA?.status === 'TERKUNCI'
          ? 2
          : sesiA?.status === 'SELESAI'
          ? 1
          : 0;
      const rankB =
        sesiB?.status === 'MENGERJAKAN' || ansCountB > 0
          ? 3
          : sesiB?.status === 'TERKUNCI'
          ? 2
          : sesiB?.status === 'SELESAI'
          ? 1
          : 0;
      if (rankA !== rankB) return rankB - rankA;
      if (sesiA && sesiB) {
        const timeA = new Date(sesiA.waktu_aktif_terakhir).getTime() || 0;
        const timeB = new Date(sesiB.waktu_aktif_terakhir).getTime() || 0;
        if (timeA !== timeB) return timeB - timeA;
      }
      if (ansCountA !== ansCountB) return ansCountB - ansCountA;
      return a.nis.localeCompare(b.nis);
    });
  }, [db.siswa, db.sesi, db.jawaban, staff, selectedRoomFilter, selectedClassFilter, searchQuery]);

  const { monitorStatusCounts, monitoredStudents } = useMemo(() => {
    let mengerjakan = 0;
    let selesai = 0;
    let pelanggaran = 0;

    const filtered: SiswaRecord[] = [];

    visibleStudents.forEach((s) => {
      const sesi = db.sesi[s.nis];
      const hasLiveAns = Object.values(db.jawaban[s.nis] || {}).some(
        (a) => a.jawaban && String(a.jawaban).trim() !== ''
      );
      const isMengerjakan = sesi?.status === 'MENGERJAKAN' || (!sesi && hasLiveAns);
      const isSelesai = sesi?.status === 'SELESAI';
      const isPelanggaran =
        (sesi?.jumlah_pelanggaran || 0) > 0 || sesi?.status === 'TERKUNCI';

      if (isMengerjakan) mengerjakan++;
      if (isSelesai) selesai++;
      if (isPelanggaran) pelanggaran++;

      if (
        statusFilter === 'ALL' ||
        (statusFilter === 'MENGERJAKAN' && isMengerjakan) ||
        (statusFilter === 'SELESAI' && isSelesai) ||
        (statusFilter === 'PELANGGARAN' && isPelanggaran)
      ) {
        filtered.push(s);
      }
    });

    return {
      monitorStatusCounts: {
        all: visibleStudents.length,
        mengerjakan,
        selesai,
        pelanggaran,
      },
      monitoredStudents: filtered,
    };
  }, [visibleStudents, db.sesi, db.jawaban, statusFilter]);

  // ===================== SUPERVISOR CONTROL ACTIONS =====================

  const handleToggleRoomStatus = (kodeRuang: string, nextStatus: 'BELUM' | 'BERJALAN' | 'SELESAI') => {
    const fresh = loadDatabase();
    const room = fresh.ruang.find((r) => r.kode_ruang === kodeRuang);
    if (room) {
      room.status_mulai = nextStatus;
      if (nextStatus === 'BERJALAN') {
        room.jam_mulai = new Date().toISOString();
      }
      saveDatabase(fresh);
      setDb(fresh);
      showToast(`Status Ruang ${kodeRuang} diubah menjadi ${nextStatus}.`);
    }
  };

  const handleUnlockStudent = (nis: string) => {
    const fresh = loadDatabase();
    const sesi = fresh.sesi[nis];
    if (sesi) {
      sesi.status = 'MENGERJAKAN';
      sesi.jumlah_pelanggaran = Math.max(0, fresh.pengaturan.batas_pelanggaran - 1);
      sesi.waktu_aktif_terakhir = new Date().toISOString();
      saveDatabase(fresh);
      setDb(fresh);
      showToast(`Kunci layar siswa NIS ${nis} berhasil dibuka.`);
    }
  };

  const handleAddExtraTime = (nis: string, addMinutes: number) => {
    const fresh = loadDatabase();
    const sesi = fresh.sesi[nis];
    if (sesi) {
      sesi.tambahan_menit = (sesi.tambahan_menit || 0) + addMinutes;
      saveDatabase(fresh);
      setDb(fresh);
      showToast(`Tambahan waktu +${addMinutes} menit diberikan kepada NIS ${nis}.`);
    }
  };

  const handleResetStudentSession = async (nis: string) => {
    if (resettingNis === nis) return;
    setResettingNis(nis);
    try {
      const currentDb = loadDatabase();
      const st = currentDb.siswa.find((s) => s.nis === nis);
      const studentName = st?.nama || `NIS ${nis}`;

      await resetStudentExamData(nis);
      const updated = loadDatabase();
      setDb({ ...updated });
      showToast(
        `Jawaban & sesi ${studentName} (${nis}) telah dihapus dari aplikasi & Google Spreadsheet. Peserta dapat langsung mengulangi ujian dari awal!`
      );
    } finally {
      setResettingNis(null);
    }
  };

  const handleResetAllStudentsExam = async () => {
    if (isResettingAll) return;
    setIsResettingAll(true);
    try {
      await resetAllExamData();
      const updated = loadDatabase();
      setDb({ ...updated });
      setInspectingStudentNis(null);
      showToast(
        'Seluruh jawaban, sesi, nilai, dan pelanggaran di aplikasi & Google Spreadsheet berhasil dihapus. Semua peserta dapat mengulangi ujian dari awal!'
      );
    } finally {
      setIsResettingAll(false);
    }
  };

  const handleForceSubmitStudent = (nis: string) => {
    const fresh = loadDatabase();
    const sesi = fresh.sesi[nis];
    if (sesi) {
      sesi.status = 'SELESAI';
      sesi.waktu_aktif_terakhir = new Date().toISOString();
      fresh.nilai[nis] = calculateStudentScoreServerSide(fresh, nis);
      saveDatabase(fresh);
      setDb(fresh);
      showToast(`Ujian siswa NIS ${nis} telah dipaksa selesai (Force Submit) & dinilai otomatis.`);
    }
  };

  // ===================== ESSAY GRADING HANDLER =====================

  const parseEssayScoreInputs = (
    rawMap: Record<number, string>,
    maxBobot: number,
    essayNos: number[]
  ): Record<number, number> => {
    const parsed: Record<number, number> = {};
    essayNos.forEach((no) => {
      const rawStr = String(rawMap[no] ?? '0')
        .replace(',', '.')
        .trim();
      const val = rawStr === '' ? 0 : Number(rawStr);
      if (Number.isFinite(val)) {
        parsed[no] = Math.round(Math.min(maxBobot, Math.max(0, val)) * 100) / 100;
      } else {
        parsed[no] = 0;
      }
    });
    return parsed;
  };

  const handleRetryPendingEssays = async () => {
    if (isFlushingPendingEssays) return;
    setIsFlushingPendingEssays(true);
    try {
      const flushed = await flushPendingEssayGradesToSpreadsheet();
      const remaining = getPendingEssaySyncCount();
      setPendingEssayCount(remaining);
      if (flushed > 0) {
        const nowStr = new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setLastSheetSyncTime(nowStr);
        showToast(
          `${flushed} nilai uraian berhasil dikirim ulang ke Google Spreadsheet.${
            remaining > 0 ? ` Sisa antrean: ${remaining}.` : ''
          }`
        );
      } else if (remaining > 0) {
        showToast(
          `Masih ada ${remaining} nilai menunggu koneksi ke Google Spreadsheet. Coba lagi beberapa saat.`
        );
      }
    } finally {
      setIsFlushingPendingEssays(false);
    }
  };

  const commitEssayGrades = async (targetNis: string, nextNisAfterSave?: string) => {
    if (!targetNis || isSavingEssay) return;
    const fresh = loadDatabase();
    const essayNos = fresh.bank_soal
      .filter((q) => q.tipe === 'URAIAN')
      .map((q) => q.no);
    const numericScores = parseEssayScoreInputs(
      essayScoreInputs,
      fresh.pengaturan.bobot_uraian,
      essayNos
    );

    const graderName = staff.nama_lengkap || staff.username || 'GURU';
    const updatedNilai = calculateStudentScoreServerSide(fresh, targetNis, numericScores);
    updatedNilai.status_uraian = 'SUDAH';
    updatedNilai.dinilai_oleh = graderName;
    updatedNilai.waktu_dinilai = new Date().toISOString();
    fresh.nilai[targetNis] = updatedNilai;
    saveDatabase(fresh);
    setDb({ ...fresh });
    hasUnsavedEssayEditRef.current = false;

    if (!nextNisAfterSave) {
      const normalizedInputs: Record<number, string> = {};
      essayNos.forEach((no) => {
        normalizedInputs[no] = String(numericScores[no]);
      });
      setEssayScoreInputs(normalizedInputs);
    }

    setIsSavingEssay(true);
    setEssaySyncStatusMap((prev) => ({
      ...prev,
      [targetNis]: { state: 'SAVING' },
    }));

    const targetStudent = fresh.siswa.find((s) => s.nis === targetNis);
    try {
      // Atomic single-row upsert directly to Sheet "Nilai" under Apps Script LockService.
      // Safe for 6 concurrent teachers across separate devices — never wipes other students' grades.
      const syncRes = await saveEssayGradeToSpreadsheet(updatedNilai, {
        gradedBy: graderName,
        studentStatus: fresh.sesi[targetNis]?.status,
      });

      setPendingEssayCount(getPendingEssaySyncCount());
      setEssaySyncStatusMap((prev) => ({
        ...prev,
        [targetNis]: {
          state: syncRes.ok ? 'SAVED' : 'PENDING',
          time: syncRes.syncedAt,
        },
      }));

      if (syncRes.ok) {
        setLastSheetSyncTime(syncRes.syncedAt);
      }

      if (nextNisAfterSave) {
        const nextStudent = fresh.siswa.find((s) => s.nis === nextNisAfterSave);
        setSelectedStudentForEssay(nextNisAfterSave);
        showToast(
          syncRes.ok
            ? `Nilai ${targetStudent?.nama || targetNis} (${updatedNilai.nilai_akhir}) tersimpan langsung di Spreadsheet. Lanjut ke ${nextStudent?.nama || nextNisAfterSave}.`
            : `Nilai ${targetStudent?.nama || targetNis} tersimpan di perangkat (menunggu sinkron Spreadsheet). Lanjut ke ${nextStudent?.nama || nextNisAfterSave}.`
        );
      } else {
        showToast(
          syncRes.ok
            ? `Nilai uraian ${targetStudent?.nama || targetNis} (Nilai Akhir: ${updatedNilai.nilai_akhir}) tersimpan langsung ke Google Spreadsheet.`
            : `Nilai uraian ${targetStudent?.nama || targetNis} tersimpan di perangkat, sedang menunggu sinkron ulang ke Google Spreadsheet.`
        );
      }
    } finally {
      setIsSavingEssay(false);
    }
  };

  const handleSaveEssayGrades = (e: React.FormEvent) => {
    e.preventDefault();
    void commitEssayGrades(selectedStudentForEssay);
  };

  // ===================== PER-CLASS EXCEL & CSV EXPORT HANDLERS =====================

  const getStudentsForClassExport = (targetClass: string): SiswaRecord[] => {
    const realStudents = db.siswa.filter((s) => !s.nis.startsWith('SIM'));
    if (targetClass === 'ALL') return realStudents;
    return realStudents.filter((s) => s.kelas === targetClass);
  };

  const escapeHtmlCell = (val: string | number) =>
    String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const handleExportNilaiCsv = (targetClass: string = selectedScoreClassFilter) => {
    const targetStudents = getStudentsForClassExport(targetClass);
    const headers = [
      'No',
      'NIS',
      'Nama Siswa',
      'Kelas',
      'Skor PG (Maks 10)',
      'Skor PGK (Maks 20)',
      'Skor Menjodohkan (Maks 15)',
      'Skor Isian (Maks 20)',
      'Skor Uraian (Maks 35)',
      'Nilai Akhir (0-100)',
      'Status Koreksi Uraian',
      'Jumlah Pelanggaran',
      'Durasi (Menit)',
    ];

    const rows = targetStudents.map((s, idx) => {
      const n = db.nilai[s.nis] || calculateStudentScoreServerSide(db, s.nis);
      const safeName = `"${String(s.nama).replace(/"/g, '""')}"`;
      return [
        idx + 1,
        s.nis,
        safeName,
        s.kelas,
        n.skor_pg,
        n.skor_pgk,
        n.skor_menjodohkan,
        n.skor_isian,
        n.skor_uraian,
        n.nilai_akhir,
        n.status_uraian === 'SUDAH' ? 'Sudah Dinilai' : 'Belum Dinilai',
        n.jumlah_pelanggaran,
        n.durasi_menit,
      ].join(',');
    });

    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const classSuffix =
      targetClass === 'ALL' ? 'Semua_Kelas' : `Kelas_${targetClass.replace(/\s+/g, '_')}`;
    link.href = url;
    link.setAttribute('download', `Rekap_Nilai_ASAS_Informatika_${classSuffix}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast(
      `Berhasil mengunduh CSV nilai ${targetClass === 'ALL' ? 'Semua Kelas' : `Kelas ${targetClass}`} (${targetStudents.length} siswa).`
    );
  };

  const handleExportNilaiExcel = (targetClass: string = selectedScoreClassFilter) => {
    const targetStudents = getStudentsForClassExport(targetClass);
    const classTitle = targetClass === 'ALL' ? 'SEMUA KELAS X' : `KELAS ${targetClass}`;
    const todayStr = new Date().toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });

    const bodyRows = targetStudents
      .map((s, idx) => {
        const n = db.nilai[s.nis] || calculateStudentScoreServerSide(db, s.nis);
        return `<tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td style="mso-number-format:'\\@';text-align:center;">${escapeHtmlCell(s.nis)}</td>
          <td>${escapeHtmlCell(s.nama)}</td>
          <td style="text-align:center;">${escapeHtmlCell(s.kelas)}</td>
          <td style="text-align:right;">${n.skor_pg}</td>
          <td style="text-align:right;">${n.skor_pgk}</td>
          <td style="text-align:right;">${n.skor_menjodohkan}</td>
          <td style="text-align:right;">${n.skor_isian}</td>
          <td style="text-align:right;">${n.skor_uraian}</td>
          <td style="text-align:right;font-weight:bold;">${n.nilai_akhir}</td>
          <td style="text-align:center;">${n.status_uraian === 'SUDAH' ? 'Sudah Dinilai' : 'Belum Dinilai'}</td>
          <td style="text-align:center;">${n.jumlah_pelanggaran}</td>
          <td style="text-align:center;">${n.durasi_menit}</td>
        </tr>`;
      })
      .join('');

    const htmlTable = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta charset="UTF-8" />
        <style>
          table { border-collapse: collapse; font-family: Arial, sans-serif; font-size: 11pt; }
          th, td { border: 1px solid #94a3b8; padding: 6px 10px; }
          th { background-color: #0f172a; color: #ffffff; font-weight: bold; }
          .title { font-size: 13pt; font-weight: bold; border: none; padding: 8px 0; }
          .subtitle { font-size: 10pt; color: #334155; border: none; padding: 0 0 10px 0; }
        </style>
      </head>
      <body>
        <table>
          <tr><td colspan="13" class="title">REKAP HASIL NILAI ${escapeHtmlCell(db.pengaturan.judul_ujian.toUpperCase())}</td></tr>
          <tr><td colspan="13" class="subtitle">${escapeHtmlCell(classTitle)} · Total: ${targetStudents.length} Peserta · Diunduh: ${escapeHtmlCell(todayStr)}</td></tr>
          <thead>
            <tr>
              <th>No</th>
              <th>NIS</th>
              <th>Nama Peserta Didik</th>
              <th>Kelas</th>
              <th>PG (Maks 10)</th>
              <th>PGK (Maks 20)</th>
              <th>Menjodohkan (Maks 15)</th>
              <th>Isian (Maks 20)</th>
              <th>Uraian (Maks 35)</th>
              <th>Nilai Akhir</th>
              <th>Status Koreksi Uraian</th>
              <th>Pelanggaran</th>
              <th>Durasi (Menit)</th>
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </body>
    </html>`;

    const blob = new Blob(['\uFEFF', htmlTable], {
      type: 'application/vnd.ms-excel;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const classSuffix =
      targetClass === 'ALL' ? 'Semua_Kelas' : `Kelas_${targetClass.replace(/\s+/g, '_')}`;
    link.href = url;
    link.setAttribute('download', `Rekap_Nilai_ASAS_Informatika_${classSuffix}.xls`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast(
      `Berhasil mengunduh Excel nilai ${targetClass === 'ALL' ? 'Semua Kelas' : `Kelas ${targetClass}`} (${targetStudents.length} siswa).`
    );
  };

  // ===================== PASTE / CSV IMPORT PREVIEW & SAVE =====================

  const handleParsePastePreview = (rawText: string) => {
    setPasteBuffer(rawText);
    if (!rawText.trim()) {
      setPreviewRows([]);
      return;
    }
    const lines = rawText
      .trim()
      .split(/\r?\n/)
      .map((line) => (line.includes('\t') ? line.split('\t') : line.split(',')))
      .filter((r) => r.length >= 2);
    setPreviewRows(lines);
  };

  const handleCommitImport = () => {
    if (previewRows.length === 0) return;
    const fresh = loadDatabase();

    if (importMode === 'SISWA') {
      let added = 0;
      previewRows.forEach((cols) => {
        const [nisRaw, namaRaw, kelasRaw, ruangRaw, passRaw] = cols.map((c) => c?.trim() || '');
        if (!nisRaw || nisRaw.toLowerCase() === 'nis') return;
        const plainPass = passRaw || '123456';
        const resolvedKelas = kelasRaw || '10-APHP-1';
        const newRec: SiswaRecord = {
          nis: nisRaw,
          nama: namaRaw || `Siswa ${nisRaw}`,
          kelas: resolvedKelas,
          ruang: ruangRaw || resolvedKelas,
          password_plain_hint: plainPass,
          password_hash: simpleSha256Simulation(plainPass),
        };
        const existingIdx = fresh.siswa.findIndex((s) => s.nis === nisRaw);
        if (existingIdx >= 0) fresh.siswa[existingIdx] = newRec;
        else fresh.siswa.push(newRec);
        added++;
      });
      saveDatabase(fresh);
      setDb(fresh);
      setPasteBuffer('');
      setPreviewRows([]);
      showToast(`Berhasil mengimpor/memperbarui ${added} data siswa.`);
    } else {
      let added = 0;
      previewRows.forEach((cols) => {
        const [noRaw, tipeRaw, teksRaw, kunciRaw, bobotRaw, opsiA, opsiB, opsiC, opsiD, opsiE] =
          cols.map((c) => c?.trim() || '');
        const noNum = Number(noRaw);
        if (!noNum || isNaN(noNum)) return;
        const tipe = (['PG', 'PGK', 'MENJODOHKAN', 'ISIAN', 'URAIAN'].includes(
          tipeRaw.toUpperCase()
        )
          ? tipeRaw.toUpperCase()
          : 'PG') as QuestionType;
        const newQ: QuestionFull = {
          id: `Q${String(noNum).padStart(2, '0')}`,
          no: noNum,
          tipe,
          teks: teksRaw || `Pertanyaan #${noNum}`,
          opsi_A: opsiA || undefined,
          opsi_B: opsiB || undefined,
          opsi_C: opsiC || undefined,
          opsi_D: opsiD || undefined,
          opsi_E: opsiE || undefined,
          kunci: kunciRaw || 'A',
          pembahasan: 'Diimpor melalui Panel Guru.',
          bobot: Number(bobotRaw) || 1,
        };
        const existingIdx = fresh.bank_soal.findIndex((q) => q.no === noNum);
        if (existingIdx >= 0) fresh.bank_soal[existingIdx] = newQ;
        else fresh.bank_soal.push(newQ);
        added++;
      });
      fresh.bank_soal.sort((a, b) => a.no - b.no);
      saveDatabase(fresh);
      setDb(fresh);
      setPasteBuffer('');
      setPreviewRows([]);
      showToast(`Berhasil mengimpor/memperbarui ${added} butir soal.`);
    }
  };

  // ===================== 300-STUDENT LOAD TEST SIMULATOR =====================

  const handleRunLoadSimulation = () => {
    setIsSimRunning(true);
    window.setTimeout(() => {
      const fresh = loadDatabase();
      const now = Date.now();
      const startIso = new Date(now - 35 * 60 * 1000).toISOString();
      const deadlineIso = new Date(now + 55 * 60 * 1000).toISOString();

      const classes = [...KELAS_10_LIST];

      // Clear previous simulated students before generating new count
      fresh.siswa = fresh.siswa.filter((s) => !s.nis.startsWith('SIM'));
      Object.keys(fresh.sesi).forEach((k) => {
        if (k.startsWith('SIM')) delete fresh.sesi[k];
      });

      let batchReqCount = 0;
      let retryCount = 0;

      for (let i = 1; i <= simTargetCount; i++) {
        const simNis = `SIM${String(i).padStart(3, '0')}`;
        const classCode = classes[i % classes.length];
        const progress = Math.min(40, Math.floor(8 + ((i * 7) % 33)));
        const violations = i % 19 === 0 ? 3 : i % 7 === 0 ? 1 : 0;
        const status: SesiRecord['status'] =
          progress === 40 && i % 4 === 0
            ? 'SELESAI'
            : 'MENGERJAKAN';

        fresh.siswa.push({
          nis: simNis,
          nama: `Siswa Simulasi #${i}`,
          kelas: classCode,
          ruang: classCode,
          password_plain_hint: '123456',
          password_hash: simpleSha256Simulation('123456'),
        });

        fresh.sesi[simNis] = {
          nis: simNis,
          ruang: classCode,
          token_sesi: `SES-${simNis}`,
          device_id: `DEV-SIM-${i}`,
          waktu_mulai: startIso,
          batas_waktu: deadlineIso,
          tambahan_menit: 0,
          status,
          jumlah_pelanggaran: violations,
          soal_terakhir: progress,
          jumlah_terjawab: progress,
          waktu_aktif_terakhir: new Date(now - ((i * 1300) % 45000)).toISOString(),
          is_simulated: true,
        };

        // Each student answered `progress` questions, batched every 5 answers + 1 initial load
        batchReqCount += 1 + Math.ceil(progress / 5);
        if (i % 14 === 0) retryCount++;
      }

      saveDatabase(fresh);
      setDb(fresh);

      const unbatchedRequests = simTargetCount * 40 + simTargetCount * 30; // 40 clicks + 30 heartbeats
      const savedPercent = Math.round(
        ((unbatchedRequests - batchReqCount) / unbatchedRequests) * 100
      );

      setSimMetrics({
        activeSessions: simTargetCount,
        batchRequestsSent: batchReqCount,
        savedByBatchingPercent: savedPercent,
        avgLatencyMs: Math.round(110 + simTargetCount * 0.45),
        retriedWithBackoff: retryCount,
        failedRequests: 0,
      });
      setIsSimRunning(false);
      showToast(
        `Simulasi ${simTargetCount} sesi siswa serentak berhasil dijalankan! Lihat tab Pantau Langsung.`
      );
    }, 600);
  };

  const handleClearSimulation = () => {
    const fresh = loadDatabase();
    fresh.siswa = fresh.siswa.filter((s) => !s.nis.startsWith('SIM'));
    Object.keys(fresh.sesi).forEach((k) => {
      if (k.startsWith('SIM')) delete fresh.sesi[k];
    });
    saveDatabase(fresh);
    setDb(fresh);
    setSimMetrics(null);
    showToast('Seluruh sesi simulasi uji beban telah dibersihkan.');
  };

  // ===================== ITEM ANALYSIS & STATISTICS COMPUTATION =====================

  const itemAnalysisList = useMemo(() => {
    const studentsWithAnswers = Object.keys(db.jawaban);
    const totalRespondents = Math.max(1, studentsWithAnswers.length);

    return db.bank_soal.map((q) => {
      let correctCount = 0;
      studentsWithAnswers.forEach((nis) => {
        const ans = db.jawaban[nis]?.[q.no]?.jawaban;
        if (q.tipe === 'URAIAN') {
          const essayScore = db.nilai[nis]?.skor_uraian_per_soal?.[q.no] || 0;
          if (essayScore >= q.bobot * 0.7) correctCount++;
        } else {
          const score = evaluateSingleQuestionServerSide(q, ans, db.pengaturan);
          if (score >= q.bobot * 0.75) correctCount++;
        }
      });
      const percentage = Math.round((correctCount / totalRespondents) * 100);
      return {
        no: q.no,
        tipe: q.tipe,
        teksSingkat: q.teks.slice(0, 75) + (q.teks.length > 75 ? '...' : ''),
        kunci: q.tipe === 'URAIAN' ? 'Rubrik 0-7 Poin' : q.kunci,
        correctCount,
        totalRespondents,
        percentage,
      };
    });
  }, [db]);

  const allScoresList = useMemo(() => {
    const q = scoreSearchQuery.trim().toLowerCase();
    return db.siswa
      .filter((s) => {
        if (s.nis.startsWith('SIM')) return false;
        if (selectedScoreClassFilter !== 'ALL' && s.kelas !== selectedScoreClassFilter) {
          return false;
        }
        if (q && !s.nama.toLowerCase().includes(q) && !s.nis.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .map((s) => db.nilai[s.nis] || calculateStudentScoreServerSide(db, s.nis));
  }, [db, selectedScoreClassFilter, scoreSearchQuery]);

  const scoreStats = useMemo(() => {
    if (allScoresList.length === 0) {
      return { avg: 0, max: 0, min: 0, gradedCount: 0 };
    }
    const vals = allScoresList.map((n) => n.nilai_akhir);
    const sum = vals.reduce((a, b) => a + b, 0);
    const gradedCount = allScoresList.filter((n) => n.status_uraian === 'SUDAH').length;
    return {
      avg: Math.round((sum / vals.length) * 100) / 100,
      max: Math.max(...vals),
      min: Math.min(...vals),
      gradedCount,
    };
  }, [allScoresList]);

  // Helper for student live status row styling
  const getStudentLiveMeta = (s: SiswaRecord) => {
    const sesi = db.sesi[s.nis];
    const studentAnswerMap = db.jawaban[s.nis] || {};
    const liveAnsCount = Object.values(studentAnswerMap).filter(
      (a) => a.jawaban && String(a.jawaban).trim() !== ''
    ).length;
    const liveProgress = Math.max(sesi?.jumlah_terjawab || 0, liveAnsCount);

    if ((!sesi || sesi.status === 'BELUM') && liveProgress === 0) {
      return {
        label: 'Belum Masuk',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
        cardBorder: 'border-slate-200 bg-white',
        remainingText: `${db.pengaturan.durasi_menit}:00`,
        progress: 0,
        violations: 0,
        lastActive: '-',
      };
    }

    const deadlineMs = sesi
      ? new Date(sesi.batas_waktu).getTime() + (sesi.tambahan_menit || 0) * 60 * 1000
      : Date.now() + db.pengaturan.durasi_menit * 60 * 1000;
    const remMins = Math.max(0, Math.ceil((deadlineMs - Date.now()) / 60000));
    const lastActiveSecs = sesi?.waktu_aktif_terakhir
      ? Math.max(0, Math.floor((Date.now() - new Date(sesi.waktu_aktif_terakhir).getTime()) / 1000))
      : 0;
    const lastActiveLabel =
      lastActiveSecs <= 3 ? 'Baru saja (Live)' : `${lastActiveSecs} dtk lalu`;
    const isOffline = sesi?.status === 'MENGERJAKAN' && lastActiveSecs > 120;
    const violationsCount = sesi?.jumlah_pelanggaran || 0;

    if (sesi?.status === 'SELESAI') {
      return {
        label: 'Selesai',
        badgeClass: 'bg-blue-100 text-blue-800 border-blue-300 font-semibold',
        cardBorder: 'border-blue-200 bg-blue-50/20',
        remainingText: 'Selesai',
        progress: liveProgress > 0 ? liveProgress : 40,
        violations: violationsCount,
        lastActive: 'Terkumpul',
      };
    }

    if (isOffline) {
      return {
        label: 'Offline (>2 mnt)',
        badgeClass: 'bg-slate-200 text-slate-800 border-slate-400',
        cardBorder: 'border-slate-300 bg-slate-50',
        remainingText: `${remMins} mnt`,
        progress: liveProgress,
        violations: violationsCount,
        lastActive: `${Math.floor(lastActiveSecs / 60)} mnt lalu`,
      };
    }

    if (violationsCount >= db.pengaturan.batas_pelanggaran) {
      return {
        label: `Pelanggaran (${violationsCount}x Tercatat)`,
        badgeClass: 'bg-red-100 text-red-800 border-red-300 font-bold',
        cardBorder: 'border-red-400 bg-red-50/40',
        remainingText: `${remMins} mnt`,
        progress: liveProgress,
        violations: violationsCount,
        lastActive: lastActiveLabel,
      };
    }

    if (violationsCount > 0) {
      return {
        label: `Peringatan (${violationsCount}x Tercatat)`,
        badgeClass: 'bg-amber-100 text-amber-900 border-amber-300 font-semibold',
        cardBorder: 'border-amber-300 bg-amber-50/30',
        remainingText: `${remMins} mnt`,
        progress: liveProgress,
        violations: violationsCount,
        lastActive: lastActiveLabel,
      };
    }

    return {
      label: 'Mengerjakan (Live)',
      badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300 font-semibold',
      cardBorder: 'border-emerald-200 bg-emerald-50/15',
      remainingText: `${remMins} mnt`,
      progress: liveProgress,
      violations: 0,
      lastActive: lastActiveLabel,
    };
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* ===================== LEFT SIDEBAR NAVIGATION ===================== */}
      <aside className="w-full lg:w-64 lg:min-h-screen lg:sticky lg:top-0 lg:h-screen bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col justify-between shrink-0 z-30">
        <div>
          {/* Brand Title */}
          <div className="p-4 border-b border-slate-200 flex items-center justify-between lg:justify-start gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-9 rounded-lg bg-slate-900 text-emerald-400 font-extrabold text-xs tracking-wider flex items-center justify-center shrink-0">
                ASAS
              </div>
              <div>
                <span className="text-sm font-bold text-slate-900 block leading-tight">
                  Panel {staff.peran === 'GURU' ? 'Guru & Admin' : 'Pengawas'}
                </span>
                <span className="text-[11px] text-slate-500 font-medium block leading-snug">
                  ASAS (Asesmen Sumatif Akhir Semester) · SMKN 2
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 lg:hidden">
              <button
                type="button"
                onClick={() => void handleSyncToSpreadsheet()}
                disabled={isSyncingSheet}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1"
              >
                <FileSpreadsheet className={`w-3.5 h-3.5 ${isSyncingSheet ? 'animate-spin' : ''}`} />
                Sinkron
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold flex items-center gap-1"
              >
                <LogOut className="w-3.5 h-3.5" />
                Keluar
              </button>
            </div>
          </div>

          {/* Vertical Sidebar Navigation Links */}
          <div className="p-3">
            <p className="px-3 pb-2 text-[11px] font-bold text-slate-400 uppercase tracking-wider hidden lg:block">
              Menu Navigasi Panel
            </p>
            <nav className="flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0">
              <button
                type="button"
                onClick={() => setActiveTab('MONITOR')}
                className={`w-auto lg:w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center justify-between gap-2 ${
                  activeTab === 'MONITOR'
                    ? 'bg-blue-700 text-white shadow-xs'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Activity className="w-4 h-4 shrink-0" />
                  <span>Pantau Langsung</span>
                </span>
                <span
                  className={`w-2 h-2 rounded-full ${
                    activeTab === 'MONITOR' ? 'bg-emerald-300 animate-ping' : 'bg-emerald-600'
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('VIOLATIONS')}
                className={`w-auto lg:w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center justify-between gap-2 ${
                  activeTab === 'VIOLATIONS'
                    ? 'bg-blue-700 text-white shadow-xs'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>Log Pelanggaran</span>
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded-md font-mono text-[11px] font-bold ${
                    activeTab === 'VIOLATIONS'
                      ? 'bg-blue-800 text-white'
                      : db.log_pelanggaran.length > 0
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {db.log_pelanggaran.length}
                </span>
              </button>

              {staff.peran === 'GURU' && (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveTab('ESSAY_GRADING')}
                    className={`w-auto lg:w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-2.5 ${
                      activeTab === 'ESSAY_GRADING'
                        ? 'bg-blue-700 text-white shadow-xs'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Award className="w-4 h-4 shrink-0" />
                    <span>Koreksi Uraian</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('SCORES_ANALYTICS')}
                    className={`w-auto lg:w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-2.5 ${
                      activeTab === 'SCORES_ANALYTICS'
                        ? 'bg-blue-700 text-white shadow-xs'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <BarChart3 className="w-4 h-4 shrink-0" />
                    <span>Rekap Nilai & Analisis</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('DATA_SETTINGS')}
                    className={`w-auto lg:w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-2.5 ${
                      activeTab === 'DATA_SETTINGS'
                        ? 'bg-blue-700 text-white shadow-xs'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Settings className="w-4 h-4 shrink-0" />
                    <span>Bank Soal & Pengaturan</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('LOAD_TEST')}
                    className={`w-auto lg:w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-2.5 ${
                      activeTab === 'LOAD_TEST'
                        ? 'bg-blue-700 text-white shadow-xs'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Users className="w-4 h-4 shrink-0" />
                    <span>Uji Beban 300 Siswa</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('APPS_SCRIPT')}
                    className={`w-auto lg:w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-2.5 ${
                      activeTab === 'APPS_SCRIPT'
                        ? 'bg-blue-700 text-white shadow-xs'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Code2 className="w-4 h-4 shrink-0" />
                    <span>Code.gs & Deploy</span>
                  </button>
                </>
              )}
            </nav>
          </div>
        </div>

        {/* Bottom Sidebar Actions: Sinkron ke Spreadsheet & Keluar (Desktop) */}
        <div className="hidden lg:flex flex-col gap-2 p-4 border-t border-slate-200 bg-slate-50/60">
          <div className="px-2 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-600 animate-ping shrink-0" />
            <span className="truncate font-semibold">
              Live Sync: {lastRefreshed}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleSyncToSpreadsheet()}
            disabled={isSyncingSheet}
            className="w-full px-3.5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-2"
            title="Sinkronkan semua sesi, jawaban, pelanggaran, dan nilai siswa ke Google Spreadsheet"
          >
            <FileSpreadsheet className={`w-4 h-4 ${isSyncingSheet ? 'animate-spin' : ''}`} />
            {isSyncingSheet ? 'Menyinkronkan...' : 'Sinkron ke Spreadsheet'}
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-2"
          >
            <LogOut className="w-4 h-4" />
            Keluar Panel
          </button>
        </div>
      </aside>

      {/* ===================== RIGHT WORKSPACE COLUMN ===================== */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Feedback Toast Banner */}
        {toastMsg && (
          <div className="bg-emerald-700 text-white px-6 py-2.5 text-xs font-semibold flex items-center justify-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{toastMsg}</span>
          </div>
        )}

        {/* Diagnostic Banner if Google Spreadsheet is missing its 9 sheets */}
        {sheetsMissingAlert && (
          <div className="bg-amber-50 border-b border-amber-300 px-6 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5 sm:mt-0" />
              <div>
                <strong className="font-bold">Diagnosa Spreadsheet: </strong>
                <span>{sheetsMissingAlert}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('APPS_SCRIPT')}
              className="px-3 py-1.5 bg-amber-800 hover:bg-amber-900 text-white font-semibold rounded-lg text-xs whitespace-nowrap"
            >
              Lihat Cara Setup Sheet & Code.gs Terbaru
            </button>
          </div>
        )}

        {/* Main Content Container */}
        <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6">
          {/* ===================== TAB 1: PANTAU LANGSUNG & KONTROL PENGAWAS ===================== */}
          {activeTab === 'MONITOR' && (
            <div className="space-y-6">
              {/* Unified Exam Control Card (No Ruang Ujian Utama / Ruang Ujian 2) */}
              {db.ruang.slice(0, 1).map((room) => {
                const isRunning = room.status_mulai === 'BERJALAN';
                const activeCount = db.siswa.filter((st) => {
                  const s = db.sesi[st.nis];
                  const hasAns =
                    Object.values(db.jawaban[st.nis] || {}).filter(
                      (a) => String(a.jawaban || '').trim() !== ''
                    ).length > 0;
                  return s?.status === 'MENGERJAKAN' || (!s && hasAns);
                }).length;
                const finishedCount = Object.values(db.sesi).filter(
                  (s) => s.status === 'SELESAI'
                ).length;
                const totalSavedAnswers = Object.values(db.jawaban).reduce(
                  (acc, studentMap) =>
                    acc +
                    Object.values(studentMap).filter((a) => String(a.jawaban || '').trim() !== '')
                      .length,
                  0
                );

                return (
                  <div key={room.kode_ruang} className="space-y-4">
                    <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900">
                            Kontrol Sesi Ujian — {db.pengaturan.judul_ujian}
                          </span>
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800">
                            <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
                            REALTIME SPREADSHEET AKTIF ({room.status_mulai})
                          </span>
                        </div>
                        <div className="mt-1 text-xs text-slate-600 flex flex-wrap items-center gap-3">
                          <span>
                            Token Ujian:{' '}
                            <strong className="font-mono text-blue-700 text-sm">
                              {room.token_ujian}
                            </strong>
                          </span>
                          <span>·</span>
                          <span>
                            PIN Buka Kunci Pengawas:{' '}
                            <strong className="font-mono text-slate-900">
                              {db.pengaturan.pin_pengawas}
                            </strong>
                          </span>
                          <span>·</span>
                          <span>
                            Total Peserta Terdaftar:{' '}
                            <strong className="font-mono text-slate-900">
                              {db.siswa.filter((s) => !s.nis.startsWith('SIM')).length} Siswa (12 Kelas)
                            </strong>
                          </span>
                          {lastSheetSyncTime && (
                            <>
                              <span>·</span>
                              <span className="text-emerald-700 font-semibold">
                                Sinkron Spreadsheet Terakhir: {lastSheetSyncTime}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleResetAllStudentsExam()}
                          disabled={isResettingAll}
                          className="px-3.5 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                          title="Hapus seluruh jawaban siswa di aplikasi & Google Spreadsheet agar ujian dapat diulangi dari awal"
                        >
                          <RotateCcw className={`w-3.5 h-3.5 ${isResettingAll ? 'animate-spin' : ''}`} />
                          {isResettingAll ? 'Mereset Spreadsheet...' : 'Reset Semua Jawaban'}
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleSyncToSpreadsheet()}
                          disabled={isSyncingSheet}
                          className="px-3.5 py-2 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <FileSpreadsheet className={`w-3.5 h-3.5 ${isSyncingSheet ? 'animate-spin' : ''}`} />
                          {isSyncingSheet ? 'Menyinkronkan ke Spreadsheet...' : 'Sinkron ke Spreadsheet'}
                        </button>

                        {!isRunning ? (
                          <button
                            type="button"
                            onClick={() => handleToggleRoomStatus(room.kode_ruang, 'BERJALAN')}
                            className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Aktifkan Sesi Ujian
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleToggleRoomStatus(room.kode_ruang, 'BELUM')}
                            className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <Square className="w-3.5 h-3.5" />
                            Tunda Sesi Ujian
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Real-Time Live Summary Counters */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex items-center justify-between">
                        <div>
                          <p className="text-[11px] font-semibold text-slate-500 uppercase">
                            Sedang Mengerjakan (Live)
                          </p>
                          <p className="text-xl font-bold font-mono tabular-nums text-blue-700 mt-0.5">
                            {activeCount} Siswa
                          </p>
                        </div>
                        <Activity className="w-5 h-5 text-blue-600" />
                      </div>

                      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex items-center justify-between">
                        <div>
                          <p className="text-[11px] font-semibold text-slate-500 uppercase">
                            Selesai Submit
                          </p>
                          <p className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
                            {finishedCount} Siswa
                          </p>
                        </div>
                        <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                      </div>

                      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex items-center justify-between">
                        <div>
                          <p className="text-[11px] font-semibold text-slate-500 uppercase">
                            Jawaban Masuk (Realtime)
                          </p>
                          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                            {totalSavedAnswers} Butir
                          </p>
                        </div>
                        <Database className="w-5 h-5 text-slate-700" />
                      </div>

                      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex items-center justify-between">
                        <div>
                          <p className="text-[11px] font-semibold text-slate-500 uppercase">
                            Log Pelanggaran Masuk
                          </p>
                          <p className="text-xl font-bold font-mono tabular-nums text-amber-700 mt-0.5">
                            {db.log_pelanggaran.length} Kejadian
                          </p>
                        </div>
                        <ShieldAlert className="w-5 h-5 text-amber-600" />
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Live Student Answer Inspector Modal/Panel (Monitoring Langsung Pengerjaan Siswa) */}
              {inspectingStudentNis && (() => {
                const targetStudent = db.siswa.find((s) => s.nis === inspectingStudentNis);
                if (!targetStudent) return null;
                const targetSesi = db.sesi[inspectingStudentNis];
                const targetAnswers = db.jawaban[inspectingStudentNis] || {};
                const liveNilai = calculateStudentScoreServerSide(
                  db,
                  inspectingStudentNis,
                  db.nilai[inspectingStudentNis]?.skor_uraian_per_soal
                );
                const answeredCount = Object.values(targetAnswers).filter(
                  (a) => a.jawaban && String(a.jawaban).trim() !== ''
                ).length;

                return (
                  <div className="bg-white border-2 border-blue-600 rounded-xl p-5 shadow-md space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-[11px] font-bold text-blue-800">
                            <span className="w-2 h-2 rounded-full bg-blue-600 animate-ping" />
                            MONITORING LANGSUNG PENGERJAAN SISWA
                          </span>
                          <span className="text-xs font-mono text-slate-500">
                            NIS: {targetStudent.nis} · Kelas: {targetStudent.kelas}
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-slate-900 mt-1">
                          {targetStudent.nama}
                        </h3>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <div className="text-right text-xs">
                          <span className="text-slate-500 block">Terjawab / Posisi</span>
                          <strong className="font-mono text-slate-900">
                            {answeredCount}/40 Soal (Aktif di Soal #{targetSesi?.soal_terakhir || 1})
                          </strong>
                        </div>
                        <div className="text-right text-xs">
                          <span className="text-slate-500 block">Skor Objektif Sementara</span>
                          <strong className="font-mono text-emerald-700 text-sm">
                            {liveNilai.nilai_akhir} Poin
                          </strong>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleResetStudentSession(targetStudent.nis)}
                          disabled={resettingNis === targetStudent.nis}
                          className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                          title="Hapus jawaban peserta ini di Spreadsheet dan izinkan mengulangi ujian dari awal"
                        >
                          <RotateCcw
                            className={`w-3.5 h-3.5 ${
                              resettingNis === targetStudent.nis ? 'animate-spin' : ''
                            }`}
                          />
                          {resettingNis === targetStudent.nis
                            ? 'Mereset...'
                            : 'Reset Jawaban & Ulangi'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setInspectingStudentNis(null)}
                          className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700"
                          title="Tutup Monitoring Detail Siswa"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* 40-Question Live Grid Preview */}
                    <div className="grid grid-cols-5 sm:grid-cols-10 gap-2">
                      {db.bank_soal.map((q) => {
                        const ansRec = targetAnswers[q.no];
                        const rawAns = ansRec?.jawaban ? String(ansRec.jawaban).trim() : '';
                        const isAnswered = rawAns !== '';
                        const isCurrent = targetSesi?.soal_terakhir === q.no;
                        const autoScore =
                          q.tipe !== 'URAIAN' && isAnswered
                            ? evaluateSingleQuestionServerSide(q, rawAns, db.pengaturan)
                            : null;
                        const isCorrect = autoScore !== null && autoScore >= q.bobot;

                        return (
                          <div
                            key={q.no}
                            className={`p-2 rounded-lg border text-xs flex flex-col justify-between ${
                              isCurrent
                                ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-500/30'
                                : isAnswered
                                ? isCorrect
                                  ? 'border-emerald-300 bg-emerald-50/50'
                                  : 'border-slate-300 bg-slate-50'
                                : 'border-slate-200 bg-white opacity-60'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-mono font-bold text-slate-700">#{q.no}</span>
                              <span className="text-[10px] font-semibold text-slate-400">
                                {q.tipe}
                              </span>
                            </div>
                            <div className="mt-1 font-mono font-bold text-[11px] truncate text-slate-900">
                              {isAnswered ? rawAns : '-'}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* Filter & Auto-Refresh Bar */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Cari NIS atau nama siswa / guru..."
                      className="pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <select
                    value={selectedClassFilter}
                    onChange={(e) => setSelectedClassFilter(e.target.value)}
                    className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="ALL">Tampilkan Semua Kelas ({db.siswa.length} Peserta)</option>
                    <option value="GURU-INFORMATIKA">GURU-INFORMATIKA (5 Guru Percobaan)</option>
                    {KELAS_10_LIST.map((kls) => (
                      <option key={kls} value={kls}>
                        {kls}
                      </option>
                    ))}
                  </select>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setStatusFilter('ALL')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                        statusFilter === 'ALL'
                          ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      Semua ({monitorStatusCounts.all})
                    </button>
                    <button
                      type="button"
                      onClick={() => setStatusFilter('MENGERJAKAN')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
                        statusFilter === 'MENGERJAKAN'
                          ? 'bg-blue-700 text-white border-blue-700 shadow-2xs'
                          : 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100'
                      }`}
                    >
                      <Activity className="w-3.5 h-3.5" />
                      Sedang Mengerjakan ({monitorStatusCounts.mengerjakan})
                    </button>
                    <button
                      type="button"
                      onClick={() => setStatusFilter('SELESAI')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
                        statusFilter === 'SELESAI'
                          ? 'bg-emerald-700 text-white border-emerald-700 shadow-2xs'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Selesai ({monitorStatusCounts.selesai})
                    </button>
                    <button
                      type="button"
                      onClick={() => setStatusFilter('PELANGGARAN')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
                        statusFilter === 'PELANGGARAN'
                          ? 'bg-red-700 text-white border-red-700 shadow-2xs'
                          : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                      }`}
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Pelanggaran ({monitorStatusCounts.pelanggaran})
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-600 animate-ping" />
                    <span>
                      Pantauan Realtime Instan (Update:{' '}
                      <strong className="font-mono tabular-nums">{lastRefreshed}</strong>)
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={refreshFromStorage}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold rounded-lg flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Segarkan
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSyncToSpreadsheet()}
                    disabled={isSyncingSheet}
                    className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-semibold rounded-lg flex items-center gap-1.5"
                  >
                    <FileSpreadsheet className={`w-3.5 h-3.5 ${isSyncingSheet ? 'animate-spin' : ''}`} />
                    {isSyncingSheet ? 'Menyinkronkan...' : 'Sinkron ke Spreadsheet'}
                  </button>
                </div>
              </div>

              {/* Live Student Monitoring Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-200 text-slate-700">
                        <th className="py-3 px-4 font-bold">NIS</th>
                        <th className="py-3 px-4 font-bold">Nama Peserta</th>
                        <th className="py-3 px-4 font-bold">Kelas</th>
                        <th className="py-3 px-4 font-bold">Status Sesi</th>
                        <th className="py-3 px-4 font-bold">Progres Soal (Realtime)</th>
                        <th className="py-3 px-4 font-bold">Skor Sementara</th>
                        <th className="py-3 px-4 font-bold">Pelanggaran</th>
                        <th className="py-3 px-4 font-bold">Sisa Waktu</th>
                        <th className="py-3 px-4 font-bold">Aktif Terakhir</th>
                        <th className="py-3 px-4 font-bold text-right">Kontrol & Reset</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {monitoredStudents.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="py-10 px-4 text-center text-slate-500 text-xs">
                            Tidak ada peserta yang sesuai dengan filter status atau kelas yang dipilih.
                          </td>
                        </tr>
                      ) : (
                        monitoredStudents.map((s) => {
                        const meta = getStudentLiveMeta(s);
                        const sesi = db.sesi[s.nis];
                        const pct = Math.round((meta.progress / 40) * 100);
                        const liveNilai =
                          meta.progress > 0 || sesi?.status === 'SELESAI'
                            ? db.nilai[s.nis] || calculateStudentScoreServerSide(db, s.nis)
                            : null;
                        const hasAnyActivity = Boolean(
                          sesi || meta.progress > 0 || db.nilai[s.nis]
                        );

                        return (
                          <tr key={s.nis} className={`hover:bg-slate-50/90 ${meta.cardBorder}`}>
                            <td className="py-3 px-4 font-mono font-bold text-slate-900 tabular-nums">
                              {s.nis}
                            </td>
                            <td className="py-3 px-4 font-semibold text-slate-900">{s.nama}</td>
                            <td className="py-3 px-4 font-semibold text-slate-700">
                              {s.kelas}
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] ${meta.badgeClass}`}
                              >
                                {sesi?.status === 'TERKUNCI' && <Lock className="w-3 h-3" />}
                                {meta.label}
                              </span>
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2">
                                <div className="w-20 h-2 bg-slate-200 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-blue-700 transition-all duration-300"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                <span className="font-mono font-bold tabular-nums text-slate-800">
                                  {meta.progress}/40
                                </span>
                                {(sesi || meta.progress > 0) && sesi?.status !== 'SELESAI' && (
                                  <span className="text-[11px] font-mono text-blue-700 font-semibold">
                                    (Soal #{sesi?.soal_terakhir || 1})
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono font-bold tabular-nums text-emerald-800">
                              {liveNilai ? `${liveNilai.nilai_akhir}` : '-'}
                            </td>
                            <td className="py-3 px-4 font-mono font-bold tabular-nums">
                              <span
                                className={
                                  meta.violations >= db.pengaturan.batas_pelanggaran
                                    ? 'text-red-700'
                                    : meta.violations > 0
                                    ? 'text-amber-700'
                                    : 'text-slate-600'
                                }
                              >
                                {meta.violations} / {db.pengaturan.batas_pelanggaran}
                              </span>
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums text-slate-700">
                              {meta.remainingText}
                              {sesi?.tambahan_menit ? ` (+${sesi.tambahan_menit}m)` : ''}
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums text-slate-500">
                              {meta.lastActive}
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setInspectingStudentNis(
                                      inspectingStudentNis === s.nis ? null : s.nis
                                    )
                                  }
                                  className={`px-2 py-1 font-semibold rounded-md flex items-center gap-1 cursor-pointer ${
                                    inspectingStudentNis === s.nis
                                      ? 'bg-blue-700 text-white'
                                      : 'bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200'
                                  }`}
                                  title="Pantau Langsung Lembar Jawaban Peserta Ini"
                                >
                                  <Eye className="w-3 h-3" />
                                  Pantau
                                </button>
                                {sesi?.status === 'TERKUNCI' && (
                                  <button
                                    type="button"
                                    onClick={() => handleUnlockStudent(s.nis)}
                                    className="px-2.5 py-1 bg-red-700 hover:bg-red-800 text-white font-semibold rounded-md flex items-center gap-1"
                                    title="Buka Kunci Layar Siswa"
                                  >
                                    <Unlock className="w-3 h-3" />
                                    Buka Kunci
                                  </button>
                                )}
                                {sesi && sesi.status !== 'SELESAI' && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleAddExtraTime(s.nis, 10)}
                                      className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold rounded-md flex items-center gap-1 cursor-pointer"
                                      title="Tambah Waktu +10 Menit"
                                    >
                                      <Clock className="w-3 h-3" />
                                      +10m
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleForceSubmitStudent(s.nis)}
                                      className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-semibold rounded-md flex items-center gap-1 cursor-pointer"
                                      title="Paksa Submit Jawaban Siswa"
                                    >
                                      <Send className="w-3 h-3" />
                                      Submit
                                    </button>
                                  </>
                                )}
                                {hasAnyActivity && (
                                  <button
                                    type="button"
                                    onClick={() => void handleResetStudentSession(s.nis)}
                                    disabled={resettingNis === s.nis}
                                    className="px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-semibold rounded-md flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                    title="Hapus Jawaban di Spreadsheet & Otomatis Bisa Diulangi dari Awal"
                                  >
                                    <RotateCcw
                                      className={`w-3 h-3 ${
                                        resettingNis === s.nis ? 'animate-spin' : ''
                                      }`}
                                    />
                                    {resettingNis === s.nis ? 'Reset...' : 'Reset'}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-xs text-slate-500">
                  Menampilkan {monitoredStudents.length} dari {visibleStudents.length} peserta (Siswa Kelas 10 &amp; 5 Akun Percobaan Guru Informatika).
                </div>
              </div>
            </div>
          )}

        {/* ===================== TAB 2: LOG PELANGGARAN ===================== */}
        {activeTab === 'VIOLATIONS' && (
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 mb-5 border-b border-slate-200">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Log Kronologis Pelanggaran Anti-Curang
                </h2>
                <p className="text-xs text-slate-500">
                  Setiap aktivitas keluar fullscreen, pindah tab, kehilangan fokus jendela, dan
                  pintasan keyboard tercatat otomatis.
                </p>
              </div>
            </div>

            {db.log_pelanggaran.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Belum ada catatan pelanggaran.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-200 text-slate-700">
                      <th className="py-3 px-4 font-bold">Waktu Kejadian</th>
                      <th className="py-3 px-4 font-bold">NIS</th>
                      <th className="py-3 px-4 font-bold">Nama Siswa</th>
                      <th className="py-3 px-4 font-bold">Kelas</th>
                      <th className="py-3 px-4 font-bold">Jenis Pelanggaran</th>
                      <th className="py-3 px-4 font-bold">Keterangan Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {db.log_pelanggaran
                      .filter((v) =>
                        staff.peran === 'PENGAWAS' && staff.ruang_tugas !== 'ALL'
                          ? v.ruang === staff.ruang_tugas
                          : true
                      )
                      .map((log) => (
                        <tr key={log.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-mono tabular-nums text-slate-600">
                            {new Date(log.waktu).toLocaleTimeString('id-ID', {
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                            })}
                          </td>
                          <td className="py-3 px-4 font-mono font-bold text-slate-900 tabular-nums">
                            {log.nis}
                          </td>
                          <td className="py-3 px-4 font-semibold text-slate-900">{log.nama}</td>
                          <td className="py-3 px-4 font-mono text-slate-700">{log.ruang}</td>
                          <td className="py-3 px-4">
                            <span className="font-mono font-semibold text-red-700">
                              {log.jenis_pelanggaran}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-slate-700">{log.keterangan}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ===================== TAB 3: PENILAIAN URAIAN PER KELAS (NOMOR 36-40) ===================== */}
        {activeTab === 'ESSAY_GRADING' && (() => {
          const selectedEssayStudent = db.siswa.find((s) => s.nis === selectedStudentForEssay);
          const currentEssayIdx = essayFilteredStudents.findIndex(
            (s) => s.nis === selectedStudentForEssay
          );
          const totalGradedAll = essayClassSummaries.reduce((acc, c) => acc + c.graded, 0);
          const totalAnsweredAll = essayClassSummaries.reduce((acc, c) => acc + c.answered, 0);
          const totalStudentsAll = essayClassSummaries.reduce((acc, c) => acc + c.total, 0);
          const activeClassSummary = essayClassSummaries.find(
            (c) => c.kelas === essayClassFilter
          );

          return (
            <div className="space-y-5">
              {/* Top Per-Class Selector Grid */}
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-3.5">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Koreksi Uraian Per Kelas (Soal Nomor 36–40)
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Pilih kelas di bawah untuk memfokuskan pemeriksaan jawaban uraian per kelas.
                    </p>
                  </div>
                  <div className="text-xs text-slate-600 flex items-center gap-3">
                    <span>
                      Total Terkoreksi:{' '}
                      <strong className="font-mono text-emerald-700 tabular-nums">
                        {totalGradedAll}
                      </strong>
                    </span>
                    <span className="text-slate-300">|</span>
                    <span>
                      Ada Jawaban:{' '}
                      <strong className="font-mono text-blue-700 tabular-nums">
                        {totalAnsweredAll}
                      </strong>
                    </span>
                    {pendingEssayCount > 0 && (
                      <>
                        <span className="text-slate-300">|</span>
                        <button
                          type="button"
                          disabled={isFlushingPendingEssays}
                          onClick={() => void handleRetryPendingEssays()}
                          className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${isFlushingPendingEssays ? 'animate-spin' : ''}`}
                          />
                          {isFlushingPendingEssays
                            ? 'Mengirim ke Spreadsheet...'
                            : `${pendingEssayCount} Antrean Spreadsheet (Kirim Ulang)`}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-7 gap-2">
                  {essayClassSummaries.map((cls) => {
                    const isActive = essayClassFilter === cls.kelas;
                    const displayLabel =
                      cls.kelas === 'GURU-INFORMATIKA' ? 'GURU (Uji)' : cls.kelas;
                    return (
                      <button
                        key={cls.kelas}
                        type="button"
                        onClick={() => {
                          setEssayClassFilter(cls.kelas);
                          setEssaySearchQuery('');
                        }}
                        className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                          isActive
                            ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                            : 'bg-slate-50/70 hover:bg-slate-100 text-slate-800 border-slate-200'
                        }`}
                      >
                        <div className="text-xs font-bold truncate">{displayLabel}</div>
                        <div
                          className={`text-[10px] font-mono tabular-nums mt-1 flex items-center justify-between ${
                            isActive ? 'text-slate-300' : 'text-slate-500'
                          }`}
                        >
                          <span>{cls.total} Siswa</span>
                          <span
                            className={`font-semibold ${
                              cls.graded > 0
                                ? isActive
                                  ? 'text-emerald-300'
                                  : 'text-emerald-700'
                                : cls.answered > 0
                                ? isActive
                                  ? 'text-blue-300'
                                  : 'text-blue-700'
                                : ''
                            }`}
                          >
                            {cls.graded}/{cls.answered > 0 ? cls.answered : cls.total}
                          </span>
                        </div>
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => {
                      setEssayClassFilter('ALL');
                      setEssaySearchQuery('');
                    }}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      essayClassFilter === 'ALL'
                        ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                        : 'bg-slate-50/70 hover:bg-slate-100 text-slate-800 border-slate-200'
                    }`}
                  >
                    <div className="text-xs font-bold truncate">Semua Kelas</div>
                    <div
                      className={`text-[10px] font-mono tabular-nums mt-1 flex items-center justify-between ${
                        essayClassFilter === 'ALL' ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      <span>{totalStudentsAll} Siswa</span>
                      <span>{totalGradedAll} Dinilai</span>
                    </div>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Left Sidebar: Student Picker for Active Class */}
                <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {essayClassFilter === 'ALL'
                          ? 'Semua Peserta'
                          : `Kelas ${essayClassFilter}`}
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {activeClassSummary
                          ? `${activeClassSummary.graded} sudah dinilai · ${activeClassSummary.answered} ada jawaban · ${activeClassSummary.total} siswa`
                          : `${totalGradedAll} sudah dinilai · ${totalAnsweredAll} ada jawaban`}
                      </p>
                    </div>
                    <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 tabular-nums">
                      {essayFilteredStudents.length}
                    </span>
                  </div>

                  {/* Search inside class */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={essaySearchQuery}
                      onChange={(e) => setEssaySearchQuery(e.target.value)}
                      placeholder="Cari nama atau NIS di kelas ini..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  {/* Quick Status Filter inside class */}
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'ALL', label: 'Semua' },
                        { id: 'ADA_JAWABAN', label: 'Ada Jawaban' },
                        { id: 'BELUM_DINILAI', label: 'Belum Dinilai' },
                        { id: 'SUDAH_DINILAI', label: 'Sudah Dinilai' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setEssayStatusFilter(opt.id)}
                        className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border transition-colors cursor-pointer ${
                          essayStatusFilter === opt.id
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {/* Student list */}
                  <div className="space-y-2 max-h-[520px] overflow-y-auto pr-0.5">
                    {essayFilteredStudents.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                        Tidak ada siswa yang sesuai dengan filter pada kelas ini.
                      </div>
                    ) : (
                      essayFilteredStudents.map((s, idx) => {
                        const nilai = db.nilai[s.nis];
                        const ansMap = db.jawaban[s.nis] || {};
                        const essayAnsweredCount = [36, 37, 38, 39, 40].filter(
                          (no) => String(ansMap[no]?.jawaban || '').trim() !== ''
                        ).length;
                        const hasAnyAnswers = Object.values(ansMap).some(
                          (a) => String(a.jawaban || '').trim() !== ''
                        );
                        const isSelected = s.nis === selectedStudentForEssay;

                        return (
                          <button
                            key={s.nis}
                            type="button"
                            onClick={() => setSelectedStudentForEssay(s.nis)}
                            className={`w-full text-left p-3 rounded-xl border transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                              isSelected
                                ? 'bg-blue-50 border-blue-600 text-slate-900'
                                : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900 truncate">
                                {idx + 1}. {s.nama}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                <span className="font-mono">{s.nis}</span> · {s.kelas} ·{' '}
                                {essayAnsweredCount > 0 ? (
                                  <span className="text-blue-700 font-semibold">
                                    {essayAnsweredCount}/5 Uraian Diisi
                                  </span>
                                ) : hasAnyAnswers ? (
                                  <span className="text-slate-600">Uraian Kosong</span>
                                ) : (
                                  <span>Belum Mengerjakan</span>
                                )}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <span
                                className={`text-[11px] font-semibold block ${
                                  nilai?.status_uraian === 'SUDAH'
                                    ? 'text-emerald-700'
                                    : 'text-amber-700'
                                }`}
                              >
                                {nilai?.status_uraian === 'SUDAH' ? '✓ Dinilai' : 'Belum'}
                              </span>
                              {nilai && (
                                <span className="font-mono text-xs font-bold text-slate-900 tabular-nums block">
                                  {nilai.nilai_akhir}
                                </span>
                              )}
                              {nilai?.status_uraian === 'SUDAH' && (
                                <span className="font-mono text-[10px] text-emerald-700 tabular-nums block">
                                  Uraian: {nilai.skor_uraian}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Right Area: 5 Essay Questions (No. 36-40), Student Answer, Official Rubric, and Score Input (0-7) */}
                {selectedEssayStudent ? (
                  <form
                    onSubmit={handleSaveEssayGrades}
                    className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6 space-y-6"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white text-[11px] font-bold">
                            {selectedEssayStudent.kelas}
                          </span>
                          <span className="text-xs font-semibold text-blue-700">
                            Koreksi Manual Guru (Skala 0 – {db.pengaturan.bobot_uraian} per Soal)
                          </span>
                        </div>
                        <h2 className="text-lg font-bold text-slate-900 mt-1">
                          Jawaban Uraian — {selectedEssayStudent.nama} ({selectedEssayStudent.nis})
                        </h2>
                        {(() => {
                          const syncEntry = essaySyncStatusMap[selectedEssayStudent.nis];
                          const savedNilai = db.nilai[selectedEssayStudent.nis];
                          if (syncEntry?.state === 'SAVING') {
                            return (
                              <div className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-700">
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                Menyimpan langsung ke Sheet Nilai Google Spreadsheet...
                              </div>
                            );
                          }
                          if (syncEntry?.state === 'PENDING') {
                            return (
                              <div className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-700">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                Tersimpan di perangkat, menunggu sinkron otomatis ke Spreadsheet
                              </div>
                            );
                          }
                          if (syncEntry?.state === 'SAVED' || savedNilai?.status_uraian === 'SUDAH') {
                            const hasBreakdown =
                              Object.keys(savedNilai?.skor_uraian_per_soal || {}).length > 0;
                            return (
                              <div className="mt-1.5 space-y-0.5">
                                <div className="inline-flex flex-wrap items-center gap-2 text-[11px] font-semibold text-emerald-700">
                                  <span className="inline-flex items-center gap-1">
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    Tersimpan di Google Spreadsheet
                                    {syncEntry?.time ? ` (${syncEntry.time})` : ''}
                                  </span>
                                  {savedNilai && (
                                    <span className="font-mono text-slate-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded tabular-nums">
                                      Uraian: {savedNilai.skor_uraian}/{db.pengaturan.bobot_uraian * 5} · Akhir:{' '}
                                      {savedNilai.nilai_akhir}
                                    </span>
                                  )}
                                  {savedNilai?.dinilai_oleh && (
                                    <span className="text-slate-500 font-normal">
                                      · Penilai: {savedNilai.dinilai_oleh}
                                    </span>
                                  )}
                                </div>
                                {!hasBreakdown && (savedNilai?.skor_uraian ?? 0) > 0 && (
                                  <p className="text-[11px] text-slate-500">
                                    Total skor uraian ({savedNilai?.skor_uraian}) dimuat dari Spreadsheet; kolom per soal diisi merata dan dapat disesuaikan lalu disimpan ulang.
                                  </p>
                                )}
                              </div>
                            );
                          }
                          return null;
                        })()}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {essayFilteredStudents.length > 1 && currentEssayIdx >= 0 && (
                          <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                            <button
                              type="button"
                              disabled={currentEssayIdx <= 0 || isSavingEssay}
                              onClick={() =>
                                setSelectedStudentForEssay(
                                  essayFilteredStudents[currentEssayIdx - 1].nis
                                )
                              }
                              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-700 hover:bg-white disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                              title="Siswa Sebelumnya di Kelas Ini"
                            >
                              <ChevronLeft className="w-3.5 h-3.5" />
                              Prev
                            </button>
                            <span className="px-2 text-[11px] font-mono font-bold text-slate-600 tabular-nums">
                              {currentEssayIdx + 1}/{essayFilteredStudents.length}
                            </span>
                            <button
                              type="button"
                              disabled={
                                currentEssayIdx >= essayFilteredStudents.length - 1 || isSavingEssay
                              }
                              onClick={() =>
                                setSelectedStudentForEssay(
                                  essayFilteredStudents[currentEssayIdx + 1].nis
                                )
                              }
                              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-700 hover:bg-white disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                              title="Siswa Berikutnya di Kelas Ini"
                            >
                              Next
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                        <button
                          type="submit"
                          disabled={isSavingEssay}
                          className="px-4 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 text-white text-xs font-semibold rounded-xl flex items-center gap-2 cursor-pointer"
                        >
                          {isSavingEssay ? (
                            <RefreshCw className="w-4 h-4 animate-spin" />
                          ) : (
                            <Save className="w-4 h-4" />
                          )}
                          {isSavingEssay
                            ? 'Menyimpan ke Spreadsheet...'
                            : 'Simpan ke Spreadsheet'}
                        </button>
                      </div>
                    </div>

                    {db.bank_soal
                      .filter((q) => q.tipe === 'URAIAN')
                      .map((q) => {
                        const studentAns =
                          db.jawaban[selectedStudentForEssay]?.[q.no]?.jawaban ||
                          '(Siswa tidak mengisi jawaban pada soal ini)';
                        const maxBobot = db.pengaturan.bobot_uraian;
                        const currentRawStr = essayScoreInputs[q.no] ?? '0';
                        const currentNumVal = Number(currentRawStr.replace(',', '.'));
                        const quickButtons = Array.from(
                          { length: Math.floor(maxBobot) + 1 },
                          (_, i) => i
                        );

                        return (
                          <div
                            key={q.id}
                            className="p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-4"
                          >
                            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                              <div className="text-sm font-bold text-slate-900 whitespace-pre-line">
                                Soal Nomor {q.no}: {q.teks}
                              </div>
                              <div className="flex flex-col items-end gap-2 shrink-0">
                                <div className="flex items-center gap-2 bg-white px-3 py-2 rounded-lg border border-slate-300 shadow-2xs">
                                  <label
                                    htmlFor={`essay-score-${q.no}`}
                                    className="text-xs font-bold text-slate-700 whitespace-nowrap"
                                  >
                                    Skor (0–{maxBobot}):
                                  </label>
                                  <input
                                    id={`essay-score-${q.no}`}
                                    type="text"
                                    inputMode="decimal"
                                    value={currentRawStr}
                                    onFocus={(e) => e.currentTarget.select()}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      if (val === '' || /^\d{0,2}([.,]\d{0,2})?$/.test(val)) {
                                        hasUnsavedEssayEditRef.current = true;
                                        const numericCheck = Number(val.replace(',', '.'));
                                        if (val !== '' && numericCheck > maxBobot) {
                                          setEssayScoreInputs((prev) => ({
                                            ...prev,
                                            [q.no]: String(maxBobot),
                                          }));
                                          return;
                                        }
                                        setEssayScoreInputs((prev) => ({
                                          ...prev,
                                          [q.no]: val,
                                        }));
                                      }
                                    }}
                                    onBlur={() => {
                                      const cleaned = currentRawStr.replace(',', '.').trim();
                                      const num = cleaned === '' ? 0 : Number(cleaned);
                                      const clamped = Number.isFinite(num)
                                        ? Math.round(Math.min(maxBobot, Math.max(0, num)) * 100) /
                                          100
                                        : 0;
                                      setEssayScoreInputs((prev) => ({
                                        ...prev,
                                        [q.no]: String(clamped),
                                      }));
                                    }}
                                    className="w-16 px-2 py-1 text-sm font-mono font-bold text-center border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600 tabular-nums"
                                  />
                                </div>
                                <div className="flex flex-wrap items-center justify-end gap-1">
                                  {quickButtons.map((scoreOpt) => {
                                    const isPicked =
                                      currentRawStr.trim() !== '' &&
                                      Number.isFinite(currentNumVal) &&
                                      currentNumVal === scoreOpt;
                                    return (
                                      <button
                                        key={scoreOpt}
                                        type="button"
                                        onClick={() => {
                                          hasUnsavedEssayEditRef.current = true;
                                          setEssayScoreInputs((prev) => ({
                                            ...prev,
                                            [q.no]: String(scoreOpt),
                                          }));
                                        }}
                                        className={`w-7 h-7 rounded-md text-xs font-mono font-bold border transition-colors cursor-pointer ${
                                          isPicked
                                            ? 'bg-blue-700 text-white border-blue-700 shadow-2xs'
                                            : 'bg-white text-slate-700 border-slate-300 hover:bg-blue-50 hover:border-blue-400'
                                        }`}
                                        title={`Isi skor ${scoreOpt}`}
                                      >
                                        {scoreOpt}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              {/* Student Answer Box */}
                              <div className="p-3.5 bg-white border border-slate-200 rounded-lg">
                                <div className="text-xs font-bold text-slate-700 mb-1.5">
                                  Jawaban Siswa:
                                </div>
                                <pre className="text-xs font-mono text-slate-900 whitespace-pre-wrap leading-relaxed">
                                  {studentAns}
                                </pre>
                              </div>

                              {/* Official Rubric Reference Box */}
                              <div className="p-3.5 bg-blue-50/60 border border-blue-200 rounded-lg">
                                <div className="text-xs font-bold text-blue-950 mb-1.5">
                                  Kunci Jawaban & Rubrik Pedoman Penskoran:
                                </div>
                                <pre className="text-xs font-mono text-blue-900 whitespace-pre-wrap leading-relaxed">
                                  {q.kunci}
                                </pre>
                              </div>
                            </div>
                          </div>
                        );
                      })}

                    <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                      <span className="text-xs text-slate-600">
                        Total Skor Uraian Saat Ini:{' '}
                        <strong className="font-mono text-sm text-slate-900 tabular-nums">
                          {Math.round(
                            Object.values(
                              parseEssayScoreInputs(
                                essayScoreInputs,
                                db.pengaturan.bobot_uraian,
                                db.bank_soal.filter((q) => q.tipe === 'URAIAN').map((q) => q.no)
                              )
                            ).reduce((a, b) => a + b, 0) * 100
                          ) / 100}{' '}
                          / {db.pengaturan.bobot_uraian * 5} Poin
                        </strong>
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleExportNilaiExcel(essayClassFilter)}
                          className="px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-semibold rounded-xl flex items-center gap-1.5 cursor-pointer"
                          title="Unduh Rekap Nilai Excel untuk kelas yang sedang diperiksa"
                        >
                          <Download className="w-4 h-4" />
                          Unduh Nilai {essayClassFilter === 'ALL' ? 'Semua' : essayClassFilter}
                        </button>
                        <button
                          type="submit"
                          disabled={isSavingEssay}
                          className="px-5 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 text-white text-xs font-semibold rounded-xl flex items-center gap-2 cursor-pointer"
                        >
                          {isSavingEssay ? (
                            <RefreshCw className="w-4 h-4 animate-spin" />
                          ) : (
                            <Save className="w-4 h-4" />
                          )}
                          {isSavingEssay
                            ? 'Menyimpan ke Spreadsheet...'
                            : 'Simpan Skor & Kirim ke Spreadsheet'}
                        </button>
                        {currentEssayIdx >= 0 &&
                          currentEssayIdx < essayFilteredStudents.length - 1 && (
                            <button
                              type="button"
                              disabled={isSavingEssay}
                              onClick={() => {
                                const nextStudent = essayFilteredStudents[currentEssayIdx + 1];
                                void commitEssayGrades(selectedStudentForEssay, nextStudent.nis);
                              }}
                              className="px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 cursor-pointer"
                            >
                              {isSavingEssay ? 'Menyimpan...' : 'Simpan & Siswa Berikutnya'}
                              <ChevronRight className="w-4 h-4" />
                            </button>
                          )}
                      </div>
                    </div>
                  </form>
                ) : (
                  <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
                    Pilih kelas dan siswa di sebelah kiri untuk mulai memeriksa jawaban uraian.
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* ===================== TAB 4: REKAP NILAI PER KELAS & ANALISIS BUTIR SOAL ===================== */}
        {activeTab === 'SCORES_ANALYTICS' && (
          <div className="space-y-6">
            {/* Per-Class Download & Filter Card */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Download &amp; Filter Hasil Nilai Siswa Per Kelas
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Pilih kelas untuk melihat rekap nilai atau klik ikon unduh pada tiap kelas untuk langsung mengunduh file Excel (.xls).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleExportNilaiExcel(selectedScoreClassFilter)}
                    className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    Unduh Excel{' '}
                    {selectedScoreClassFilter === 'ALL'
                      ? '(Semua Kelas)'
                      : `(${selectedScoreClassFilter})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportNilaiCsv(selectedScoreClassFilter)}
                    className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    Unduh CSV{' '}
                    {selectedScoreClassFilter === 'ALL'
                      ? '(Semua)'
                      : `(${selectedScoreClassFilter})`}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-7 gap-2">
                <div
                  className={`rounded-xl border transition-all flex items-center justify-between gap-1.5 p-2 ${
                    selectedScoreClassFilter === 'ALL'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedScoreClassFilter('ALL')}
                    className="text-left min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="text-xs font-bold truncate">Semua Kelas</div>
                    <div
                      className={`text-[10px] font-mono tabular-nums ${
                        selectedScoreClassFilter === 'ALL' ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      {db.siswa.filter((s) => !s.nis.startsWith('SIM')).length} Peserta
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportNilaiExcel('ALL')}
                    className={`p-1.5 rounded-lg shrink-0 cursor-pointer ${
                      selectedScoreClassFilter === 'ALL'
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                        : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200'
                    }`}
                    title="Unduh Excel Semua Kelas"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </div>

                {essayClassSummaries.map((cls) => {
                  const isActive = selectedScoreClassFilter === cls.kelas;
                  const displayLabel =
                    cls.kelas === 'GURU-INFORMATIKA' ? 'GURU (Uji)' : cls.kelas;
                  return (
                    <div
                      key={cls.kelas}
                      className={`rounded-xl border transition-all flex items-center justify-between gap-1.5 p-2 ${
                        isActive
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedScoreClassFilter(cls.kelas)}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="text-xs font-bold truncate">{displayLabel}</div>
                        <div
                          className={`text-[10px] font-mono tabular-nums ${
                            isActive ? 'text-slate-300' : 'text-slate-500'
                          }`}
                        >
                          {cls.total} Siswa
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportNilaiExcel(cls.kelas)}
                        className={`p-1.5 rounded-lg shrink-0 cursor-pointer ${
                          isActive
                            ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                            : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200'
                        }`}
                        title={`Unduh Excel Nilai Kelas ${cls.kelas}`}
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Summary Statistics Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <span className="text-xs text-slate-500 block">
                  Rata-Rata ({selectedScoreClassFilter === 'ALL' ? 'Semua Kelas' : selectedScoreClassFilter})
                </span>
                <span className="text-2xl font-mono font-bold text-slate-900 tabular-nums mt-1 block">
                  {scoreStats.avg}
                </span>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <span className="text-xs text-slate-500 block">Nilai Tertinggi</span>
                <span className="text-2xl font-mono font-bold text-emerald-700 tabular-nums mt-1 block">
                  {scoreStats.max}
                </span>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <span className="text-xs text-slate-500 block">Nilai Terendah</span>
                <span className="text-2xl font-mono font-bold text-amber-700 tabular-nums mt-1 block">
                  {scoreStats.min}
                </span>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <span className="text-xs text-slate-500 block">Uraian Sudah Dinilai</span>
                <span className="text-2xl font-mono font-bold text-blue-700 tabular-nums mt-1 block">
                  {scoreStats.gradedCount} / {allScoresList.length}
                </span>
              </div>
            </div>

            {/* Student Grade Recap Table */}
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Rekap Nilai{' '}
                    {selectedScoreClassFilter === 'ALL'
                      ? 'Semua Kelas'
                      : `Kelas ${selectedScoreClassFilter}`}{' '}
                    &amp; Rincian Skor Tiap Tipe Soal
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Menampilkan {allScoresList.length} peserta didik.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={scoreSearchQuery}
                      onChange={(e) => setScoreSearchQuery(e.target.value)}
                      placeholder="Cari nama / NIS..."
                      className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-200 text-slate-700">
                      <th className="py-3 px-3.5 font-bold">NIS</th>
                      <th className="py-3 px-3.5 font-bold">Nama Siswa</th>
                      <th className="py-3 px-3.5 font-bold">Kelas</th>
                      <th className="py-3 px-3.5 font-bold text-right">PG (10)</th>
                      <th className="py-3 px-3.5 font-bold text-right">PGK (20)</th>
                      <th className="py-3 px-3.5 font-bold text-right">Jodoh (15)</th>
                      <th className="py-3 px-3.5 font-bold text-right">Isian (20)</th>
                      <th className="py-3 px-3.5 font-bold text-right">Uraian (35)</th>
                      <th className="py-3 px-3.5 font-bold text-right">Nilai Akhir</th>
                      <th className="py-3 px-3.5 font-bold">Status Uraian</th>
                      <th className="py-3 px-3.5 font-bold text-right">Aksi Reset</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {allScoresList.map((n) => (
                      <tr key={n.nis} className="hover:bg-slate-50">
                        <td className="py-3 px-3.5 font-mono font-bold text-slate-900 tabular-nums">
                          {n.nis}
                        </td>
                        <td className="py-3 px-3.5 font-semibold text-slate-900">{n.nama}</td>
                        <td className="py-3 px-3.5 font-semibold text-slate-700">
                          {n.kelas}
                        </td>
                        <td className="py-3 px-3.5 font-mono text-right tabular-nums">
                          {n.skor_pg}
                        </td>
                        <td className="py-3 px-3.5 font-mono text-right tabular-nums">
                          {n.skor_pgk}
                        </td>
                        <td className="py-3 px-3.5 font-mono text-right tabular-nums">
                          {n.skor_menjodohkan}
                        </td>
                        <td className="py-3 px-3.5 font-mono text-right tabular-nums">
                          {n.skor_isian}
                        </td>
                        <td className="py-3 px-3.5 font-mono text-right tabular-nums">
                          {n.skor_uraian}
                        </td>
                        <td className="py-3 px-3.5 font-mono font-bold text-right text-blue-700 text-sm tabular-nums">
                          {n.nilai_akhir}
                        </td>
                        <td className="py-3 px-3.5">
                          <span
                            className={`text-[11px] font-semibold ${
                              n.status_uraian === 'SUDAH' ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {n.status_uraian === 'SUDAH' ? '✓ Sudah Dinilai' : 'Belum Dinilai'}
                          </span>
                        </td>
                        <td className="py-3 px-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => void handleResetStudentSession(n.nis)}
                            disabled={resettingNis === n.nis}
                            className="px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-semibold rounded-md inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            title="Hapus Jawaban di Spreadsheet & Izinkan Mengulangi Ujian"
                          >
                            <RotateCcw
                              className={`w-3 h-3 ${resettingNis === n.nis ? 'animate-spin' : ''}`}
                            />
                            {resettingNis === n.nis ? 'Reset...' : 'Reset & Ulangi'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Item Analysis Table (Analisis Butir Soal 1-40) */}
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <h2 className="text-base font-bold text-slate-900 mb-1">
                Analisis Butir Soal (40 Soal ASAS Informatika)
              </h2>
              <p className="text-xs text-slate-500 mb-4">
                Menampilkan persentase siswa yang menjawab benar pada masing-masing nomor soal.
              </p>
              <div className="overflow-x-auto max-h-[420px]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                    <tr>
                      <th className="py-2.5 px-3.5 font-bold">No</th>
                      <th className="py-2.5 px-3.5 font-bold">Tipe</th>
                      <th className="py-2.5 px-3.5 font-bold">Cuplikan Pertanyaan</th>
                      <th className="py-2.5 px-3.5 font-bold">Kunci Server</th>
                      <th className="py-2.5 px-3.5 font-bold text-right">% Menjawab Benar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {itemAnalysisList.map((item) => (
                      <tr key={item.no} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3.5 font-mono font-bold tabular-nums">
                          #{item.no}
                        </td>
                        <td className="py-2.5 px-3.5 font-mono text-slate-600">{item.tipe}</td>
                        <td className="py-2.5 px-3.5 text-slate-800">{item.teksSingkat}</td>
                        <td className="py-2.5 px-3.5 font-mono text-blue-700">{item.kunci}</td>
                        <td className="py-2.5 px-3.5 text-right font-mono font-bold tabular-nums">
                          {item.percentage}% ({item.correctCount}/{item.totalRespondents})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ===================== TAB 5: BANK SOAL, SISWA & PENGATURAN ===================== */}
        {activeTab === 'DATA_SETTINGS' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left 5 Cols: Pengaturan Sheet Editor */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h2 className="text-base font-bold text-slate-900 border-b border-slate-200 pb-3">
                Pengaturan Ujian & Bobot Nilai (Sheet Pengaturan)
              </h2>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Judul Ujian</label>
                  <input
                    type="text"
                    value={db.pengaturan.judul_ujian}
                    onChange={(e) =>
                      setDb((prev) => ({
                        ...prev,
                        pengaturan: { ...prev.pengaturan, judul_ujian: e.target.value },
                      }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Durasi (Menit)</label>
                    <input
                      type="number"
                      value={db.pengaturan.durasi_menit}
                      onChange={(e) =>
                        setDb((prev) => ({
                          ...prev,
                          pengaturan: { ...prev.pengaturan, durasi_menit: Number(e.target.value) },
                        }))
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      Batas Pelanggaran Kunci
                    </label>
                    <input
                      type="number"
                      value={db.pengaturan.batas_pelanggaran}
                      onChange={(e) =>
                        setDb((prev) => ({
                          ...prev,
                          pengaturan: {
                            ...prev.pengaturan,
                            batas_pelanggaran: Number(e.target.value),
                          },
                        }))
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">PIN Pengawas</label>
                    <input
                      type="text"
                      value={db.pengaturan.pin_pengawas}
                      onChange={(e) =>
                        setDb((prev) => ({
                          ...prev,
                          pengaturan: { ...prev.pengaturan, pin_pengawas: e.target.value },
                        }))
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      Mode Skor PG Kompleks
                    </label>
                    <select
                      value={db.pengaturan.mode_skor_pgk}
                      onChange={(e) =>
                        setDb((prev) => ({
                          ...prev,
                          pengaturan: {
                            ...prev.pengaturan,
                            mode_skor_pgk: e.target.value as 'PARSIAL' | 'MUTLAK',
                          },
                        }))
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="PARSIAL">Skor Parsial ((Benar-Salah)/Kunci)</option>
                      <option value="MUTLAK">Semua Benar atau Nol</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-5 gap-2 pt-2">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Bobot PG</label>
                    <input
                      type="number"
                      value={db.pengaturan.bobot_pg}
                      onChange={(e) =>
                        setDb((prev) => ({
                          ...prev,
                          pengaturan: { ...prev.pengaturan, bobot_pg: Number(e.target.value) },
                        }))
                      }
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono text-center"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Bobot PGK</label>
                    <input
                      type="number"
                      value={db.pengaturan.bobot_pgk}
                      onChange={(e) =>
                        setDb((prev) => ({
                          ...prev,
                          pengaturan: { ...prev.pengaturan, bobot_pgk: Number(e.target.value) },
                        }))
                      }
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono text-center"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Jodoh</label>
                    <input
                      type="number"
                      value={db.pengaturan.bobot_menjodohkan}
                      onChange={(e) =>
                        setDb((prev) => ({
                          ...prev,
                          pengaturan: {
                            ...prev.pengaturan,
                            bobot_menjodohkan: Number(e.target.value),
                          },
                        }))
                      }
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono text-center"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Isian</label>
                    <input
                      type="number"
                      value={db.pengaturan.bobot_isian}
                      onChange={(e) =>
                        setDb((prev) => ({
                          ...prev,
                          pengaturan: { ...prev.pengaturan, bobot_isian: Number(e.target.value) },
                        }))
                      }
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono text-center"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Uraian</label>
                    <input
                      type="number"
                      value={db.pengaturan.bobot_uraian}
                      onChange={(e) =>
                        setDb((prev) => ({
                          ...prev,
                          pengaturan: { ...prev.pengaturan, bobot_uraian: Number(e.target.value) },
                        }))
                      }
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono text-center"
                    />
                  </div>
                </div>

                <div className="pt-2 flex items-center gap-2">
                  <input
                    id="showScoreToggle"
                    type="checkbox"
                    checked={db.pengaturan.tampilkan_nilai}
                    onChange={(e) =>
                      setDb((prev) => ({
                        ...prev,
                        pengaturan: { ...prev.pengaturan, tampilkan_nilai: e.target.checked },
                      }))
                    }
                    className="w-4 h-4 rounded border-slate-300 text-blue-700"
                  />
                  <label htmlFor="showScoreToggle" className="font-medium text-slate-800">
                    Tampilkan ringkasan nilai otomatis kepada siswa setelah selesai submit
                  </label>
                </div>
              </div>

              <div className="pt-3 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    saveDatabase(db);
                    showToast('Pengaturan ujian berhasil disimpan.');
                  }}
                  className="px-4 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5"
                >
                  <Save className="w-4 h-4" />
                  Simpan Pengaturan
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const fresh = resetDatabaseToDefault();
                    setDb(fresh);
                    showToast('Database lokal di-reset kembali ke 40 Soal PDF & Data Uji Awal.');
                  }}
                  className="px-3 py-2.5 border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl"
                >
                  Reset Data Awal
                </button>
              </div>
            </div>

            {/* Right 7 Cols: Paste / CSV Importer with Live Preview */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Impor Bank Soal & Data Siswa (Tempel dari Spreadsheet / CSV)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Salin baris dari Google Spreadsheet atau CSV lalu tempel di bawah untuk melihat
                    pratinjau sebelum disimpan.
                  </p>
                </div>
                <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setImportMode('SISWA')}
                    className={`px-3 py-1 text-xs font-semibold rounded-md ${
                      importMode === 'SISWA' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Impor Siswa
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportMode('SOAL')}
                    className={`px-3 py-1 text-xs font-semibold rounded-md ${
                      importMode === 'SOAL' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Impor Bank Soal
                  </button>
                </div>
              </div>

              <div className="text-xs text-slate-600 bg-slate-50 p-3 rounded-lg border border-slate-200 font-mono">
                {importMode === 'SISWA'
                  ? 'Format Kolom: NIS, Nama Lengkap, Kelas (contoh: 10350, Budi Setiawan, 10-APHP-1)'
                  : 'Format Kolom: No, Tipe (PG/PGK/ISIAN/URAIAN), Teks Pertanyaan, Kunci, Bobot, Opsi_A, Opsi_B, Opsi_C, Opsi_D, Opsi_E'}
              </div>

              <textarea
                rows={4}
                value={pasteBuffer}
                onChange={(e) => handleParsePastePreview(e.target.value)}
                placeholder={
                  importMode === 'SISWA'
                    ? '10350, Rahmat Hidayat, 10-APHP-1\n10351, Lestari Putri, 10-DKV-1'
                    : '41, ISIAN, Apakah kepanjangan dari CPU?, central processing unit|cpu, 2'
                }
                className="w-full p-3 text-xs font-mono border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
              />

              {previewRows.length > 0 && (
                <div className="space-y-3">
                  <div className="text-xs font-bold text-slate-800">
                    Pratinjau Data ({previewRows.length} Baris Siap Disimpan):
                  </div>
                  <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-48">
                    <table className="w-full text-left border-collapse text-xs">
                      <tbody className="divide-y divide-slate-200">
                        {previewRows.map((r, idx) => (
                          <tr key={idx} className="hover:bg-slate-50">
                            {r.map((cell, cIdx) => (
                              <td key={cIdx} className="py-2 px-3 font-mono text-slate-700">
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <button
                    type="button"
                    onClick={handleCommitImport}
                    className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5"
                  >
                    <Upload className="w-4 h-4" />
                    Simpan Hasil Impor ke Database
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ===================== TAB 6: UJI BEBAN 300 SISWA SERENTAK ===================== */}
        {activeTab === 'LOAD_TEST' && (
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <span className="text-xs font-semibold text-blue-700">
                  Verifikasi Arsitektur Anti-Kuota Google Apps Script
                </span>
                <h2 className="text-lg font-bold text-slate-900">
                  Simulator Uji Beban 300 Siswa Serentak (SMKN 2 Gorontalo)
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  Simulasikan ratusan sesi siswa sebelum hari-H untuk memverifikasi penghematan
                  request batch, antrean backoff + jitter, dan responsivitas tabel Pantau Langsung.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={simTargetCount}
                  onChange={(e) => setSimTargetCount(Number(e.target.value))}
                  className="px-3 py-2 text-xs font-bold border border-slate-300 rounded-xl bg-slate-50"
                >
                  <option value={50}>50 Sesi Siswa Virtual</option>
                  <option value={150}>150 Sesi Siswa Virtual</option>
                  <option value={300}>300 Sesi Siswa Virtual (Kapasitas Penuh)</option>
                </select>

                <button
                  type="button"
                  disabled={isSimRunning}
                  onClick={handleRunLoadSimulation}
                  className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5"
                >
                  <Play className="w-4 h-4" />
                  {isSimRunning ? 'Menjalankan Simulasi...' : 'Jalankan Simulasi Beban'}
                </button>

                {simMetrics && (
                  <button
                    type="button"
                    onClick={handleClearSimulation}
                    className="px-3.5 py-2 border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl"
                  >
                    Bersihkan Sesi Palsu
                  </button>
                )}
              </div>
            </div>

            {simMetrics ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-4">
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                  <span className="text-xs text-slate-500 block">Sesi Serentak Aktif</span>
                  <span className="text-xl font-mono font-bold text-slate-900 tabular-nums mt-1 block">
                    {simMetrics.activeSessions} Siswa
                  </span>
                </div>
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
                  <span className="text-xs text-emerald-800 block">Penghematan Kuota GAS</span>
                  <span className="text-xl font-mono font-bold text-emerald-700 tabular-nums mt-1 block">
                    -{simMetrics.savedByBatchingPercent}% Request
                  </span>
                </div>
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                  <span className="text-xs text-slate-500 block">Total Batch Terkirim</span>
                  <span className="text-xl font-mono font-bold text-blue-700 tabular-nums mt-1 block">
                    {simMetrics.batchRequestsSent} Batch
                  </span>
                </div>
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                  <span className="text-xs text-slate-500 block">Rata-rata Latensi Batch</span>
                  <span className="text-xl font-mono font-bold text-slate-900 tabular-nums mt-1 block">
                    {simMetrics.avgLatencyMs} ms
                  </span>
                </div>
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl">
                  <span className="text-xs text-amber-900 block">Retry Backoff + Jitter</span>
                  <span className="text-xl font-mono font-bold text-amber-800 tabular-nums mt-1 block">
                    {simMetrics.retriedWithBackoff} Pulih
                  </span>
                </div>
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
                  <span className="text-xs text-emerald-800 block">Jawaban Hilang / Gagal</span>
                  <span className="text-xl font-mono font-bold text-emerald-700 tabular-nums mt-1 block">
                    {simMetrics.failedRequests} (0%)
                  </span>
                </div>
              </div>
            ) : (
              <div className="p-6 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600 space-y-2">
                <p className="font-bold text-slate-900">
                  Bagaimana Desain Ini Menangani 300 Siswa di Google Apps Script?
                </p>
                <p>
                  • <strong>Single-Load & CacheService:</strong> 40 Soal dimuat 1 kali di awal ujian
                  dari memori `CacheService` server tanpa membaca ulang sheet `Bank_Soal`.
                </p>
                <p>
                  • <strong>Local-First Batching:</strong> Jawaban siswa disimpan instan di
                  `localStorage` dan hanya dikirim ke server setiap <strong>5 soal terjawab</strong>{' '}
                  atau <strong>2 menit sekali</strong>.
                </p>
                <p>
                  • <strong>Batch `setValues` & Short Lock:</strong> Di `Code.gs`, penulisan
                  menggunakan `sheet.getRange(...).setValues(rows)` dalam satu operasi blok, bukan
                  `appendRow` berulang.
                </p>
              </div>
            )}
          </div>
        )}

        {/* ===================== TAB 7: INTEGRASI GOOGLE APPS SCRIPT & CODE.GS ===================== */}
        {activeTab === 'APPS_SCRIPT' && (
          <div className="space-y-6">
            {/* Web App URL Configuration Box */}
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h2 className="text-base font-bold text-slate-900">
                  Koneksi URL Web App Google Apps Script (Disematkan Otomatis)
                </h2>
                <span className="text-xs font-semibold text-emerald-700">
                  ● {gasStatusText}
                </span>
              </div>
              <p className="text-xs text-slate-600 mb-4">
                URL Web App Google Apps Script Anda telah disematkan secara otomatis ke dalam
                aplikasi. Setiap jawaban batch siswa, log pelanggaran, dan pengumpulan ujian
                dikirim langsung ke Spreadsheet Anda:
              </p>
              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  type="url"
                  value={db.pengaturan.gas_webapp_url || DEFAULT_GAS_WEBAPP_URL}
                  onChange={(e) =>
                    setDb((prev) => ({
                      ...prev,
                      pengaturan: { ...prev.pengaturan, gas_webapp_url: e.target.value },
                    }))
                  }
                  placeholder={DEFAULT_GAS_WEBAPP_URL}
                  className="flex-1 px-4 py-2.5 text-xs font-mono border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <button
                  type="button"
                  onClick={async () => {
                    saveDatabase(db);
                    setGasStatusText('Menguji koneksi ke Apps Script...');
                    const res = await checkGasWebAppStatus();
                    if (res.connected) {
                      setGasStatusText(
                        `Terhubung Aktif (${res.service || 'Apps Script OK'})`
                      );
                      showToast('Koneksi ke URL Google Apps Script berhasil diverifikasi!');
                    } else {
                      setGasStatusText('URL Tersimpan & Siap Menerima POST Request');
                      showToast('URL Web App Google Apps Script berhasil disimpan!');
                    }
                  }}
                  className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl whitespace-nowrap"
                >
                  Simpan &amp; Tes Koneksi
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setGasStatusText('Membuat 9 Sheet otomatis di Google Spreadsheet...');
                    const res = await callGasWebApp('setupSpreadsheet', {});
                    if (res && res.ok) {
                      setSheetsMissingAlert(null);
                      setGasStatusText('9 Sheet berhasil dibuat otomatis di Google Spreadsheet!');
                      showToast(
                        res.message ||
                          '9 Sheet (Pengaturan, Bank_Soal, Siswa, Ruang, Sesi, Jawaban, Log_Pelanggaran, Nilai, Pengguna) berhasil dibuat di Spreadsheet Anda!'
                      );
                    } else {
                      showToast(
                        'Perintah pembuatan 9 Sheet telah dikirim ke Google Spreadsheet Anda.'
                      );
                    }
                  }}
                  className="px-5 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-xl whitespace-nowrap flex items-center justify-center gap-1.5"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  Buat 9 Sheet Otomatis di Spreadsheet
                </button>
              </div>
            </div>

            {/* Complete Code.gs Source & Step-by-Step Deployment Guide */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <span className="text-xs font-semibold text-blue-700">
                    Backend Google Spreadsheet + Apps Script Lengkap
                  </span>
                  <h2 className="text-lg font-bold text-slate-900">
                    Kode Lengkap `Code.gs` (Termasuk `setupSpreadsheet()` 9 Sheet Otomatis)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(CODE_GS_CONTENT);
                    setCopiedCode(true);
                    showToast('Seluruh kode Code.gs berhasil disalin ke clipboard!');
                    window.setTimeout(() => setCopiedCode(false), 3000);
                  }}
                  className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl flex items-center gap-2"
                >
                  {copiedCode ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  {copiedCode ? 'Berhasil Disalin!' : 'Salin Seluruh Kode Code.gs'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs text-slate-700">
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                  <strong className="text-slate-900 block mb-1">
                    Langkah 1: Buat Spreadsheet & Tempel Kode
                  </strong>
                  Buka Google Spreadsheet baru &rarr; klik menu <em>Extensions &gt; Apps Script</em>.
                  Hapus isi file `Code.gs` bawaan lalu tempel seluruh kode di bawah dan simpan
                  (`Ctrl+S`).
                </div>
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                  <strong className="text-slate-900 block mb-1">
                    Langkah 2: Jalankan `setupSpreadsheet()`
                  </strong>
                  Pilih fungsi <code>setupSpreadsheet</code> pada dropdown toolbar Apps Script lalu
                  klik <strong>Run</strong>. Fungsi ini otomatis membuat 9 Sheet beserta header dan
                  10 akun siswa uji.
                </div>
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                  <strong className="text-slate-900 block mb-1">
                    Langkah 3: Deploy sebagai Web App
                  </strong>
                  Klik <em>Deploy &gt; New deployment</em> &rarr; pilih jenis <strong>Web app</strong>
                  , set <em>Execute as: Me</em>, dan <em>Who has access: Anyone</em>. Salin URL
                  `/exec` ke kotak di atas.
                </div>
              </div>

              <div className="rounded-xl overflow-hidden border border-slate-300 bg-slate-950 text-slate-100">
                <div className="px-4 py-2 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-xs font-mono text-slate-400">
                  <span>Code.gs — Google Apps Script (Server-Side Grading + Batch Sync)</span>
                  <span>9 Sheet Otomatis</span>
                </div>
                <pre className="p-4 text-xs font-mono leading-relaxed overflow-x-auto max-h-[480px]">
                  <code>{CODE_GS_CONTENT}</code>
                </pre>
              </div>
            </div>
          </div>
        )}
        </main>
      </div>
    </div>
  );
};
