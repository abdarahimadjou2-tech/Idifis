import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Barcode, Save } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { isValidAlgerianPhone } from '../shared/rules';
import {
  GroupItem,
  LEVELS,
  Level,
  PackageItem,
  Student,
  Subject,
} from '../shared/types';

interface CatalogData {
  subjects: Subject[];
  packages: PackageItem[];
  groups: GroupItem[];
}

interface RegisterStudentPageProps {
  refreshTick: number;
  notify: (type: 'success' | 'error', msg: string) => void;
  onSuccessGoProfile?: (studentId: number) => void;
}

export function RegisterStudentPage({
  refreshTick,
  notify,
}: RegisterStudentPageProps) {
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [catalog, setCatalog] = useState<CatalogData>({ subjects: [], packages: [], groups: [] });
  const [students, setStudents] = useState<Student[]>([]);

  // Form fields
  const [fullName, setFullName] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [level, setLevel] = useState<Level>('3AS');
  const [existingStudentId, setExistingStudentId] = useState<number>(0);
  const [packageId, setPackageId] = useState<number>(0);
  const [paidAmount, setPaidAmount] = useState<string>('');
  const [groupId, setGroupId] = useState<number>(0);
  const [barcode, setBarcode] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const loadFormDeps = useCallback(async () => {
    try {
      const [cat, studs] = await Promise.all([
        apiRequest<CatalogData>('/api/catalog'),
        apiRequest<Student[]>('/api/students'),
      ]);
      setCatalog(cat);
      setStudents(studs);
      if (studs.length > 0 && !studs.some((s) => s.id === existingStudentId)) {
        setExistingStudentId(studs[0].id);
      }
    } catch {
      // handled gracefully
    }
  }, [existingStudentId]);

  useEffect(() => {
    loadFormDeps();
  }, [loadFormDeps, refreshTick]);

  const packageOptions = useMemo(() => {
    const subjMap = new Map(catalog.subjects.map((s) => [s.id, s]));
    return catalog.packages.map((p) => {
      const subj = subjMap.get(p.subjectId);
      return {
        pkg: p,
        subject: subj,
        label: `${subj?.name ?? ''} (${subj?.level ?? ''}) — ${p.name} — ${p.price} دج`,
      };
    });
  }, [catalog]);

  const selectedPkgObj = useMemo(
    () => catalog.packages.find((p) => p.id === packageId) ?? null,
    [catalog.packages, packageId]
  );

  const filteredGroups = useMemo(() => {
    if (!selectedPkgObj) return [];
    return catalog.groups.filter((g) => g.subjectId === selectedPkgObj.subjectId);
  }, [catalog.groups, selectedPkgObj]);

  const selectedExistingStudent = useMemo(
    () => students.find((s) => s.id === existingStudentId) ?? null,
    [students, existingStudentId]
  );

  useEffect(() => {
    setGroupId(0);
    if (selectedPkgObj && paidAmount === '') {
      setPaidAmount(String(selectedPkgObj.price));
    }
  }, [selectedPkgObj]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (mode === 'new') {
      if (!fullName.trim()) {
        setErrorMsg('أدخل اسم التلميذ كاملا');
        return;
      }
      if (!isValidAlgerianPhone(parentPhone)) {
        setErrorMsg('رقم ولي الأمر إجباري (مثال: 0661234567)');
        return;
      }
    } else if (!existingStudentId) {
      setErrorMsg('اختر التلميذ المسجل');
      return;
    }

    if (!packageId) {
      setErrorMsg('اختر الباقة');
      return;
    }

    if (!barcode.trim()) {
      setErrorMsg('امسح بطاقة الباركود');
      return;
    }

    setBusy(true);
    try {
      await apiRequest('/api/enrollments', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          studentId: mode === 'existing' ? existingStudentId : undefined,
          fullName: mode === 'new' ? fullName.trim() : undefined,
          parentPhone: mode === 'new' ? parentPhone.trim() : undefined,
          level: mode === 'new' ? level : undefined,
          packageId,
          groupId: groupId || null,
          paidAmount: Number(paidAmount || 0),
          barcode: barcode.trim(),
        }),
      });
      notify('success', 'تم حفظ التسجيل وربط البطاقة بنجاح');
      setFullName('');
      setParentPhone('');
      setBarcode('');
      setPackageId(0);
      setPaidAmount('');
      setGroupId(0);
      await loadFormDeps();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر حفظ التسجيل';
      setErrorMsg(msg);
      notify('error', msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">تسجيل تلميذ / إضافة مادة</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          املأ المعلومات ثم امسح البطاقة المطبوعة بجهاز الباركود
        </p>
      </div>

      {/* Mode toggle */}
      <div className="inline-flex p-1 bg-blue-50 rounded-xl border border-blue-100">
        <button
          type="button"
          onClick={() => {
            setMode('new');
            setErrorMsg('');
          }}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
            mode === 'new' ? 'bg-[#1d4ed8] text-white shadow-sm' : 'text-slate-700 hover:text-blue-900'
          }`}
        >
          تلميذ جديد
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('existing');
            setErrorMsg('');
          }}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
            mode === 'existing'
              ? 'bg-[#1d4ed8] text-white shadow-sm'
              : 'text-slate-700 hover:text-blue-900'
          }`}
        >
          تلميذ مسجل (إضافة مادة)
        </button>
      </div>

      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl border border-blue-100 p-6 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)] space-y-5"
      >
        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm font-semibold">
            {errorMsg}
          </div>
        )}

        {mode === 'new' ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-1">
              <label htmlFor="reg-fullname" className="block text-sm font-semibold text-slate-700 mb-1.5">
                اسم التلميذ *
              </label>
              <input
                id="reg-fullname"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="الاسم واللقب"
                className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm"
              />
            </div>

            <div>
              <label htmlFor="reg-phone" className="block text-sm font-semibold text-slate-700 mb-1.5">
                رقم ولي الأمر *
              </label>
              <input
                id="reg-phone"
                type="text"
                inputMode="numeric"
                dir="ltr"
                maxLength={10}
                value={parentPhone}
                onChange={(e) => setParentPhone(e.target.value.replace(/\D/g, ''))}
                placeholder="0661234567"
                className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="reg-level" className="block text-sm font-semibold text-slate-700 mb-1.5">
                المستوى *
              </label>
              <select
                id="reg-level"
                value={level}
                onChange={(e) => setLevel(e.target.value as Level)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm"
              >
                {LEVELS.map((lv) => (
                  <option key={lv} value={lv}>
                    {lv}
                  </option>
                ))}
              </select>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <label htmlFor="reg-existing" className="block text-sm font-semibold text-slate-700">
              التلميذ
            </label>
            <select
              id="reg-existing"
              value={existingStudentId}
              onChange={(e) => setExistingStudentId(Number(e.target.value))}
              className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm"
            >
              {students.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.fullName} — {st.level} ({st.parentPhone})
                </option>
              ))}
            </select>
            {selectedExistingStudent && (
              <div className="text-xs font-medium text-blue-800 bg-blue-50 border border-blue-100 rounded-xl px-3.5 py-2">
                لإضافة مادة على نفس البطاقة: امسح بطاقة التلميذ الحالية — (
                <span className="tabular-nums font-bold" dir="ltr">
                  {selectedExistingStudent.cards[0] ?? 'لا توجد بطاقة'}
                </span>
                )
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <label htmlFor="reg-pkg" className="block text-sm font-semibold text-slate-700 mb-1.5">
              المادة والباقة *
            </label>
            <select
              id="reg-pkg"
              value={packageId}
              onChange={(e) => {
                const val = Number(e.target.value);
                setPackageId(val);
                const found = catalog.packages.find((p) => p.id === val);
                if (found) setPaidAmount(String(found.price));
              }}
              className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm"
            >
              <option value={0}>اختر المادة والباقة...</option>
              {packageOptions.map((opt) => (
                <option key={opt.pkg.id} value={opt.pkg.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="reg-paid" className="block text-sm font-semibold text-slate-700 mb-1.5">
              المبلغ المدفوع (دج)
            </label>
            <input
              id="reg-paid"
              type="number"
              min={0}
              max={selectedPkgObj?.price ?? undefined}
              value={paidAmount}
              onChange={(e) => setPaidAmount(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm tabular-nums"
            />
          </div>
        </div>

        <div>
          <label htmlFor="reg-group" className="block text-sm font-semibold text-slate-700 mb-1.5">
            القسم (الفوج)
          </label>
          <select
            id="reg-group"
            value={groupId}
            onChange={(e) => setGroupId(Number(e.target.value))}
            className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm"
          >
            <option value={0}>بدون قسم</option>
            {filteredGroups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({g.timeHHMM})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="reg-barcode" className="block text-sm font-semibold text-slate-700 mb-1.5">
            امسح الباركود للربط *
          </label>
          <div className="relative">
            <Barcode className="w-5 h-5 text-blue-600 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="reg-barcode"
              type="text"
              dir="ltr"
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              placeholder="انقر هنا ثم امسح البطاقة"
              className="w-full pr-11 pl-4 py-3.5 rounded-xl border-2 border-blue-300 bg-blue-50/40 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 text-base font-bold text-center tabular-nums"
            />
          </div>
        </div>

        <div className="pt-2">
          <button
            type="submit"
            disabled={busy}
            className="w-full sm:w-auto px-6 py-3 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-bold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            <span>حفظ وربط البطاقة</span>
          </button>
        </div>
      </form>
    </div>
  );
}
