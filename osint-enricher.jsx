import { useState, useRef, useCallback } from "react";

const SYSTEM_PROMPT = `You are an OSINT demographic enrichment engine. Given a name and/or email address, you must:

1. Use all available inputs to find public profiles:
   - If BOTH name and email are given: search by full name for precision, and use the email handle as a secondary username clue
   - If ONLY name: search LinkedIn, GitHub, Twitter/X by full name
   - If ONLY email: extract the local handle and search by that as a username; use domain for org context

2. Search ONLY publicly available profiles (LinkedIn, GitHub, Twitter/X, personal blogs, company team pages).

3. From ONLY public information, infer demographic tags.

ETHICAL RULES (non-negotiable):
- Only public profiles. Never infer sensitive attributes (religion, health, politics, sexual orientation).
- Return derived category labels only, not raw profile text.

Return a SINGLE valid JSON object — no markdown, no explanation — with exactly these keys:
{
  "resolved_name": string or null,
  "industry": one of ["legal","tech","education","translation","healthcare","finance","marketing","freelance","other"] or null,
  "role": one of ["junior","mid","senior","lead","manager","executive","freelancer","student","unknown"] or null,
  "country": string (city/country) or null,
  "education_level": one of ["bachelor","master","phd","bootcamp","self-taught","technical","unknown"] or null,
  "interests": array of up to 5 strings from ["ai","data-science","legal-writing","translation","education-tech","writing","devops","design","finance","open-source"] or [],
  "confidence": float 0.0-1.0,
  "sources": array of platform strings found e.g. ["linkedin","github"],
  "match_notes": one-sentence summary of what was found (or "No public profile found")
}`;

const CONFIDENCE_COLOR = (c) => {
  if (c >= 0.75) return "#4ade80";
  if (c >= 0.4) return "#fbbf24";
  return "#f87171";
};

const BADGE_COLORS = {
  industry: "#6366f1", role: "#ec4899", country: "#0ea5e9",
  education_level: "#f59e0b", interests: "#10b981",
};

function Tag({ label, color }) {
  return (
    <span style={{
      background: color + "22", color, border: `1px solid ${color}44`,
      borderRadius: 4, padding: "1px 7px", fontSize: 11,
      fontFamily: "monospace", whiteSpace: "nowrap",
    }}>{label}</span>
  );
}

function parseContacts(text) {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  return lines.map(line => {
    if (/^(name|email|nombre|correo)/i.test(line)) return null;
    if (line.includes("\t")) {
      const [a, b] = line.split("\t").map(s => s.trim());
      if (b && b.includes("@")) return { name: a || null, email: b };
      if (a && a.includes("@")) return { name: b || null, email: a };
    }
    if (line.includes(",")) {
      const parts = line.split(",").map(s => s.trim().replace(/^"|"$/g, ""));
      const emailPart = parts.find(p => p.includes("@"));
      const namePart  = parts.find(p => !p.includes("@") && p.length > 1);
      if (emailPart) return { name: namePart || null, email: emailPart };
    }
    if (line.includes("@")) return { name: null, email: line.toLowerCase() };
    if (line.length > 2) return { name: line, email: null };
    return null;
  }).filter(Boolean);
}

async function enrichContact({ name, email }) {
  const userMsg = [name && `Full name: ${name}`, email && `Email: ${email}`].filter(Boolean).join("\n");
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1000,
      system: SYSTEM_PROMPT,
      tools: [{ type: "web_search_20250305", name: "web_search" }],
      messages: [{ role: "user", content: `Enrich this contact:\n${userMsg}` }],
    }),
  });
  const data = await response.json();
  const textBlocks = (data.content || []).filter(b => b.type === "text");
  const raw = textBlocks.map(b => b.text).join("").trim()
    .replace(/```json/g, "").replace(/```/g, "").trim();
  try {
    return { name, email, ...JSON.parse(raw), error: null };
  } catch {
    return { name, email, error: "Parse error", match_notes: raw.slice(0, 120), confidence: 0, sources: [], interests: [] };
  }
}

