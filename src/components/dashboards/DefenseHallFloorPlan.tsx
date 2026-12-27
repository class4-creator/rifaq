import React, { useMemo, useState } from 'react';
import { CampusRoomRecord } from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';

export interface FloorPlanCommitteeSeat {
  id?: string;
  memberNameAr: string;
  memberNameEn: string;
  affiliationAr?: string;
  affiliationEn?: string;
  roleLabel: 'CHAIR' | 'INTERNAL_EXAMINER' | 'EXTERNAL_EXAMINER' | 'SUPERVISOR';
}

interface DefenseHallFloorPlanProps {
  room: CampusRoomRecord | null;
  expectedAttendees: number;
  committeeMembers: FloorPlanCommitteeSeat[];
  candidateNameAr?: string;
  candidateNameEn?: string;
  isAr: boolean;
  compact?: boolean;
}

type FloorZoneKey = 'SCREEN' | 'COMMITTEE' | 'PODIUM' | 'AUDIENCE' | 'AV_DESK' | 'EXITS';

const ROLE_SHORT_LABELS: Record<
  'CHAIR' | 'INTERNAL_EXAMINER' | 'EXTERNAL_EXAMINER' | 'SUPERVISOR',
  { ar: string; en: string }
> = {
  CHAIR: { ar: 'رئيس اللجنة', en: 'Committee Chair' },
  EXTERNAL_EXAMINER: { ar: 'ممتحن خارجي', en: 'External Examiner' },
  INTERNAL_EXAMINER: { ar: 'ممتحن داخلي', en: 'Internal Examiner' },
  SUPERVISOR: { ar: 'المشرف العلمي', en: 'Supervisor' },
};

