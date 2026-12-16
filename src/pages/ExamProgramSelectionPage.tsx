import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { BookOpen, GraduationCap, Loader2, ArrowRight, Sparkles, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { invalidateActivationCache } from '@/hooks/useActivation';
import { EXAM_PROGRAMS, getExamProgramRoute, type ExamProgramId } from '@/lib/exam-program';
import { toast } from 'sonner';
import { friendlyErrorMessage } from '@/lib/user-facing-error';

export default function ExamProgramSelectionPage() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();
  const jambEnabled = import.meta.env.VITE_ENABLE_JAMB === 'true';
  const [saving, setSaving] = useState<ExamProgramId | null>(null);

  const choose = async (programId: ExamProgramId) => {
    if (!user || saving) return;
    setSaving(programId);
    const { data, error } = await supabase.rpc('select_exam_program', { p_exam_program_id: programId });
    const result = data as { success?: boolean; error?: string } | null;
    if (error || !result?.success) {
      toast.error(friendlyErrorMessage(
        error?.message || result?.error,
        'Could not save your programme choice. Please try again.',
      ));
      setSaving(null);
      return;
    }
    invalidateActivationCache(user.id, programId);
    navigate(getExamProgramRoute(programId), { replace: true });
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center bg-background"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  if (!user) return <Navigate to="/auth" replace />;

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background px-4 py-10 sm:py-14">
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-primary/10 via-background to-accent/5" />
      <div className="pointer-events-none absolute -left-28 top-16 h-72 w-72 rounded-full bg-primary/[0.07] blur-3xl" />
      <div className="pointer-events-none absolute -right-28 bottom-8 h-72 w-72 rounded-full bg-cyan-500/[0.07] blur-3xl" />
      <div className="pointer-events-none absolute inset-0 chalk-texture opacity-20" />

      <section className="relative z-10 w-full max-w-4xl space-y-8 sm:space-y-10">
        <motion.header
          initial={reduceMotion ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          className="space-y-4 text-center"
        >
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-[22px] border border-primary/20 bg-primary/10 text-primary shadow-lg shadow-primary/10">
            <GraduationCap className="h-8 w-8" />
          </div>
          <div className="space-y-2">
            <p className="inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
              <Sparkles className="h-3.5 w-3.5" /> Welcome to Rutex Master
            </p>
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Which programme are you preparing for?</h1>
            <p className="mx-auto max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
              Choose your exam workspace to get the right subjects, study tools, question bank and personalised onboarding.
            </p>
          </div>
        </motion.header>

        <div className={jambEnabled ? "grid gap-4 sm:grid-cols-2" : "mx-auto grid max-w-xl gap-4"}>
          <motion.button
            type="button"
            disabled={saving !== null}
            onClick={() => void choose('jupeb')}
            initial={reduceMotion ? false : { opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.08, duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
            whileHover={reduceMotion ? undefined : { y: -5, scale: 1.01 }}
            whileTap={reduceMotion ? undefined : { scale: 0.99 }}
            className="group relative overflow-hidden rounded-3xl border border-border bg-card p-6 text-left shadow-sm transition-[border-color,box-shadow] hover:border-primary/50 hover:shadow-xl hover:shadow-primary/5 disabled:cursor-wait disabled:opacity-70 sm:p-7"
          >
            <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-violet-500/10 blur-2xl transition-transform duration-500 group-hover:scale-125" />
            <div className="relative">
              <div className="mb-6 flex items-center justify-between">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/10">
                  <BookOpen className="h-7 w-7" />
                </div>
                <span className="rounded-full border border-primary/15 bg-primary/5 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-primary">Advanced level</span>
              </div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">Foundation programme</p>
              <h2 className="mt-2 text-3xl font-bold tracking-tight">JUPEB</h2>
              <p className="mt-3 min-h-12 max-w-sm text-sm leading-relaxed text-muted-foreground">
                {EXAM_PROGRAMS.jupeb.description}. Build your subject plan and follow your syllabus.
              </p>
              <div className="mt-7 flex items-center justify-between border-t border-border/70 pt-4">
                <span className="inline-flex items-center gap-2 text-sm font-semibold text-primary">
                  {saving === 'jupeb' ? <Loader2 className="h-4 w-4 animate-spin" /> : <>Enter JUPEB <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" /></>}
                </span>
                <span className="text-[10px] text-muted-foreground">JUPEB workspace</span>
              </div>
            </div>
          </motion.button>

          {jambEnabled && (
            <motion.button
              type="button"
              disabled={saving !== null}
              onClick={() => void choose('jamb')}
              initial={reduceMotion ? false : { opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.16, duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
              whileHover={reduceMotion ? undefined : { y: -5, scale: 1.01 }}
              whileTap={reduceMotion ? undefined : { scale: 0.99 }}
              className="group relative overflow-hidden rounded-3xl border border-border bg-card p-6 text-left shadow-sm transition-[border-color,box-shadow] hover:border-cyan-500/50 hover:shadow-xl hover:shadow-cyan-500/5 disabled:cursor-wait disabled:opacity-70 sm:p-7"
            >
              <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-cyan-500/10 blur-2xl transition-transform duration-500 group-hover:scale-125" />
              <div className="relative">
                <div className="mb-6 flex items-center justify-between">
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/10 text-cyan-600 ring-1 ring-cyan-500/10">
                    <GraduationCap className="h-7 w-7" />
                  </div>
                  <span className="rounded-full border border-cyan-500/15 bg-cyan-500/5 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-cyan-600">UTME</span>
                </div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">University entrance</p>
                <h2 className="mt-2 text-3xl font-bold tracking-tight">JAMB / UTME</h2>
                <p className="mt-3 min-h-12 max-w-sm text-sm leading-relaxed text-muted-foreground">
                  {EXAM_PROGRAMS.jamb.description}. Practise across your selected UTME subjects.
                </p>
                <div className="mt-7 flex items-center justify-between border-t border-border/70 pt-4">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-cyan-600">
                    {saving === 'jamb' ? <Loader2 className="h-4 w-4 animate-spin" /> : <>Enter JAMB <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" /></>}
                  </span>
                  <span className="text-[10px] text-muted-foreground">JAMB workspace</span>
                </div>
              </div>
            </motion.button>
          )}
        </div>

        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.24, duration: 0.35 }}
          className="mx-auto flex max-w-2xl items-start gap-3 rounded-2xl border border-border/70 bg-muted/40 px-4 py-4"
        >
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <div className="space-y-1">
            <p className="text-xs font-semibold">Your programmes stay separate</p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Each programme has its own one-day free trial that starts the first time you enter it. Your study progress, onboarding and activation are saved independently, and you can switch workspaces later from the menu.
            </p>
          </div>
        </motion.div>
      </section>
    </main>
  );
}
