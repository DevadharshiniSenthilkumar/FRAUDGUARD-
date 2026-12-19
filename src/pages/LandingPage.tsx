import { ArrowRight, Pause, Play, ShieldCheck, Sun, Moon } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext.tsx';

const ParticleHeroCanvas = lazy(() => import('../three/ParticleHeroCanvas.tsx'));

interface StorySection {
  id: string;
  kicker: string;
  solidWord: string;
  outlineWord: string;
  body: string;
  cueLabel: string;
  cueTone: 'blue' | 'amber';
}

const STORY_SECTIONS: StorySection[] = [
  {
    id: 'every-claim',
    kicker: '01. Ingestion & Point-in-Time Scoring',
    solidWord: 'Every',
    outlineWord: 'claim',
    body: 'Each expense submission is scored strictly using history available at submission time—preventing future leakage while checking policy ceilings, weekend anomalies, and category norms.',
    cueLabel: 'Baseline Traffic · Normal Blue Stream',
    cueTone: 'blue',
  },
  {
    id: 'catch-repeats',
    kicker: '02. Exact Hash & Fuzzy Duplicate Detection',
    solidWord: 'Catch',
    outlineWord: 'repeats',
    body: 'Cryptographic invoice hashing pairs with fuzzy token-edit matching and 48-hour split-billing windows to surface resubmitted or fragmented receipts for human review.',
    cueLabel: 'Potential Repeat · Amber Review Cue',
    cueTone: 'amber',
  },
  {
    id: 'hidden-links',
    kicker: '03. Relationship Network Centrality',
    solidWord: 'See',
    outlineWord: 'hidden links',
    body: 'Bipartite employee, vendor, and approver graphs reveal concentrated approval loops and keyed bank-account hash matches without exposing raw account numbers.',
    cueLabel: 'Shared Payout Link · Amber Review Cue',
    cueTone: 'amber',
  },
  {
    id: 'explain-every-flag',
    kicker: '04. Additive Local & Global Explanations',
    solidWord: 'Explain',
    outlineWord: 'every flag',
    body: 'Every risk score ships with its top three evidence-backed reasons derived directly from real feature attributions and triggered detector signals—never opaque black-box labels.',
    cueLabel: 'Top-3 Feature Evidence · Transparent Audit Trail',
    cueTone: 'blue',
  },
  {
    id: 'people-decide',
    kicker: '05. Human-Centered Audit Decisions',
    solidWord: 'People',
    outlineWord: 'decide',
    body: 'FRAUDGUARD ranks cases by expected loss and evidence strength, never declaring guilt automatically. Trained auditors review, verify, and feed confirmed outcomes back to future models.',
    cueLabel: 'Auditor Authority · Verified Feedback Loop',
    cueTone: 'blue',
  },
];

