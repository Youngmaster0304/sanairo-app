// Push dispatch — sends FCM (HTTP v1) notifications for a row that was just
// inserted into public.notifications.
//
// Called only by the `on_notification_push` database trigger through pg_net,
// authenticated with the shared `x-push-key` header (the same value is kept
// in Vault as `push_dispatch_key`). The app never calls this function.
//
// Function secrets:
//   FIREBASE_SERVICE_ACCOUNT  Firebase service-account JSON (Project settings
//                             → Service accounts → Generate new private key)
//   PUSH_DISPATCH_SECRET      shared secret also stored in Vault
// Without FIREBASE_SERVICE_ACCOUNT the function no-ops with { skipped: true }
// so notifications keep working while push is not configured yet.

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

interface NotificationRow {
  id: string;
  user_id: string;
  type: string;
  payload: Record<string, unknown> | null;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function b64url(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Mint a short-lived OAuth2 access token for the FCM HTTP v1 API. */
async function fcmAccessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: sa.token_uri || "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })
  );
  const unsigned = `${header}.${claims}`;
  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned))
  );
  const assertion = `${unsigned}.${b64url(signature)}`;

  const res = await fetch(sa.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    throw new Error(`FCM token exchange failed (${res.status}): ${JSON.stringify(body).slice(0, 200)}`);
  }
  return body.access_token;
}

const str = (value: unknown, max = 140): string => {
  if (value === null || value === undefined) return "";
  return String(value).replace(/\s+/g, " ").trim().slice(0, max);
};

/** Turn a notification row into the push copy + tap-routing data. */
function compose(n: NotificationRow): { title: string; body: string; data: Record<string, string> } {
  const p = n.payload || {};
  const at = (key: string) => {
    const v = str(p[key], 40);
    return v ? `@${v}` : "Someone";
  };
  const data: Record<string, string> = { type: n.type, notification_id: n.id };
  for (const key of ["post_id", "comment_id", "conversation_id", "community_id", "author_id", "liker_id", "sender_id", "requester_id", "follower_id", "reposter_id"]) {
    const v = str(p[key], 64);
    if (v) data[key] = v;
  }
  const usernameKey = ["author_username", "liker_username", "commenter_username", "follower_username", "requester_username", "sender_username", "reposter_username"]
    .find((k) => str(p[k], 40));
  if (usernameKey) data.username = str(p[usernameKey], 40);

  switch (n.type) {
    case "like":
      return { title: "New like", body: `${at("liker_username")} liked your post`, data };
    case "comment_like":
      return { title: "New like", body: `${at("liker_username")} liked your comment`, data };
    case "comment":
      return {
        title: "New comment",
        body: `${at("commenter_username")}${str(p.comment_body) ? `: ${str(p.comment_body)}` : " commented on your post"}`,
        data,
      };
    case "follow":
      return { title: "New follower", body: `${at("follower_username")} started following you`, data };
    case "follow_request":
      return { title: "Follow request", body: `${at("requester_username")} requested to follow you`, data };
    case "message":
      return {
        title: "New message",
        body: `${at("sender_username")}${str(p.body) ? `: ${str(p.body)}` : " sent you a message"}`,
        data,
      };
    case "repost":
      return { title: "New repost", body: `${at("reposter_username")} reposted your post`, data };
    case "new_post":
      return { title: "New post", body: `${at("author_username")} shared something new`, data };
    case "post_live":
      return { title: "Your post is live", body: str(p.caption) || "Your post is now on Sanairo", data };
    case "community_invite":
      return { title: "Community invite", body: "You were invited to join a community on Sanairo", data };
    default:
      return { title: "Sanairo", body: "You have a new notification", data };
  }
}

serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const configuredKey = Deno.env.get("PUSH_DISPATCH_SECRET") || "";
  const providedKey = req.headers.get("x-push-key") || "";
  if (!configuredKey || providedKey !== configuredKey) {
    return json({ error: "Forbidden" }, 403);
  }

  const rawServiceAccount = Deno.env.get("FIREBASE_SERVICE_ACCOUNT");
  if (!rawServiceAccount) {
    return json({ skipped: true, reason: "FIREBASE_SERVICE_ACCOUNT is not set" });
  }

  let sa: ServiceAccount;
  try {
    sa = JSON.parse(rawServiceAccount);
  } catch {
    return json({ error: "FIREBASE_SERVICE_ACCOUNT is not valid JSON" }, 500);
  }

  let body: { notification_id?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }
  if (!body.notification_id) return json({ error: "notification_id is required" }, 400);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } }
  );

  const { data: notification, error: notifError } = await supabase
    .from("notifications")
    .select("id, user_id, type, payload")
    .eq("id", body.notification_id)
    .maybeSingle<NotificationRow>();
  if (notifError) {
    console.error("push-dispatch: notification lookup failed", notifError.message);
    return json({ error: "Notification lookup failed" }, 500);
  }
  if (!notification) return json({ skipped: true, reason: "Notification not found" });

  const { data: tokens, error: tokenError } = await supabase
    .from("device_tokens")
    .select("token, platform")
    .eq("user_id", notification.user_id);
  if (tokenError) {
    console.error("push-dispatch: device token lookup failed", tokenError.message);
    return json({ error: "Device token lookup failed" }, 500);
  }
  if (!tokens || tokens.length === 0) return json({ sent: 0, skipped: true, reason: "No devices" });

  let accessToken: string;
  try {
    accessToken = await fcmAccessToken(sa);
  } catch (err) {
    console.error("push-dispatch:", (err as Error).message);
    return json({ error: "Could not authenticate with FCM" }, 502);
  }

  const { title, body: messageBody, data } = compose(notification);
  const endpoint = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;

  let sent = 0;
  let failed = 0;
  const staleTokens: string[] = [];

  for (const row of tokens as { token: string; platform: string }[]) {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: {
          token: row.token,
          notification: { title, body: messageBody },
          data,
          android: {
            priority: "HIGH",
            notification: {
              sound: "default",
              tag: notification.id,
            },
          },
        },
      }),
    });

    if (res.ok) {
      sent += 1;
      continue;
    }

    failed += 1;
    const errBody = await res.text().catch(() => "");
    // Token no longer valid (app uninstalled, data cleared, token rotated).
    if (res.status === 404 || /UNREGISTERED|INVALID_ARGUMENT/i.test(errBody)) {
      staleTokens.push(row.token);
    } else {
      console.error("push-dispatch: FCM send failed", res.status, errBody.slice(0, 200));
    }
  }

  if (staleTokens.length > 0) {
    await supabase.from("device_tokens").delete().in("token", staleTokens);
  }

  return json({ sent, failed, removed: staleTokens.length, title });
});
