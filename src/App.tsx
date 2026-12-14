import { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { AppLayout, PageKey } from './components/AppLayout';
import { AuthScreens } from './components/AuthScreens';
import { ToastContainer, ToastItem } from './components/ToastContainer';
import {
  apiRequest,
  getBaseUrl,
  getObserverDeviceConfig,
  getOfflineMutations,
  getOfflineQueue,
  getTotalOfflineQueueCount,
  removeOfflineMutation,
  removeOfflineScan,
  saveObserverDeviceConfig,
  setAuthToken,
} from './lib/api';
import { AdminFinancePage } from './pages/AdminFinancePage';
import { CreditsPage } from './pages/CreditsPage';
import { DailyRevenuePage } from './pages/DailyRevenuePage';
import { DashboardPage } from './pages/DashboardPage';
import { NotesPage } from './pages/NotesPage';
import { PrintCardsPage, PrintTab } from './pages/PrintCardsPage';
import { RegisterStudentPage } from './pages/RegisterStudentPage';
import { ScannerPage } from './pages/ScannerPage';
import { StaffAttendancePage } from './pages/StaffAttendancePage';
import { StudentProfilePage, StudentsPage } from './pages/StudentsPage';
import { TeacherProfilePage, TeachersPage } from './pages/TeachersPage';
import { TodayAttendancePage } from './pages/TodayAttendancePage';
import { UserPublic } from './shared/types';

interface AuthStatusResponse {
  needsSetup: boolean;
  users: UserPublic[];
}

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [currentUser, setCurrentUser] = useState<UserPublic | null>(null);
  const [activePage, setActivePage] = useState<PageKey>('dashboard');
  const [pageHistory, setPageHistory] = useState<PageKey[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [selectedTeacherId, setSelectedTeacherId] = useState<number | null>(null);
  const [printCardsTab, setPrintCardsTab] = useState<PrintTab>('student_cards');
  const [refreshTick, setRefreshTick] = useState(0);
  const [pendingMessagesCount, setPendingMessagesCount] = useState(0);
  const [offlineQueueCount, setOfflineQueueCount] = useState(() => getTotalOfflineQueueCount());
  const [isOffline, setIsOffline] = useState(() => !navigator.onLine);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const wsRef = useRef<WebSocket | null>(null);

  const navigateTo = useCallback(
    (nextPage: PageKey) => {
      if (nextPage === 'print_cards') {
        setPrintCardsTab('student_cards');
      }
      if (activePage !== nextPage) {
        setPageHistory((hist) => [...hist.slice(-15), activePage]);
        setActivePage(nextPage);
      }
    },
    [activePage]
  );

  const goBack = useCallback(() => {
    if (pageHistory.length === 0) return;
    const prev = pageHistory[pageHistory.length - 1];
    setPageHistory((hist) => hist.slice(0, -1));
    setActivePage(prev);
  }, [pageHistory]);

  const notify = useCallback((type: 'success' | 'error', message: string) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const loadAuthStatus = useCallback(async () => {
    try {
      const status = await apiRequest<AuthStatusResponse>('/api/auth/status');
      setAuthStatus(status);
    } catch {
      setAuthStatus({ needsSetup: false, users: [] });
    }
  }, []);

  useEffect(() => {
    loadAuthStatus();
  }, [loadAuthStatus]);

  // Flush offline queued scans and mutations automatically when back online
  const flushOfflineQueue = useCallback(async () => {
    const queue = getOfflineQueue();
    const mutations = getOfflineMutations();
    setOfflineQueueCount(queue.length + mutations.length);
    if ((queue.length === 0 && mutations.length === 0) || !currentUser || !navigator.onLine) {
      return;
    }

    let synced = 0;
    for (const item of queue) {
      try {
        await apiRequest('/api/scan', {
          method: 'POST',
          body: JSON.stringify({
            barcode: item.barcode,
            studentId: item.studentId,
            subscriptionId: item.subscriptionId,
            clientMutationId: item.clientMutationId,
          }),
        });
        removeOfflineScan(item.clientMutationId);
        synced += 1;
      } catch {
        break;
      }
    }

    for (const mut of mutations) {
      try {
        await apiRequest(mut.path, {
          method: mut.method,
          body: JSON.stringify(mut.body),
        });
        removeOfflineMutation(mut.id);
        synced += 1;
      } catch {
        break;
      }
    }

    const remaining = getTotalOfflineQueueCount();
    setOfflineQueueCount(remaining);
    if (synced > 0) {
      notify('success', `تمت مزامنة ${synced} عملية محفوظة محلياً بنجاح`);
      setRefreshTick((t) => t + 1);
    }
  }, [currentUser, notify]);

  useEffect(() => {
    const onOnline = () => {
      setIsOffline(false);
      flushOfflineQueue();
    };
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [flushOfflineQueue]);

  // WebSocket real-time synchronization
  useEffect(() => {
    if (!currentUser) return;
    let closedByUser = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const base = getBaseUrl();
      const wsOrigin = base
        ? base.replace(/^http/, 'ws')
        : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
      const obs = getObserverDeviceConfig();
      const qs = obs
        ? `?deviceId=${encodeURIComponent(obs.deviceId)}&deviceToken=${encodeURIComponent(obs.deviceToken)}`
        : '';

      const ws = new WebSocket(`${wsOrigin}/ws${qs}`);
      wsRef.current = ws;

      ws.onopen = () => {
        setIsOffline(false);
        flushOfflineQueue();
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data) as { type: string; reason?: string };
          if (
            msg.type === 'data:changed' ||
            msg.type === 'devices:updated' ||
            msg.type === 'whatsapp:status'
          ) {
            setRefreshTick((t) => t + 1);
          } else if (msg.type === 'backup:restored') {
            setAuthToken(null);
            setCurrentUser(null);
            loadAuthStatus();
          } else if (msg.type === 'device:disconnected') {
            saveObserverDeviceConfig(null);
            setAuthToken(null);
            setCurrentUser(null);
            notify('error', msg.reason || 'تم فصل هذا الجهاز من طرف المدير');
          }
        } catch {
          // ignore invalid frame
        }
      };

      ws.onclose = () => {
        if (!closedByUser) {
          reconnectTimer = setTimeout(connect, 3000);
        }
      };
    };

    connect();

    return () => {
      closedByUser = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [currentUser, flushOfflineQueue, loadAuthStatus, notify]);

  // Refresh header pending message count
  useEffect(() => {
    if (!currentUser) return;
    apiRequest<{ pendingMessagesCount: number }>('/api/dashboard')
      .then((d) => setPendingMessagesCount(d.pendingMessagesCount))
      .catch(() => {});
  }, [currentUser, refreshTick]);

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setCurrentUser(null);
    setActivePage('dashboard');
    setPageHistory([]);
    await loadAuthStatus();
  };

  if (!authStatus) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f4f7fc] text-slate-600 text-sm font-semibold">
        جارٍ تشغيل نظام EDIFICE ELITE…
      </div>
    );
  }

  if (!currentUser) {
    return (
      <>
        <AuthScreens
          needsSetup={authStatus.needsSetup}
          users={authStatus.users}
          onAuthenticated={(user) => {
            setCurrentUser(user);
            setActivePage('dashboard');
            setPageHistory([]);
            loadAuthStatus();
          }}
          onRefreshStatus={loadAuthStatus}
          notify={notify}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const isObserverBlocked =
    currentUser.role !== 'director' && activePage === 'admin_finance';

  return (
    <>
      <AppLayout
        user={currentUser}
        activePage={activePage}
        onNavigate={navigateTo}
        canGoBack={pageHistory.length > 0}
        onGoBack={goBack}
        onLogout={handleLogout}
        pendingMessagesCount={pendingMessagesCount}
        offlineQueueCount={offlineQueueCount}
        isOffline={isOffline}
      >
        {isObserverBlocked ? (
          <div className="bg-red-50 border-2 border-red-300 rounded-2xl p-8 text-center max-w-lg mx-auto mt-10 space-y-3">
            <ShieldAlert className="w-12 h-12 text-red-600 mx-auto" />
            <h1 className="font-display text-xl font-bold text-red-900">
              غير مصرح لك — هذه الصفحة مخصصة للمدير فقط
            </h1>
          </div>
        ) : activePage === 'dashboard' ? (
          <DashboardPage
            user={currentUser}
            refreshTick={refreshTick}
            onNavigate={navigateTo}
            notify={notify}
          />
        ) : activePage === 'register' ? (
          <RegisterStudentPage refreshTick={refreshTick} notify={notify} />
        ) : activePage === 'students' ? (
          <StudentsPage
            refreshTick={refreshTick}
            onOpenProfile={(id) => {
              setSelectedStudentId(id);
              navigateTo('student_profile');
            }}
          />
        ) : activePage === 'student_profile' && selectedStudentId ? (
          <StudentProfilePage
            studentId={selectedStudentId}
            refreshTick={refreshTick}
            onBack={() => (pageHistory.length > 0 ? goBack() : navigateTo('students'))}
            notify={notify}
          />
        ) : activePage === 'scanner' ? (
          <ScannerPage
            refreshTick={refreshTick}
            isOffline={isOffline}
            onOfflineQueueChange={() => setOfflineQueueCount(getTotalOfflineQueueCount())}
            onOpenStudentProfile={(id) => {
              setSelectedStudentId(id);
              navigateTo('student_profile');
            }}
            notify={notify}
          />
        ) : activePage === 'today_attendance' ? (
          <TodayAttendancePage
            user={currentUser}
            refreshTick={refreshTick}
            onOpenStudentProfile={(id) => {
              setSelectedStudentId(id);
              navigateTo('student_profile');
            }}
            onBack={pageHistory.length > 0 ? goBack : undefined}
            notify={notify}
          />
        ) : activePage === 'staff_attendance' ? (
          <StaffAttendancePage
            user={currentUser}
            refreshTick={refreshTick}
            isOffline={isOffline}
            onOfflineQueueChange={() => setOfflineQueueCount(getTotalOfflineQueueCount())}
            onOpenPrintStaffCards={() => {
              setPrintCardsTab('staff_badges');
              setPageHistory((hist) => [...hist.slice(-15), 'staff_attendance']);
              setActivePage('print_cards');
            }}
            notify={notify}
          />
        ) : activePage === 'notes' ? (
          <NotesPage
            user={currentUser}
            refreshTick={refreshTick}
            isOffline={isOffline}
            onOfflineQueueChange={() => setOfflineQueueCount(getTotalOfflineQueueCount())}
            notify={notify}
          />
        ) : activePage === 'credits' ? (
          <CreditsPage
            refreshTick={refreshTick}
            isOffline={isOffline}
            onOfflineQueueChange={() => setOfflineQueueCount(getTotalOfflineQueueCount())}
            notify={notify}
          />
        ) : activePage === 'teachers' ? (
          <TeachersPage
            user={currentUser}
            refreshTick={refreshTick}
            onOpenTeacher={(id) => {
              setSelectedTeacherId(id);
              navigateTo('teacher_profile');
            }}
          />
        ) : activePage === 'teacher_profile' && selectedTeacherId ? (
          <TeacherProfilePage
            teacherId={selectedTeacherId}
            user={currentUser}
            refreshTick={refreshTick}
            onBack={() => (pageHistory.length > 0 ? goBack() : navigateTo('teachers'))}
            notify={notify}
          />
        ) : activePage === 'daily_revenue' ? (
          <DailyRevenuePage user={currentUser} refreshTick={refreshTick} notify={notify} />
        ) : activePage === 'print_cards' ? (
          <PrintCardsPage user={currentUser} initialTab={printCardsTab} notify={notify} />
        ) : activePage === 'admin_finance' ? (
          <AdminFinancePage
            refreshTick={refreshTick}
            onForceLogout={() => {
              setAuthToken(null);
              setCurrentUser(null);
              loadAuthStatus();
            }}
            notify={notify}
          />
        ) : null}
      </AppLayout>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}
