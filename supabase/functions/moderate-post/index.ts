import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Server-side moderation for posts.
//
// Flow:
//   1. The caller must be the authenticated author of the post.
//   2. The post's caption + media are classified (nudity / sexual / soft-core).
//   3. Flagged content is hidden immediately, queued for review, and the author
//      receives a warning. Three warnings ban the account.
//
// Fail-closed for media: if no classifier answers, the post is held as
// `pending_review` (hidden from feeds, never deleted) until a re-check or a
// human reviewer releases it. The author sees it marked "Under review", and
// the app automatically re-runs the check later.
//
// Providers (queried in parallel, any flag wins): NVIDIA vision models,
// OpenRouter free vision models, Gemini. All are configurable through function
// secrets so the model list can be changed without a code deploy.

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

const OPENROUTER_KEY = Deno.env.get("OPENROUTER_API_KEY");
// particle-1:free is the fastest free vision model on OpenRouter (about 3 s per
// frame set); openrouter/free is the router fallback. At least one configured
// vision provider must answer or media is held for review (fail-closed).
const OPENROUTER_MODELS = (
  Deno.env.get("OPENROUTER_MODERATION_MODELS") || "particle-ai/particle-1:free,openrouter/free"
).split(",").map((m) => m.trim()).filter(Boolean);

const NVIDIA_KEY = Deno.env.get("NVIDIA_API_KEY");
const NVIDIA_BASE_URL = Deno.env.get("NVIDIA_BASE_URL") || "https://integrate.api.nvidia.com/v1";
const NVIDIA_MODELS = (
  Deno.env.get("NVIDIA_VISION_MODEL") || "minimaxai/minimax-m3.1-flash"
).split(",").map((m) => m.trim()).filter(Boolean);

const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY");
const GEMINI_MODELS = (
  Deno.env.get("GEMINI_MODERATION_MODEL") || "gemini-3.8-flash,gemini-3.6-flash,gemini-flash-latest"
).split(",").map((m) => m.trim()).filter(Boolean);

const PROMPT = `You are an automated content-safety classifier for a general-audience social app (Instagram-style).
Judge every image/video frame and the caption. Mark a violation when ANY of these is present:
- nudity, exposed genitalia, bare buttocks, bare female breasts or nipples
- see-through or wet clothing revealing the body, exposed underwear
- lingerie, underwear, or bikini only, with the body as the main subject
- a person who is mostly naked or wearing very little, posed to emphasise breasts, buttocks, hips or crotch
- sexual acts, sexual arousal, pornography, or soft-core erotic posing
- sexualized depiction of a minor (always a violation)
Do NOT flag: ordinary beach or pool scenes where swimwear is normal context, gym/sportswear during activity, medical or artistic nudity in a clear non-sexual context, or fully clothed people.
When unsure whether the intent is sexual, prefer flagging if the body is the main subject and clothing is minimal or absent.
Reply with strict JSON only:
{"violation": true|false, "categories": ["nudity"|"sexual_content"|"suggestive"|"sexualized_minor"], "reason": "max 15 words"}`;

interface Classification {
  violation: boolean;
  categories: string[];
  reason: string;
}

// Deterministic text check so explicit captions are caught even when a vision
// provider refuses to process them. Word-boundary matching avoids false hits
// on words like "sexism" or "Essex".
const SEXUAL_TERMS = [
  "nude", "nudes", "nudity", "naked", "porn", "porno", "pornography", "pornographic",
  "xxx", "nsfw", "onlyfans", "hentai", "erotic", "erotica", "genital", "genitals",
  "penis", "vagina", "masturbation", "masturbating", "orgasm", "blowjob", "handjob",
  "anal sex", "oral sex", "explicit sex", "sexual content", "sex tape", "cumshot",
];

function classifyText(caption: string): Classification | null {
  const text = caption.toLowerCase();
  const hits = SEXUAL_TERMS.filter((term) =>
    new RegExp(`(^|[^a-z])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`, "i").test(text)
  );
  if (hits.length === 0) return null;
  return {
    violation: true,
    categories: ["sexual_text"],
    reason: `Caption contains prohibited sexual language: ${hits.slice(0, 3).join(", ")}`,
  };
}

function corsHeaders(): HeadersInit {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(), "Content-Type": "application/json" },
  });
}

function errorResponse(message: string, status = 400): Response {
  return jsonResponse({ error: message }, status);
}

