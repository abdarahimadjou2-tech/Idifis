import React, { useCallback, useEffect, useState } from 'react';
import { Camera, KeyRound, Laptop, RefreshCw, ScanLine, Shield, Wifi } from 'lucide-react';
import {
  apiRequest,
  getObserverDeviceConfig,
  saveObserverDeviceConfig,
  setAuthToken,
} from '../lib/api';
import { parseObserverScanPayload } from '../shared/rules';
import { UserPublic } from '../shared/types';
import { TopCreditStrip } from './AppLayout';
import { CameraQrModal } from './CameraQrModal';
import { PWAInstallButton } from './PWAInstallButton';
import { SchoolLogo } from './SchoolLogo';

interface AuthScreensProps {
  needsSetup: boolean;
  users: UserPublic[];
  onAuthenticated: (user: UserPublic) => void;
  onRefreshStatus: () => Promise<void>;
  notify: (type: 'success' | 'error', msg: string) => void;
}

export function AuthScreens({
  needsSetup,
  users,
  onAuthenticated,
  onRefreshStatus,
  notify,
}: AuthScreensProps) {
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<number>(users[0]?.id ?? 0);
  const [busy, setBusy] = useState(false);

  // Observer LAN pairing state
  const [showObserverPairing, setShowObserverPairing] = useState(false);
  const [serverUrl, setServerUrl] = useState(() => getObserverDeviceConfig()?.serverUrl ?? '');
  const [pairingCode, setPairingCode] = useState('');
  const [deviceName, setDeviceName] = useState('جهاز مراقب - الاستقبال');
  const [discoveredServers, setDiscoveredServers] = useState<Array<{ name: string; url: string }>>([]);
  const [searchingMdns, setSearchingMdns] = useState(false);
  const [pairedDevice, setPairedDevice] = useState(() => getObserverDeviceConfig());
  const [scanCodeInput, setScanCodeInput] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);

  useEffect(() => {
    if (users.length > 0 && !users.some((u) => u.id === selectedUserId)) {
      setSelectedUserId(users[0].id);
    }
  }, [users, selectedUserId]);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      notify('error', 'أدخل اسم المدير كاملا');
      return;
    }
    if (!/^\d{4,}$/.test(pin.trim())) {
      notify('error', 'الرمز السري يجب أن يتكون من 4 أرقام على الأقل');
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest<{ user: UserPublic; token: string }>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), pin: pin.trim() }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
      notify('success', 'تم إنشاء حساب المدير الرئيسي بنجاح');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إنشاء الحساب');
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUserId) {
      notify('error', 'اختر المستخدم');
      return;
    }
    if (!/^\d+$/.test(pin.trim())) {
      notify('error', 'أدخل الرمز السري (أرقام فقط)');
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest<{ user: UserPublic; token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ userId: selectedUserId, pin: pin.trim() }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'الرمز السري غير صحيح');
    } finally {
      setBusy(false);
    }
  };

  const handleDiscoverMdns = async () => {
    setSearchingMdns(true);
    try {
      const desktop = (
        window as unknown as {
          edificeDesktop?: { discoverServers?: () => Promise<Array<{ name: string; url: string }>> };
        }
      ).edificeDesktop;
      if (desktop?.discoverServers) {
        const list = await desktop.discoverServers();
        setDiscoveredServers(list);
        if (list.length > 0 && !serverUrl) {
          setServerUrl(list[0].url);
        }
      } else {
        setDiscoveredServers([{ name: 'الخادم المحلي الحالي', url: window.location.origin }]);
        if (!serverUrl) setServerUrl(window.location.origin);
      }
    } finally {
      setSearchingMdns(false);
    }
  };

  const handlePairObserver = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetBase = serverUrl.trim() || window.location.origin;
    if (!/^\d{6}$/.test(pairingCode.trim())) {
      notify('error', 'أدخل رمز الاقتران المكون من 6 أرقام');
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest<{ deviceId: string; deviceToken: string }>(
        '/api/devices/pair',
        {
          method: 'POST',
          body: JSON.stringify({ code: pairingCode.trim(), deviceName: deviceName.trim() }),
        },
        targetBase
      );
      const cfg = {
        serverUrl: targetBase === window.location.origin ? '' : targetBase,
        deviceId: res.deviceId,
        deviceToken: res.deviceToken,
        deviceName: deviceName.trim() || 'جهاز مراقب',
      };
      saveObserverDeviceConfig(cfg);
      setPairedDevice(cfg);
      const desktop = (
        window as unknown as {
          edificeDesktop?: { setMode?: (c: { mode: 'director' | 'observer'; serverUrl?: string }) => Promise<void> };
        }
      ).edificeDesktop;
      if (desktop?.setMode) {
        await desktop.setMode({ mode: 'observer', serverUrl: targetBase });
      }
      await onRefreshStatus();
      setShowObserverPairing(false);
      notify('success', 'تم ربط جهاز المراقب بخادم المدير بنجاح');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'فشل الاقتران بجهاز المدير');
    } finally {
      setBusy(false);
    }
  };

  const handleUnpair = () => {
    saveObserverDeviceConfig(null);
    setPairedDevice(null);
    onRefreshStatus();
  };

  const handleSmartScanPayload = useCallback(
    async (rawPayload: string) => {
      const action = parseObserverScanPayload(rawPayload);
      if (!action) {
        notify('error', 'الباركود أو رمز QR غير صالح — امسح الرمز الظاهر على شاشة المدير');
        return;
      }

      setBusy(true);
      try {
        if (action.kind === 'login') {
          const res = await apiRequest<{ user: UserPublic; token: string }>(
            '/api/auth/barcode-login',
            {
              method: 'POST',
              body: JSON.stringify({ badgeCode: action.badgeCode }),
            }
          );
          setAuthToken(res.token);
          setScanCodeInput('');
          onAuthenticated(res.user);
          notify('success', `مرحبا ${res.user.name} — تم الدخول السريع بنجاح`);
          return;
        }

        // Pair device first (either 'pair' or 'pair_and_login')
        const targetBase = action.serverUrl.replace(/\/+$/, '');
        const existingCfg = getObserverDeviceConfig();
        const existingTarget = existingCfg?.serverUrl || window.location.origin;

        if (!existingCfg || existingTarget !== targetBase) {
          const paired = await apiRequest<{ deviceId: string; deviceToken: string }>(
            '/api/devices/pair',
            {
              method: 'POST',
              body: JSON.stringify({
                code: action.pairingCode,
                deviceName: deviceName.trim() || 'جهاز مراقب',
              }),
            },
            targetBase
          );
          const cfg = {
            serverUrl: targetBase === window.location.origin ? '' : targetBase,
            deviceId: paired.deviceId,
            deviceToken: paired.deviceToken,
            deviceName: deviceName.trim() || 'جهاز مراقب',
          };
          saveObserverDeviceConfig(cfg);
          setPairedDevice(cfg);
        }

        if (action.kind === 'pair_and_login') {
          const loginRes = await apiRequest<{ user: UserPublic; token: string }>(
            '/api/auth/barcode-login',
            {
              method: 'POST',
              body: JSON.stringify({ badgeCode: action.badgeCode }),
            },
            targetBase
          );
          setAuthToken(loginRes.token);
          setScanCodeInput('');
          setShowObserverPairing(false);
          onAuthenticated(loginRes.user);
          notify('success', `تم الربط والدخول المباشر لحساب ${loginRes.user.name}`);
          return;
        }

        const desktop = (
          window as unknown as {
            edificeDesktop?: { setMode?: (c: { mode: 'director' | 'observer'; serverUrl?: string }) => Promise<void> };
          }
        ).edificeDesktop;
        if (desktop?.setMode) {
          await desktop.setMode({ mode: 'observer', serverUrl: targetBase });
        }
        await onRefreshStatus();
        setScanCodeInput('');
        setShowObserverPairing(false);
        notify('success', 'تم ربط جهاز المراقب بخادم المدير فورا بنجاح');
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'تعذر إتمام الربط أو الدخول بالباركود');
      } finally {
        setBusy(false);
      }
    },
    [deviceName, notify, onAuthenticated, onRefreshStatus]
  );

  const handleQuickScanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scanCodeInput.trim()) return;
    await handleSmartScanPayload(scanCodeInput);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#f4f7fc]">
      <TopCreditStrip />
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white rounded-2xl border border-blue-100 shadow-[0_6px_30px_-8px_rgba(29,78,216,0.14)] p-8">
          <div className="flex flex-col items-center text-center mb-6">
            <SchoolLogo size="lg" />
            <h1 className="font-display text-2xl font-bold text-slate-900 mt-4">
              مدرسة إيديفيس الأخضرية
            </h1>
            <p className="text-xs font-semibold tracking-wider text-blue-700 mt-0.5">
              ECOLE EDIFICE LAKHDARIA
            </p>
            <div className="mt-3">
              <PWAInstallButton />
            </div>
          </div>

          {showObserverPairing ? (
            <div key="pairing-view" className="space-y-4">
              <div className="bg-blue-50 border border-blue-100 rounded-xl p-3 text-sm text-blue-950">
                ربط هذا الجهاز كـ <strong>جهاز مراقب</strong> عبر الشبكة المحلية بدون إنترنت.
              </div>

              <form
                onSubmit={handleQuickScanSubmit}
                className="bg-blue-50/70 border border-blue-200 rounded-xl p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="pair-scan-input"
                    className="text-xs font-bold text-blue-950 flex items-center gap-1.5"
                  >
                    <ScanLine className="w-4 h-4 text-blue-700 shrink-0" />
                    <span>ربط ودخول فوري بالباركود أو QR</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setCameraOpen(true)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-blue-800 hover:bg-blue-50 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>مسح بالكاميرا</span>
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    id="pair-scan-input"
                    type="text"
                    dir="auto"
                    value={scanCodeInput}
                    onChange={(e) => setScanCodeInput(e.target.value)}
                    placeholder="امسح رمز QR أو باركود المراقب هنا"
                    className="flex-1 px-3 py-2 rounded-xl border border-blue-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={busy || !scanCodeInput.trim()}
                    className="px-3.5 py-2 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    تنفيذ
                  </button>
                </div>
              </form>

              <form onSubmit={handlePairObserver} className="space-y-4">

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="obs-server" className="text-sm font-semibold text-slate-700">
                    عنوان جهاز المدير في الشبكة
                  </label>
                  <button
                    type="button"
                    onClick={handleDiscoverMdns}
                    disabled={searchingMdns}
                    className="text-xs font-semibold text-blue-700 hover:text-blue-800 flex items-center gap-1"
                  >
                    <Wifi className="w-3.5 h-3.5" />
                    {searchingMdns ? 'جارٍ البحث…' : 'بحث تلقائي'}
                  </button>
                </div>
                <input
                  id="obs-server"
                  type="text"
                  dir="ltr"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="http://192.168.1.10:3000"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm"
                />
                {discoveredServers.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {discoveredServers.map((srv) => (
                      <button
                        key={srv.url}
                        type="button"
                        onClick={() => setServerUrl(srv.url)}
                        className="text-xs px-2.5 py-1 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 hover:bg-blue-100"
                      >
                        {srv.name} ({srv.url})
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="obs-name" className="block text-sm font-semibold text-slate-700 mb-1.5">
                  اسم هذا الجهاز
                </label>
                <input
                  id="obs-name"
                  type="text"
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm"
                />
              </div>

              <div>
                <label htmlFor="obs-code" className="block text-sm font-semibold text-slate-700 mb-1.5">
                  رمز الاقتران (6 أرقام من شاشة المدير)
                </label>
                <input
                  id="obs-code"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  maxLength={6}
                  value={pairingCode}
                  onChange={(e) => setPairingCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="123456"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-600 text-center text-lg font-bold tracking-widest tabular-nums"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm transition-colors disabled:opacity-60"
                >
                  ربط الجهاز
                </button>
                <button
                  type="button"
                  onClick={() => setShowObserverPairing(false)}
                  className="py-2.5 px-4 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold text-sm"
                >
                  رجوع
                </button>
              </div>
            </form>
            </div>
          ) : needsSetup ? (
            <form key="setup-view" onSubmit={handleSetup} className="space-y-4">
              <div className="bg-blue-50 border border-blue-100 rounded-xl p-3.5 text-center">
                <div className="text-sm font-bold text-blue-950">
                  الإعداد الأول — أنشئ حساب المدير الرئيسي، مرة واحدة فقط
                </div>
              </div>

              <div>
                <label htmlFor="setup-name" className="block text-sm font-semibold text-slate-700 mb-1.5">
                  اسم المدير
                </label>
                <input
                  id="setup-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="مثال: عجو عبد الرحيم"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm"
                  required
                />
              </div>

              <div>
                <label htmlFor="setup-pin" className="block text-sm font-semibold text-slate-700 mb-1.5">
                  الرمز السري (4 أرقام على الأقل)
                </label>
                <input
                  id="setup-pin"
                  type="password"
                  inputMode="numeric"
                  dir="ltr"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="••••"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-600 text-center text-lg tracking-widest tabular-nums"
                  required
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-3 px-4 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-bold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <Shield className="w-4 h-4" />
                <span>إنشاء الحساب والدخول</span>
              </button>

              <div className="pt-3 border-t border-slate-100 text-center">
                <button
                  type="button"
                  onClick={() => setShowObserverPairing(true)}
                  className="text-xs font-semibold text-blue-700 hover:underline inline-flex items-center gap-1.5"
                >
                  <Laptop className="w-3.5 h-3.5" />
                  <span>تشغيل هذا الحاسوب كـ «جهاز مراقب»</span>
                </button>
              </div>
            </form>
          ) : (
            <div key="login-view" className="space-y-4">
              <div className="text-center mb-1">
                <h2 className="font-display text-lg font-bold text-slate-900">تسجيل الدخول</h2>
              </div>

              <form
                onSubmit={handleQuickScanSubmit}
                className="bg-blue-50/70 border border-blue-200 rounded-xl p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="quick-scan-input"
                    className="text-xs font-bold text-blue-950 flex items-center gap-1.5"
                  >
                    <ScanLine className="w-4 h-4 text-blue-700 shrink-0" />
                    <span>دخول سريع للمراقب بالباركود أو QR</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setCameraOpen(true)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-blue-800 hover:bg-blue-50 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>مسح بالكاميرا</span>
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    id="quick-scan-input"
                    type="text"
                    dir="auto"
                    value={scanCodeInput}
                    onChange={(e) => setScanCodeInput(e.target.value)}
                    placeholder="امسح باركود المراقب أو رمز QR هنا"
                    className="flex-1 px-3 py-2 rounded-xl border border-blue-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={busy || !scanCodeInput.trim()}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    دخول فوري
                  </button>
                </div>
              </form>

              <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label htmlFor="login-user" className="block text-sm font-semibold text-slate-700 mb-1.5">
                  المستخدم
                </label>
                <select
                  id="login-user"
                  value={selectedUserId}
                  onChange={(e) => setSelectedUserId(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm font-medium"
                >
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} — {u.role === 'director' ? 'مدير' : 'مراقب'}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="login-pin" className="block text-sm font-semibold text-slate-700 mb-1.5">
                  الرمز السري
                </label>
                <input
                  id="login-pin"
                  type="password"
                  inputMode="numeric"
                  dir="ltr"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="أرقام فقط"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-600 text-center text-lg tracking-widest tabular-nums"
                  required
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-3 px-4 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-bold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <KeyRound className="w-4 h-4" />
                <span>دخول</span>
              </button>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => setShowObserverPairing(true)}
                  className="font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
                >
                  <Laptop className="w-3.5 h-3.5" />
                  <span>{pairedDevice ? `مقترن: ${pairedDevice.deviceName}` : 'ربط جهاز مراقب'}</span>
                </button>
                {pairedDevice ? (
                  <button
                    type="button"
                    onClick={handleUnpair}
                    className="text-red-600 hover:underline font-medium"
                  >
                    إلغاء الربط
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onRefreshStatus()}
                    className="text-slate-500 hover:text-slate-700 inline-flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    تحديث
                  </button>
                )}
              </div>
              </form>
            </div>
          )}
        </div>
      </div>

      <CameraQrModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onDetected={(raw) => {
          setCameraOpen(false);
          setScanCodeInput(raw);
          handleSmartScanPayload(raw);
        }}
      />
    </div>
  );
}
