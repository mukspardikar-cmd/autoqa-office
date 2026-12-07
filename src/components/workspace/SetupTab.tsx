"use client";

import clsx from "clsx";
import { useEffect, useId, useRef, useState, type DragEvent, type FormEvent } from "react";
import {
  ACCEPTED_FRD_EXTENSIONS,
  MAX_FRD_BYTES,
  formatBytes,
  isAcceptedFrd,
  isTextFrd,
  validateStorageState,
  validateTargetUrl,
} from "@/lib/validation";
import { Badge, Button } from "@/components/ui/primitives";

interface Props {
  disabled: boolean;
  hasRun: boolean;
  onStart: (form: FormData) => Promise<void>;
  onReset: () => void;
  onUrlChange: (url: string) => void;
}

type FrdMode = "upload" | "paste";

export function SetupTab({ disabled, hasRun, onStart, onReset, onUrlChange }: Props) {
  const ids = { url: useId(), paste: useId(), user: useId(), pass: useId(), storage: useId(), file: useId() };
  const fileInput = useRef<HTMLInputElement>(null);

  const [mode, setMode] = useState<FrdMode>("upload");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [pasted, setPasted] = useState("");
  const [url, setUrl] = useState("");
  const [authOpen, setAuthOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [storageFile, setStorageFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Partial<Record<"frd" | "url" | "storage" | "form", string>>>({});
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [llm, setLlm] = useState<{ provider: string; model: string; configured: boolean; problem: string | null } | null>(null);

  // Which AI provider the server is configured with (no key material is returned).
  useEffect(() => {
    let alive = true;
    fetch("/api/status", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { llm?: typeof llm } | null) => {
        if (alive && d?.llm) setLlm(d.llm);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  async function acceptFile(f: File) {
    if (!isAcceptedFrd(f.name)) {
      setErrors((e) => ({ ...e, frd: `Unsupported file type. Use ${ACCEPTED_FRD_EXTENSIONS.join(", ")}.` }));
      return;
    }
    if (f.size > MAX_FRD_BYTES) {
      setErrors((e) => ({ ...e, frd: "File is larger than 10 MB." }));
      return;
    }
    setFile(f);
    setErrors((e) => ({ ...e, frd: undefined, form: undefined }));
    setPreview(isTextFrd(f.name) ? (await f.text()).split(/\r?\n/).slice(0, 14).join("\n") : null);
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void acceptFile(f);
  }

  function changeUrl(v: string) {
    setUrl(v);
    onUrlChange(v);
    if (errors.url) setErrors((e) => ({ ...e, url: undefined }));
  }

  async function loadDemo(sample: "saucedemo" | "blazedemo" = "saucedemo") {
    setLoadingDemo(true);
    try {
      const res = await fetch(`/api/demo/frd?sample=${sample}`, { cache: "no-store" });
      if (!res.ok) throw new Error(await res.text());
      const text = await res.text();
      setMode("upload");
      const fileName = res.headers.get("X-Sample-File") ?? `sample_${sample}_frd.md`;
      await acceptFile(new File([text], fileName, { type: "text/markdown" }));
      if (sample === "saucedemo") {
        changeUrl(res.headers.get("X-Target-Url") ?? "https://www.saucedemo.com");
        // SauceDemo publishes these demo credentials on its own login page.
        setUsername("standard_user");
        setPassword("secret_sauce");
        setAuthOpen(true);
      } else {
        changeUrl(res.headers.get("X-Target-Url") ?? "https://blazedemo.com");
        // The BlazeDemo flight booking flow needs no login; leave credentials empty.
        setUsername("");
        setPassword("");
        setAuthOpen(false);
      }
    } catch (err) {
      setErrors((e) => ({ ...e, form: `Could not load the sample FRD: ${err instanceof Error ? err.message : String(err)}` }));
    } finally {
      setLoadingDemo(false);
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const next: typeof errors = {};
    const urlErr = validateTargetUrl(url);
    if (urlErr) next.url = urlErr;
    if (mode === "upload" && !file) next.frd = "Upload an FRD file (or switch to Paste text).";
    if (mode === "paste" && pasted.trim().length < 20) next.frd = "Paste at least a few lines of requirements.";
    if (storageFile) {
      const sErr = validateStorageState(await storageFile.text());
      if (sErr) next.storage = sErr;
    }
    if (Object.keys(next).length) {
      setErrors(next);
      return;
    }

    const form = new FormData();
    form.set("targetUrl", url.trim());
    if (mode === "upload" && file) form.set("frdFile", file);
    else form.set("frdText", pasted);
    if (username) form.set("username", username);
    if (password) form.set("password", password);
    if (storageFile) form.set("storageState", storageFile);

    setSubmitting(true);
    try {
      await onStart(form);
      setErrors({});
      setPassword(""); // don't keep the password in browser state once it has been sent
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : String(err) });
    } finally {
      setSubmitting(false);
    }
  }

  const locked = disabled || submitting;

  return (
    <form onSubmit={submit} noValidate className="space-y-6" aria-label="Pipeline setup" data-testid="setup-form">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-3">
        <div className="text-sm">
          <div className="font-semibold text-sky-200">Try the SauceDemo walkthrough</div>
          <div className="text-sky-300/80">Loads <code className="text-sky-200">demo/sample_saucedemo_frd.md</code> and targets saucedemo.com.</div>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void loadDemo("saucedemo")} disabled={locked || loadingDemo} data-testid="load-demo">
          {loadingDemo ? "Loading…" : "Load SauceDemo sample"}
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-3">
        <div className="text-sm">
          <div className="font-semibold text-sky-200">Try a flight booking flow (like Yatra.com)</div>
          <div className="text-sky-300/80">
            Loads <code className="text-sky-200">demo/sample_blazedemo_frd.md</code> and targets blazedemo.com, a practice travel site. No login needed.
          </div>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void loadDemo("blazedemo")} disabled={locked || loadingDemo} data-testid="load-demo-flights">
          {loadingDemo ? "Loading…" : "Load Flight booking sample"}
        </Button>
      </div>

      {/* FRD */}
      <fieldset className="space-y-3" disabled={locked}>
        <div className="flex items-center justify-between">
          <legend className="text-sm font-semibold text-slate-100">1 · Functional Requirement Document</legend>
          <div role="tablist" aria-label="FRD input mode" className="flex rounded-lg bg-slate-800 p-0.5 text-xs">
            {(["upload", "paste"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={clsx("rounded-md px-3 py-1 font-semibold transition", mode === m ? "bg-slate-600 text-white" : "text-slate-400 hover:text-slate-200")}
              >
                {m === "upload" ? "Upload file" : "Paste text"}
              </button>
            ))}
          </div>
        </div>

        {mode === "upload" ? (
          <div
            role="button"
            tabIndex={0}
            aria-describedby={ids.file}
            onClick={() => fileInput.current?.click()}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), fileInput.current?.click())}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            data-testid="frd-dropzone"
            className={clsx(
              "cursor-pointer rounded-xl border-2 border-dashed px-4 py-6 text-center transition",
              dragging ? "border-sky-400 bg-sky-500/10" : errors.frd ? "border-rose-500/70 bg-rose-500/5" : "border-slate-700 hover:border-slate-500 hover:bg-slate-800/40",
            )}
          >
            <input
              ref={fileInput}
              type="file"
              accept={ACCEPTED_FRD_EXTENSIONS.join(",")}
              className="sr-only"
              data-testid="frd-file-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void acceptFile(f);
                e.target.value = "";
              }}
            />
            {file ? (
              <div className="flex items-center justify-center gap-3 text-left">
                <span className="text-3xl" aria-hidden>📁</span>
                <div>
                  <div className="font-semibold text-slate-100" data-testid="frd-filename">{file.name}</div>
                  <div className="text-xs text-slate-400">{formatBytes(file.size)} · click or drop to replace</div>
                </div>
              </div>
            ) : (
              <>
                <div className="text-3xl" aria-hidden>📄</div>
                <div className="mt-2 text-sm font-semibold text-slate-200">Drop your FRD here or click to browse</div>
              </>
            )}
            <div id={ids.file} className="mt-1 text-xs text-slate-500">PDF, DOCX, Markdown or TXT · up to 10 MB</div>
          </div>
        ) : (
          <div>
            <label htmlFor={ids.paste} className="sr-only">Paste requirements</label>
            <textarea
              id={ids.paste}
              value={pasted}
              onChange={(e) => {
                setPasted(e.target.value);
                if (errors.frd) setErrors((x) => ({ ...x, frd: undefined }));
              }}
              rows={8}
              placeholder={"## REQ-01: Login\nUsers can sign in with a valid username and password…"}
              className="w-full rounded-xl border border-slate-700 bg-slate-950/60 px-3 py-2 font-mono text-xs text-slate-200 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
              data-testid="frd-paste"
            />
          </div>
        )}
        {errors.frd && <p role="alert" className="text-xs font-medium text-rose-400">{errors.frd}</p>}
        {mode === "upload" && preview && (
          <details className="rounded-lg border border-slate-800 bg-slate-950/50 text-xs" open>
            <summary className="cursor-pointer px-3 py-1.5 font-semibold text-slate-400">Preview</summary>
            <pre className="max-h-40 overflow-auto px-3 pb-2 font-mono whitespace-pre-wrap text-slate-400" data-testid="frd-preview">{preview}</pre>
          </details>
        )}
        {mode === "upload" && file && !isTextFrd(file.name) && (
          <p className="text-xs text-slate-400">The PDF/DOCX text is extracted on the server when the run starts.</p>
        )}
      </fieldset>

      {/* URL */}
      <fieldset className="space-y-2" disabled={locked}>
        <legend className="text-sm font-semibold text-slate-100">2 · Target website</legend>
        <label htmlFor={ids.url} className="sr-only">Target URL</label>
        <div className={clsx("flex items-center rounded-xl border bg-slate-950/60 focus-within:border-sky-500", errors.url ? "border-rose-500/70" : "border-slate-700")}>
          <span className="pl-3 text-slate-500" aria-hidden>🌐</span>
          <input
            id={ids.url}
            type="url"
            inputMode="url"
            value={url}
            onChange={(e) => changeUrl(e.target.value)}
            onBlur={() => url && setErrors((e) => ({ ...e, url: validateTargetUrl(url) ?? undefined }))}
            placeholder="https://www.example.com"
            className="w-full bg-transparent px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
            aria-invalid={Boolean(errors.url)}
            data-testid="target-url"
          />
        </div>
        {errors.url && <p role="alert" className="text-xs font-medium text-rose-400">{errors.url}</p>}
      </fieldset>

      {/* Auth */}
      <fieldset className="rounded-xl border border-slate-800" disabled={locked}>
        <button
          type="button"
          onClick={() => setAuthOpen((v) => !v)}
          aria-expanded={authOpen}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-slate-100"
          data-testid="auth-toggle"
        >
          <span>3 · Authentication <span className="font-normal text-slate-500">(optional)</span></span>
          <span className={clsx("text-slate-500 transition", authOpen && "rotate-180")} aria-hidden>▾</span>
        </button>
        {authOpen && (
          <div className="grid gap-3 border-t border-slate-800 px-4 py-4 sm:grid-cols-2">
            <div>
              <label htmlFor={ids.user} className="mb-1 block text-xs font-medium text-slate-400">Username</label>
              <input id={ids.user} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off"
                className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none" data-testid="auth-username" />
            </div>
            <div>
              <label htmlFor={ids.pass} className="mb-1 block text-xs font-medium text-slate-400">Password</label>
              <input id={ids.pass} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password"
                className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none" data-testid="auth-password" />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor={ids.storage} className="mb-1 block text-xs font-medium text-slate-400">
                …or Playwright <code>storageState.json</code>
              </label>
              <input
                id={ids.storage}
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  setStorageFile(e.target.files?.[0] ?? null);
                  setErrors((x) => ({ ...x, storage: undefined }));
                }}
                className="block w-full text-xs text-slate-400 file:mr-3 file:rounded-md file:border-0 file:bg-slate-700 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-100 hover:file:bg-slate-600"
                data-testid="storage-state"
              />
              {errors.storage && <p role="alert" className="mt-1 text-xs font-medium text-rose-400">{errors.storage}</p>}
            </div>
            <p className="text-[11px] text-slate-500 sm:col-span-2">
              Credentials go only to your own AutoQA server, are used inside the Explorer&apos;s browser to sign in, and are never logged or streamed.
              CAPTCHA / MFA are never bypassed — use a storageState.json from a manual login for such sites.
            </p>
          </div>
        )}
      </fieldset>

      {errors.form && <p role="alert" className="rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{errors.form}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={locked} data-testid="start-pipeline" className="min-w-48">
          {submitting ? "Starting…" : disabled ? "Pipeline running…" : "Start AutoQA Pipeline →"}
        </Button>
        {hasRun && (
          <Button variant="ghost" onClick={onReset} disabled={submitting} data-testid="new-run">
            New run
          </Button>
        )}
        {llm &&
          (llm.configured ? (
            <Badge tone="emerald">AI ready · {llm.provider} {llm.model}</Badge>
          ) : (
            <span title={llm.problem ?? undefined} data-testid="setup-fallback-note">
              <Badge tone="amber">No AI key · demo fallback (not AI)</Badge>
            </span>
          ))}
      </div>
    </form>
  );
}
