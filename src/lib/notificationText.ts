/**
 * Human-readable copy for a notification row. Shared by the notification
 * sheet, the top-of-screen notification banner and the device notification.
 */
export interface NotificationRecord {
  id: string;
  type: string | null;
  payload: Record<string, string> | null;
  read: boolean | null;
  created_at: string;
}

export function describeNotification(n: NotificationRecord): { title: string; body: string } {
  const p = n.payload || {};
  const postKind = p.media_type === 'video' ? 'video' : 'post';
  const quotedCaption = p.caption ? `“${p.caption}” — tap to view.` : 'Tap to view.';

  switch (n.type) {
    case 'follow':
      return { title: `${p.follower_username || 'Someone'} started following you`, body: 'Say hi and welcome them to your circle.' };
    case 'follow_request':
      return { title: `${p.requester_username || 'Someone'} requested to follow you`, body: 'Your account is private. Accept to let them see your posts.' };
    case 'like':
      return { title: `${p.liker_username || 'Someone'} liked your ${postKind}`, body: p.post_id ? 'Tap to open the post.' : '' };
    case 'comment_like':
      return {
        title: `${p.liker_username || 'Someone'} liked your comment`,
        body: p.comment_body ? `“${p.comment_body}” — tap to open the post.` : p.post_id ? 'Tap to open the post.' : '',
      };
    case 'comment':
      return {
        title: `${p.commenter_username || 'Someone'} commented on your ${postKind}`,
        body: p.comment_body ? `“${p.comment_body}” — tap to open the post.` : p.post_id ? 'Tap to open the post.' : '',
      };
    case 'repost':
      return {
        title: `${p.reposter_username || 'Someone'} reposted your ${postKind}`,
        body: 'Tap to open the post.',
      };
    case 'new_post':
      return {
        title: `${p.author_username || 'Someone'} posted a new ${postKind}`,
        body: quotedCaption,
      };
    case 'post_live':
      return {
        title: `Your ${postKind} is live`,
        body: p.caption ? `“${p.caption}” — tap to view it.` : 'Tap to view it.',
      };
    case 'message':
      return {
        title: `${p.sender_username || 'Someone'} sent you a message`,
        body: p.body ? `“${p.body}” — tap to open the chat.` : 'Tap to open the chat.',
      };
    case 'habit_nudge':
      return { title: p.title || 'Mindful Break Nudge 🌿', body: p.body || 'Time for a quick reset — pause and breathe.' };
    case 'event_reminder':
      return { title: p.title || 'Event reminder', body: p.body || 'Starting soon — see you there!' };
    case 'community_invite':
      return { title: p.title || 'Community invite', body: p.body || 'You have a new community waiting for you.' };
    case 'course_update':
      return { title: p.title || 'Course update', body: p.body || 'New lessons are available.' };
    default:
      return { title: p.title || 'Sanairo', body: p.body || '' };
  }
}
