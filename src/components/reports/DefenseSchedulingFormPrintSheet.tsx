import React from 'react';
import { DEGREE_TRACK_LABELS } from '../../i18n/translations';
import {
  CampusRoomRecord,
  DefenseSchedulingDocumentItem,
  VisualIdentityConfig,
} from '../../types/sis';
import { DEFAULT_VISUAL_IDENTITY, mergeVisualIdentity } from '../../utils/branding';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';
import { DefenseHallFloorPlan } from '../dashboards/DefenseHallFloorPlan';

interface DefenseSchedulingFormPrintSheetProps {
  doc: DefenseSchedulingDocumentItem;
  visualIdentity?: VisualIdentityConfig;
  rooms?: CampusRoomRecord[];
  previewMode?: boolean;
  pdfExportMode?: boolean;
}

const ROLE_AR_EN: Record<string, { ar: string; en: string }> = {
  CHAIR: { ar: 'رئيس لجنة المناقشة', en: 'Committee Chair' },
  EXTERNAL_EXAMINER: { ar: 'ممتحن خارجي', en: 'External Examiner' },
  INTERNAL_EXAMINER: { ar: 'ممتحن داخلي', en: 'Internal Examiner' },
  SUPERVISOR: { ar: 'المشرف العلمي', en: 'Academic Supervisor' },
};

