import { useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { Users, Link2, Loader2, ArrowRight, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import {
  buildGroupInviteDownloadPath,
  normalizeGroupInviteProgram,
  normalizeGroupInviteToken,
} from '@/lib/group-invite';
import { isInAppBrowser } from '@/lib/browser-environment';
import { InAppBrowserNotice } from '@/components/InAppBrowserNotice';
import { toast } from 'sonner';

const CONVERSATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default function GroupInvitePage() {
  const params = useParams<{ token: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const [joining, setJoining] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const token = normalizeGroupInviteToken(params.token);
  const tokenIsValid = token !== null;
  const program = normalizeGroupInviteProgram(
    new URLSearchParams(location.search).get('program'),
  );
  const browserJoinRequested =
    new URLSearchParams(location.search).get('web') === '1';
  const openedInAppBrowser = isInAppBrowser();

  // Android App Links deliver this URL inside the app. A browser landing here
  // means the app is not installed (or verification has not completed yet),
  // so keep the invite and send the visitor to the official install page.
  if (!Capacitor.isNativePlatform() && token && !browserJoinRequested) {
    return <Navigate to={buildGroupInviteDownloadPath(token, program)} replace />;
  }

  const handleJoin = async () => {
    if (!token || joining) return;

    if (!user) {
      navigate('/auth', {
        state: {
          from: {
            pathname: location.pathname,
            search: location.search,
            hash: location.hash,
          },
        },
      });
      return;
    }

    setJoining(true);
    setErrorMessage('');
    try {
      const { data, error } = await supabase.rpc('join_group_by_invite', {
        p_token: token,
      });

      if (error) throw error;

      const conversationId = typeof data === 'string' ? data : '';
      if (!CONVERSATION_ID_PATTERN.test(conversationId)) {
        throw new Error('The invite could not be completed. Please try again.');
      }

      toast.success('You joined the group');
      const chatPath = program === 'jamb' ? '/jamb/chat/' : '/chat/';
      navigate(`${chatPath}${encodeURIComponent(conversationId)}`, { replace: true });
    } catch (error) {
      console.error('Group invite join failed:', error);
      const message = error instanceof Error ? error.message : '';
      setErrorMessage(
        message.toLowerCase().includes('invalid')
          ? 'This invite link is invalid or has expired.'
          : message || 'Could not join this group. Please try again.',
      );
    } finally {
      setJoining(false);
    }
  };

  return (
    <main className="min-h-[100dvh] flex items-center justify-center bg-gradient-to-br from-background via-background to-secondary/20 p-4">
      <Card className="w-full max-w-md border-border/60 shadow-xl">
        <CardHeader className="text-center space-y-3">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            {tokenIsValid ? <Users className="h-7 w-7" /> : <Link2 className="h-7 w-7" />}
          </div>
          <CardTitle className="text-xl">You’re invited to a group</CardTitle>
          <CardDescription>
            Join the conversation in Rutex Master and start chatting with the group.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!tokenIsValid ? (
            <p className="rounded-xl bg-destructive/10 p-3 text-center text-sm text-destructive">
              This group invite link is invalid.
            </p>
          ) : (
            <>
              <div className="flex items-start gap-3 rounded-xl bg-secondary/40 p-3">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <p className="text-xs leading-relaxed text-muted-foreground">
                  You’ll join only after signing in and choosing to join. Opening this link does not add you automatically.
                </p>
              </div>
              {openedInAppBrowser && <InAppBrowserNotice />}
              {errorMessage && (
                <p role="alert" className="rounded-xl bg-destructive/10 p-3 text-center text-sm text-destructive">
                  {errorMessage}
                </p>
              )}
              <Button
                className="w-full"
                onClick={handleJoin}
                disabled={authLoading || joining}
              >
                {authLoading || joining ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <ArrowRight className="mr-2 h-4 w-4" />
                )}
                {authLoading
                  ? 'Checking account…'
                  : joining
                    ? 'Joining group…'
                    : user
                      ? 'Join group'
                      : 'Sign in to join group'}
              </Button>
            </>
          )}
          <p className="text-center text-xs text-muted-foreground">
            Need an account? Sign in here to create one.
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
