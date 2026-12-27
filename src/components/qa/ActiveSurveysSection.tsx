import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ClipboardCheck, Send, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { QA_STANDARD_LABELS } from '../../i18n/translations';
import { QaSurveyItem, RoleCode } from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';

interface ActiveSurveysSectionProps {
  onSubmitted?: () => void;
  compactOnEmpty?: boolean;
}

const LIKERT_LABELS = [
  { val: 1, ar: '1 · ضعيف جداً', en: '1 · Strongly Disagree' },
  { val: 2, ar: '2 · مقبول', en: '2 · Disagree' },
  { val: 3, ar: '3 · محايد', en: '3 · Neutral' },
  { val: 4, ar: '4 · جيد جداً', en: '4 · Agree' },
  { val: 5, ar: '5 · ممتاز', en: '5 · Strongly Agree' },
];

export const ActiveSurveysSection: React.FC<ActiveSurveysSectionProps> = ({
  onSubmitted,
  compactOnEmpty = false,
}) => {
  const { locale, actor, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';

  const [surveys, setSurveys] = useState<QaSurveyItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [expandedSurveyId, setExpandedSurveyId] = useState<string | null>(null);
  const [answersBySurvey, setAnswersBySurvey] = useState<
    Record<string, Record<string, { numericValue?: number | null; textValue?: string }>>
  >({});
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadActiveSurveys = useCallback(async () => {
    if (!actor || actor.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER) {
      setSurveys([]);
      return;
    }
    setLoading(true);
    const res = await apiFetch<{ surveys: QaSurveyItem[] }>(
      '/api/v1/grad-studies/qa/surveys/active-for-me'
    );
    setLoading(false);
    if (res.ok) {
      setSurveys(res.data.surveys);
      const firstPending = res.data.surveys.find((s) => !s.hasResponded);
      if (firstPending && !expandedSurveyId) {
        setExpandedSurveyId(firstPending.id);
      }
    }
  }, [actor, apiFetch, expandedSurveyId]);

  useEffect(() => {
    loadActiveSurveys();
  }, [loadActiveSurveys]);

  if (!actor || actor.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER) {
    return null;
  }

  if (loading && surveys.length === 0) {
    return compactOnEmpty ? null : (
      <div className="no-print rounded-lg border border-slate-200 bg-white p-5 text-xs text-slate-500">
        {isAr ? 'جاري التحقق من استبيانات ضمان الجودة المتاحة...' : 'Checking active QA surveys...'}
      </div>
    );
  }

  if (surveys.length === 0) {
    if (compactOnEmpty) return null;
    return (
      <div className="no-print rounded-lg border border-slate-200 bg-white p-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ClipboardCheck className="w-4 h-4 text-emerald-800 shrink-0" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {isAr ? 'استبيانات مركز ضمان الجودة' : 'Quality Assurance Surveys'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isAr
                ? 'لا توجد استبيانات منشورة وموجهة لدورك الوظيفي في الوقت الحالي.'
                : 'No published quality assurance surveys currently open for your role.'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  const pendingCount = surveys.filter((s) => !s.hasResponded).length;
  if (compactOnEmpty && pendingCount === 0) {
    return null;
  }

  const updateAnswer = (
    surveyId: string,
    questionId: string,
    patch: { numericValue?: number | null; textValue?: string }
  ) => {
    setAnswersBySurvey((prev) => ({
      ...prev,
      [surveyId]: {
        ...(prev[surveyId] ?? {}),
        [questionId]: {
          ...(prev[surveyId]?.[questionId] ?? {}),
          ...patch,
        },
      },
    }));
  };

  const handleSubmit = async (survey: QaSurveyItem, e: React.FormEvent) => {
    e.preventDefault();
    if (submittingId) return;
    setFeedback(null);

    const draft = answersBySurvey[survey.id] ?? {};
    const payloadAnswers = survey.questions.map((q) => {
      const a = draft[q.id];
      return {
        questionId: q.id,
        numericValue: a?.numericValue ?? null,
        textValue: a?.textValue ?? null,
      };
    });

    setSubmittingId(survey.id);
    const res = await apiFetch<{ responseId: string; surveyCode: string }>(
      `/api/v1/grad-studies/qa/surveys/${encodeURIComponent(survey.id)}/respond`,
      {
        method: 'POST',
        body: JSON.stringify({ answers: payloadAnswers }),
      }
    );
    setSubmittingId(null);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر إرسال إجابات الاستبيان.' : 'Failed to submit survey response.'),
      });
      return;
    }

    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم تسجيل مشاركتك في الاستبيان (${survey.code}) بنجاح ورفعها لمركز ضمان الجودة.`
        : `Thank you! Your response for survey (${survey.code}) has been recorded for Quality Assurance.`,
    });
    setExpandedSurveyId(null);
    await loadActiveSurveys();
    onSubmitted?.();
  };

  return (
    <section className="no-print rounded-lg border border-slate-200 bg-white overflow-hidden">
      <div className="border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70">
        <div className="flex items-center gap-2.5 min-w-0">
          <ClipboardCheck className="w-4 h-4 text-emerald-800 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900">
              {isAr
                ? 'استبيانات ضمان الجودة والاعتماد المنشورة'
                : 'Active Quality Assurance Surveys'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isAr
                ? `مطلوب استكمال (${formatNumberEn(pendingCount)}) استبيان منشور من مراقب الجودة`
                : `${formatNumberEn(pendingCount)} open survey(s) awaiting your feedback`}
            </p>
          </div>
        </div>
        <div className="text-xs font-mono tabular-nums text-slate-600">
          {formatNumberEn(surveys.length - pendingCount)} / {formatNumberEn(surveys.length)}{' '}
          {isAr ? 'مكتمل' : 'completed'}
        </div>
      </div>

      {feedback && (
        <div
          className={`mx-5 mt-4 rounded-lg border px-4 py-2.5 text-xs font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="divide-y divide-slate-200">
        {surveys.map((survey) => {
          const isExpanded = expandedSurveyId === survey.id;
          const stdMeta = QA_STANDARD_LABELS[survey.linkedStandardCode];
          const draft = answersBySurvey[survey.id] ?? {};

          return (
            <div key={survey.id} className="p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span className="font-mono font-semibold text-slate-700">{survey.code}</span>
                    <span>·</span>
                    <span>{stdMeta ? (isAr ? stdMeta.ar : stdMeta.en) : survey.linkedStandardCode}</span>
                    {survey.isAnonymous && (
                      <>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1 text-emerald-800 font-medium">
                          <ShieldCheck className="w-3 h-3" />
                          {isAr ? 'إجابات سرية ومجهولة الهوية' : 'Anonymous'}
                        </span>
                      </>
                    )}
                  </div>
                  <h4 className="text-sm font-semibold text-slate-900">
                    {isAr ? survey.titleAr : survey.titleEn}
                  </h4>
                  {(survey.descriptionAr || survey.descriptionEn) && (
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {isAr ? survey.descriptionAr : survey.descriptionEn}
                    </p>
                  )}
                </div>

                <div className="shrink-0">
                  {survey.hasResponded ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{isAr ? 'تمت المشاركة' : 'Submitted'}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setExpandedSurveyId(isExpanded ? null : survey.id)}
                      className="btn-brand px-3.5 py-2 text-xs font-medium whitespace-nowrap"
                    >
                      {isExpanded
                        ? isAr
                          ? 'إخفاء النموذج'
                          : 'Collapse'
                        : isAr
                          ? 'تعبئة الاستبيان'
                          : 'Respond Now'}
                    </button>
                  )}
                </div>
              </div>

              {isExpanded && !survey.hasResponded && (
                <form
                  onSubmit={(e) => handleSubmit(survey, e)}
                  className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-4"
                >
                  {survey.questions.map((q) => {
                    const ans = draft[q.id];
                    return (
                      <div key={q.id} className="space-y-2 border-b border-slate-200 pb-3.5 last:border-b-0 last:pb-0">
                        <div className="text-xs font-medium text-slate-900">
                          <span className="font-mono text-slate-500 me-1.5">
                            {formatNumberEn(q.orderIndex)}.
                          </span>
                          <span>{isAr ? q.promptAr : q.promptEn}</span>
                          {q.isRequired && <span className="text-red-600 ms-1">*</span>}
                        </div>

                        {q.questionType === 'LIKERT_5' && (
                          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                            {LIKERT_LABELS.map((opt) => {
                              const selected = ans?.numericValue === opt.val;
                              return (
                                <button
                                  key={opt.val}
                                  type="button"
                                  onClick={() =>
                                    updateAnswer(survey.id, q.id, { numericValue: opt.val })
                                  }
                                  className={`rounded-md border px-2.5 py-2 text-[11px] font-medium transition-colors text-center ${
                                    selected
                                      ? 'border-emerald-800 bg-emerald-800 text-white'
                                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                                  }`}
                                >
                                  {isAr ? opt.ar : opt.en}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {q.questionType === 'YES_NO' && (
                          <div className="flex items-center gap-2.5">
                            {[
                              { val: 1, ar: 'نعم', en: 'Yes' },
                              { val: 0, ar: 'لا', en: 'No' },
                            ].map((opt) => {
                              const selected = ans?.numericValue === opt.val;
                              return (
                                <button
                                  key={opt.val}
                                  type="button"
                                  onClick={() =>
                                    updateAnswer(survey.id, q.id, { numericValue: opt.val })
                                  }
                                  className={`rounded-md border px-4 py-1.5 text-xs font-medium transition-colors ${
                                    selected
                                      ? 'border-emerald-800 bg-emerald-800 text-white'
                                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                                  }`}
                                >
                                  {isAr ? opt.ar : opt.en}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {q.questionType === 'TEXT' && (
                          <textarea
                            rows={2}
                            value={ans?.textValue ?? ''}
                            onChange={(e) =>
                              updateAnswer(survey.id, q.id, { textValue: e.target.value })
                            }
                            aria-label={isAr ? q.promptAr : q.promptEn}
                            placeholder={
                              isAr
                                ? 'اكتب ملاحظاتك أو مقترحاتك للتحسين...'
                                : 'Write your feedback or improvement suggestions...'
                            }
                            className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                          />
                        )}
                      </div>
                    );
                  })}

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={submittingId === survey.id}
                      className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {submittingId === survey.id
                          ? isAr
                            ? 'جاري الإرسال...'
                            : 'Submitting...'
                          : isAr
                            ? 'إرسال الاستبيان لمركز الجودة'
                            : 'Submit Survey Response'}
                      </span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
