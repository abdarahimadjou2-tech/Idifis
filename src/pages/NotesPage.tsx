import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Check,
  ClipboardList,
  Clock,
  Pencil,
  PlusCircle,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, enqueueOfflineMutation, isNetworkError } from '../lib/api';
import { formatArabicDateTime, OBSERVER_NOTE_INTERVAL_MS } from '../shared/rules';
import {
  ARABIC_DAYS,
  GroupItem,
  ObserverNote,
  ObserverNoteCategory,
  ObserverNoteQuotaStatus,
  Student,
  Subject,
  TwoHourPaymentsSummary,
  UserPublic,
} from '../shared/types';

interface NotesPageProps {
  user: UserPublic;
  refreshTick: number;
  isOffline: boolean;
  onOfflineQueueChange: () => void;
  notify: (type: 'success' | 'error', msg: string) => void;
}

export function NotesPage({
  user,
  refreshTick,
  isOffline,
  onOfflineQueueChange,
  notify,
}: NotesPageProps) {
  const [notes, setNotes] = useState<ObserverNote[]>([]);
  const [quota, setQuota] = useState<ObserverNoteQuotaStatus | null>(null);
  const [twoHourPayments, setTwoHourPayments] = useState<TwoHourPaymentsSummary | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [groups, setGroups] = useState<GroupItem[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);

  const [category, setCategory] = useState<ObserverNoteCategory>('general');
  const [studentId, setStudentId] = useState<number>(0);
  const [studentSearch, setStudentSearch] = useState('');
  const [groupId, setGroupId] = useState<number>(0);
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [filterCategory, setFilterCategory] = useState<'all' | ObserverNoteCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editBusy, setEditBusy] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [notesRes, studsRes, catRes, twoHourRes] = await Promise.all([
        apiRequest<{ notes: ObserverNote[]; quota: ObserverNoteQuotaStatus }>('/api/notes'),
        apiRequest<Student[]>('/api/students'),
        apiRequest<{ groups: GroupItem[]; subjects: Subject[] }>('/api/catalog'),
        apiRequest<TwoHourPaymentsSummary>('/api/payments/two-hours'),
      ]);
      setNotes(notesRes.notes);
      setQuota(notesRes.quota);
      setStudents(studsRes);
      setGroups(catRes.groups);
      setSubjects(catRes.subjects);
      setTwoHourPayments(twoHourRes);
      if (studsRes.length > 0 && !studsRes.some((s) => s.id === studentId)) {
        setStudentId(studsRes[0].id);
      }
      if (catRes.groups.length > 0 && !catRes.groups.some((g) => g.id === groupId)) {
        setGroupId(catRes.groups[0].id);
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تحميل الملاحظات');
    }
  }, [groupId, notify, studentId]);

  useEffect(() => {
    loadAll();
  }, [loadAll, refreshTick]);

  const subjectsMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  const filteredStudentsForSelect = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) => s.fullName.toLowerCase().includes(q) || s.parentPhone.includes(q)
    );
  }, [students, studentSearch]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notes.filter((n) => {
      if (filterCategory !== 'all' && n.category !== filterCategory) return false;
      if (!q) return true;
      return (
        n.content.toLowerCase().includes(q) ||
        n.authorName.toLowerCase().includes(q) ||
        (n.studentName && n.studentName.toLowerCase().includes(q)) ||
        (n.groupName && n.groupName.toLowerCase().includes(q))
      );
    });
  }, [notes, filterCategory, searchQuery]);

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) {
      notify('error', 'أدخل نص الملاحظة');
      return;
    }
    const payload = {
      category,
      content: content.trim(),
      studentId: category === 'student' ? studentId || null : null,
      groupId: category === 'group' ? groupId || null : null,
    };

    if (isOffline || !navigator.onLine) {
      enqueueOfflineMutation({
        id: crypto.randomUUID(),
        path: '/api/notes',
        method: 'POST',
        body: payload,
        label: 'ملاحظة مراقب',
        queuedAt: new Date().toISOString(),
      });
      onOfflineQueueChange();
      setContent('');
      notify('success', 'تم حفظ الملاحظة محلياً وسيتم إرسالها تلقائياً عند عودة الاتصال');
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest('/api/notes', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setContent('');
      notify('success', 'تم حفظ الملاحظة بنجاح');
      await loadAll();
    } catch (err) {
      if (isNetworkError(err)) {
        enqueueOfflineMutation({
          id: crypto.randomUUID(),
          path: '/api/notes',
          method: 'POST',
          body: payload,
          label: 'ملاحظة مراقب',
          queuedAt: new Date().toISOString(),
        });
        onOfflineQueueChange();
        setContent('');
        notify('success', 'انقطع الاتصال — حُفظت الملاحظة محلياً وستُرسل تلقائياً');
      } else {
        notify('error', err instanceof Error ? err.message : 'تعذر إضافة الملاحظة');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const canEditNote = (note: ObserverNote) => {
    if (user.role === 'director') return true;
    if (note.authorId !== user.id) return false;
    return Date.now() - new Date(note.createdAt).getTime() <= OBSERVER_NOTE_INTERVAL_MS;
  };

  const canDeleteNote = (note: ObserverNote) => {
    return user.role === 'director' || note.authorId === user.id;
  };

  const handleSaveEdit = async (noteId: number) => {
    if (!editContent.trim()) {
      notify('error', 'أدخل نص الملاحظة');
      return;
    }
    setEditBusy(true);
    try {
      await apiRequest(`/api/notes/${noteId}`, {
        method: 'PATCH',
        body: JSON.stringify({ content: editContent.trim() }),
      });
      setEditingNoteId(null);
      setEditContent('');
      notify('success', 'تم تحديث الملاحظة');
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تعديل الملاحظة');
    } finally {
      setEditBusy(false);
    }
  };

  const handleDeleteNote = async (noteId: number) => {
    try {
      await apiRequest(`/api/notes/${noteId}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      notify('success', 'تم حذف الملاحظة');
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حذف الملاحظة');
    }
  };

  const canAddNow = user.role === 'director' || quota?.canCreateNow !== false;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <ClipboardList className="w-7 h-7 text-[#1d4ed8]" />
            <span>ملاحظات المراقبين</span>
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            يستطيع المراقب إضافة ملاحظة كل ساعتين حول التلاميذ أو الأفواج أو سير الحصص
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {twoHourPayments && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 flex items-center gap-2.5 text-sm shadow-sm">
              <Banknote className="w-4 h-4 text-emerald-700 shrink-0" />
              <div>
                <div className="text-[11px] text-emerald-800">إجمالي مدفوعات الساعتين</div>
                <div className="font-bold text-emerald-900 tabular-nums">
                  {twoHourPayments.totalAmount.toLocaleString('fr-DZ')} دج ({twoHourPayments.paymentsCount})
                </div>
              </div>
            </div>
          )}

          {quota && (
            <div className="bg-white border border-blue-200 rounded-xl px-4 py-2.5 flex items-center gap-2.5 text-sm shadow-sm">
              <Clock className="w-4 h-4 text-[#1d4ed8] shrink-0" />
              <div>
                <div className="text-[11px] text-slate-500">الفترة الحالية (كل ساعتين)</div>
                <div className="font-bold text-slate-900 tabular-nums" dir="ltr">
                  {quota.currentPeriodLabel}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Cooldown / Status Banner */}
      {quota && (
        <div
          className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
            user.role === 'director'
              ? 'bg-blue-50 border-blue-200 text-blue-950'
              : quota.canCreateNow
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : 'bg-amber-50 border-amber-300 text-amber-950'
          }`}
        >
          <div className="text-sm font-semibold">
            {user.role === 'director' ? (
              <span>وضع المدير: يمكنك متابعة جميع الملاحظات وإضافة أو تعديل أي ملاحظة في أي وقت.</span>
            ) : quota.canCreateNow ? (
              <span>متاح الآن: يمكنك إضافة ملاحظة جديدة لهذه الفترة ({quota.currentPeriodLabel}).</span>
            ) : (
              <span className="tabular-nums">
                تم تسجيل ملاحظتك لهذه الفترة — يمكنك إضافة ملاحظة جديدة بعد{' '}
                <strong>{quota.cooldownMinutesRemaining} دقيقة</strong> (أو تعديل ملاحظتك الحالية في القائمة أدناه).
              </span>
            )}
          </div>
        </div>
      )}

      {/* Add Note Form */}
      {canAddNow && (
        <section className="bg-white rounded-2xl border border-blue-100 p-6 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
          <h2 className="font-display text-lg font-bold text-slate-900 mb-4 flex items-center gap-2">
            <PlusCircle className="w-5 h-5 text-[#1d4ed8]" />
            <span>إضافة ملاحظة جديدة</span>
          </h2>

          <form onSubmit={handleCreateNote} className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'general', label: 'ملاحظة عامة' },
                  { id: 'student', label: 'ملاحظة حول تلميذ' },
                  { id: 'group', label: 'ملاحظة حول فوج / حصة' },
                ] as const
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold border transition-colors ${
                    category === cat.id
                      ? 'bg-[#1d4ed8] text-white border-[#1d4ed8]'
                      : 'bg-blue-50/70 text-slate-700 border-blue-200 hover:bg-blue-100'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {category === 'student' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-blue-50/50 p-3.5 rounded-xl border border-blue-100">
                <div>
                  <label htmlFor="note-student-search" className="block text-xs font-semibold text-slate-600 mb-1">
                    تصفية التلاميذ
                  </label>
                  <input
                    id="note-student-search"
                    type="text"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="اكتب اسم التلميذ..."
                    className="w-full px-3 py-2 rounded-xl border border-blue-200 bg-white text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="note-student-select" className="block text-xs font-semibold text-slate-600 mb-1">
                    التلميذ المعني
                  </label>
                  <select
                    id="note-student-select"
                    value={studentId}
                    onChange={(e) => setStudentId(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-blue-200 bg-white text-sm"
                  >
                    {filteredStudentsForSelect.length === 0 ? (
                      <option value={0}>لا يوجد تلاميذ</option>
                    ) : (
                      filteredStudentsForSelect.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.fullName} ({s.level})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>
            )}

            {category === 'group' && (
              <div className="bg-blue-50/50 p-3.5 rounded-xl border border-blue-100">
                <label htmlFor="note-group-select" className="block text-xs font-semibold text-slate-600 mb-1">
                  الفوج أو الحصة المعنية
                </label>
                <select
                  id="note-group-select"
                  value={groupId}
                  onChange={(e) => setGroupId(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl border border-blue-200 bg-white text-sm"
                >
                  {groups.length === 0 ? (
                    <option value={0}>لا توجد أفواج مسجلة</option>
                  ) : (
                    groups.map((g) => {
                      const subj = subjectsMap.get(g.subjectId);
                      return (
                        <option key={g.id} value={g.id}>
                          {subj ? `${subj.name} (${subj.level}) — ` : ''}
                          {g.name} ({ARABIC_DAYS[g.dayOfWeek]} {g.timeHHMM})
                        </option>
                      );
                    })
                  )}
                </select>
              </div>
            )}

            <div>
              <label htmlFor="note-content" className="block text-sm font-semibold text-slate-700 mb-1.5">
                نص الملاحظة
              </label>
              <textarea
                id="note-content"
                rows={3}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="اكتب ملاحظتك حول التلميذ أو الحصة أو سير العمل في المدرسة…"
                className="w-full px-4 py-3 rounded-xl border border-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm"
                required
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting || !content.trim()}
                className="px-6 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-bold text-sm transition-colors disabled:opacity-50"
              >
                {submitting ? 'جارٍ الحفظ…' : 'حفظ الملاحظة'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Notes List */}
      <section className="bg-white rounded-2xl border border-blue-100 p-6 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-slate-900">
            سجل الملاحظات ({filteredNotes.length})
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث في الملاحظات…"
                className="pr-9 pl-3 py-1.5 rounded-xl border border-blue-200 text-xs focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-blue-50 rounded-xl border border-blue-100">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'general', label: 'عامة' },
                  { id: 'student', label: 'تلاميذ' },
                  { id: 'group', label: 'أفواج' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterCategory(tab.id)}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    filterCategory === tab.id
                      ? 'bg-white text-blue-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredNotes.length === 0 ? (
          <div className="text-sm text-slate-500 py-10 text-center">
            لا توجد ملاحظات مسجلة حاليا.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredNotes.map((note) => {
              const isEditing = editingNoteId === note.id;
              const isConfirmingDelete = confirmDeleteId === note.id;
              return (
                <article
                  key={note.id}
                  className="rounded-xl border border-blue-100 bg-blue-50/30 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold text-slate-900">{note.authorName}</span>
                      <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 font-semibold">
                        {note.authorRole === 'director' ? 'مدير' : 'مراقب'}
                      </span>
                      <span
                        className="px-2 py-0.5 rounded-md bg-white border border-blue-200 text-slate-700 font-semibold tabular-nums"
                        dir="ltr"
                      >
                        {note.periodLabel}
                      </span>
                      {note.category === 'student' && note.studentName && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-semibold">
                          تلميذ: {note.studentName}
                        </span>
                      )}
                      {note.category === 'group' && note.groupName && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 font-semibold">
                          فوج: {note.groupName}
                        </span>
                      )}
                      {note.category === 'general' && (
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold">
                          عامة
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="tabular-nums">{formatArabicDateTime(note.createdAt)}</span>
                      {note.updatedAt !== note.createdAt && (
                        <span className="text-[11px] text-blue-700 font-semibold">(معدّلة)</span>
                      )}
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="space-y-2 pt-1">
                      <textarea
                        rows={3}
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-blue-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={editBusy}
                          onClick={() => handleSaveEdit(note.id)}
                          className="px-3 py-1.5 rounded-lg bg-[#1d4ed8] hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>حفظ التعديل</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNoteId(null);
                            setEditContent('');
                          }}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>إلغاء</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-slate-800 whitespace-pre-line leading-relaxed">
                      {note.content}
                    </p>
                  )}

                  {!isEditing && (canEditNote(note) || canDeleteNote(note)) && (
                    <div className="flex items-center justify-end gap-2 pt-1 border-t border-blue-100/70">
                      {canEditNote(note) && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNoteId(note.id);
                            setEditContent(note.content);
                          }}
                          className="px-2.5 py-1 rounded-lg text-xs font-semibold text-blue-700 hover:bg-blue-100 flex items-center gap-1"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>تعديل</span>
                        </button>
                      )}
                      {canDeleteNote(note) &&
                        (isConfirmingDelete ? (
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs text-red-700 font-semibold">تأكيد الحذف؟</span>
                            <button
                              type="button"
                              onClick={() => handleDeleteNote(note.id)}
                              className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                            >
                              حذف
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-semibold"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(note.id)}
                            className="px-2.5 py-1 rounded-lg text-xs font-semibold text-red-600 hover:bg-red-50 flex items-center gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>حذف</span>
                          </button>
                        ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