export const DefenseSchedulingFormPrintSheet: React.FC<DefenseSchedulingFormPrintSheetProps> = ({
  doc,
  visualIdentity = DEFAULT_VISUAL_IDENTITY,
  rooms = [],
  previewMode = false,
  pdfExportMode = false,
}) => {
  const brand = mergeVisualIdentity(visualIdentity);
  const matchedRoom: CampusRoomRecord | null = doc.roomId
    ? rooms.find((r) => r.id === doc.roomId) ?? {
        id: doc.roomId,
        code: doc.roomCode || 'HALL',
        nameAr: doc.roomNameAr || 'قاعة المناقشة',
        nameEn: doc.roomNameEn || 'Defense Hall',
        buildingAr: doc.buildingAr || '',
        buildingEn: doc.buildingEn || '',
        floorLabel: null,
        roomType: doc.isVirtualRoom ? 'VIRTUAL' : 'DEFENSE_HALL',
        equipment: [],
        notes: null,
        collegeId: null,
        collegeNameAr: doc.collegeNameAr,
        collegeNameEn: doc.collegeNameEn,
        capacity: 30,
        isVirtual: doc.isVirtualRoom,
        isActive: true,
      }
    : null;

  return (
    <article
      dir="rtl"
      className={
        pdfExportMode
          ? 'relative overflow-hidden w-[794px] bg-white p-7 text-slate-900 space-y-4'
          : previewMode
            ? 'relative overflow-hidden mx-auto max-w-[210mm] rounded-lg border border-slate-300 bg-white p-6 sm:p-8 text-slate-900 space-y-5'
            : 'batch-print-only print-only-sheet relative overflow-hidden mx-auto max-w-[210mm] bg-white p-4 text-slate-900 space-y-4'
      }
    >
      <DynamicPrintWatermark
        identity={brand}
        status={doc.revokedAt ? 'REVOKED' : doc.isDraftWatermark ? 'DRAFT' : 'OFFICIAL'}
        serialNo={doc.serialNo}
        referenceNo={doc.registrationNo}
        verificationHash={doc.hash}
        issuedAt={doc.issuedAt}
        isAr={true}
        fixedInPrint={!pdfExportMode && !previewMode}
      />
      {/* Official University Brand Top Rule */}
      <div
        className="h-1.5 w-full rounded-sm"
        style={{ backgroundColor: brand.primaryColor }}
        aria-hidden="true"
      />

      {doc.isDraftWatermark && (
        <div className="print-avoid-break rounded border border-dashed border-amber-500 bg-amber-50 px-3 py-2 text-center text-xs font-bold text-amber-900">
          مسودة توصية قسم علمي — غير معتمدة كمستند جدولة نهائي لحين تشكيل اللجنة من العميد / الإدارة
          <span className="block text-[11px] font-normal mt-0.5" dir="ltr">
            DRAFT DEPARTMENT NOMINATION MEMO — Pending formal Dean / Graduate Director committee formation
          </span>
        </div>
      )}

      {doc.revokedAt && (
        <div className="print-avoid-break rounded border-2 border-red-600 bg-red-50 px-3 py-2 text-center text-xs font-bold text-red-800">
          وثيقة ملغاة — REVOKED ({doc.revokedAt})
        </div>
      )}

      {/* 1. Institutional Official University A4 Letterhead */}
      <header
        className="print-letterhead flex items-start justify-between gap-4 border-b-2 pb-3.5"
        style={{ borderBottomColor: brand.primaryColor }}
      >
        <div className="flex items-start gap-3.5">
          <BrandMark identity={brand} size={54} doubleSealRing />
          <div className="space-y-0.5">
            <div className="text-[10px] font-medium text-slate-600">{brand.ministryLineAr}</div>
            <div className="text-sm font-bold text-slate-900">{brand.institutionNameAr}</div>
            <div
              className="text-[10px] font-semibold tracking-wide text-slate-600"
              dir="ltr"
            >
              {brand.institutionNameEn}
            </div>
            <div className="text-xs font-semibold" style={{ color: brand.primaryColor }}>
              {brand.deanshipAr} · {doc.collegeNameAr} — قسم {doc.departmentNameAr}
            </div>
            <div className="text-[10px] text-slate-500">{brand.decreeBadgeAr}</div>
          </div>
        </div>

        <div className="text-end text-[11px] space-y-0.5 shrink-0">
          <div className="font-bold text-slate-900">
            {doc.documentMode === 'DEPT_NOMINATION_DRAFT'
              ? 'نموذج مقترح لجنة وموعد مناقشة (مسودة)'
              : 'وثيقة تكليف لجنة وجدولة مناقشة علمية'}
          </div>
          <div className="text-[10px] text-slate-600" dir="ltr">
            Electronic Defense Committee & Scheduling Form
          </div>
          <div
            className="font-mono tabular-nums font-bold"
            style={{ color: brand.primaryColor }}
          >
            {doc.serialNo}
          </div>
          <div className="font-mono tabular-nums text-[10px] text-slate-500">
            {formatDateTimeEn(doc.issuedAt)}
          </div>
          <div
            className="inline-block border px-1.5 py-0.5 text-[9px] font-mono font-bold tracking-wider uppercase text-slate-700 bg-slate-50 mt-0.5"
            style={{ borderColor: brand.primaryColor }}
          >
            {brand.sealMonogram}
          </div>
        </div>
      </header>

      {/* 2. Candidate & Thesis Summary Grid */}
      <section className="print-avoid-break border border-slate-400 rounded p-3.5 space-y-2.5 text-xs bg-slate-50/40">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div>
            <span className="text-slate-500">الطالب الباحث: </span>
            <span className="font-bold text-slate-900">{doc.studentNameAr}</span>
            <div className="text-[11px] text-slate-600" dir="ltr">
              {doc.studentNameEn}
            </div>
          </div>
          <div>
            <span className="text-slate-500">رقم القيد: </span>
            <span className="font-mono tabular-nums font-bold text-slate-900">
              {doc.registrationNo}
            </span>
          </div>
          <div>
            <span className="text-slate-500">الدرجة والبرنامج: </span>
            <span className="font-semibold text-slate-900">
              {DEGREE_TRACK_LABELS[doc.degreeTrack]?.ar} — {doc.programNameAr}
            </span>
          </div>
        </div>

        <div className="border-t border-slate-300 pt-2 space-y-1">
          <div>
            <span className="font-bold text-slate-800">عنوان الرسالة / الأطروحة: </span>
            <span className="text-slate-900">{doc.thesisTitleAr}</span>
          </div>
          <div className="text-[11px] text-slate-600" dir="ltr">
            <strong>Thesis Title:</strong> {doc.thesisTitleEn}
          </div>
        </div>
      </section>

      {/* 3. Schedule, Venue & Statutory Clearances */}
      <section className="print-avoid-break grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
        <div className="border border-slate-400 rounded p-2.5 bg-white">
          <div className="text-[10px] text-slate-500">تاريخ المناقشة والتوقيت</div>
          <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
            {doc.eventDate || 'غير محدد'}
          </div>
          {doc.startTime && doc.endTime && (
            <div className="font-mono tabular-nums text-[11px] text-slate-600">
              {doc.startTime} – {doc.endTime}
            </div>
          )}
        </div>

        <div className="border border-slate-400 rounded p-2.5 bg-white">
          <div className="text-[10px] text-slate-500">القاعة / المكان</div>
          <div className="font-bold text-slate-900 mt-0.5">
            {doc.roomNameAr || 'يُحدد لاحقاً'}
          </div>
          {doc.roomCode && (
            <div className="font-mono text-[11px] text-slate-600">
              {doc.roomCode} {doc.buildingAr ? `· ${doc.buildingAr}` : ''}
            </div>
          )}
        </div>

        <div className="border border-slate-400 rounded p-2.5 bg-white">
          <div className="text-[10px] text-slate-500">نسبة الاستلال الموثقة</div>
          <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
            {doc.plagiarismPct !== null ? `${formatNumberEn(doc.plagiarismPct)}%` : '—'}
          </div>
          <div className="text-[10px] text-slate-600">الحد اللائحي (Decree 501)</div>
        </div>

        <div className="border border-slate-400 rounded p-2.5 bg-white">
          <div className="text-[10px] text-slate-500">المرجع الإداري / مجلس القسم</div>
          <div className="font-mono font-bold text-slate-900 mt-0.5">{doc.decreeRef}</div>
          <div className="font-mono text-[10px] text-slate-600">
            {doc.councilSessionRef || 'مجلس القسم العلمي'}
          </div>
        </div>
      </section>

      {/* 4. Defense Committee Roster Table */}
      <section className="print-avoid-break space-y-2 text-xs">
        <div className="font-bold text-slate-900">
          تشكيل لجنة المناقشة والحكم والمخاطبات الإلكترونية:
        </div>
        <table className="print-table w-full border border-slate-400 border-collapse">
          <thead>
            <tr className="bg-slate-100">
              <th scope="col" className="border border-slate-400 p-2 text-start">عضو اللجنة</th>
              <th scope="col" className="border border-slate-400 p-2 text-start">الجهة / الانتماء الأكاديمي</th>
              <th scope="col" className="border border-slate-400 p-2 text-start">الصفة القانونية</th>
              <th scope="col" className="border border-slate-400 p-2 text-start">البريد الموثق للإشعار</th>
            </tr>
          </thead>
          <tbody>
            {doc.committeeMembers.length === 0 ? (
              <tr>
                <td colSpan={4} className="border border-slate-400 p-3 text-center text-slate-500">
                  لم يُستكمل إدراج أعضاء اللجنة بعد — بانتظار اعتماد عميد الكلية / إدارة الدراسات العليا.
                </td>
              </tr>
            ) : (
              doc.committeeMembers.map((m) => (
                <tr key={m.id || `${m.roleLabel}-${m.memberNameEn}`}>
                  <td className="border border-slate-400 p-2 font-semibold">
                    <div>{m.memberNameAr}</div>
                    <div className="text-[10px] font-normal text-slate-600" dir="ltr">
                      {m.memberNameEn}
                    </div>
                  </td>
                  <td className="border border-slate-400 p-2">{m.affiliationAr}</td>
                  <td className="border border-slate-400 p-2">
                    {ROLE_AR_EN[m.roleLabel]?.ar || m.roleLabel}
                  </td>
                  <td className="border border-slate-400 p-2 font-mono text-[11px]" dir="ltr">
                    {m.emailMasked || '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      {/* 5. Architectural Venue Floor Plan (when room is assigned) */}
      {matchedRoom && (
        <section className="print-avoid-break">
          <DefenseHallFloorPlan
            room={matchedRoom}
            expectedAttendees={25}
            committeeMembers={doc.committeeMembers}
            candidateNameAr={doc.studentNameAr}
            candidateNameEn={doc.studentNameEn}
            isAr={true}
            compact
          />
        </section>
      )}

      {/* 6. Official Directives */}
      {(doc.notesAr || doc.notesEn) && (
        <section className="print-avoid-break border border-slate-300 rounded p-3 text-xs space-y-1">
          <div className="font-bold text-slate-800">توجيهات وإجراءات جلسة المناقشة:</div>
          {doc.notesAr && <p className="text-slate-700">{doc.notesAr}</p>}
          {doc.notesEn && (
            <p className="text-[11px] text-slate-600" dir="ltr">
              {doc.notesEn}
            </p>
          )}
        </section>
      )}

      {/* 7. Signature Blocks */}
      <footer className="print-avoid-break space-y-4 pt-3">
        <div className="print-signature-block grid grid-cols-3 gap-6 pt-6 text-[11px] text-center text-slate-800">
          <div className="border-t border-slate-400 pt-2">
            <div className="font-semibold">رئيس القسم العلمي</div>
            <div className="text-[10px] text-slate-500 mt-0.5">{doc.issuedByNameAr}</div>
          </div>
          <div className="border-t border-slate-400 pt-2">
            <div className="font-semibold">منسق الدراسات العليا بالقسم</div>
          </div>
          <div className="border-t border-slate-400 pt-2">
            <div className="font-semibold">اعتماد عميد الكلية</div>
          </div>
        </div>

        {/* 8. QR Verification Footer with Official University Seal */}
        <div
          className="print-archival-footer flex items-center justify-between gap-4 border-t-2 pt-2.5 text-[10px] text-slate-600"
          style={{ borderTopColor: brand.primaryColor }}
        >
          <div className="space-y-0.5">
            <div className="font-bold text-slate-900">
              {brand.institutionNameAr} — {brand.deanshipAr}
            </div>
            <div className="font-semibold text-slate-800">
              تحقق إلكتروني موثق بتوقيع HMAC-SHA256
              {doc.signatureVerified ? ' (سليم وموثق ✓)' : ' (قيد المراجعة)'}
            </div>
            <div className="font-mono tabular-nums">
              Serial: {doc.serialNo} · Decree: {doc.decreeRef} · {brand.sealMonogram}
            </div>
            <div className="font-mono text-[9px] text-slate-500 break-all" dir="ltr">
              {doc.verifyUrl}
            </div>
          </div>
          {doc.qrDataUrl && (
            <img
              src={doc.qrDataUrl}
              alt={`QR ${doc.serialNo}`}
              className="w-20 h-20 border border-slate-300 rounded p-0.5 bg-white shrink-0"
            />
          )}
        </div>
      </footer>
    </article>
  );
};
