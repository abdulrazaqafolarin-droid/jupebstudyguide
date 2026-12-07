import React, { useState } from 'react';
import { Subject, SUBJECT_INFO } from '@/types/question';
import { UserSubjectCombination } from '@/types/syllabus';
import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import { cn } from '@/lib/utils';
import { GraduationCap, BookOpen, Calendar, ChevronRight, Info } from 'lucide-react';

interface SyllabusSetupProps {
  onStart: (combination: UserSubjectCombination) => void;
  onCancel: () => void;
  /** Electives pre-picked from the onboarding flow (biology/math). */
  initialElectives?: Subject[];
}

export const SyllabusSetup: React.FC<SyllabusSetupProps> = ({ onStart, onCancel, initialElectives = [] }) => {
  // Physics and Chemistry are mandatory for all JUPEB students
  const [hasBiology, setHasBiology] = useState(initialElectives.includes('biology'));
  const [hasMath, setHasMath] = useState(initialElectives.includes('math'));

  const handleStart = () => {
    const combination: UserSubjectCombination = {
      core: ['physics', 'chemistry'],
      elective: [],
    };
    
    if (hasBiology) combination.elective.push('biology');
    if (hasMath) combination.elective.push('math');
    
    onStart(combination);
  };

  const selectedCount = 2 + (hasBiology ? 1 : 0) + (hasMath ? 1 : 0);

  return (
    <section className="glass-card max-w-lg mx-auto rounded-2xl">
      <div className="p-6 text-center">
        <div className="stream-glass-icon mx-auto w-16 h-16 rounded-full flex items-center justify-center mb-4 text-primary">
          <GraduationCap className="w-8 h-8" />
        </div>
        <h2 className="text-2xl font-bold">30-Day JUPEB Syllabus</h2>
        <p className="text-sm text-muted-foreground mt-1.5">
          Master the entire syllabus with our AI-guided learning program
        </p>
      </div>
      
      <div className="px-6 pb-6 space-y-6">
        {/* Info Banner */}
        <div className="glass-chip rounded-xl p-4 flex gap-3">
          <Info className="w-5 h-5 text-primary flex-shrink-0 mt-0.5" />
          <div className="text-sm">
            <p className="font-medium text-foreground">How it works:</p>
            <ul className="text-muted-foreground mt-1 space-y-1">
              <li>• AI divides topics into 30 daily lessons</li>
              <li>• Each day has specific learning objectives</li>
              <li>• You must demonstrate understanding before advancing</li>
              <li>• AI tutor helps you master each concept</li>
            </ul>
          </div>
        </div>

        {/* Core Subjects - Always Selected */}
        <div className="space-y-3">
          <h4 className="text-sm font-medium text-muted-foreground flex items-center gap-2">
            <BookOpen className="w-4 h-4" />
            Core Subjects (Required)
          </h4>
          
          <div className="grid grid-cols-2 gap-3">
            {(['physics', 'chemistry'] as Subject[]).map(subject => {
              const info = SUBJECT_INFO[subject];
              return (
                <div
                  key={subject}
                  className={cn(
                    'glass-chip p-4 rounded-xl border-primary/50 bg-primary/10',
                    'flex items-center gap-3'
                  )}
                >
                  <span className="shrink-0 text-2xl">{info.icon}</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium leading-snug break-words">{info.name}</p>
                    <p className="text-xs text-muted-foreground">Required</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Elective Subjects */}
        <div className="space-y-3">
          <h4 className="text-sm font-medium text-muted-foreground flex items-center gap-2">
            <Calendar className="w-4 h-4" />
            Elective Subjects (Select if applicable)
          </h4>
          
          <div className="grid grid-cols-2 gap-3">
            {/* Biology */}
            <button
              type="button"
              aria-pressed={hasBiology}
              onClick={() => setHasBiology(!hasBiology)}
              className={cn(
                'glass-chip p-4 rounded-xl transition-all text-left',
                'flex items-center gap-3',
                hasBiology
                  ? 'border-primary bg-primary/15 shadow-[0_0_0_1px_hsl(var(--primary)/0.4)]'
                  : 'hover:border-primary/50'
              )}
            >
              <Checkbox checked={hasBiology} className="pointer-events-none shrink-0" />
              <span className="shrink-0 text-2xl">{SUBJECT_INFO.biology.icon}</span>
              <div className="min-w-0 flex-1">
                <p className="font-medium leading-snug break-words">Biology</p>
                <p className="text-xs text-muted-foreground">Optional</p>
              </div>
            </button>

            {/* Mathematics */}
            <button
              type="button"
              aria-pressed={hasMath}
              onClick={() => setHasMath(!hasMath)}
              className={cn(
                'glass-chip p-4 rounded-xl transition-all text-left',
                'flex items-center gap-3',
                hasMath
                  ? 'border-primary bg-primary/15 shadow-[0_0_0_1px_hsl(var(--primary)/0.4)]'
                  : 'hover:border-primary/50'
              )}
            >
              <Checkbox checked={hasMath} className="pointer-events-none shrink-0" />
              <span className="shrink-0 text-2xl">{SUBJECT_INFO.math.icon}</span>
              <div className="min-w-0 flex-1">
                <p className="font-medium leading-snug break-words">Mathematics</p>
                <p className="text-xs text-muted-foreground">Optional</p>
              </div>
            </button>
          </div>
        </div>

        {/* Summary */}
        <div className="glass-chip rounded-xl p-4">
          <p className="text-sm text-center">
            You will study <span className="font-bold text-primary">{selectedCount} subjects</span> over{' '}
            <span className="font-bold text-primary">30 days</span>
          </p>
        </div>

        {/* Actions */}
        <div className="flex gap-3">
          <Button variant="outline" onClick={onCancel} className="flex-1">
            Cancel
          </Button>
          <Button onClick={handleStart} className="flex-1 gap-2 bg-gradient-to-r from-primary to-accent hover:opacity-90">
            Start Learning
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
      </div>
    </section>
  );
};

export default SyllabusSetup;
