import React, { useMemo, useState } from 'react';
import {
  Building2,
  CalendarClock,
  CheckCircle2,
  Edit3,
  Plus,
  Power,
  Search,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  CampusRoomRecord,
  CampusRoomType,
  ExamDefenseScheduleItem,
} from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';

interface CampusRoomsDirectoryProps {
  rooms: CampusRoomRecord[];
  schedules: ExamDefenseScheduleItem[];
  canManageRooms: boolean;
  isAr: boolean;
  onRoomMutated: () => Promise<void> | void;
  onBookRoom?: (roomId: string) => void;
}

const ROOM_TYPE_META: Record<CampusRoomType, { ar: string; en: string }> = {
  DEFENSE_HALL: { ar: 'قاعة مناقشة ورسائل', en: 'Defense Hall' },
  LECTURE_HALL: { ar: 'قاعة دراسية / محاضرات', en: 'Lecture Hall' },
  SEMINAR_ROOM: { ar: 'قاعة سمنار علمي', en: 'Seminar Room' },
  LAB: { ar: 'معمل حاسوب / امتحانات', en: 'Computer / Exam Lab' },
  VIRTUAL: { ar: 'قاعة افتراضية (عن بُعد)', en: 'Virtual Hall' },
};

const EQUIPMENT_CATALOG: Array<{ code: string; ar: string; en: string }> = [
  { code: 'PROJECTOR', ar: 'جهاز عرض (Data Show)', en: 'Projector' },
  { code: 'VIDEO_CONF', ar: 'اتصال مرئي للممتحن الخارجي', en: 'Video Conferencing' },
  { code: 'AUDIO_SYSTEM', ar: 'نظام صوتي وميكروفونات', en: 'Audio System' },
  { code: 'LIVE_STREAM', ar: 'بث وأرشفة الجلسة', en: 'Live Stream / Recording' },
  { code: 'WHITEBOARD', ar: 'سبورة ذكية / تفاعلية', en: 'Smart Whiteboard' },
  { code: 'SMART_PODIUM', ar: 'منصة مناقشة مجهزة', en: 'Smart Podium' },
];

