import { useRoute, Link } from "wouter";
import { useGetProject, getGetProjectQueryKey } from "@workspace/api-client-react";
import { Zap, ArrowLeft, ExternalLink, Sparkles, X, Loader2, Copy, Check } from "lucide-react";
import { LiveWidget } from "@/components/builder/LiveWidget";
import { useState, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { streamAuditDapp } from "@/lib/ai";
import { useSetAIContext } from "@/lib/aiPageContext";

/** Render markdown-like section headers in the audit output */
function AuditContent({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1">
      {lines.map((line, i) => {
        if (line.startsWith("## ")) {
          return (
            <h3 key={i} className="text-sm font-bold text-primary mt-4 mb-1 first:mt-0">
              {line.slice(3)}
            </h3>
          );
        }
        if (line.startsWith("### ")) {
          return (
            <h4 key={i} className="text-xs font-bold text-white/70 mt-3 mb-0.5">
              {line.slice(4)}
            </h4>
          );
        }
        if (line.startsWith("- ") || line.startsWith("* ")) {
          return (
            <p key={i} className="text-xs text-white/65 leading-relaxed pl-3">
              <span className="text-primary/60 mr-1">▸</span>{line.slice(2)}
            </p>
          );
        }
        if (line.trim() === "") return <div key={i} className="h-1" />;
        return (
          <p key={i} className="text-xs text-white/65 leading-relaxed">
            {line}
          </p>
        );
      })}
    </div>
  );
}

export default function Preview() {
  const [, params] = useRoute("/preview/:id");
  const id = params?.id ? parseInt(params.id) : 0;

  const { data: project, isLoading } = useGetProject(id, {
    query: { enabled: !!id, queryKey: getGetProjectQueryKey(id) }
  });

  const [auditOpen, setAuditOpen] = useState(false);
  const [auditing, setAuditing] = useState(false);
  const [auditText, setAuditText] = useState("");
  const [copiedAddr, setCopiedAddr] = useState(false);

  // Context-aware AI
  const context = project
    ? `Current page: Preview — user is previewing "${project.name}" (${project.status}). Components: ${project.components.map(c => c.type).join(", ")}. Help them understand how the dApp looks, suggest improvements, or explain Monad deployment.`
    : "Current page: Preview — loading project.";
  useSetAIContext(context);

  const runAudit = useCallback(async () => {
    if (!project || auditing) return;
    setAuditText("");
    setAuditing(true);
    setAuditOpen(true);

    await streamAuditDapp(
      project.name,
      project.components.map(c => ({ type: c.type, props: c.props })),
      (chunk) => setAuditText((prev) => prev + chunk),
      () => setAuditing(false)
    );
  }, [project, auditing]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Zap className="w-8 h-8 text-primary animate-pulse" />
      </div>
    );
  }

  if (!project) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-4">
        <Zap className="w-10 h-10 text-white/20" />
        <p className="text-white/60">Project not found.</p>
        <Link href="/dashboard" className="text-primary hover:underline text-sm">← Back to Dashboard</Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground relative">

      {/* Preview toolbar — top left */}
      <div className="fixed top-4 left-4 z-50 flex items-center gap-2">
        <Link
          href={`/builder/${id}`}
          className="h-9 w-9 bg-black/70 backdrop-blur border border-white/15 text-white rounded-full hover:bg-black/90 transition-colors flex items-center justify-center shadow-lg"
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div className="bg-black/70 backdrop-blur border border-white/15 text-white/70 text-xs px-3 py-2 rounded-full font-mono shadow-lg hidden md:flex items-center gap-2">
          <span className="font-bold text-white truncate max-w-[160px]">{project.name}</span>
          <span className="text-white/30">·</span>
          <span className={project.status === "published" ? "text-green-400" : "text-amber-400"}>
            {project.status}
          </span>
        </div>
      </div>

      {/* Preview badge + AI Audit button — top right */}
      <div className="fixed top-4 right-4 z-50 flex items-center gap-2">
        {/* AI Audit button */}
        <button
          onClick={runAudit}
          disabled={auditing || project.components.length === 0}
          className="min-h-11 bg-black/70 backdrop-blur border border-violet-500/40 text-violet-300 text-xs px-3 py-2 rounded-full font-medium shadow-[0_0_12px_rgba(139,92,246,0.2)] flex items-center gap-1.5 hover:bg-violet-500/10 hover:border-violet-500/60 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {auditing ? (
            <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Auditing…</>
          ) : (
            <><Sparkles className="w-3.5 h-3.5" /> AI Audit</>
          )}
        </button>

        <div className="bg-black/70 backdrop-blur border border-primary/40 text-primary text-xs px-3 py-2 rounded-full font-mono font-bold shadow-[0_0_12px_rgba(131,110,249,0.25)] flex items-center gap-1.5">
          <div className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
          LIVE PREVIEW
        </div>
      </div>

      {/* Rendered App */}
      <main className="container mx-auto px-4 pt-20 pb-16 max-w-4xl min-h-screen flex flex-col">

        {/* ── On-chain badge — TOP, unmissable ───────────────────────── */}
        {(project as any).contractAddress && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-8 rounded-2xl border border-green-500/25 bg-green-500/5 shadow-[0_0_40px_rgba(34,197,94,0.08)] overflow-hidden"
          >
            {/* Banner row */}
            <div className="flex items-center gap-3 px-5 py-3 border-b border-green-500/10 bg-green-500/5">
              <div className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />
              <span className="text-xs font-bold text-green-400 uppercase tracking-widest flex-1">
                Deployed On-Chain · Monad Testnet · Chain 10143
              </span>
              <a
                href={`https://testnet.monadexplorer.com/address/${(project as any).contractAddress}`}
                target="_blank" rel="noopener noreferrer"
                className="text-[10px] text-green-400/50 hover:text-green-400 flex items-center gap-1 transition-colors font-mono"
              >
                Explorer <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>
            {/* Address row */}
            <div className="px-5 py-4">
              <div className="text-[10px] text-white/30 uppercase tracking-widest mb-2 font-bold">Contract Address</div>
              <div className="flex items-center gap-3">
                <a
                  href={`https://testnet.monadexplorer.com/address/${(project as any).contractAddress}`}
                  target="_blank" rel="noopener noreferrer"
                  className="font-mono text-green-400 text-sm sm:text-base font-bold hover:text-green-300 transition-colors break-all flex-1"
                >
                  {(project as any).contractAddress}
                </a>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText((project as any).contractAddress);
                    setCopiedAddr(true); setTimeout(() => setCopiedAddr(false), 2000);
                  }}
                  className="shrink-0 w-8 h-8 rounded-lg border border-white/10 bg-white/5 flex items-center justify-center text-white/30 hover:text-green-400 hover:border-green-500/30 transition-colors"
                >
                  {copiedAddr ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
              {(project as any).deployTxHash && (
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-[10px] text-white/20 font-mono">tx:</span>
                  <a
                    href={`https://testnet.monadexplorer.com/tx/${(project as any).deployTxHash}`}
                    target="_blank" rel="noopener noreferrer"
                    className="text-[11px] font-mono text-white/30 hover:text-white/60 transition-colors truncate flex items-center gap-1"
                  >
                    {(project as any).deployTxHash}
                    <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                  </a>
                </div>
              )}
            </div>
          </motion.div>
        )}

        {project.components.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center">
            <Zap className="w-12 h-12 text-white/20 mb-4" />
            <h2 className="text-2xl font-bold text-white mb-2">This app is empty</h2>
            <p className="text-white/50 mb-6">Go back to the builder to add components.</p>
            <Link href={`/builder/${id}`} className="text-primary hover:underline font-medium">
              Return to Builder →
            </Link>
          </div>
        ) : (
          <div className="flex-1 animate-in fade-in duration-500">
            {[...project.components]
              .sort((a, b) => a.order - b.order)
              .map((comp) => (
                <LiveWidget key={comp.id} component={comp} />
              ))}
          </div>
        )}

        <footer className="mt-8 py-6 border-t border-white/10 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-white/30 text-xs">
            <Zap className="w-3.5 h-3.5 text-primary/50" />
            <span>Built with <span className="text-white/50 font-medium">MonadBuilder+</span></span>
          </div>
          <div className="flex items-center gap-4 text-xs text-white/25">
            <a href="https://testnet.monadexplorer.com" target="_blank" rel="noopener noreferrer"
              className="hover:text-white/50 transition-colors flex items-center gap-1">
              Monad Explorer <ExternalLink className="w-3 h-3" />
            </a>
            <span className="font-mono">Chain 10143</span>
          </div>
        </footer>
      </main>

      {/* AI Audit bottom sheet (slides up; swipe down on the handle to dismiss) */}
      <AnimatePresence>
        {auditOpen && (
          <motion.div
            key="audit-panel"
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={(_, info) => { if (info.offset.y > 90 || info.velocity.y > 600) setAuditOpen(false); }}
            role="dialog"
            aria-label="AI dApp Audit"
            className="fixed inset-x-0 bottom-0 mx-auto w-full max-w-2xl h-[78vh] z-40 flex flex-col rounded-t-2xl bg-[#0d0d14]/97 backdrop-blur-2xl border border-white/10 border-b-0 shadow-[0_-20px_60px_rgba(0,0,0,0.6)]"
          >
            {/* Drag handle */}
            <div className="shrink-0 pt-2 pb-1 cursor-grab active:cursor-grabbing touch-none" aria-hidden="true">
              <div className="mx-auto h-1.5 w-12 rounded-full bg-white/25" />
            </div>

            {/* Panel header */}
            <div className="flex items-center gap-3 px-5 py-3 border-b border-white/[0.07] shrink-0">
              <div className="w-8 h-8 rounded-xl bg-violet-500/20 flex items-center justify-center">
                <Sparkles className="w-4 h-4 text-violet-400" />
              </div>
              <div className="flex-1">
                <div className="text-sm font-bold text-white">AI dApp Audit</div>
                <div className="text-[10px] text-white/35 mt-0.5 truncate">
                  {project.name} · {project.components.length} components
                </div>
              </div>
              {auditing && (
                <div className="flex items-center gap-1.5 text-[10px] text-violet-400/70 font-mono">
                  <Loader2 className="w-3 h-3 animate-spin" /> streaming
                </div>
              )}
              <button
                onClick={() => setAuditOpen(false)}
                aria-label="Close audit"
                className="min-w-11 min-h-11 flex items-center justify-center rounded-lg text-white/50 hover:text-white hover:bg-white/10 transition-colors ml-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Audit content */}
            <div className="flex-1 overflow-y-auto px-5 py-5 min-h-0">
              {auditText ? (
                <AuditContent text={auditText} />
              ) : (
                <div className="flex flex-col items-center justify-center h-full gap-3 text-white/20">
                  <Loader2 className="w-6 h-6 animate-spin text-violet-400/40" />
                  <p className="text-xs">Analyzing your dApp…</p>
                </div>
              )}
            </div>

            {/* Re-run button */}
            {!auditing && auditText && (
              <div className="px-5 py-4 border-t border-white/[0.07] shrink-0">
                <button
                  onClick={runAudit}
                  className="w-full py-2.5 rounded-lg border border-violet-500/30 text-violet-400 text-sm font-medium hover:bg-violet-500/10 transition-colors flex items-center justify-center gap-2"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Re-run Audit
                </button>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