export const DefenseHallFloorPlan: React.FC<DefenseHallFloorPlanProps> = ({
  room,
  expectedAttendees,
  committeeMembers,
  candidateNameAr,
  candidateNameEn,
  isAr,
  compact = false,
}) => {
  const [activeZone, setActiveZone] = useState<FloorZoneKey>('COMMITTEE');

  const capacity = Math.max(4, room?.capacity ?? 30);
  const safeAttendees = Math.max(1, Math.min(expectedAttendees || 1, 500));
  const isOverCapacity = room ? !room.isVirtual && safeAttendees > room.capacity : false;
  const occupancyPct = Math.min(100, Math.round((safeAttendees / capacity) * 100));

  // Build ordered 4-seat (or more) committee bench slots per Decree 501
  const benchSlots = useMemo(() => {
    const orderedRoles: Array<'EXTERNAL_EXAMINER' | 'CHAIR' | 'INTERNAL_EXAMINER' | 'SUPERVISOR'> = [
      'EXTERNAL_EXAMINER',
      'CHAIR',
      'INTERNAL_EXAMINER',
      'SUPERVISOR',
    ];
    const usedIds = new Set<string>();
    const result: Array<{
      slotKey: string;
      roleLabel: 'CHAIR' | 'INTERNAL_EXAMINER' | 'EXTERNAL_EXAMINER' | 'SUPERVISOR';
      member: FloorPlanCommitteeSeat | null;
    }> = [];

    for (const role of orderedRoles) {
      const found = committeeMembers.find(
        (m, idx) => m.roleLabel === role && !usedIds.has(m.id || `${role}-${idx}`)
      );
      if (found) {
        const key = found.id || `${role}-${committeeMembers.indexOf(found)}`;
        usedIds.add(key);
        result.push({ slotKey: key, roleLabel: role, member: found });
      } else {
        result.push({ slotKey: `vacant-${role}`, roleLabel: role, member: null });
      }
    }

    // Any extra internal examiners / supervisors beyond the 4 primary seats
    committeeMembers.forEach((m, idx) => {
      const key = m.id || `${m.roleLabel}-${idx}`;
      if (!usedIds.has(key) && result.length < 6) {
        usedIds.add(key);
        result.push({ slotKey: key, roleLabel: m.roleLabel, member: m });
      }
    });

    return result;
  }, [committeeMembers]);

  // Dynamic physical audience seating grid (scaled cleanly to SVG canvas)
  const audienceGrid = useMemo(() => {
    const visualSeatsTotal = Math.min(48, Math.max(12, Math.ceil(capacity / 2) * 2));
    const seatsPerRow = 8; // 4 left wing + aisle + 4 right wing
    const rows = Math.ceil(visualSeatsTotal / seatsPerRow);
    const allocatedVisualSeats = Math.round((Math.min(safeAttendees, capacity) / capacity) * (rows * seatsPerRow));
    return { rows, seatsPerRow, allocatedVisualSeats, totalVisualSeats: rows * seatsPerRow };
  }, [capacity, safeAttendees]);

  const zoneDetails: Record<FloorZoneKey, { titleAr: string; titleEn: string; descAr: string; descEn: string }> = {
    SCREEN: {
      titleAr: 'شاشة العرض والربط المرئي',
      titleEn: 'Projection Screen & Remote Examiner Bridge',
      descAr: 'شاشة عرض عالية الدقة مع كاميرا وميكروفون موجه للربط مع الممتحنين عن بُعد.',
      descEn: 'HD presentation display with directional conference audio/video for remote committee participation.',
    },
    COMMITTEE: {
      titleAr: 'منصة لجنة المناقشة والحكم (القرار 501)',
      titleEn: 'Defense Committee Bench (Decree 501)',
      descAr: `تتسع لعدد ${formatNumberEn(benchSlots.length)} مقاعد مخصصة لرئيس اللجنة، الممتحن الخارجي، الممتحن الداخلي، والمشرف العلمي.`,
      descEn: `Dedicated ${formatNumberEn(benchSlots.length)}-seat dais for the Committee Chair, External Examiner, Internal Examiner, and Academic Supervisor.`,
    },
    PODIUM: {
      titleAr: 'منصة عرض الطالب الباحث',
      titleEn: 'Candidate Presentation Podium',
      descAr: candidateNameAr
        ? `مخصص للباحث/ة: ${candidateNameAr} مع منصة تحكم رقمية ومؤقت زمني.`
        : 'مواجهة مباشرة لمنصة اللجنة مع إضاءة قرائية وميكروفون لاسلكي.',
      descEn: candidateNameEn
        ? `Assigned to candidate ${candidateNameEn} with lectern display and session timer.`
        : 'Positioned facing the committee dais with lectern monitor and wireless microphone.',
    },
    AUDIENCE: {
      titleAr: 'منطقة مقاعد الحضور وطلبة الدراسات العليا',
      titleEn: 'Audience & Graduate Observer Seating Wings',
      descAr: room?.isVirtual
        ? `قاعة إلكترونية مفتوحة — الحضور المتوقع ${formatNumberEn(safeAttendees)} مشارك.`
        : `السعة الاستيعابية ${formatNumberEn(capacity)} مقعداً · الحضور المتوقع ${formatNumberEn(safeAttendees)} (${formatNumberEn(occupancyPct)}% إشغال).`,
      descEn: room?.isVirtual
        ? `Virtual defense room — ${formatNumberEn(safeAttendees)} expected participants.`
        : `Room capacity ${formatNumberEn(capacity)} seats · ${formatNumberEn(safeAttendees)} expected attendees (${formatNumberEn(occupancyPct)}% occupancy).`,
    },
    AV_DESK: {
      titleAr: 'ركن الضبط التقني والتوثيق الصوتي',
      titleEn: 'AV Control & Archival Recording Station',
      descAr: 'مسؤول تسجيل محضر الجلسة الصوتية وضبط العروض التقديمية للباحث.',
      descEn: 'Session technician desk managing archival audio capture and slide transitions.',
    },
    EXITS: {
      titleAr: 'مدخل القاعة وممر الإتاحة ومخرج الطوارئ',
      titleEn: 'Main Entrance, Accessible Aisle & Emergency Exit',
      descAr: 'ممر مركزي بعرض 1.6م مطابق لاشتراطات الوصول لذوي الإعاقة ومسار الإخلاء.',
      descEn: '1.6m wheelchair-accessible central aisle connecting the main hall entry and emergency egress.',
    },
  };

  if (!room) {
    return (
      <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center text-xs text-slate-500">
        {isAr
          ? 'اختر قاعة أو مدرجاً لعرض المخطط الهندسي وتوزيع منصة اللجنة والمقاعد.'
          : 'Select a campus room or hall to inspect its architectural defense floor plan and seating layout.'}
      </div>
    );
  }

  const svgHeight = compact ? 290 : 350;
  const viewBoxHeight = 360;

  return (
    <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
      <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold text-slate-900">
            {isAr
              ? `المخطط الهندسي لقاعة المناقشة — ${room.nameAr}`
              : `Defense Hall Architectural Floor Plan — ${room.nameEn}`}
          </h4>
          <p className="text-[11px] text-slate-500 font-mono tabular-nums">
            {room.code} · {isAr ? room.buildingAr : room.buildingEn} ·{' '}
            {room.isVirtual
              ? isAr
                ? 'قاعة عن بُعد'
                : 'Virtual Room'
              : isAr
                ? `السعة ${formatNumberEn(room.capacity)} مقعد · الحضور ${formatNumberEn(safeAttendees)}`
                : `Cap ${formatNumberEn(room.capacity)} seats · Attendees ${formatNumberEn(safeAttendees)}`}
          </p>
        </div>

        <div className="text-[11px] font-medium">
          {isOverCapacity ? (
            <span className="text-red-700 font-semibold">
              {isAr
                ? `تنبيه: الحضور (${formatNumberEn(safeAttendees)}) يتجاوز سعة القاعة (${formatNumberEn(room.capacity)})`
                : `Capacity Exceeded: ${formatNumberEn(safeAttendees)} > ${formatNumberEn(room.capacity)}`}
            </span>
          ) : room.isVirtual ? (
            <span className="text-emerald-800">
              {isAr ? 'تخطيط بث مرئي متزامن' : 'Synchronized Hybrid Topology'}
            </span>
          ) : (
            <span className="text-emerald-800 font-mono tabular-nums">
              {isAr
                ? `نسبة الإشغال ${formatNumberEn(occupancyPct)}%`
                : `${formatNumberEn(occupancyPct)}% Occupied`}
            </span>
          )}
        </div>
      </div>

      <div className="p-3 bg-slate-50/40">
        {room.isVirtual ? (
          <svg
            viewBox="0 0 720 260"
            className="w-full h-auto max-h-[260px] rounded border border-slate-200 bg-white"
            role="img"
            aria-label={isAr ? 'مخطط قاعة المناقشة الافتراضية' : 'Virtual Defense Room Layout'}
          >
            <defs>
              <pattern id="fp-grid-virt" width="20" height="20" patternUnits="userSpaceOnUse">
                <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#f1f5f9" strokeWidth="1" />
              </pattern>
            </defs>
            <rect x="0" y="0" width="720" height="260" fill="url(#fp-grid-virt)" />
            <rect x="16" y="16" width="688" height="228" rx="6" fill="none" stroke="#334155" strokeWidth="1.5" strokeDasharray="6 4" />
            <text x="360" y="38" textAnchor="middle" fontSize="11" fontWeight="700" fill="#0f172a">
              {isAr ? 'منصة المناقشة الإلكترونية الموحدة (AV + تحكيم عن بُعد)' : 'UNIFIED VIRTUAL VIVA SESSION TOPOLOGY'}
            </text>
            {/* Committee Virtual Tiles */}
            {benchSlots.slice(0, 4).map((slot, idx) => {
              const x = 36 + idx * 164;
              const occupied = Boolean(slot.member);
              return (
                <g key={slot.slotKey} onClick={() => setActiveZone('COMMITTEE')} className="cursor-pointer">
                  <rect
                    x={x}
                    y={56}
                    width={150}
                    height={74}
                    rx={5}
                    fill={occupied ? '#ecfdf5' : '#f8fafc'}
                    stroke={occupied ? '#065f46' : '#94a3b8'}
                    strokeWidth={1.25}
                  />
                  <text x={x + 75} y={76} textAnchor="middle" fontSize="9.5" fontWeight="700" fill={occupied ? '#065f46' : '#475569'}>
                    {isAr ? ROLE_SHORT_LABELS[slot.roleLabel].ar : ROLE_SHORT_LABELS[slot.roleLabel].en}
                  </text>
                  <text x={x + 75} y={96} textAnchor="middle" fontSize="9" fill="#0f172a">
                    {(slot.member ? (isAr ? slot.member.memberNameAr : slot.member.memberNameEn) : isAr ? 'مقعد شاغر' : 'Pending Seat').slice(0, 22)}
                  </text>
                  <text x={x + 75} y={114} textAnchor="middle" fontSize="8" fill="#64748b">
                    {occupied ? (isAr ? 'قناة صوت/فيديو مؤكدة' : 'Verified Video Feed') : isAr ? 'بانتظار التشكيل' : 'Awaiting Dean'}
                  </text>
                </g>
              );
            })}
            {/* Candidate Presenter + Observer Lobby */}
            <g onClick={() => setActiveZone('PODIUM')} className="cursor-pointer">
              <rect x="36" y="148" width="320" height="76" rx={5} fill="#ffffff" stroke="#0f172a" strokeWidth={1.25} />
              <text x="196" y="172" textAnchor="middle" fontSize="10" fontWeight="700" fill="#0f172a">
                {isAr ? 'منصة عرض الطالب الباحث ومشاركة الشاشة' : 'Candidate Screen-Share & Presenter Feed'}
              </text>
              <text x="196" y="194" textAnchor="middle" fontSize="9.5" fill="#334155">
                {candidateNameAr || candidateNameEn
                  ? isAr
                    ? candidateNameAr
                    : candidateNameEn
                  : isAr
                    ? 'الباحث المرشح للمناقشة'
                    : 'Defense Candidate'}
              </text>
            </g>
            <g onClick={() => setActiveZone('AUDIENCE')} className="cursor-pointer">
              <rect x="374" y="148" width="310" height="76" rx={5} fill="#f8fafc" stroke="#64748b" strokeWidth={1.25} />
              <text x="529" y="172" textAnchor="middle" fontSize="10" fontWeight="700" fill="#0f172a">
                {isAr ? 'قاعة الحضور والمراقبين (بث مقيد)' : 'Graduate Observer Gallery (Moderated)'}
              </text>
              <text x="529" y="194" textAnchor="middle" fontSize="9.5" fill="#475569">
                {isAr
                  ? `السعة الرقمية: ${formatNumberEn(safeAttendees)} مشارك متوقع`
                  : `Virtual Allocation: ${formatNumberEn(safeAttendees)} expected participants`}
              </text>
            </g>
          </svg>
        ) : (
          <svg
            viewBox={`0 0 720 ${viewBoxHeight}`}
            style={{ maxHeight: `${svgHeight}px` }}
            className="w-full h-auto rounded border border-slate-200 bg-white"
            role="img"
            aria-label={isAr ? 'المخطط المعماري لقاعة المناقشة' : 'Architectural Defense Hall Floor Plan'}
          >
            <defs>
              <pattern id="fp-blueprint-grid" width="24" height="24" patternUnits="userSpaceOnUse">
                <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#f1f5f9" strokeWidth="1" />
              </pattern>
            </defs>

            {/* Architectural Grid Background */}
            <rect x="0" y="0" width="720" height={viewBoxHeight} fill="url(#fp-blueprint-grid)" />

            {/* Outer Structural Walls */}
            <rect
              x="24"
              y="18"
              width="672"
              height="324"
              rx="4"
              fill="none"
              stroke="#1e293b"
              strokeWidth="3"
            />
            <rect
              x="30"
              y="24"
              width="660"
              height="312"
              fill="none"
              stroke="#cbd5e1"
              strokeWidth="0.75"
            />

            {/* Dimension Callouts */}
            <text x="360" y="13" textAnchor="middle" fontSize="8.5" fill="#64748b" fontFamily="monospace">
              14.0m × 10.5m · {room.code} · CAP {formatNumberEn(capacity)} SEATS
            </text>

            {/* Zone 1: Projection Screen & Hybrid Wall */}
            <g
              onClick={() => setActiveZone('SCREEN')}
              className="cursor-pointer"
            >
              <rect
                x="190"
                y="26"
                width="340"
                height="16"
                rx="2"
                fill={activeZone === 'SCREEN' ? '#065f46' : '#0f172a'}
              />
              <text x="360" y="37" textAnchor="middle" fontSize="8.5" fontWeight="600" fill="#ffffff">
                {isAr ? 'شاشة العرض والربط المرئي (AV SCREEN)' : 'PROJECTION SCREEN & HYBRID DISPLAY'}
              </text>
            </g>

            {/* Zone 2: Committee Dais & Bench Seats */}
            <g
              onClick={() => setActiveZone('COMMITTEE')}
              className="cursor-pointer"
            >
              {/* Raised Dais Platform */}
              <rect
                x="100"
                y="54"
                width="520"
                height="74"
                rx="4"
                fill={activeZone === 'COMMITTEE' ? '#f0fdf4' : '#f8fafc'}
                stroke={activeZone === 'COMMITTEE' ? '#065f46' : '#64748b'}
                strokeWidth="1.5"
              />
              {/* Committee Desk */}
              <rect
                x="120"
                y="90"
                width="480"
                height="24"
                rx="3"
                fill="#e2e8f0"
                stroke="#475569"
                strokeWidth="1"
              />
              <text x="360" y="105" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#0f172a">
                {isAr ? 'منصة لجنة المناقشة والحكم (Decree 501 Dais)' : 'DEFENSE COMMITTEE BENCH (DECREE 501)'}
              </text>

              {/* Individual Bench Seats */}
              {benchSlots.map((slot, idx) => {
                const count = benchSlots.length;
                const spacing = 460 / count;
                const cx = 130 + idx * spacing + spacing / 2;
                const occupied = Boolean(slot.member);
                const shortName = slot.member
                  ? (isAr ? slot.member.memberNameAr : slot.member.memberNameEn).slice(0, 14)
                  : isAr
                    ? 'شاغر'
                    : 'Vacant';
                return (
                  <g key={slot.slotKey}>
                    <rect
                      x={cx - 46}
                      y={59}
                      width={92}
                      height={27}
                      rx={3}
                      fill={occupied ? '#065f46' : '#ffffff'}
                      stroke={occupied ? '#064e3b' : '#94a3b8'}
                      strokeWidth={1}
                    />
                    <text
                      x={cx}
                      y={70}
                      textAnchor="middle"
                      fontSize="7.5"
                      fontWeight="700"
                      fill={occupied ? '#ffffff' : '#475569'}
                    >
                      {isAr ? ROLE_SHORT_LABELS[slot.roleLabel].ar : ROLE_SHORT_LABELS[slot.roleLabel].en}
                    </text>
                    <text
                      x={cx}
                      y={81}
                      textAnchor="middle"
                      fontSize="7"
                      fill={occupied ? '#d1fae5' : '#94a3b8'}
                    >
                      {shortName}
                    </text>
                  </g>
                );
              })}
            </g>

            {/* Zone 3: Candidate Lectern / Podium & AV Desk */}
            <g onClick={() => setActiveZone('PODIUM')} className="cursor-pointer">
              <rect
                x="300"
                y="144"
                width="120"
                height="42"
                rx="4"
                fill={activeZone === 'PODIUM' ? '#ecfdf5' : '#ffffff'}
                stroke={activeZone === 'PODIUM' ? '#065f46' : '#0f172a'}
                strokeWidth="1.5"
              />
              <circle cx="360" cy="144" r="4" fill="#065f46" />
              <text x="360" y="161" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#0f172a">
                {isAr ? 'منصة الباحث' : 'CANDIDATE PODIUM'}
              </text>
              <text x="360" y="175" textAnchor="middle" fontSize="7.5" fill="#475569">
                {(candidateNameAr || candidateNameEn
                  ? isAr
                    ? candidateNameAr
                    : candidateNameEn
                  : isAr
                    ? 'الطالب الباحث'
                    : 'Presenter'
                )?.slice(0, 18)}
              </text>
            </g>

            <g onClick={() => setActiveZone('AV_DESK')} className="cursor-pointer">
              <rect
                x="56"
                y="146"
                width="96"
                height="36"
                rx="3"
                fill={activeZone === 'AV_DESK' ? '#f0fdf4' : '#f8fafc'}
                stroke={activeZone === 'AV_DESK' ? '#065f46' : '#64748b'}
                strokeWidth="1.2"
              />
              <text x="104" y="162" textAnchor="middle" fontSize="7.5" fontWeight="700" fill="#0f172a">
                {isAr ? 'التحكم الصوتي AV' : 'AV & RECORDING'}
              </text>
              <text x="104" y="174" textAnchor="middle" fontSize="7" fill="#64748b">
                {isAr ? 'محضر الجلسة' : 'Session Desk'}
              </text>
            </g>

            {/* Accessibility & Central Aisle */}
            <g onClick={() => setActiveZone('EXITS')} className="cursor-pointer">
              <rect
                x="332"
                y="194"
                width="56"
                height="136"
                fill="#f8fafc"
                stroke="#cbd5e1"
                strokeWidth="1"
                strokeDasharray="4 3"
              />
              <text
                x="360"
                y="265"
                textAnchor="middle"
                fontSize="7.5"
                fill="#64748b"
                transform="rotate(-90 360 265)"
              >
                {isAr ? 'ممر مركزي وإتاحة 1.6م' : '1.6m ACCESSIBLE AISLE'}
              </text>
            </g>

            {/* Zone 4: Audience Seating Left & Right Wings */}
            <g onClick={() => setActiveZone('AUDIENCE')} className="cursor-pointer">
              <rect
                x="56"
                y="196"
                width="264"
                height="128"
                rx="4"
                fill={activeZone === 'AUDIENCE' ? '#f8fafc' : '#ffffff'}
                stroke={activeZone === 'AUDIENCE' ? '#065f46' : '#cbd5e1'}
                strokeWidth="1.2"
              />
              <rect
                x="400"
                y="196"
                width="264"
                height="128"
                rx="4"
                fill={activeZone === 'AUDIENCE' ? '#f8fafc' : '#ffffff'}
                stroke={activeZone === 'AUDIENCE' ? '#065f46' : '#cbd5e1'}
                strokeWidth="1.2"
              />

              {Array.from({ length: audienceGrid.rows }).map((_, rowIdx) => {
                const rowSpacing = Math.min(24, 108 / Math.max(1, audienceGrid.rows));
                const sy = 207 + rowIdx * rowSpacing;
                return (
                  <g key={`row-${rowIdx}`}>
                    {/* Left wing: 4 seats */}
                    {[0, 1, 2, 3].map((colIdx) => {
                      const seatNumber = rowIdx * 8 + colIdx;
                      const isAllocated = seatNumber < audienceGrid.allocatedVisualSeats;
                      const sx = 76 + colIdx * 58;
                      return (
                        <rect
                          key={`L-${rowIdx}-${colIdx}`}
                          x={sx}
                          y={sy}
                          width={42}
                          height={13}
                          rx={2}
                          fill={
                            isOverCapacity && isAllocated
                              ? '#dc2626'
                              : isAllocated
                                ? '#065f46'
                                : '#e2e8f0'
                          }
                        />
                      );
                    })}
                    {/* Right wing: 4 seats */}
                    {[4, 5, 6, 7].map((colIdx) => {
                      const seatNumber = rowIdx * 8 + colIdx;
                      const isAllocated = seatNumber < audienceGrid.allocatedVisualSeats;
                      const sx = 420 + (colIdx - 4) * 58;
                      return (
                        <rect
                          key={`R-${rowIdx}-${colIdx}`}
                          x={sx}
                          y={sy}
                          width={42}
                          height={13}
                          rx={2}
                          fill={
                            isOverCapacity && isAllocated
                              ? '#dc2626'
                              : isAllocated
                                ? '#065f46'
                                : '#e2e8f0'
                          }
                        />
                      );
                    })}
                  </g>
                );
              })}

              <text x="188" y="335" textAnchor="middle" fontSize="7.5" fill="#475569">
                {isAr ? 'جناح الحضور الأيسر' : 'Left Observer Wing'}
              </text>
              <text x="532" y="335" textAnchor="middle" fontSize="7.5" fill="#475569">
                {isAr ? 'جناح الحضور الأيمن' : 'Right Observer Wing'}
              </text>
            </g>

            {/* Doors & Exits */}
            <g onClick={() => setActiveZone('EXITS')} className="cursor-pointer">
              {/* Main Entry Door at Bottom Center */}
              <rect x="328" y="336" width="64" height="10" fill="#ffffff" stroke="#0f172a" strokeWidth="1.2" />
              <text x="360" y="355" textAnchor="middle" fontSize="7.5" fontWeight="700" fill="#0f172a">
                {isAr ? 'المدخل الرئيسي (MAIN ENTRY)' : 'MAIN ENTRY DOOR'}
              </text>
              {/* Emergency Exit Top Right */}
              <rect x="688" y="68" width="10" height="44" fill="#fef2f2" stroke="#dc2626" strokeWidth="1.2" />
              <text x="676" y="94" textAnchor="end" fontSize="7" fontWeight="700" fill="#b91c1c">
                {isAr ? 'طوارئ' : 'EXIT'}
              </text>
            </g>
          </svg>
        )}

        {/* Legend & Interactive Zone Readout */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] border-t border-slate-200 pt-2">
          <div className="text-slate-700">
            <span className="font-semibold text-slate-900">
              {isAr ? zoneDetails[activeZone].titleAr : zoneDetails[activeZone].titleEn}:{' '}
            </span>
            <span>
              {isAr ? zoneDetails[activeZone].descAr : zoneDetails[activeZone].descEn}
            </span>
          </div>
          {!room.isVirtual && (
            <div className="flex items-center gap-3 text-[10px] text-slate-600 shrink-0">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-emerald-800" />
                <span>{isAr ? 'مخصص' : 'Allocated'}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-slate-200" />
                <span>{isAr ? 'متاح' : 'Available'}</span>
              </span>
              {isOverCapacity && (
                <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                  <span className="inline-block w-2.5 h-2.5 rounded-sm bg-red-600" />
                  <span>{isAr ? 'تجاوز السعة' : 'Over Cap'}</span>
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