export const CampusRoomsDirectory: React.FC<CampusRoomsDirectoryProps> = ({
  rooms,
  schedules,
  canManageRooms,
  isAr,
  onRoomMutated,
  onBookRoom,
}) => {
  const { publicData, apiFetch } = useAuth();

  const [typeFilter, setTypeFilter] = useState<'ALL' | CampusRoomType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<CampusRoomRecord | null>(null);
  const [code, setCode] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [buildingAr, setBuildingAr] = useState('');
  const [buildingEn, setBuildingEn] = useState('');
  const [roomType, setRoomType] = useState<CampusRoomType>('DEFENSE_HALL');
  const [floorLabel, setFloorLabel] = useState('');
  const [collegeId, setCollegeId] = useState('');
  const [capacity, setCapacity] = useState<number>(35);
  const [equipment, setEquipment] = useState<string[]>(['PROJECTOR', 'AUDIO_SYSTEM']);
  const [notes, setNotes] = useState('');

  const [inspectRoomId, setInspectRoomId] = useState<string | null>(null);
  const [inspectDate, setInspectDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const openCreateForm = () => {
    setEditingRoom(null);
    setCode('');
    setNameAr('');
    setNameEn('');
    setBuildingAr('');
    setBuildingEn('');
    setRoomType('DEFENSE_HALL');
    setFloorLabel('');
    setCollegeId('');
    setCapacity(35);
    setEquipment(['PROJECTOR', 'AUDIO_SYSTEM', 'VIDEO_CONF']);
    setNotes('');
    setFeedback(null);
    setFormOpen(true);
  };

  const openEditForm = (rm: CampusRoomRecord) => {
    setEditingRoom(rm);
    setCode(rm.code);
    setNameAr(rm.nameAr);
    setNameEn(rm.nameEn);
    setBuildingAr(rm.buildingAr);
    setBuildingEn(rm.buildingEn);
    setRoomType(rm.roomType);
    setFloorLabel(rm.floorLabel || '');
    setCollegeId(rm.collegeId || '');
    setCapacity(rm.capacity);
    setEquipment(rm.equipment || []);
    setNotes(rm.notes || '');
    setFeedback(null);
    setFormOpen(true);
  };

  const toggleEquipment = (eqCode: string) => {
    setEquipment((prev) =>
      prev.includes(eqCode) ? prev.filter((item) => item !== eqCode) : [...prev, eqCode]
    );
  };

  const handleSaveRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);

    const payload = {
      ...(editingRoom ? {} : { code }),
      nameAr,
      nameEn: nameEn.trim() || undefined,
      buildingAr,
      buildingEn: buildingEn.trim() || undefined,
      roomType,
      floorLabel: floorLabel.trim() || null,
      collegeId: collegeId || null,
      capacity: Number(capacity),
      equipment,
      notes: notes.trim() || null,
      isVirtual: roomType === 'VIRTUAL',
    };

    const res = editingRoom
      ? await apiFetch<{ room: CampusRoomRecord }>(
          `/api/v1/grad-studies/campus-rooms/${encodeURIComponent(editingRoom.id)}`,
          { method: 'PATCH', body: JSON.stringify(payload) }
        )
      : await apiFetch<{ room: CampusRoomRecord }>('/api/v1/grad-studies/campus-rooms', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

    setBusy(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر حفظ بيانات القاعة.' : 'Failed to save room.'),
      });
      return;
    }

    setFormOpen(false);
    setEditingRoom(null);
    setFeedback({
      type: 'ok',
      text: editingRoom
        ? isAr
          ? `تم تحديث بيانات القاعة (${res.data.room.code}) بنجاح.`
          : `Updated room ${res.data.room.code}.`
        : isAr
          ? `تم تسجيل القاعة الجديدة (${res.data.room.code}) في الدليل.`
          : `Registered new room ${res.data.room.code}.`,
    });
    await onRoomMutated();
  };

  const handleToggleActive = async (rm: CampusRoomRecord) => {
    setBusy(true);
    setFeedback(null);
    const res = await apiFetch<{ room: CampusRoomRecord }>(
      `/api/v1/grad-studies/campus-rooms/${encodeURIComponent(rm.id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !rm.isActive }),
      }
    );
    setBusy(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر تغيير حالة تفعيل القاعة.' : 'Failed to update room status.'),
      });
      return;
    }
    setFeedback({
      type: 'ok',
      text: !rm.isActive
        ? isAr
          ? `تم تفعيل القاعة (${rm.code}) وإتاحتها للحجز.`
          : `Room ${rm.code} activated.`
        : isAr
          ? `تم تعطيل القاعة (${rm.code}) مؤقتاً عن الحجوزات الجديدة.`
          : `Room ${rm.code} deactivated.`,
    });
    await onRoomMutated();
  };

  const handleDeleteRoom = async (roomId: string) => {
    setBusy(true);
    setFeedback(null);
    const res = await apiFetch(
      `/api/v1/grad-studies/campus-rooms/${encodeURIComponent(roomId)}`,
      { method: 'DELETE' }
    );
    setBusy(false);
    setConfirmDeleteId(null);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر حذف القاعة.' : 'Failed to delete room.'),
      });
      return;
    }
    setFeedback({
      type: 'ok',
      text: isAr ? 'تم حذف القاعة غير المستخدمة من الدليل.' : 'Room deleted from registry.',
    });
    await onRoomMutated();
  };

  const bookingsByRoomId = useMemo(() => {
    const map = new Map<string, ExamDefenseScheduleItem[]>();
    for (const s of schedules) {
      if (s.status !== 'SCHEDULED') continue;
      const list = map.get(s.roomId) ?? [];
      list.push(s);
      map.set(s.roomId, list);
    }
    return map;
  }, [schedules]);

  const counts = useMemo(() => {
    const defenseCount = rooms.filter((r) => r.roomType === 'DEFENSE_HALL').length;
    const lectureCount = rooms.filter(
      (r) => r.roomType === 'LECTURE_HALL' || r.roomType === 'SEMINAR_ROOM'
    ).length;
    const labVirtualCount = rooms.filter(
      (r) => r.roomType === 'LAB' || r.roomType === 'VIRTUAL'
    ).length;
    const activeCount = rooms.filter((r) => r.isActive).length;
    return {
      total: rooms.length,
      defenseCount,
      lectureCount,
      labVirtualCount,
      activeCount,
    };
  }, [rooms]);

  const filteredRooms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rooms.filter((rm) => {
      if (typeFilter !== 'ALL' && rm.roomType !== typeFilter) return false;
      if (statusFilter === 'ACTIVE' && !rm.isActive) return false;
      if (statusFilter === 'INACTIVE' && rm.isActive) return false;
      if (!q) return true;
      const haystack = [
        rm.code,
        rm.nameAr,
        rm.nameEn,
        rm.buildingAr,
        rm.buildingEn,
        rm.floorLabel || '',
        rm.collegeNameAr || '',
        rm.collegeNameEn || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [rooms, searchQuery, statusFilter, typeFilter]);

  return (
    <div className="space-y-4">
      {/* Header & Summary */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-emerald-800" aria-hidden="true" />
            <span>
              {isAr
                ? 'دليل وإدارة القاعات الدراسية وقاعات المناقشة'
                : 'Classrooms & Defense Halls Directory'}
            </span>
          </h4>
          <p className="text-[11px] text-slate-600 mt-0.5">
            {isAr
              ? 'تصنيف القاعات، السعة الاستيعابية، التجهيزات التقنية، وحالة التوافر اليومي.'
              : 'Manage room classifications, seating capacities, A/V equipment, and daily occupancy.'}
          </p>
        </div>

        {canManageRooms && (
          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-900 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isAr ? 'إضافة قاعة دراسية أو مناقشة' : 'Add Classroom / Defense Hall'}</span>
          </button>
        )}
      </div>

      {/* Category Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] text-slate-500">
            {isAr ? 'قاعات المناقشة (الفايفا)' : 'Defense Halls'}
          </div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-emerald-800">
            {formatNumberEn(counts.defenseCount)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] text-slate-500">
            {isAr ? 'القاعات الدراسية والسمنار' : 'Lecture & Seminar Rooms'}
          </div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
            {formatNumberEn(counts.lectureCount)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] text-slate-500">
            {isAr ? 'المعامل والقاعات الافتراضية' : 'Labs & Virtual Halls'}
          </div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
            {formatNumberEn(counts.labVirtualCount)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] text-slate-500">
            {isAr ? 'القاعات المفعلة للحجز' : 'Active / Total Rooms'}
          </div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
            {formatNumberEn(counts.activeCount)} / {formatNumberEn(counts.total)}
          </div>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Create / Edit Room Form */}
      {formOpen && canManageRooms && (
        <form
          onSubmit={handleSaveRoom}
          className="rounded-lg border border-slate-300 bg-slate-50 p-4 space-y-3.5 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h5 className="font-bold text-slate-900">
              {editingRoom
                ? isAr
                  ? `تعديل بيانات القاعة (${editingRoom.code})`
                  : `Edit Room (${editingRoom.code})`
                : isAr
                  ? 'تسجيل قاعة دراسية أو قاعة مناقشة جديدة'
                  : 'Register Classroom or Defense Hall'}
            </h5>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              aria-label={isAr ? 'إغلاق' : 'Close'}
              className="text-slate-500 hover:text-slate-800"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label htmlFor="room-code-input" className="block font-medium text-slate-700 mb-1">
                {isAr ? 'رمز القاعة' : 'Room Code'}
              </label>
              <input
                id="room-code-input"
                type="text"
                required
                disabled={Boolean(editingRoom)}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="DEF-HALL-02"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono disabled:bg-slate-100"
              />
            </div>

            <div>
              <label htmlFor="room-type-select" className="block font-medium text-slate-700 mb-1">
                {isAr ? 'تصنيف القاعة' : 'Room Category'}
              </label>
              <select
                id="room-type-select"
                value={roomType}
                onChange={(e) => setRoomType(e.target.value as CampusRoomType)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                {(Object.keys(ROOM_TYPE_META) as CampusRoomType[]).map((rt) => (
                  <option key={rt} value={rt}>
                    {isAr ? ROOM_TYPE_META[rt].ar : ROOM_TYPE_META[rt].en}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="room-capacity-input" className="block font-medium text-slate-700 mb-1">
                {isAr ? 'السعة الاستيعابية (مقعد)' : 'Seating Capacity'}
              </label>
              <input
                id="room-capacity-input"
                type="number"
                min={2}
                max={1000}
                required
                value={capacity}
                onChange={(e) => setCapacity(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="room-name-ar-input" className="block font-medium text-slate-700 mb-1">
                {isAr ? 'اسم القاعة (بالعربية)' : 'Room Name (Arabic)'}
              </label>
              <input
                id="room-name-ar-input"
                type="text"
                required
                value={nameAr}
                onChange={(e) => setNameAr(e.target.value)}
                placeholder={isAr ? 'قاعة مناقشات الدراسات العليا...' : 'Arabic name...'}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </div>

            <div>
              <label htmlFor="room-name-en-input" className="block font-medium text-slate-700 mb-1">
                {isAr ? 'اسم القاعة (بالإنجليزية)' : 'Room Name (English)'}
              </label>
              <input
                id="room-name-en-input"
                type="text"
                value={nameEn}
                onChange={(e) => setNameEn(e.target.value)}
                placeholder="Graduate Defense Hall..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </div>

            <div>
              <label htmlFor="room-college-select" className="block font-medium text-slate-700 mb-1">
                {isAr ? 'الكلية التابعة لها (اختياري)' : 'College Scope (Optional)'}
              </label>
              <select
                id="room-college-select"
                value={collegeId}
                onChange={(e) => setCollegeId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                <option value="">
                  {isAr ? 'مشتركة على مستوى الجامعة' : 'University-Wide Shared Room'}
                </option>
                {(publicData?.colleges ?? []).map((col) => (
                  <option key={col.id} value={col.id}>
                    {isAr ? col.name_ar : col.name_en}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="room-building-ar-input" className="block font-medium text-slate-700 mb-1">
                {isAr ? 'المبنى / المجمع (عربي)' : 'Building (Arabic)'}
              </label>
              <input
                id="room-building-ar-input"
                type="text"
                required
                value={buildingAr}
                onChange={(e) => setBuildingAr(e.target.value)}
                placeholder={isAr ? 'مجمع كلية الهندسة...' : 'Building Arabic...'}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </div>

            <div>
              <label htmlFor="room-building-en-input" className="block font-medium text-slate-700 mb-1">
                {isAr ? 'المبنى (إنجليزي)' : 'Building (English)'}
              </label>
              <input
                id="room-building-en-input"
                type="text"
                value={buildingEn}
                onChange={(e) => setBuildingEn(e.target.value)}
                placeholder="Engineering Complex..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </div>

            <div>
              <label htmlFor="room-floor-input" className="block font-medium text-slate-700 mb-1">
                {isAr ? 'الطابق / الجناح' : 'Floor / Wing'}
              </label>
              <input
                id="room-floor-input"
                type="text"
                value={floorLabel}
                onChange={(e) => setFloorLabel(e.target.value)}
                placeholder={isAr ? 'الطابق الأول — الجناح الشرقي' : 'First Floor — East Wing'}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </div>
          </div>

          {/* Equipment Checkboxes */}
          <div>
            <div className="font-medium text-slate-700 mb-1.5">
              {isAr ? 'التجهيزات المتوفرة في القاعة' : 'Available Equipment & Facilities'}
            </div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
              {EQUIPMENT_CATALOG.map((eq) => (
                <label
                  key={eq.code}
                  className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={equipment.includes(eq.code)}
                    onChange={() => toggleEquipment(eq.code)}
                  />
                  <span className="text-[11px] text-slate-800">{isAr ? eq.ar : eq.en}</span>
                </label>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="room-notes-input" className="block font-medium text-slate-700 mb-1">
              {isAr ? 'ملاحظات التجهيز أو التعليمات' : 'Room Notes'}
            </label>
            <input
              id="room-notes-input"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={
                isAr ? 'ملاحظات حول سعة الضيوف أو التشغيل...' : 'Additional logistics notes...'
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-medium"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-emerald-800 px-4 py-2 font-medium text-white hover:bg-emerald-900 disabled:opacity-50"
            >
              {busy
                ? isAr
                  ? 'جاري الحفظ...'
                  : 'Saving...'
                : editingRoom
                  ? isAr
                    ? 'حفظ التعديلات'
                    : 'Save Changes'
                  : isAr
                    ? 'اعتماد وإضافة القاعة'
                    : 'Create Room'}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filter Controls */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[210px]">
          <Search
            className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label={isAr ? 'بحث برمز القاعة أو الاسم أو المبنى' : 'Search room code, name, or building'}
            placeholder={isAr ? 'بحث برمز القاعة أو الاسم أو المبنى...' : 'Search room code, name, building...'}
            className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-3 py-1.5 text-xs placeholder:text-slate-500"
          />
        </div>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as 'ALL' | CampusRoomType)}
          aria-label={isAr ? 'تصفية حسب تصنيف القاعة' : 'Filter by room category'}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
        >
          <option value="ALL">{isAr ? 'كل التصنيفات' : 'All Categories'}</option>
          {(Object.keys(ROOM_TYPE_META) as CampusRoomType[]).map((rt) => (
            <option key={rt} value={rt}>
              {isAr ? ROOM_TYPE_META[rt].ar : ROOM_TYPE_META[rt].en}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}
          aria-label={isAr ? 'تصفية حسب حالة التفعيل' : 'Filter by room status'}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
        >
          <option value="ALL">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
          <option value="ACTIVE">{isAr ? 'مفعلة فقط' : 'Active Only'}</option>
          <option value="INACTIVE">{isAr ? 'معطلة فقط' : 'Inactive Only'}</option>
        </select>
      </div>

      {/* Rooms Directory Table */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
        {filteredRooms.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {isAr ? 'لا توجد قاعات مطابقة لخيارات التصفية.' : 'No campus rooms match your filters.'}
          </div>
        ) : (
          <table className="w-full text-xs text-start border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th scope="col" className="py-2.5 px-3.5 text-start">{isAr ? 'القاعة والتصنيف' : 'Hall & Category'}</th>
                <th scope="col" className="py-2.5 px-3.5 text-start">{isAr ? 'الموقع والكلية' : 'Location & College'}</th>
                <th scope="col" className="py-2.5 px-3.5 text-start">{isAr ? 'السعة والتجهيزات' : 'Capacity & Equipment'}</th>
                <th scope="col" className="py-2.5 px-3.5 text-start">{isAr ? 'الإشغال والحالة' : 'Occupancy & Status'}</th>
                <th scope="col" className="py-2.5 px-3.5 text-end">{isAr ? 'الإجراءات' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredRooms.map((rm) => {
                const roomBookings = bookingsByRoomId.get(rm.id) ?? [];
                const isInspecting = inspectRoomId === rm.id;
                const daySlots = isInspecting
                  ? roomBookings.filter((s) => s.eventDate === inspectDate)
                  : [];
                const eqLabels = (rm.equipment || [])
                  .map((codeVal) => {
                    const found = EQUIPMENT_CATALOG.find((e) => e.code === codeVal);
                    return found ? (isAr ? found.ar : found.en) : codeVal;
                  })
                  .join(' · ');

                return (
                  <React.Fragment key={rm.id}>
                    <tr className={!rm.isActive ? 'bg-slate-50/80 opacity-80' : 'hover:bg-slate-50/70'}>
                      <td className="py-3 px-3.5 align-top">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-slate-900">{rm.code}</span>
                          {rm.isVirtual && (
                            <Video className="w-3.5 h-3.5 text-sky-700 shrink-0" aria-hidden="true" />
                          )}
                        </div>
                        <div className="font-medium text-slate-900 mt-0.5">
                          {isAr ? rm.nameAr : rm.nameEn}
                        </div>
                        <div className="text-[11px] font-semibold text-emerald-800 mt-0.5">
                          {isAr
                            ? ROOM_TYPE_META[rm.roomType]?.ar
                            : ROOM_TYPE_META[rm.roomType]?.en}
                        </div>
                      </td>

                      <td className="py-3 px-3.5 align-top">
                        <div className="text-slate-800 font-medium">
                          {isAr ? rm.buildingAr : rm.buildingEn}
                        </div>
                        {rm.floorLabel && (
                          <div className="text-[11px] text-slate-500 mt-0.5">{rm.floorLabel}</div>
                        )}
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {rm.collegeNameAr
                            ? isAr
                              ? rm.collegeNameAr
                              : rm.collegeNameEn
                            : isAr
                              ? 'مشتركة على مستوى الجامعة'
                              : 'University-Wide Shared'}
                        </div>
                      </td>

                      <td className="py-3 px-3.5 align-top max-w-xs">
                        <div className="font-mono tabular-nums font-semibold text-slate-900 flex items-center gap-1">
                          <Users className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                          <span>
                            {formatNumberEn(rm.capacity)} {isAr ? 'مقعد' : 'seats'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 mt-1">
                          {eqLabels || (isAr ? 'تجهيز قياسي' : 'Standard setup')}
                        </div>
                        {rm.notes && (
                          <div className="text-[10px] text-slate-500 mt-0.5 truncate">{rm.notes}</div>
                        )}
                      </td>

                      <td className="py-3 px-3.5 align-top whitespace-nowrap">
                        <div
                          className={`font-semibold ${
                            rm.isActive ? 'text-emerald-800' : 'text-red-700'
                          }`}
                        >
                          {rm.isActive
                            ? isAr
                              ? 'مفعلة ومتاحة'
                              : 'Active'
                            : isAr
                              ? 'معطلة'
                              : 'Inactive'}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-0.5">
                          {formatNumberEn(roomBookings.length)}{' '}
                          {isAr ? 'حجوزات مجدولة' : 'active booking(s)'}
                        </div>
                      </td>

                      <td className="py-3 px-3.5 align-top text-end whitespace-nowrap">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setInspectRoomId(isInspecting ? null : rm.id)}
                            className={`rounded border px-2 py-1 text-[11px] font-medium inline-flex items-center gap-1 ${
                              isInspecting
                                ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <CalendarClock className="w-3 h-3" aria-hidden="true" />
                            <span>{isAr ? 'الإشغال اليومي' : 'Day Schedule'}</span>
                          </button>

                          {onBookRoom && rm.isActive && (
                            <button
                              type="button"
                              onClick={() => onBookRoom(rm.id)}
                              className="rounded border border-emerald-700 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100"
                            >
                              {isAr ? 'حجز' : 'Book'}
                            </button>
                          )}

                          {canManageRooms && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => openEditForm(rm)}
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-3 h-3" aria-hidden="true" />
                                <span>{isAr ? 'تعديل' : 'Edit'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleToggleActive(rm)}
                                className={`rounded border px-2 py-1 text-[11px] font-medium inline-flex items-center gap-1 ${
                                  rm.isActive
                                    ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                                    : 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                                }`}
                              >
                                <Power className="w-3 h-3" aria-hidden="true" />
                                <span>
                                  {rm.isActive
                                    ? isAr
                                      ? 'تعطيل'
                                      : 'Disable'
                                    : isAr
                                      ? 'تفعيل'
                                      : 'Enable'}
                                </span>
                              </button>

                              {roomBookings.length === 0 &&
                                (confirmDeleteId === rm.id ? (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleDeleteRoom(rm.id)}
                                      className="rounded border border-red-400 bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
                                    >
                                      {isAr ? 'تأكيد الحذف' : 'Confirm'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(null)}
                                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                                    >
                                      {isAr ? 'تراجع' : 'No'}
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => setConfirmDeleteId(rm.id)}
                                    aria-label={
                                      isAr ? `حذف القاعة ${rm.code}` : `Delete room ${rm.code}`
                                    }
                                    className="rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-800 hover:bg-red-100 inline-flex items-center gap-1"
                                  >
                                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                                  </button>
                                ))}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>

                    {isInspecting && (
                      <tr className="bg-slate-50/70">
                        <td colSpan={5} className="px-4 py-3 border-t border-slate-200">
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                            <span className="font-bold text-slate-900">
                              {isAr
                                ? `جدول إشغال القاعة (${rm.code}) ليوم:`
                                : `Daily Room Occupancy (${rm.code}) for:`}
                            </span>
                            <input
                              type="date"
                              value={inspectDate}
                              onChange={(e) => setInspectDate(e.target.value)}
                              aria-label={
                                isAr
                                  ? `تاريخ جدول إشغال القاعة ${rm.code}`
                                  : `Daily occupancy date for room ${rm.code}`
                              }
                              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-mono"
                            />
                          </div>

                          {daySlots.length === 0 ? (
                            <div className="text-[11px] text-emerald-800 font-medium flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>
                                {isAr
                                  ? 'القاعة شاغرة بالكامل في هذا التاريخ.'
                                  : 'Hall is completely free on this date.'}
                              </span>
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                              {daySlots.map((slot) => (
                                <div
                                  key={slot.id}
                                  className="rounded border border-slate-200 bg-white px-3 py-2 flex items-center justify-between gap-2"
                                >
                                  <div className="min-w-0">
                                    <div className="font-semibold text-slate-900 truncate">
                                      {isAr ? slot.titleAr : slot.titleEn}
                                    </div>
                                    <div className="text-[11px] text-slate-500">
                                      {slot.leadFacultyNameAr
                                        ? isAr
                                          ? slot.leadFacultyNameAr
                                          : slot.leadFacultyNameEn
                                        : '—'}
                                    </div>
                                  </div>
                                  <div className="font-mono tabular-nums font-semibold text-red-700 shrink-0">
                                    {slot.startTime}–{slot.endTime}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