function ProgressBar({ value, total }) {
  const pct = total === 0 ? 0 : Math.round((value / total) * 100);
  return (
    <div style={{ margin: "12px 0" }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#94a3b8", marginBottom: 4 }}>
        <span>Processing {value} / {total}</span><span>{pct}%</span>
      </div>
      <div style={{ background: "#1e293b", borderRadius: 99, height: 6, overflow: "hidden" }}>
        <div style={{
          width: `${pct}%`, height: "100%",
          background: "linear-gradient(90deg, #6366f1, #ec4899)",
          borderRadius: 99, transition: "width 0.4s ease",
        }} />
      </div>
    </div>
  );
}

function ResultRow({ row, idx }) {
  const [expanded, setExpanded] = useState(false);
  const displayName  = row.resolved_name || row.name || "—";
  const displayEmail = row.email || null;
  return (
    <>
      <tr
        onClick={() => setExpanded(e => !e)}
        style={{ cursor: "pointer", background: idx % 2 === 0 ? "#0f172a" : "#111827", borderBottom: "1px solid #1e293b" }}
        onMouseEnter={e => e.currentTarget.style.background = "#1e293b"}
        onMouseLeave={e => e.currentTarget.style.background = idx % 2 === 0 ? "#0f172a" : "#111827"}
      >
        <td style={{ padding: "10px 14px" }}>
          <div style={{ fontSize: 13, color: "#e2e8f0", fontWeight: 500 }}>{displayName}</div>
          {displayEmail && <div style={{ fontSize: 11, color: "#64748b", fontFamily: "monospace", marginTop: 1 }}>{displayEmail}</div>}
        </td>
        <td style={{ padding: "10px 8px" }}>{row.industry && <Tag label={row.industry} color={BADGE_COLORS.industry} />}</td>
        <td style={{ padding: "10px 8px" }}>{row.role && <Tag label={row.role} color={BADGE_COLORS.role} />}</td>
        <td style={{ padding: "10px 8px", fontSize: 12, color: "#94a3b8" }}>{row.country || "—"}</td>
        <td style={{ padding: "10px 8px" }}>{row.education_level && <Tag label={row.education_level} color={BADGE_COLORS.education_level} />}</td>
        <td style={{ padding: "10px 8px" }}>
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            {(row.interests || []).slice(0, 3).map(i => <Tag key={i} label={i} color={BADGE_COLORS.interests} />)}
            {(row.interests || []).length > 3 && <Tag label={`+${row.interests.length - 3}`} color="#64748b" />}
          </div>
        </td>
        <td style={{ padding: "10px 14px", textAlign: "right" }}>
          {row.error
            ? <span style={{ color: "#f87171", fontSize: 12 }}>error</span>
            : <span style={{ color: CONFIDENCE_COLOR(row.confidence || 0), fontFamily: "monospace", fontSize: 13, fontWeight: 700 }}>
                {Math.round((row.confidence || 0) * 100)}%
              </span>}
        </td>
      </tr>
      {expanded && (
        <tr style={{ background: "#1e293b" }}>
          <td colSpan={7} style={{ padding: "12px 14px" }}>
            <div style={{ display: "flex", gap: 24, flexWrap: "wrap", fontSize: 12 }}>
              <div><span style={{ color: "#64748b", textTransform: "uppercase", letterSpacing: 1 }}>Sources </span>
                <span style={{ color: "#94a3b8" }}>{(row.sources || []).join(", ") || "none"}</span></div>
              <div><span style={{ color: "#64748b", textTransform: "uppercase", letterSpacing: 1 }}>Interests </span>
                <span style={{ color: "#94a3b8" }}>{(row.interests || []).join(", ") || "—"}</span></div>
              <div style={{ flex: 1 }}><span style={{ color: "#64748b", textTransform: "uppercase", letterSpacing: 1 }}>Notes </span>
                <span style={{ color: "#cbd5e1" }}>{row.match_notes || "—"}</span></div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function exportCSV(results) {
  const headers = ["name","email","resolved_name","industry","role","country","education_level","interests","confidence","sources","match_notes"];
  const rows = results.map(r => headers.map(h => {
    const v = r[h]; return `"${Array.isArray(v) ? v.join(";") : (v ?? "")}"`
  }).join(","));
  const blob = new Blob([[headers.join(","), ...rows].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "enriched_contacts.csv"; a.click();
}

const FORMAT_EXAMPLES = [
  { label: "Email only",        example: "ana@example.com" },
  { label: "Name only",         example: "Ana García" },
  { label: "Name, Email (CSV)", example: "Ana García, ana@example.com" },
  { label: "Name  Email (TSV)", example: "Ana García\tana@example.com" },
];

export default function App() {
  const [contacts, setContacts] = useState([]);
  const [results, setResults]   = useState([]);
  const [processing, setProcessing] = useState(false);
  const [done, setDone]         = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [fileName, setFileName] = useState(null);
  const [showFormats, setShowFormats] = useState(false);
  const fileRef = useRef();

  const parseFile = useCallback((file) => {
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = e => {
      const parsed = parseContacts(e.target.result);
      setContacts(parsed); setResults([]); setDone(0);
    };
    reader.readAsText(file);
  }, []);

  const handleDrop = useCallback(e => {
    e.preventDefault(); setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) parseFile(file);
  }, [parseFile]);

  const handleRun = async () => {
    if (!contacts.length) return;
    setProcessing(true); setResults([]); setDone(0);
    for (let i = 0; i < contacts.length; i++) {
      const row = await enrichContact(contacts[i]);
      setResults(prev => [...prev, row]);
      setDone(i + 1);
    }
    setProcessing(false);
  };

  const withBoth  = contacts.filter(c => c.name && c.email).length;
  const nameOnly  = contacts.filter(c => c.name && !c.email).length;
  const emailOnly = contacts.filter(c => !c.name && c.email).length;

  return (
    <div style={{ minHeight: "100vh", background: "#080d14", fontFamily: "'DM Sans','Segoe UI',sans-serif", color: "#e2e8f0", padding: "0 0 60px" }}>

      {/* Header */}
      <div style={{
        borderBottom: "1px solid #1e293b", padding: "22px 32px",
        display: "flex", alignItems: "center", gap: 16,
        background: "rgba(15,23,42,0.9)", backdropFilter: "blur(8px)",
        position: "sticky", top: 0, zIndex: 10,
      }}>
        <div style={{ width: 36, height: 36, background: "linear-gradient(135deg,#6366f1,#ec4899)", borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18 }}>🔍</div>
        <div>
          <div style={{ fontWeight: 700, fontSize: 17, letterSpacing: -0.3 }}>OSINT Demographics Enricher</div>
          <div style={{ fontSize: 12, color: "#64748b" }}>Name · Email · or both → public profile demographics</div>
        </div>
        {results.length > 0 && !processing && (
          <button onClick={() => exportCSV(results)} style={{ marginLeft: "auto", background: "transparent", border: "1px solid #334155", color: "#94a3b8", borderRadius: 6, padding: "7px 16px", fontSize: 13, cursor: "pointer" }}
            onMouseEnter={e => { e.currentTarget.style.border = "1px solid #6366f1"; e.currentTarget.style.color = "#a5b4fc"; }}
            onMouseLeave={e => { e.currentTarget.style.border = "1px solid #334155"; e.currentTarget.style.color = "#94a3b8"; }}>
            ↓ Export CSV
          </button>
        )}
      </div>

      <div style={{ maxWidth: 1200, margin: "0 auto", padding: "32px 32px 0" }}>

        {/* Format hint */}
        <div style={{ marginBottom: 12 }}>
          <button onClick={() => setShowFormats(f => !f)} style={{ background: "transparent", border: "none", color: "#64748b", fontSize: 12, cursor: "pointer", padding: 0 }}>
            {showFormats ? "▾" : "▸"} Supported file formats
          </button>
          {showFormats && (
            <div style={{ marginTop: 8, background: "#0f172a", border: "1px solid #1e293b", borderRadius: 8, padding: "12px 16px", display: "flex", gap: 24, flexWrap: "wrap" }}>
              {FORMAT_EXAMPLES.map(f => (
                <div key={f.label}>
                  <div style={{ fontSize: 11, color: "#64748b", textTransform: "uppercase", letterSpacing: 1, marginBottom: 3 }}>{f.label}</div>
                  <code style={{ fontSize: 12, color: "#94a3b8" }}>{f.example}</code>
                </div>
              ))}
              <div style={{ fontSize: 11, color: "#475569", alignSelf: "center" }}>One contact per line · Both name+email gives best match accuracy</div>
            </div>
          )}
        </div>

        {/* Upload zone */}
        <div
          onDrop={handleDrop} onDragOver={e => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)}
          onClick={() => fileRef.current.click()}
          style={{ border: `2px dashed ${dragOver ? "#6366f1" : "#1e293b"}`, borderRadius: 12, padding: "40px 24px", textAlign: "center", cursor: "pointer", background: dragOver ? "#1e1b4b22" : "#0f172a", transition: "all 0.2s", marginBottom: 20 }}
        >
          <input ref={fileRef} type="file" accept=".txt,.csv,.tsv" style={{ display: "none" }} onChange={e => e.target.files[0] && parseFile(e.target.files[0])} />
          <div style={{ fontSize: 32, marginBottom: 8 }}>📄</div>
          {fileName ? (
            <>
              <div style={{ fontSize: 15, color: "#a5b4fc", fontWeight: 600 }}>{fileName}</div>
              <div style={{ fontSize: 13, color: "#64748b", marginTop: 6, display: "flex", justifyContent: "center", gap: 16 }}>
                {withBoth  > 0 && <span><strong style={{ color: "#4ade80" }}>{withBoth}</strong> name + email</span>}
                {nameOnly  > 0 && <span><strong style={{ color: "#fbbf24" }}>{nameOnly}</strong> name only</span>}
                {emailOnly > 0 && <span><strong style={{ color: "#94a3b8" }}>{emailOnly}</strong> email only</span>}
              </div>
              <div style={{ fontSize: 12, color: "#475569", marginTop: 4 }}>Click to change file</div>
            </>
          ) : (
            <>
              <div style={{ fontSize: 15, color: "#94a3b8" }}>Drop a <strong style={{ color: "#cbd5e1" }}>.txt</strong>, <strong style={{ color: "#cbd5e1" }}>.csv</strong> or <strong style={{ color: "#cbd5e1" }}>.tsv</strong> here, or click to browse</div>
              <div style={{ fontSize: 12, color: "#475569", marginTop: 6 }}>Supports email-only, name-only, or name+email per line</div>
            </>
          )}
        </div>

        {/* Preview + Run */}
        {contacts.length > 0 && (
          <div style={{ marginBottom: 20, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", flex: 1 }}>
              {contacts.slice(0, 5).map((c, i) => (
                <span key={i} style={{ background: "#1e293b", border: "1px solid #334155", borderRadius: 4, padding: "3px 10px", fontSize: 12, fontFamily: "monospace", color: "#94a3b8" }}>
                  {c.name && c.email ? `${c.name} <${c.email}>` : c.name || c.email}
                </span>
              ))}
              {contacts.length > 5 && <span style={{ fontSize: 12, color: "#64748b", alignSelf: "center" }}>+{contacts.length - 5} more</span>}
            </div>
            <button onClick={handleRun} disabled={processing} style={{
              background: processing ? "#1e293b" : "linear-gradient(135deg,#6366f1,#ec4899)",
              color: processing ? "#64748b" : "white", border: "none", borderRadius: 8,
              padding: "10px 24px", fontSize: 14, fontWeight: 600,
              cursor: processing ? "not-allowed" : "pointer", whiteSpace: "nowrap",
            }}>
              {processing ? "⏳ Running…" : "▶ Run Enrichment"}
            </button>
          </div>
        )}

        {processing && <ProgressBar value={done} total={contacts.length} />}

        {/* Results table */}
        {results.length > 0 && (
          <div style={{ marginTop: 16, borderRadius: 12, overflow: "hidden", border: "1px solid #1e293b" }}>
            <div style={{ background: "#0f172a", borderBottom: "1px solid #1e293b", padding: "10px 14px", display: "flex", gap: 20, fontSize: 12, color: "#64748b" }}>
              <span><strong style={{ color: "#e2e8f0" }}>{results.length}</strong> processed</span>
              <span><strong style={{ color: "#4ade80" }}>{results.filter(r => (r.confidence||0) >= 0.75).length}</strong> high conf.</span>
              <span><strong style={{ color: "#fbbf24" }}>{results.filter(r => (r.confidence||0) >= 0.4 && (r.confidence||0) < 0.75).length}</strong> medium</span>
              <span><strong style={{ color: "#f87171" }}>{results.filter(r => (r.confidence||0) < 0.4).length}</strong> low / not found</span>
              <span style={{ marginLeft: "auto" }}>Click any row for details</span>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr style={{ background: "#0f172a", borderBottom: "2px solid #1e293b" }}>
                    {["Contact", "Industry", "Role", "Location", "Education", "Interests", "Conf."].map(h => (
                      <th key={h} style={{ padding: "10px 14px", textAlign: "left", fontSize: 11, textTransform: "uppercase", letterSpacing: 1, color: "#475569", fontWeight: 600, whiteSpace: "nowrap" }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {results.map((row, i) => <ResultRow key={i} row={row} idx={i} />)}
                  {processing && (
                    <tr style={{ background: "#0f172a" }}>
                      <td colSpan={7} style={{ padding: 14, textAlign: "center", color: "#475569", fontSize: 13 }}>
                        ⏳ Processing {contacts[done]?.name || contacts[done]?.email || "…"}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!contacts.length && !results.length && (
          <div style={{ textAlign: "center", padding: "60px 0", color: "#334155" }}>
            <div style={{ fontSize: 48, marginBottom: 16 }}>🕵️</div>
            <div style={{ fontSize: 15 }}>Upload a file to begin enrichment</div>
            <div style={{ fontSize: 12, marginTop: 6 }}>Supports email-only, name-only, or name+email per line</div>
          </div>
        )}
      </div>

      <style>{`* { box-sizing: border-box; } ::-webkit-scrollbar { width:6px; height:6px; } ::-webkit-scrollbar-track { background:#0f172a; } ::-webkit-scrollbar-thumb { background:#334155; border-radius:3px; }`}</style>
    </div>
  );
}