/** Accepts the model's raw string, strips fences, and validates the shape. */
function parseVerdict(raw: string): Classification {
  const text = String(raw || "").replace(/```json|```/g, "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("No JSON in model reply");
  const parsed = JSON.parse(text.slice(start, end + 1));
  if (!("violation" in parsed) && !("explicit" in parsed)) {
    throw new Error("Model reply has no verdict");
  }
  return {
    violation: parsed.violation === true || parsed.explicit === true,
    categories: Array.isArray(parsed.categories) ? parsed.categories.map(String) : [],
    reason: String(parsed.reason || ""),
  };
}

type Part = Record<string, unknown>;

/**
 * Frame thumbnails for a Cloudinary video, built by URL transformation.
 * `so_XXp` samples the clip by percentage, so no duration is needed.
 * `…/video/upload/v1/x.mp4` -> `…/video/upload/so_40p,w_720/v1/x.jpg`
 */
function cloudinaryFrameUrls(mediaUrl: string, count = 5): string[] {
  const match = mediaUrl.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+)\/video\/upload\/(.+)$/);
  if (!match) return [];
  const [, root, rest] = match;
  const stillPath = rest.replace(/\.(mp4|webm|mov|m4v|avi)$/i, ".jpg");
  const percents = [0, 20, 40, 60, 80, 95].slice(0, Math.max(1, count));
  return percents.map((p) => `${root}/video/upload/so_${p}p,w_720/${stillPath}`);
}

