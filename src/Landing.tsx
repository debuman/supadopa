import { useState } from "react";
import {
  ArrowRight,
  BookOpen,
  FileText,
  FolderClosed,
  Link2,
  LockKeyhole,
  Search,
} from "lucide-react";
import { Modal } from "./Modal";

export function Brand() {
  return (
    <a href="/" className="brand">
      <img src="/favicon.svg" width="32" height="32" alt="" />
      supadopa
    </a>
  );
}

const memories = [
  {
    title: "A quiet weekend in Kyoto",
    kind: "Note",
    icon: BookOpen,
    description: "A riverside walk and a small coffee shop near the station.",
    words: "japan travel trip itinerary vacation holiday cafe coffee",
  },
  {
    title: "The window-seat reading list",
    kind: "Link",
    icon: Link2,
    description: "Three short books for the next long train ride.",
    words: "novels books recommendations literature commute",
  },
  {
    title: "Studio lighting handbook",
    kind: "Document",
    icon: FileText,
    description: "Soft window light for portraits indoors.",
    words: "photography camera photo portrait manual pdf",
  },
];
const stop = new Set(
  "a the my me i an that where about of to find saved for what with some".split(
    " ",
  ),
);
function Preview() {
  const [query, setQuery] = useState("");
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t && !stop.has(t));
  const hits = memories.filter(
    (m) =>
      !terms.length ||
      terms.some((t) =>
        [m.title, m.description, m.words].join(" ").toLowerCase().includes(t),
      ),
  );
  return (
    <section className="preview-card" aria-label="Search preview">
      <div className="preview-title">
        <FolderClosed size={16} />
        Sample vault
      </div>
      <label className="searchbox">
        <Search size={18} />
        <input
          aria-label="Search sample memories"
          placeholder="Try “that trip to Japan”"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div className="preview-results" aria-live="polite">
        {hits.map((m) => (
          <article key={m.title}>
            <m.icon size={19} />
            <div>
              <small>{m.kind}</small>
              <h3>{m.title}</h3>
              <p>{m.description}</p>
            </div>
          </article>
        ))}
        {!hits.length && (
          <p>No sample matches. Try “books” or “photography”.</p>
        )}
      </div>
    </section>
  );
}

export function Landing({
  start,
  error,
}: {
  start: () => void;
  error: string;
}) {
  const [info, setInfo] = useState<"Privacy" | "Terms" | null>(null);
  return (
    <div className="landing">
      <header>
        <div className="top wrap">
          <Brand />
          <button className="header-btn trailing" onClick={start}>
            Sign in
          </button>
        </div>
      </header>
      <main className="wrap">
        <div className="landing-hero">
          <section>
            <h1>
              Save it now.
              <br />
              <em>Find it later.</em>
            </h1>
            <p>
              Keep links, notes, screenshots and documents in one private vault.
              Find them again with whatever you remember.
            </p>
            <button className="primary" onClick={start}>
              Get started <ArrowRight size={16} />
            </button>
            {error && <p role="alert">{error}</p>}
          </section>
          <Preview />
        </div>
        <div className="features">
          {[
            {
              icon: FolderClosed,
              title: "Keep it together",
              text: "Paste a link or screenshot, write a note, or drop in a PDF.",
            },
            {
              icon: Search,
              title: "Search in your own words",
              text: "Use the exact keyword or describe the part that stuck with you.",
            },
            {
              icon: LockKeyhole,
              title: "Private by default",
              text: "Your memories and original files are accessible through your account.",
            },
          ].map((f) => (
            <section key={f.title}>
              <f.icon size={20} />
              <h2>{f.title}</h2>
              <p>{f.text}</p>
            </section>
          ))}
        </div>
      </main>
      <footer className="wrap">
        <span>supadopa</span>
        <div>
          <button onClick={() => setInfo("Privacy")}>Privacy</button>
          <button onClick={() => setInfo("Terms")}>Terms</button>
        </div>
      </footer>
      {info && (
        <Modal label={info} close={() => setInfo(null)}>
          <h2>{info}</h2>
          {info === "Privacy" ? (
            <>
              <p>
                Your vault is tied to your account. Saving a memory sends its
                content to our storage and search services. Text and images may
                be processed by AI providers to make them searchable.
              </p>
              <p>
                You can delete saved memories and their attachments from your
                vault. Opening an external link takes you to that site.
              </p>
            </>
          ) : (
            <>
              <p>
                Use your vault to store material you have permission to upload.
                Keep your sign-in credentials secure and use the service within
                its upload and processing limits.
              </p>
              <p>
                Search results and generated descriptions can be incomplete.
                Check the original file or source when accuracy matters.
              </p>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
