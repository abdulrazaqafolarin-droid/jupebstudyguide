import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Capacitor } from '@capacitor/core';
import { X, Users, Edit3, LogOut, Trash2, Check, Loader2, Camera, UserMinus, Plus, Search, Shield, ShieldOff, AlertTriangle, Crown, ArrowRight, MessageSquareOff, MessageSquare, Share2, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { UserAvatar } from '@/components/UserAvatar';
import { UserProfileDialog } from '@/components/profile/UserProfileDialog';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { buildGroupInvitePath, GROUP_INVITE_PUBLIC_HOST } from '@/lib/group-invite';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';

interface GroupMember {
  user_id: string;
  display_name: string | null;
  avatar_url: string | null;
  is_admin: boolean;
}

interface GroupInfoPanelProps {
  isOpen: boolean;
  onClose: () => void;
  conversationId: string;
  groupName: string;
  groupAvatar?: string | null;
  onDeleted?: () => void;
  onLeft?: () => void;
  onStartChatWith?: (userId: string) => void;
}

type ConfirmAction = 'kick' | 'leave' | 'delete' | 'promote' | 'demote' | null;

export function GroupInfoPanel({ isOpen, onClose, conversationId, groupName, groupAvatar, onDeleted, onLeft, onStartChatWith }: GroupInfoPanelProps) {
  const { user } = useAuth();
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingName, setEditingName] = useState(false);
  const [newName, setNewName] = useState(groupName);
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [messagesPolicy, setMessagesPolicy] = useState('all');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(groupAvatar ?? null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [confirmMemberId, setConfirmMemberId] = useState<string | null>(null);
  const [confirmMemberName, setConfirmMemberName] = useState('');
  const [confirmTargetName, setConfirmTargetName] = useState('');
  const [createdBy, setCreatedBy] = useState<string | null>(null);

  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GroupMember[]>([]);
  const [searching, setSearching] = useState(false);
  const [addingMember, setAddingMember] = useState(false);
  const [muted, setMuted] = useState(false);
  const [profileTarget, setProfileTarget] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [sharingInvite, setSharingInvite] = useState(false);

  const isAdmin = members.find(m => m.user_id === user?.id)?.is_admin ?? false;
  const adminCount = members.filter(m => m.is_admin).length;
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen || !conversationId || !user) return;
    setLoading(true);
    setAddMemberOpen(false);
    setSearchQuery('');
    setSearchResults([]);
    setConfirmAction(null);
    setConfirmMemberId(null);
    // Reset per-conversation state so switching groups never shows the
    // previous group's avatar/name/policy while the new one loads.
    setAvatarUrl(null);
    setMessagesPolicy('all');

    Promise.all([
      supabase.from('conversations').select('group_avatar, created_by').eq('id', conversationId).single(),
      supabase.from('conversation_participants').select('user_id').eq('conversation_id', conversationId),
      supabase.rpc('is_muted', { p_conversation_id: conversationId }),
      // Try is_admin column (may fail until migration is applied - error is handled in then())
      supabase.from('conversation_participants').select('user_id, is_admin').eq('conversation_id', conversationId),
      // Try messages_policy column (may fail until migration is applied - error is handled in then())
      supabase.from('conversations').select('messages_policy').eq('id', conversationId).single(),
    ]).then(async ([convRes, partsRes, muteRes, adminRes, policyRes]) => {
      if (convRes.error) { setLoading(false); return; }
      if (convRes.data?.group_avatar) setAvatarUrl(convRes.data.group_avatar);
      const cby = (convRes.data as { created_by?: string } | null)?.created_by ?? null;
      setCreatedBy(cby);
      if (!muteRes?.error && muteRes.data !== null && typeof muteRes.data === 'boolean') setMuted(muteRes.data);
      // messages_policy with graceful fallback if column doesn't exist yet
      if (!policyRes?.error && policyRes?.data?.messages_policy) setMessagesPolicy(policyRes.data.messages_policy);
      if (!partsRes.error && partsRes.data && partsRes.data.length > 0) {
        const userIds = partsRes.data.map(p => p.user_id);
        // is_admin with graceful fallback to created_by (or all members as fallback)
        let adminSet: Set<string>;
        if (!adminRes?.error && adminRes?.data && Array.isArray(adminRes.data) && adminRes.data.length > 0) {
          adminSet = new Set(adminRes.data.filter(p => p.is_admin).map(p => p.user_id));
        } else if (cby) {
          adminSet = new Set([cby]);
        } else {
          adminSet = new Set(userIds);
        }
        const { data: profiles } = await supabase
          .from('profiles')
          .select('user_id, display_name, avatar_url')
          .in('user_id', userIds);
        const profileMap = new Map((profiles || []).map(p => [p.user_id, p]));
        setMembers(partsRes.data.map(p => ({
          user_id: p.user_id,
          display_name: profileMap.get(p.user_id)?.display_name ?? null,
          avatar_url: profileMap.get(p.user_id)?.avatar_url ?? null,
          is_admin: adminSet.has(p.user_id),
        })));
      } else if (!partsRes.error) {
        setMembers([]);
      }
      setLoading(false);
    });
  }, [isOpen, conversationId, user]);

  useEffect(() => { setNewName(groupName); }, [groupName]);

  useEffect(() => {
    if (!user || !isAdmin || searchQuery.trim().length < 2) { setSearchResults([]); return; }
    setSearching(true);
    const timer = setTimeout(async () => {
      const memberIds = new Set(members.map(m => m.user_id));
      let query = supabase
        .from('profiles')
        .select('user_id, display_name, avatar_url')
        .neq('user_id', user.id);
      // PostgREST rejects an empty `in ()` list — only exclude when non-empty.
      if (memberIds.size > 0) {
        query = query.not('user_id', 'in', `(${[...memberIds].join(',')})`);
      }
      const { data } = await query
        .ilike('display_name', `%${searchQuery}%`)
        .limit(10);
      setSearchResults((data || []).map(p => ({ ...p, is_admin: false })));
      setSearching(false);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, user, isAdmin, members]);

  const insertSystemMsg = async (type: string, content: string) => {
    try {
      await supabase.rpc('insert_group_system_message', {
        p_conversation_id: conversationId,
        p_message_type: type,
        p_content: content,
      });
    } catch { /* best effort */ }
  };

  const handleShareGroup = async () => {
    if (!user || sharingInvite) return;
    setSharingInvite(true);

    try {
      const { data, error } = await supabase.rpc('create_group_invite', {
        p_conversation_id: conversationId,
      });
      if (error) throw error;

      const token = typeof data === 'string' ? data : '';
      if (!/^[a-f0-9]{64}$/i.test(token)) {
        throw new Error('Could not create a group invite link.');
      }

      const configuredOrigin = import.meta.env.VITE_APP_URL?.trim();
      const shareOrigin = (configuredOrigin || (
        Capacitor.isNativePlatform()
          ? `https://${GROUP_INVITE_PUBLIC_HOST}`
          : window.location.origin
      )).replace(/\/+$/, '');
      const program = window.location.pathname.startsWith('/jamb/') ? 'jamb' : 'jupeb';
      const url = new URL(buildGroupInvitePath(token, program), shareOrigin);
      const shareUrl = url.toString();
      setInviteLink(shareUrl);

      if (typeof navigator.share === 'function') {
        try {
          await navigator.share({
            title: `Join ${groupName} on Rutex Master`,
            text: `Join the ${groupName} group on Rutex Master.`,
            url: shareUrl,
          });
          toast.success('Group invite link shared');
          return;
        } catch (shareError) {
          if ((shareError as { name?: string })?.name === 'AbortError') return;
        }
      }

      try {
        await navigator.clipboard.writeText(shareUrl);
        toast.success('Group invite link copied');
      } catch {
        toast.info('Invite link is ready below. Copy it to share.');
      }
    } catch (error) {
      console.error('Group invite creation failed:', error);
      toast.error('Could not create a group invite link. Please try again.');
    } finally {
      setSharingInvite(false);
    }
  };

  const handleCopyInviteLink = async () => {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      toast.success('Group invite link copied');
    } catch {
      toast.error('Could not copy the link. Select the link and copy it manually.');
    }
  };


  const handleSaveName = async () => {
    const trimmed = newName.trim();
    if (!trimmed || trimmed === groupName) { setEditingName(false); return; }
    if (trimmed.length > 50) { toast.error('Max 50 characters'); return; }
    setSaving(true);
    const { error } = await supabase.from('conversations').update({ group_name: trimmed }).eq('id', conversationId);
    if (error) toast.error('Failed to rename group');
    else {
      await insertSystemMsg('group_name_changed', `Group name changed to "${trimmed}"`);
      toast.success('Group renamed');
    }
    setSaving(false);
    setEditingName(false);
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !isAdmin) return;
    if (file.size > 5 * 1024 * 1024) { toast.error('Avatar must be under 5MB'); return; }
    setUploadingAvatar(true);
    try {
      const rawExt = file.name.split('.').pop() || 'jpg';
      const ext = /^[a-z0-9]{1,5}$/i.test(rawExt) ? rawExt.toLowerCase() : 'jpg';
      const path = `${user.id}/group-avatars/${conversationId}/${crypto.randomUUID()}.${ext}`;
      const { error: uploadError } = await supabase.storage.from('chat-images').upload(path, file, { upsert: true, contentType: file.type || undefined });
      if (uploadError) throw uploadError;
      const publicUrl = supabase.storage.from('chat-images').getPublicUrl(path).data?.publicUrl ?? null;
      if (!publicUrl) throw new Error('Failed to get public URL');
      const { error: updateError } = await supabase.from('conversations').update({ group_avatar: publicUrl }).eq('id', conversationId);
      if (updateError) throw updateError;
      setAvatarUrl(publicUrl);
      await insertSystemMsg('group_photo_changed', 'Group photo changed');
      toast.success('Group avatar updated');
    } catch { toast.error('Failed to upload avatar'); }
    setUploadingAvatar(false);
  };

  const handleToggleAdmin = async (memberId: string, makeAdmin: boolean) => {
    if (!isAdmin) return;
    const targetIsAdmin = members.find(m => m.user_id === memberId)?.is_admin;
    if (!makeAdmin && memberId === createdBy) {
      toast.error('The group creator cannot be demoted');
      return;
    }
    if (!makeAdmin && user?.id !== createdBy && targetIsAdmin) {
      toast.error('Only the group creator can demote admins');
      return;
    }
    if (!makeAdmin && adminCount <= 1 && targetIsAdmin) {
      toast.error('Group must have at least one admin');
      return;
    }
    const { error } = await supabase
      .from('conversation_participants')
      .update({ is_admin: makeAdmin })
      .eq('conversation_id', conversationId)
      .eq('user_id', memberId);
    if (error) { toast.error('Failed to update admin'); return; }
    setMembers(prev => prev.map(m => m.user_id === memberId ? { ...m, is_admin: makeAdmin } : m));
    const targetName = members.find(m => m.user_id === memberId)?.display_name || 'User';
    await insertSystemMsg(
      makeAdmin ? 'group_admin_promoted' : 'group_admin_demoted',
      makeAdmin ? `${targetName} was promoted to admin` : `${targetName} was demoted from admin`
    );
    toast.success(makeAdmin ? `${targetName} promoted to admin` : `${targetName} demoted from admin`);
  };

  const handleToggleMessagesPolicy = async () => {
    if (!isAdmin) return;
    const newPolicy = messagesPolicy === 'all' ? 'admins' : 'all';
    const { error } = await supabase
      .from('conversations')
      .update({ messages_policy: newPolicy })
      .eq('id', conversationId);
    if (error) { toast.error('Failed to update message policy'); return; }
    setMessagesPolicy(newPolicy);
    toast.success(newPolicy === 'admins' ? 'Only admins can send messages' : 'All members can send messages');
  };

  const handleToggleMute = async () => {
    const { data, error } = await supabase.rpc('toggle_mute_conversation', { p_conversation_id: conversationId });
    if (error) {
      toast.error('Failed to update mute setting');
      return;
    }
    if (typeof data === 'boolean') setMuted(data);
  };

  const handleLeave = async () => {
    if (!user) return;
    setLeaving(true);
    if (isAdmin && adminCount <= 1) {
      const isOnlyAdmin = adminCount === 1;
      if (isOnlyAdmin && members.length > 1) {
        const nextAdmin = members
          .filter(m => m.user_id !== user.id)
          .sort((a, b) => a.user_id.localeCompare(b.user_id))[0];
        if (nextAdmin) {
          await supabase
            .from('conversation_participants')
            .update({ is_admin: true })
            .eq('conversation_id', conversationId)
            .eq('user_id', nextAdmin.user_id);
          setMembers(prev => prev.map(m => m.user_id === nextAdmin.user_id ? { ...m, is_admin: true } : m));
        }
      }
    }
    const { error } = await supabase.from('conversation_participants').delete().eq('conversation_id', conversationId).eq('user_id', user.id);
    if (error) { toast.error('Failed to leave group'); setLeaving(false); return; }
    const ownName = members.find(m => m.user_id === user.id)?.display_name || 'A member';
    await insertSystemMsg('group_member_left', `${ownName} left the group`);
    toast.success('Left group');
    onLeft?.();
    onClose();
  };

  const handleDelete = async () => {
    if (!user || !isAdmin) return;
    setDeleting(true);
    const { error } = await supabase.from('conversations').delete().eq('id', conversationId);
    setDeleting(false);
    if (error) {
      toast.error('Failed to delete group');
      return;
    }
    toast.success('Group deleted');
    onDeleted?.();
    onClose();
  };

  const handleKick = async (memberId: string) => {
    if (!isAdmin) return;
    const { error } = await supabase.from('conversation_participants').delete().eq('conversation_id', conversationId).eq('user_id', memberId);
    if (error) { toast.error('Failed to remove member'); return; }
    const kicked = members.find(m => m.user_id === memberId);
    setMembers(prev => prev.filter(m => m.user_id !== memberId));
    await insertSystemMsg('group_member_removed', `${kicked?.display_name || 'A member'} was removed`);
    toast.success('Member removed');
  };

  const handleAddMember = async (profile: GroupMember) => {
    if (!isAdmin) return;
    try {
      const { data: canAdd } = await supabase.rpc('can_add_to_group', { p_target_user_id: profile.user_id });
      if (canAdd === false) { toast.error('This user restricts being added to groups'); return; }
    } catch { /* assume allowed */ }
    setAddingMember(true);
    const now = new Date().toISOString();
    const { error } = await supabase.from('conversation_participants').insert({
      conversation_id: conversationId,
      user_id: profile.user_id,
      last_read_at: now,
    });
    if (error) { toast.error('Failed to add member'); setAddingMember(false); return; }
    setMembers(prev => [...prev, { ...profile, is_admin: false }]);
    setSearchResults(prev => prev.filter(p => p.user_id !== profile.user_id));
    setSearchQuery('');
    await insertSystemMsg('group_member_added', `${profile.display_name || 'User'} was added`);
    toast.success(`${profile.display_name || 'User'} added`);
    setAddingMember(false);
  };

  const requestConfirm = (action: ConfirmAction, memberId?: string, memberName?: string) => {
    setConfirmAction(action);
    setConfirmMemberId(memberId ?? null);
    setConfirmMemberName(memberName ?? '');
    if (action === 'promote' || action === 'demote') {
      setConfirmTargetName(memberName ?? '');
    }
  };

  const executeConfirmed = () => {
    if (confirmAction === 'kick' && confirmMemberId) handleKick(confirmMemberId);
    else if (confirmAction === 'leave') handleLeave();
    else if (confirmAction === 'delete') handleDelete();
    else if (confirmAction === 'promote' && confirmMemberId) handleToggleAdmin(confirmMemberId, true);
    else if (confirmAction === 'demote' && confirmMemberId) handleToggleAdmin(confirmMemberId, false);
    setConfirmAction(null);
    setConfirmMemberId(null);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ scale: 0.92, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.92, opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
            className="bg-card rounded-2xl border shadow-xl w-full max-w-sm max-h-[80vh] flex flex-col"
          >
            <div className="flex items-center justify-between p-4 border-b border-border shrink-0">
              <h2 className="font-semibold flex items-center gap-2">
                <Users className="w-4 h-4" />
                Group Info
              </h2>
              <button onClick={onClose} className="p-1 rounded-lg hover:bg-accent transition-colors">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 border-b border-border shrink-0 space-y-3">
              <div className="flex items-center gap-3">
                <div className="relative shrink-0 group">
                  <UserAvatar
                    url={avatarUrl}
                    name={groupName}
                    className="w-14 h-14"
                    fallback={<Users className="w-6 h-6 text-primary" />}
                    viewable
                  />
                  {isAdmin && (
                    <>
                      <button
                        onClick={() => fileInputRef.current?.click()}
                        className="absolute inset-0 rounded-full bg-black/0 hover:bg-black/40 transition-colors flex items-center justify-center"
                        title="Change avatar"
                      >
                        {uploadingAvatar ? (
                          <Loader2 className="w-5 h-5 text-white animate-spin" />
                        ) : (
                          <Camera className="w-5 h-5 text-white opacity-0 group-hover:opacity-100 max-md:opacity-100 transition-opacity" />
                        )}
                      </button>
                      <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} />
                    </>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  {editingName ? (
                    <div className="flex items-center gap-1">
                      <Input
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        className="h-8 text-sm"
                        autoFocus
                        maxLength={50}
                        onKeyDown={(e) => { if (e.key === 'Enter') handleSaveName(); if (e.key === 'Escape') setEditingName(false); }}
                      />
                      <Button size="sm" variant="ghost" className="h-8 w-8 rounded-full p-0" onClick={handleSaveName} disabled={saving}>
                        {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-sm truncate">{groupName}</span>
                      {isAdmin && (
                        <button onClick={() => setEditingName(true)} className="p-0.5 rounded hover:bg-accent shrink-0">
                          <Edit3 className="w-3 h-3 text-muted-foreground" />
                        </button>
                      )}
                    </div>
                  )}
                  <span className="text-[10px] text-muted-foreground">{members.length} member{members.length !== 1 ? 's' : ''}</span>
                </div>
              </div>
            </div>

            {addMemberOpen && isAdmin && (
              <div className="p-3 border-b border-border shrink-0 space-y-2">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                  <Input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search users to add..."
                    className="pl-8 bg-secondary/50 h-8 text-xs"
                    autoFocus
                  />
                </div>
                {searching && <p className="text-xs text-muted-foreground text-center py-1">Searching...</p>}
                {!searching && searchQuery.length >= 2 && searchResults.length === 0 && (
                  <p className="text-xs text-muted-foreground text-center py-1">No users found</p>
                )}
                <div className="max-h-32 overflow-y-auto space-y-0.5">
                  {searchResults.map(profile => (
                    <button
                      key={profile.user_id}
                      onClick={() => handleAddMember(profile)}
                      disabled={addingMember}
                      className="w-full flex items-center gap-2 p-2 rounded-lg hover:bg-accent/50 transition-colors text-left"
                    >
                      <UserAvatar url={profile.avatar_url} name={profile.display_name} className="w-7 h-7" targetUserId={profile.user_id} />
                      <span className="flex-1 text-xs font-medium truncate">{profile.display_name || 'User'}</span>
                      <Plus className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
              {loading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                </div>
              ) : (
                <>
                  {isAdmin && (
                    <button
                      onClick={() => setAddMemberOpen(v => !v)}
                      className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-accent/50 transition-colors text-left"
                    >
                      <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                        <Plus className="w-4 h-4 text-primary" />
                      </div>
                      <span className="text-sm font-medium">Add Members</span>
                    </button>
                  )}
                  {members.map((member) => {
                    const isMemberAdmin = member.is_admin;
                    const isSelf = member.user_id === user?.id;
                    return (
                      <div key={member.user_id} className="group">
                        <div className="flex items-center gap-3 p-2.5 pr-1 rounded-xl hover:bg-accent/40 transition-colors">
                          <button
                            onClick={() => setProfileTarget(member.user_id)}
                            className="flex items-center gap-3 flex-1 min-w-0 text-left"
                          >
                            <UserAvatar url={member.avatar_url} name={member.display_name} className="w-9 h-9 shrink-0" targetUserId={member.user_id} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-sm font-medium truncate">
                                  {member.display_name || 'User'}
                                </span>
                                {member.user_id === createdBy ? (
                                  <span className="text-[9px] text-amber-500 bg-amber-500/10 px-1.5 py-0.5 rounded-full shrink-0 font-medium">
                                    creator
                                  </span>
                                ) : isMemberAdmin && (
                                  <span className="text-[9px] text-primary bg-primary/10 px-1.5 py-0.5 rounded-full shrink-0 font-medium">
                                    admin
                                  </span>
                                )}
                              </div>
                              {isSelf && <span className="text-[10px] text-muted-foreground">You</span>}
                            </div>
                          </button>
                          {isAdmin && !isSelf && (
                            <div className="flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100 transition-opacity shrink-0">
                              {isMemberAdmin ? (
                                adminCount > 1 && member.user_id !== createdBy && user?.id === createdBy && (
                                  <button
                                    onClick={() => requestConfirm('demote', member.user_id, member.display_name || 'User')}
                                    className="p-1.5 rounded-lg hover:bg-accent transition-colors"
                                    title="Demote from admin"
                                  >
                                    <ShieldOff className="w-3.5 h-3.5 text-muted-foreground" />
                                  </button>
                                )
                              ) : (
                                <>
                                  <button
                                    onClick={() => requestConfirm('promote', member.user_id, member.display_name || 'User')}
                                    className="p-1.5 rounded-lg hover:bg-accent transition-colors"
                                    title="Promote to admin"
                                  >
                                    <Shield className="w-3.5 h-3.5 text-muted-foreground" />
                                  </button>
                                  <button
                                    onClick={() => requestConfirm('kick', member.user_id, member.display_name || 'User')}
                                    className="p-1.5 rounded-lg hover:bg-destructive/10 transition-colors"
                                    title="Remove from group"
                                  >
                                    <UserMinus className="w-3.5 h-3.5 text-destructive" />
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </>
              )}
            </div>

            <div className="p-4 border-t border-border shrink-0 space-y-2">
              <div className="space-y-2">
                <Button
                  variant="outline"
                  className="w-full gap-2"
                  onClick={handleShareGroup}
                  disabled={sharingInvite}
                >
                  {sharingInvite ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Share2 className="h-4 w-4" />
                  )}
                  {sharingInvite ? 'Preparing link…' : 'Share group link'}
                </Button>
                {inviteLink && (
                  <div className="flex gap-2">
                    <Input
                      value={inviteLink}
                      readOnly
                      aria-label="Group invite link"
                      onFocus={(event) => event.currentTarget.select()}
                      className="h-9 min-w-0 text-xs"
                    />
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      aria-label="Copy group invite link"
                      onClick={handleCopyInviteLink}
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                )}
                <p className="px-1 text-[10px] leading-relaxed text-muted-foreground">
                  Anyone with this link can join the group after signing in.
                </p>
              </div>
              <button
                onClick={handleToggleMute}
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-accent/50 transition-colors text-sm"
              >
                <span>Mute notifications</span>
                <span className={cn("text-xs font-medium", muted ? "text-primary" : "text-muted-foreground")}>
                  {muted ? 'Muted' : 'Unmuted'}
                </span>
              </button>
              {isAdmin && (
                <button
                  onClick={handleToggleMessagesPolicy}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-accent/50 transition-colors text-sm"
                >
                  <span>Message permissions</span>
                  <span className="text-xs font-medium text-muted-foreground">
                    {messagesPolicy === 'all' ? 'All members' : 'Admins only'}
                  </span>
                </button>
              )}
              {isAdmin && (
                <Button
                  variant="outline"
                  className="w-full gap-2 text-destructive border-destructive/30 hover:bg-destructive/10"
                  onClick={() => requestConfirm('delete')}
                  disabled={deleting}
                >
                  {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                  Delete Group
                </Button>
              )}
              <Button
                variant="outline"
                className="w-full gap-2 border-muted-foreground/30 hover:bg-accent"
                onClick={() => requestConfirm('leave')}
                disabled={leaving}
              >
                {leaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" />}
                Leave Group
              </Button>
            </div>
          </motion.div>

          {/* Member Profile Dialog */}
          <UserProfileDialog
            userId={profileTarget}
            open={profileTarget !== null}
            onClose={() => setProfileTarget(null)}
            onStartChat={(uid) => { setProfileTarget(null); onClose(); onStartChatWith?.(uid); }}
          />

          {/* Confirmation dialog overlay */}
          <AnimatePresence>
            {confirmAction && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
                onClick={() => setConfirmAction(null)}
              >
                <motion.div
                  initial={{ scale: 0.9, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.9, opacity: 0 }}
                  onClick={(e) => e.stopPropagation()}
                  className="bg-card rounded-2xl border shadow-xl p-5 max-w-xs w-full text-center space-y-4"
                >
                  <div className={cn(
                    "w-10 h-10 rounded-full flex items-center justify-center mx-auto",
                    confirmAction === 'promote' || confirmAction === 'demote'
                      ? "bg-amber-500/10" : "bg-destructive/10"
                  )}>
                    {confirmAction === 'promote' ? (
                      <Shield className="w-5 h-5 text-amber-500" />
                    ) : confirmAction === 'demote' ? (
                      <ShieldOff className="w-5 h-5 text-amber-500" />
                    ) : (
                      <AlertTriangle className="w-5 h-5 text-destructive" />
                    )}
                  </div>
                  <div>
                    <p className="text-sm font-semibold">
                      {confirmAction === 'kick' && `Remove ${confirmMemberName}?`}
                      {confirmAction === 'leave' && 'Leave this group?'}
                      {confirmAction === 'delete' && 'Delete this group?'}
                      {confirmAction === 'promote' && `Promote ${confirmTargetName} to admin?`}
                      {confirmAction === 'demote' && `Demote ${confirmTargetName} from admin?`}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {confirmAction === 'kick' && 'They will not be able to rejoin without an invite.'}
                      {confirmAction === 'leave' && 'You can be re-added by an admin later.'}
                      {confirmAction === 'delete' && 'All messages and media will be permanently deleted.'}
                      {confirmAction === 'promote' && 'They will have full admin control over the group.'}
                      {confirmAction === 'demote' && 'They will lose all admin privileges.'}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" className="flex-1" onClick={() => setConfirmAction(null)}>Cancel</Button>
                    <Button
                      variant={confirmAction === 'promote' ? 'default' : 'destructive'}
                      className={cn("flex-1", confirmAction === 'promote' && "bg-amber-500 hover:bg-amber-600 text-white")}
                      onClick={executeConfirmed}
                    >
                      {confirmAction === 'delete' ? 'Delete' : confirmAction === 'leave' ? 'Leave' : confirmAction === 'kick' ? 'Remove' : confirmAction === 'promote' ? 'Promote' : 'Demote'}
                    </Button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