/** OpenAI-style chat completion used by NVIDIA NIM and OpenRouter. */
async function classifyOpenAICompatible(
  parts: Part[],
  opts: { url: string; key: string; models: string[]; label: string; headers?: Record<string, string> },
): Promise<Classification> {
  const content: Part[] = [{ type: "text", text: PROMPT }];
  for (const part of parts) {
    if (typeof part.text === "string") {
      content.push({ type: "text", text: part.text });
    } else if (part.inline_data) {
      const inline = part.inline_data as { mime_type: string; data: string };
      content.push({
        type: "image_url",
        image_url: { url: `data:${inline.mime_type};base64,${inline.data}` },
      });
    }
  }
  // Reasoning-style models (e.g. minimax-m3.1, nemotron) otherwise spend the
  // whole budget thinking and return message.content = null.
  content.push({ type: "text", text: 'Respond with the JSON object only, no prose, no markdown.' });

  let lastError = `no ${opts.label} model available`;
  for (const model of opts.models) {
    // Free model pools answer 429/503 in bursts of a second or two; one quick
    // retry on the same model usually succeeds before moving to the next one.
    for (let attempt = 1; attempt <= 2; attempt++) {
      let retryable = false;
      try {
        const res = await fetch(opts.url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${opts.key}`,
            "Content-Type": "application/json",
            ...(opts.headers || {}),
          },
          body: JSON.stringify({ model, messages: [{ role: "user", content }], max_tokens: 700, temperature: 0 }),
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) {
          lastError = `${opts.label} ${model} ${res.status}: ${(await res.text()).slice(0, 160)}`;
          retryable = res.status === 429 || res.status >= 500;
        } else {
          const payload = await res.json();
          const message = payload?.choices?.[0]?.message;
          // Reasoning models put the answer in reasoning_content when content is null.
          const raw = message?.content || message?.reasoning_content;
          if (!raw) {
            lastError = `${opts.label} ${model}: empty reply`;
            retryable = true;
          } else {
            return parseVerdict(typeof raw === "string" ? raw : JSON.stringify(raw));
          }
        }
      } catch (e) {
        lastError = `${opts.label} ${model}: ${e instanceof Error ? e.message : String(e)}`;
        retryable = true;
      }
      if (!retryable || attempt === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
  }
  throw new Error(lastError);
}

async function classifyWithNvidia(parts: Part[]): Promise<Classification> {
  if (!NVIDIA_KEY) throw new Error("NVIDIA_API_KEY not set");
  return classifyOpenAICompatible(parts, {
    url: `${NVIDIA_BASE_URL.replace(/\/$/, "")}/chat/completions`,
    key: NVIDIA_KEY,
    models: NVIDIA_MODELS,
    label: "NVIDIA",
  });
}

async function classifyWithOpenRouter(parts: Part[]): Promise<Classification> {
  if (!OPENROUTER_KEY) throw new Error("OPENROUTER_API_KEY not set");
  return classifyOpenAICompatible(parts, {
    url: "https://openrouter.ai/api/v1/chat/completions",
    key: OPENROUTER_KEY,
    models: OPENROUTER_MODELS,
    label: "OpenRouter",
    headers: { "HTTP-Referer": "https://sanairo.app", "X-Title": "Sanairo moderation" },
  });
}

async function classifyWithGemini(parts: Part[]): Promise<Classification> {
  if (!GEMINI_KEY) throw new Error("GEMINI_API_KEY not set");
  const body = {
    contents: [{ parts: [{ text: PROMPT }, ...parts] }],
    generationConfig: { temperature: 0, maxOutputTokens: 160, responseMimeType: "application/json" },
  };
  let lastError = "no Gemini model available";
  for (const model of GEMINI_MODELS) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          // Gemini can take 25-30 s from some regions; the parallel race means
          // this only sets the ceiling when it is the last provider left.
          signal: AbortSignal.timeout(40000),
        },
      );
      if (!res.ok) {
        lastError = `Gemini ${model} ${res.status}: ${(await res.text()).slice(0, 160)}`;
        continue;
      }
      const payload = await res.json();
      const raw = payload?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      return parseVerdict(raw);
    } catch (e) {
      lastError = `Gemini ${model}: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  throw new Error(lastError);
}

/**
 * Ask every configured provider at once instead of waiting for each one in
 * turn. Previously a slow or rate-limited provider could burn 25 s per model
 * and push the whole request past 90 s, holding a clean post for review.
 *
 * A flagged verdict wins immediately. A clean verdict waits up to 4 s for a
 * second opinion to flag before it is accepted, so racing does not make the
 * check weaker than one model. Fails only when every provider fails.
 */
async function classify(parts: Part[]): Promise<Classification> {
  const runners = [classifyWithNvidia, classifyWithOpenRouter, classifyWithGemini];
  return await new Promise<Classification>((resolve, reject) => {
    const errors: string[] = [];
    let settled = 0;
    let done = false;
    let clean: Classification | null = null;
    let flag: Classification | null = null;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      if (done) return;
      done = true;
      if (graceTimer !== undefined) clearTimeout(graceTimer);
      if (flag) resolve(flag);
      else if (clean) resolve(clean);
      else reject(new Error(errors.join(" | ")));
    };

    for (const run of runners) {
      run(parts).then(
        (result) => {
          settled += 1;
          if (result.violation) {
            flag = result;
            finish();
            return;
          }
          if (!clean) clean = result;
          if (settled === runners.length) {
            finish();
            return;
          }
          if (graceTimer === undefined) graceTimer = setTimeout(finish, 4000);
        },
        (e) => {
          settled += 1;
          errors.push(e instanceof Error ? e.message : String(e));
          if (settled === runners.length) finish();
        },
      );
    }
  });
}

serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  try {
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return errorResponse("Authentication required", 401);

    // A service_role JWT (never present in the app) may re-review any post, so
    // operators can release posts held during a classifier outage. Regular
    // users are always limited to their own posts below.
    let isServiceRole = false;
    try {
      const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      isServiceRole = JSON.parse(atob(part)).role === "service_role";
    } catch {
      isServiceRole = false;
    }

    let callerId = "";
    if (!isServiceRole) {
      const { data: auth, error: authError } = await supabase.auth.getUser(token);
      if (authError || !auth?.user) return errorResponse("Authentication required", 401);
      callerId = auth.user.id;
    }

    const { content_type, content_id, frame_urls, recheck } = await req.json();
    const isRecheck = recheck === true;
    if (content_type !== "post" || !content_id) {
      return errorResponse("content_type 'post' and content_id are required");
    }

    const { data: post, error: postError } = await supabase
      .from("posts")
      .select("id, author_id, caption, media_url, media_type, visibility")
      .eq("id", content_id)
      .maybeSingle();

    if (postError || !post) return errorResponse("Post not found", 404);
    if (!isServiceRole && post.author_id !== callerId) {
      return errorResponse("You can only review your own posts", 403);
    }
    callerId = post.author_id;

    // Hold a post for human review at most once; retries must not pile up rows.
    // A re-check of an already visible post never hides it: a flaky provider
    // during re-review must not take a live post down.
    async function holdForReview(reason: string) {
      if (isRecheck && post!.visibility === "visible") return;
      await supabase.from("posts").update({ visibility: "pending_review" }).eq("id", post!.id);
      const { data: existing } = await supabase
        .from("moderation_queue")
        .select("id")
        .eq("content_id", post!.id)
        .eq("status", "pending")
        .limit(1);
      if (!existing || existing.length === 0) {
        await supabase.from("moderation_queue").insert({
          content_type,
          content_id: post!.id,
          reason,
          status: "pending",
        });
      }
    }

    // Already removed: nothing more to do. A post held as `pending_review` is
    // re-reviewed so a transient classifier outage cannot strand it forever.
    if (post.visibility === "flagged") {
      return jsonResponse({
        flagged: true,
        reason: "This post was already removed.",
        categories: [],
        warning_count: null,
        banned: false,
      });
    }

    // Build the classifier input: the actual media bytes + the caption text.
    const parts: Part[] = [];
    let hasImage = false;

    async function addImage(url: string) {
      try {
        const media = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (!media.ok) return;
        const bytes = new Uint8Array(await media.arrayBuffer());
        const mime = media.headers.get("content-type") || "image/jpeg";
        if (!mime.startsWith("image/")) return;
        // Chunked base64: spreading large buffers overflows the call stack.
        let binary = "";
        const CHUNK = 0x8000;
        for (let i = 0; i < bytes.length; i += CHUNK) {
          binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
        }
        parts.push({ inline_data: { mime_type: mime, data: btoa(binary) } });
        hasImage = true;
      } catch (e) {
        console.error("media fetch failed:", e);
      }
    }

    if (post.media_type === "video") {
      // Videos are reviewed through evenly spaced frames. The app uploads 5
      // frames at publish time; if those are missing (older clients, failed
      // frame upload, a non-Cloudinary host) the frames are derived from the
      // video URL itself so ordinary videos are never blanket-held.
      const frames = Array.isArray(frame_urls) ? frame_urls : [];
      const isOwnFrameHost = (u: unknown): u is string =>
        typeof u === "string" &&
        (u.startsWith("https://res.cloudinary.com/") ||
          u.includes("/storage/v1/object/public/post-media/"));
      const safeFrames = frames.filter(isOwnFrameHost).slice(0, 6);
      for (const url of safeFrames) await addImage(url);

      if (!hasImage && post.media_url) {
        for (const url of cloudinaryFrameUrls(post.media_url, 5)) await addImage(url);
      }

      // Only when no frame could be read at all is the video held for a human.
      if (!hasImage) {
        await holdForReview("video_needs_review");
        return jsonResponse({
          flagged: false,
          pending: true,
          reason: "Your video is queued for a safety check.",
          categories: [],
          warning_count: 0,
          banned: false,
        });
      }
    } else if (post.media_url) {
      await addImage(post.media_url);
    }
    if (post.caption) parts.push({ text: `Caption: ${post.caption}` });

    if (parts.length === 0) {
      return jsonResponse({ flagged: false, reason: "Nothing to review", categories: [], warning_count: 0, banned: false });
    }

    // 1. Deterministic text check (works even when vision models refuse).
    let result: Classification | null = post.caption ? classifyText(post.caption) : null;

    // 2. Vision check when an image is present.
    if (!result && hasImage) {
      try {
        result = await classify(parts);
      } catch (e) {
        console.error("classifier failed, holding for review:", e);
        // Fail closed for media: the post is hidden from every feed until a
        // human reviews it. A classifier outage must never publish unchecked
        // photo/video content.
        await holdForReview("classifier_unavailable");
        return jsonResponse({
          flagged: false,
          pending: true,
          reason: "Your post is queued for a safety check.",
          categories: [],
          warning_count: 0,
          banned: false,
        });
      }
    }

    if (!result || !result.violation) {
      // A post previously held by a classifier outage gets released once a
      // real verdict comes back clean, so held content is never stranded.
      if (post.visibility === "pending_review") {
        await supabase.from("posts").update({ visibility: "visible" }).eq("id", post.id);
        await supabase
          .from("moderation_queue")
          .update({ status: "approved" })
          .eq("content_id", post.id)
          .eq("status", "pending");
      }
      return jsonResponse({
        flagged: false,
        reason: result?.reason || "",
        categories: [],
        warning_count: 0,
        banned: false,
      });
    }

    // Hide the post before recording the warning so it can never be served.
    await supabase.from("posts").update({ visibility: "flagged" }).eq("id", post.id);
    await supabase.from("moderation_queue").insert({
      content_type,
      content_id: post.id,
      reason: result.categories.length ? result.categories.join(", ") : result.reason,
      status: "pending",
    });

    const { data: applied, error: warnError } = await supabase.rpc("apply_content_warning", {
      p_user: callerId,
      p_post: post.id,
      p_reason: result.reason || "Prohibited content",
      p_categories: result.categories,
    });
    if (warnError) {
      console.error("apply_content_warning failed:", warnError);
      return jsonResponse({
        flagged: true,
        reason: result.reason,
        categories: result.categories,
        warning_count: null,
        banned: false,
      });
    }

    const row = Array.isArray(applied) ? applied[0] : applied;
    return jsonResponse({
      flagged: true,
      reason: result.reason,
      categories: result.categories,
      warning_count: row?.warning_count ?? null,
      banned: row?.banned === true,
    });
  } catch (err) {
    console.error("moderate-post error:", err);
    return errorResponse("Internal error", 500);
  }
});
