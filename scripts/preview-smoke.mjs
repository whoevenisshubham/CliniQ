import { isAllowlistedPreviewOrigin } from "./provider-acceptance.mjs";

const origin = process.env.APP_ORIGIN || process.env.NEXT_PUBLIC_APP_URL || "";
if (!isAllowlistedPreviewOrigin(origin)) {
  console.error("Refusing preview:smoke against non-allowlisted origin.");
  process.exit(1);
}

const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 10_000);
try {
  const res = await fetch(`${origin.replace(/\/$/, "")}/api/build`, { signal: controller.signal });
  console.log(JSON.stringify({ origin, buildStatus: res.status, ok: res.ok }, null, 2));
  if (!res.ok) process.exit(1);
} finally {
  clearTimeout(timer);
}
