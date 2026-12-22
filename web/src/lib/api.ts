import type {
  AdminSupporter,
  CfgGraph,
  CreateSupporterResponse,
  HealthResponse,
  JobListItem,
  LanguageStatusDto,
  ObfuscationJob,
  ObfuscationRequestOptions,
  PassDescriptor,
  PreflightEnvelope,
  PublicSupporter,
  SampleListItem,
} from "./types";

const BASE = ""; // Uses Next.js rewrite /api/* -> backend API

async function jsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
      if (Array.isArray(data?.details) && data.details.length > 0) {
        msg += `: ${data.details.join("; ")}`;
      }
    } catch {
      // ignore parse error
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => fetch(`${BASE}/api/health`, { cache: "no-store" }).then((r) => jsonOrThrow<HealthResponse>(r)),
  languages: () => fetch(`${BASE}/api/languages`, { cache: "no-store" }).then((r) => jsonOrThrow<LanguageStatusDto[]>(r)),
  passes: () => fetch(`${BASE}/api/passes`, { cache: "no-store" }).then((r) => jsonOrThrow<PassDescriptor[]>(r)),
  samples: () => fetch(`${BASE}/api/samples`, { cache: "no-store" }).then((r) => jsonOrThrow<SampleListItem[]>(r)),
  jobs: () => fetch(`${BASE}/api/jobs`, { cache: "no-store" }).then((r) => jsonOrThrow<JobListItem[]>(r)),
  job: (id: string) => fetch(`${BASE}/api/jobs/${id}`, { cache: "no-store" }).then((r) => jsonOrThrow<ObfuscationJob>(r)),

  preflight: (payload: { file?: File; sampleId?: string }) => {
    const fd = new FormData();
    if (payload.sampleId) fd.append("sampleId", payload.sampleId);
    else if (payload.file) fd.append("file", payload.file);
    return fetch(`${BASE}/api/preflight`, { method: "POST", body: fd }).then((r) =>
      jsonOrThrow<PreflightEnvelope>(r)
    );
  },

  createJob: (payload: { file?: File; sampleId?: string; options: ObfuscationRequestOptions }) => {
    const fd = new FormData();
    if (payload.sampleId) fd.append("sampleId", payload.sampleId);
    else if (payload.file) fd.append("file", payload.file);
    fd.append("options", JSON.stringify(payload.options));
    return fetch(`${BASE}/api/jobs`, { method: "POST", body: fd }).then((r) =>
      jsonOrThrow<{ jobId: string; status: string; job: ObfuscationJob }>(r)
    );
  },

  ir: (id: string, variant: "before" | "after") =>
    fetch(`${BASE}/api/jobs/${id}/ir?variant=${variant}`, { cache: "no-store" }).then((r) =>
      jsonOrThrow<{ variant: string; isBinary: boolean; truncated?: boolean; content: string }>(r)
    ),

  cfg: (id: string, fn: string, variant: "before" | "after") =>
    fetch(`${BASE}/api/jobs/${id}/cfg?function=${encodeURIComponent(fn)}&variant=${variant}`, {
      cache: "no-store",
    }).then((r) => jsonOrThrow<CfgGraph>(r)),

  deleteJob: (id: string) =>
    fetch(`${BASE}/api/jobs/${id}`, { method: "DELETE" }).then((r) => jsonOrThrow<{ deleted: boolean }>(r)),

  cancelJob: (id: string) =>
    fetch(`${BASE}/api/jobs/${id}/cancel`, { method: "POST" }).then((r) => jsonOrThrow<{ cancelled: boolean }>(r)),

  artifactUrl: (id: string, kind: "input" | "generated-ir" | "output" | "report" | "metrics" | "logs") =>
    `${BASE}/api/jobs/${id}/artifacts/${kind}`,

  supporters: () =>
    fetch(`${BASE}/api/supporters`, { cache: "no-store" }).then((r) => jsonOrThrow<PublicSupporter[]>(r)),

  submitSupporter: (payload: { name: string; amount: number; utr?: string; note?: string }) =>
    fetch(`${BASE}/api/supporters`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => jsonOrThrow<CreateSupporterResponse>(r)),

  adminSupporters: (adminKey: string) =>
    fetch(`${BASE}/api/admin/supporters`, {
      cache: "no-store",
      headers: { "X-Admin-Key": adminKey },
    }).then((r) => jsonOrThrow<AdminSupporter[]>(r)),

  adminVerifySupporter: (id: string, adminKey: string) =>
    fetch(`${BASE}/api/admin/supporters/${id}/verify`, {
      method: "POST",
      headers: { "X-Admin-Key": adminKey },
    }).then((r) => jsonOrThrow<AdminSupporter>(r)),

  adminRejectSupporter: (id: string, adminKey: string) =>
    fetch(`${BASE}/api/admin/supporters/${id}/reject`, {
      method: "POST",
      headers: { "X-Admin-Key": adminKey },
    }).then((r) => jsonOrThrow<AdminSupporter>(r)),

  adminDeleteSupporter: (id: string, adminKey: string) =>
    fetch(`${BASE}/api/admin/supporters/${id}`, {
      method: "DELETE",
      headers: { "X-Admin-Key": adminKey },
    }).then((r) => jsonOrThrow<{ deleted: boolean; id: string }>(r)),
};

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
