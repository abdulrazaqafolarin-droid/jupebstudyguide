import { useState } from 'react';
import { StudySessionData } from '@/types/syllabus';
import { Button } from './ui/button';
import { Plus, GraduationCap, BookOpen } from 'lucide-react';
import SessionCard from './SessionCard';
import NewSessionModal from './NewSessionModal';
import { SyllabusTopBar } from './syllabus/SyllabusTopBar';
import { Subject } from '@/types/question';

interface SessionListViewProps {
  sessions: StudySessionData[];
  onCreateSession: (name: string, subjects: Subject[], startDate: string, dailyGoalMinutes: number) => void;
  onCompleteDay: (sessionId: string, day: number, masteryScore: number) => void;
  canAdvanceToDay: (sessionId: string, day: number) => boolean;
  onRenameSession: (id: string, name: string) => void;
  onPauseSession: (id: string) => void;
  onResumeSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onBack: () => void;
  onStartTeaching?: (session: StudySessionData, day: number) => void;
}

export function SessionListView({
  sessions,
  onCreateSession,
  onCompleteDay,
  canAdvanceToDay,
  onRenameSession,
  onPauseSession,
  onResumeSession,
  onDeleteSession,
  onBack,
  onStartTeaching,
}: SessionListViewProps) {
  const [showNewModal, setShowNewModal] = useState(false);

  return (
    <div className="syllabus-glass-page min-h-screen">
      {/* Header */}
      <SyllabusTopBar
        onBack={onBack}
        title="30-Day Syllabus"
        right={(
          <Button
            size="sm"
            onClick={() => setShowNewModal(true)}
            className="gap-1.5 bg-gradient-to-r from-primary to-accent hover:opacity-90"
          >
            <Plus className="w-4 h-4" />
            <span className="hidden min-[380px]:inline">New Session</span>
            <span className="min-[380px]:hidden">New</span>
          </Button>
        )}
      />

      <main className="max-w-4xl mx-auto px-4 py-8 space-y-6">
        {/* Empty state */}
        {sessions.length === 0 && (
          <div className="text-center py-16">
            <div className="stream-glass-icon w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-6 text-primary">
              <GraduationCap className="w-10 h-10" />
            </div>
            <h2 className="text-2xl font-bold mb-2">No Study Sessions Yet</h2>
            <p className="text-muted-foreground max-w-md mx-auto mb-8">
              Create your first 30-day study session to start mastering the JUPEB syllabus with AI-guided learning.
            </p>
            <Button
              size="lg"
              onClick={() => setShowNewModal(true)}
              className="gap-2 bg-gradient-to-r from-primary to-accent"
            >
              <Plus className="w-5 h-5" />
              Create Your First Session
            </Button>
          </div>
        )}

        {/* Session cards */}
        <div className="space-y-4">
          {sessions.map(session => (
            <SessionCard
              key={session.id}
              session={session}
              onCompleteDay={onCompleteDay}
              canAdvanceToDay={canAdvanceToDay}
              onRename={onRenameSession}
              onPause={onPauseSession}
              onResume={onResumeSession}
              onDelete={onDeleteSession}
              onStartTeaching={onStartTeaching}
            />
          ))}
        </div>

        {/* Quick tip */}
        {sessions.length > 0 && (
          <div className="glass-card rounded-xl p-5">
            <div className="flex items-start gap-3">
              <span className="stream-glass-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-primary">
                <BookOpen className="w-4 h-4" />
              </span>
              <div className="text-sm text-muted-foreground">
                <p className="font-medium text-foreground mb-1">Pro Tip</p>
                <p>
                  You can create multiple sessions to focus on different subjects or study goals.
                  Each session tracks its own progress independently.
                </p>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* New Session Modal */}
      <NewSessionModal
        open={showNewModal}
        onClose={() => setShowNewModal(false)}
        onCreate={(name, subjects, startDate, dailyGoal) => {
          onCreateSession(name, subjects, startDate, dailyGoal);
          setShowNewModal(false);
        }}
      />
    </div>
  );
}

export default SessionListView;