export default function LandingPage() {
  const { theme, toggleTheme } = useTheme();
  const [scrollProgress, setScrollProgress] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [paused, setPaused] = useState(false);
  const sectionsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    setPaused(mq.matches);
    const onChange = (e: MediaQueryListEvent) => {
      setReducedMotion(e.matches);
      if (e.matches) setPaused(true);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const onScroll = () => {
      const container = sectionsRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const totalScrollable = Math.max(1, container.offsetHeight - window.innerHeight);
      const passed = Math.max(0, -rect.top);
      const ratio = Math.min(1, passed / totalScrollable);
      setScrollProgress(ratio * (STORY_SECTIONS.length - 1));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const activeIdx = Math.min(STORY_SECTIONS.length - 1, Math.round(scrollProgress));

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#050914] text-slate-900 dark:text-slate-100 transition-colors">
      <a
        href="#story-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:px-4 focus:py-2 focus:bg-sky-500 focus:text-slate-950 focus:rounded-md font-medium"
      >
        Skip to content
      </a>

      {/* Sparse 3-Zone Top Bar Contract */}
      <header className="fixed top-0 inset-x-0 z-40 border-b border-slate-200/80 dark:border-slate-800/70 bg-slate-50/90 dark:bg-[#050914]/90">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <Link
            to="/"
            className="font-display text-2xl font-bold tracking-wider uppercase text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            FRAUDGUARD
          </Link>

          <nav aria-label="Primary" className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a href="#every-claim" className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Scoring
            </a>
            <a href="#catch-repeats" className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Duplicates
            </a>
            <a href="#hidden-links" className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Graph Links
            </a>
            <a href="#explain-every-flag" className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Explanations
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <Link
              to="/login"
              className="px-4 py-2 text-xs font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0"
            >
              Sign In
            </Link>
          </div>
        </div>
      </header>

      {/* Fixed 3D Particle Background Stage (non-blocking, pointer-events-none) */}
      <div className="fixed inset-0 z-0 pointer-events-none" aria-hidden="true">
        <Suspense
          fallback={
            <div className="w-full h-full bg-gradient-to-br from-slate-100 via-sky-50 to-slate-100 dark:from-[#050914] dark:via-[#0a1633] dark:to-[#050914]" />
          }
        >
          <ParticleHeroCanvas
            progress={scrollProgress}
            paused={paused || reducedMotion}
            theme={theme}
          />
        </Suspense>
      </div>

      {/* Motion & Theme Accessibility Controls (bottom-right discrete utility) */}
      <div className="fixed bottom-5 right-5 z-30 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setPaused((p) => !p)}
          aria-pressed={paused}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-[#0B1326]/95 text-slate-700 dark:text-slate-200 hover:border-sky-500 transition-colors whitespace-nowrap"
        >
          {paused ? <Play className="w-3.5 h-3.5" aria-hidden="true" /> : <Pause className="w-3.5 h-3.5" aria-hidden="true" />}
          <span>{paused ? 'Resume 3D' : 'Pause 3D'}</span>
        </button>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-[#0B1326]/95 text-slate-700 dark:text-slate-200 hover:border-sky-500 transition-colors whitespace-nowrap"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" aria-hidden="true" /> : <Moon className="w-3.5 h-3.5" aria-hidden="true" />}
          <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
        </button>
      </div>

      {/* Scroll Story Sections — Native Scroll, No Hijacking */}
      <main id="story-content" ref={sectionsRef} className="relative z-10 pt-16">
        {STORY_SECTIONS.map((sec, idx) => (
          <section
            key={sec.id}
            id={sec.id}
            className="min-h-[92vh] max-w-7xl mx-auto px-6 flex items-center"
          >
            <div className="max-w-xl py-16">
              <p className="text-xs font-medium tracking-wide text-sky-600 dark:text-sky-400 mb-3">
                {sec.kicker}
              </p>
              <h1 className="font-display text-6xl sm:text-7xl lg:text-8xl font-extrabold tracking-tight leading-[0.95] text-balance mb-6">
                <span>{sec.solidWord} </span>
                <span className="headline-outline">{sec.outlineWord}</span>
              </h1>
              <p className="text-base sm:text-lg leading-relaxed text-slate-700 dark:text-slate-300 max-w-lg mb-6">
                {sec.body}
              </p>
              <div className="flex items-center gap-3 text-xs font-medium text-slate-600 dark:text-slate-400 mb-8">
                <span
                  className={
                    sec.cueTone === 'amber'
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-sky-700 dark:text-sky-400'
                  }
                >
                  {sec.cueLabel}
                </span>
                <span aria-hidden="true">·</span>
                <span>Section {idx + 1} of {STORY_SECTIONS.length}</span>
              </div>

              {idx === 0 && (
                <div className="flex flex-wrap items-center gap-4">
                  <Link
                    to="/login"
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap"
                  >
                    <span>Enter Audit Workspace</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </Link>
                  <a
                    href="#catch-repeats"
                    className="inline-flex items-center px-4 py-3 text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-sky-500 transition-colors whitespace-nowrap"
                  >
                    Explore Detection Layers
                  </a>
                </div>
              )}

              {idx === STORY_SECTIONS.length - 1 && (
                <div className="flex flex-wrap items-center gap-4">
                  <Link
                    to="/login"
                    className="inline-flex items-center gap-2 px-6 py-3.5 text-sm font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap"
                  >
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                    <span>Sign In to Review Queue</span>
                  </Link>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Roles: Admin · Finance Manager · Auditor · ML Engineer
                  </span>
                </div>
              )}
            </div>
          </section>
        ))}

        {/* Section Indicator Rail on Desktop */}
        <div
          aria-label="Section progress"
          className="hidden lg:flex fixed left-6 top-1/2 -translate-y-1/2 z-20 flex-col gap-3"
        >
          {STORY_SECTIONS.map((sec, idx) => (
            <a
              key={sec.id}
              href={`#${sec.id}`}
              aria-label={`Jump to ${sec.solidWord} ${sec.outlineWord}`}
              className={`w-2 h-6 rounded-full transition-all ${
                activeIdx === idx
                  ? 'bg-sky-500 scale-y-110'
                  : 'bg-slate-300 dark:bg-slate-700 hover:bg-slate-400'
              }`}
            />
          ))}
        </div>
      </main>

      <footer className="relative z-10 border-t border-slate-200 dark:border-slate-800/80 bg-slate-50/95 dark:bg-[#050914]/95">
        <div className="max-w-7xl mx-auto px-6 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <div>
            <span className="font-semibold text-slate-800 dark:text-slate-200">FRAUDGUARD</span>
            <span className="mx-2">·</span>
            <span>AI Educator ML Capstone Project 14 · Synthetic evaluation results do not prove real-world generalization.</span>
          </div>
          <div className="flex items-center gap-4">
            <Link to="/login" className="hover:text-sky-500 transition-colors">
              Workspace Login
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
