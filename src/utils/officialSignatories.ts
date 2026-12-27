export interface OfficialSignatory {
  titleAr: string;
  titleEn: string;
  nameAr: string;
  nameEn: string;
}

export const OFFICIAL_SIGNATORIES = {
  accountingHead: {
    titleAr: 'رئيس قسم المحاسبة',
    titleEn: 'Head of Accounting Dept.',
    nameAr: 'د. الطاهر احمد عمر',
    nameEn: 'Dr. Al-Taher Ahmed Omar',
  },
  epmHead: {
    titleAr: 'رئيس قسم إدارة المشاريع الهندسية',
    titleEn: 'Head of Engineering Project Management Dept.',
    nameAr: 'د. عبدالحميد عمار منصور',
    nameEn: 'Dr. Abdulhamid Ammar Mansour',
  },
  gradDirector: {
    titleAr: 'مدير إدارة الدراسات العليا',
    titleEn: 'Director of Graduate Studies',
    nameAr: 'د. عبدالحميد عمار منصور',
    nameEn: 'Dr. Abdulhamid Ammar Mansour',
  },
  studyAndExamsHead: {
    titleAr: 'رئيس قسم الدراسة والامتحانات',
    titleEn: 'Head of Study & Examinations',
    nameAr: 'م. سمية عموش',
    nameEn: 'Eng. Somaya Amoush',
  },
  gradRegistrar: {
    titleAr: 'مسجل الدراسات العليا',
    titleEn: 'Graduate Studies Registrar',
    nameAr: 'م. سمية عموش',
    nameEn: 'Eng. Somaya Amoush',
  },
} as const satisfies Record<string, OfficialSignatory>;

export function getDepartmentHeadSignatory(deptOrProgramText?: string | null): OfficialSignatory | null {
  const txt = String(deptOrProgramText ?? '').toLowerCase();
  if (!txt) return null;
  if (txt.includes('محاسب') || txt.includes('account') || txt.includes('acc') || txt.includes('dept-ba') || txt.includes('mba')) {
    return OFFICIAL_SIGNATORIES.accountingHead;
  }
  if (txt.includes('مشاريع') || txt.includes('هندس') || txt.includes('project') || txt.includes('epm') || txt.includes('dept-cs')) {
    return OFFICIAL_SIGNATORIES.epmHead;
  }
  return null;
}
